"""Measures the running app end to end: transcription accuracy, Gemini script/language quality, Ask grounding, latency.

    python3 eval/run_eval.py --synth            # make clips with macOS voices first (synthetic: optimistic accuracy)
    python3 eval/run_eval.py                    # reuse eval/clips/*.wav; real recordings: set "file" in cases.json
    python3 eval/run_eval.py --repeat 5         # call /api/analyze 5x per clip to estimate the wrong-script rate

Talks to the app over HTTP only (default http://localhost:3000), so it measures what users get. Standard library only.
Writes eval/results/<time>.json and .md. Each run makes about (clips x repeat + questions) Gemini calls.
"""
import argparse, base64, io, json, re, shutil, statistics, subprocess, sys, time, urllib.request, wave
from datetime import date, timedelta
from pathlib import Path

HERE = Path(__file__).parent
PUNCT = re.compile(r"[.,!?;:\"'()…“”‘’।॥\-]")
# Same blocks the server checks (api/engines.py SCRIPTS); kept here so the eval needs no server code.
BLOCK = {"ta": "஀-௿", "hi": "ऀ-ॿ", "mr": "ऀ-ॿ", "te": "ఀ-౿",
         "kn": "ಀ-೿", "ml": "ഀ-ൿ", "bn": "ঀ-৿"}
INDIC = re.compile("[ऀ-෿]")
LATIN_WORD = re.compile(r"[A-Za-z]{2,}")


def post(base, path, body, timeout=90):
    req = urllib.request.Request(base + path, json.dumps(body).encode(), {"Content-Type": "application/json"})
    t = time.monotonic()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.load(r), time.monotonic() - t, None
    except Exception as e:  # HTTP 4xx/5xx, timeout: the app would fall back; counted as a failure here
        return None, time.monotonic() - t, f"{type(e).__name__}: {getattr(e, 'code', '')}".strip(": ")


def edits(a, b):
    """Levenshtein distance between two sequences."""
    prev = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        cur = [i]
        for j, y in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x != y)))
        prev = cur
    return prev[-1]


def norm(s):
    return PUNCT.sub(" ", s.lower()).split()


def wer(ref, hyp):
    r = norm(ref)
    return edits(r, norm(hyp)) / max(len(r), 1)


def cer(ref, hyp):
    r = "".join(norm(ref))
    return edits(r, "".join(norm(hyp))) / max(len(r), 1)


def script_problem(texts, lang):
    """'wrong-script' = another Indian script; 'english' = an Indian-language reply written mostly in English letters."""
    text = " ".join(str(t or "") for t in texts)
    allowed = re.compile(f"[{BLOCK[lang]}]") if lang in BLOCK else None
    if any(not (allowed and allowed.match(ch)) for ch in INDIC.findall(text)):
        return "wrong-script"
    words = text.split()
    if allowed and sum(bool(allowed.search(w)) for w in words) < sum(bool(LATIN_WORD.fullmatch(PUNCT.sub("", w))) for w in words):
        return "english"
    return None


def invented(text, res):
    """People or place the reply gives that the words never say. A word counts as said if a spoken word starts with it
    minus its last 2 letters, since Tamil and Hindi change a word's ending (கோவில் is said as கோவிலுக்கு)."""
    said = norm(text)
    found = lambda w: any(s.startswith(w[:max(2, len(w) - 2)]) for s in said)
    return [x for x in [*(res.get("people") or []), res.get("place")] if x and not all(found(w) for w in norm(x))]


def to_wav(src, out):
    """Any audio -> 16 kHz mono 16-bit WAV, the format /api/transcribe takes (afconvert on macOS, else ffmpeg)."""
    if shutil.which("afconvert"):
        subprocess.run(["afconvert", "-f", "WAVE", "-d", "LEI16@16000", "-c", "1", str(src), str(out)], check=True)
    elif shutil.which("ffmpeg"):
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(src), "-ar", "16000", "-ac", "1", "-sample_fmt", "s16", str(out)], check=True)
    else:
        sys.exit("Need afconvert (macOS) or ffmpeg to convert audio.")


def wav_chunks(data: bytes, seconds: int):
    """16 kHz mono 16-bit WAV -> WAV pieces of `seconds` each (the last may be shorter)."""
    with wave.open(io.BytesIO(data)) as w:
        frames = w.readframes(w.getnframes())
    step = 16000 * 2 * seconds
    for i in range(0, len(frames), step):
        buf = io.BytesIO()
        with wave.open(buf, "wb") as o:
            o.setnchannels(1); o.setsampwidth(2); o.setframerate(16000); o.writeframes(frames[i:i + step])
        yield buf.getvalue()


def clip_wav(clip, synth):
    out = HERE / "clips" / f"{clip['id']}.wav"
    out.parent.mkdir(exist_ok=True)
    if clip.get("file"):
        to_wav(Path(clip["file"]).expanduser(), out)
    elif synth or not out.exists():
        if not shutil.which("say"):
            sys.exit(f"{clip['id']}: no clip yet. Run with --synth on macOS, or set \"file\" in cases.json.")
        aiff = out.with_suffix(".aiff")
        subprocess.run(["say", "-v", clip["voice"], "-o", str(aiff), clip["text"]], check=True)
        to_wav(aiff, out)
        aiff.unlink()
    with wave.open(str(out)) as w:
        assert (w.getframerate(), w.getnchannels(), w.getsampwidth()) == (16000, 1, 2), f"{out} is not 16 kHz mono 16-bit"
    return out


def pct(xs, p):
    """Nearest-rank percentile; fine for the few dozen samples an eval run has."""
    xs = sorted(xs)
    return xs[min(len(xs) - 1, max(0, round(p / 100 * len(xs) + 0.5) - 1))] if xs else None


def selftest():
    assert wer("Amma veetla saapitom", "amma veetla sapitom.") == 1 / 3
    assert cer("abc", "abd") == 1 / 3 and edits("kitten", "sitting") == 3
    assert script_problem(["ஆபீஸ் meeting"], "ta") is None and script_problem(["ఆఫీస్"], "ta") == "wrong-script"
    assert script_problem(["Office la nalla day"], "ta") == "english" and script_problem(["Hello there"], "en") is None
    assert pct([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95) == 10 and pct([3], 95) == 3
    assert invented("Went with Amma to Marina beach", {"people": ["amma", "Ravi"], "place": "Marina Beach"}) == ["Ravi"]
    assert invented("அம்மா கூட கோவிலுக்கு போனேன்", {"people": ["அம்மா"], "place": "கோவில்"}) == []


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://localhost:3000")
    ap.add_argument("--cases", default=str(HERE / "cases.json"))
    ap.add_argument("--synth", action="store_true", help="(re)make clips with macOS voices")
    ap.add_argument("--repeat", type=int, default=1, help="analyze calls per clip")
    a = ap.parse_args()
    cases = json.loads(Path(a.cases).read_text())
    selftest()
    try:
        with urllib.request.urlopen(a.base + "/api/health", timeout=5) as r:
            health = json.load(r)
    except Exception as e:
        sys.exit(f"App not reachable at {a.base} ({e}). Start it with: docker compose up -d")

    lat = {"transcribe": [], "analyze": [], "answer": []}
    clips, analyses, asks = [], [], []

    def analyse(c):  # on the reference text, so Gemini quality is measured apart from transcription errors
        for _ in range(a.repeat):
            res, s, err = post(a.base, "/api/analyze", {"text": c["text"], "replyLang": c["lang"]}, timeout=20)
            lat["analyze"].append(s)
            res = res or {}
            problem = err and "failed" or script_problem([res.get("title"), *(res.get("followUps") or [])], c["lang"])
            analyses.append({"id": c["id"], "lang": c["lang"], "problem": problem, "title": res.get("title"), "seconds": round(s, 2),
                             "category": res.get("category"), "categoryOk": None if err else res.get("category") in c.get("category", []),
                             "emotions": res.get("emotions"), "people": res.get("people"), "place": res.get("place"),
                             "invented": [] if err else invented(c["text"], res), "followUps": res.get("followUps")})
    for c in cases["clips"]:
        wav = clip_wav(c, a.synth)
        # What the app does: ~5 s clips, every language a candidate, the chosen language as a hint, the previous clip's
        # text as context, then one /api/fix-script for the whole memory. Fixed 5 s cuts (the app cuts at a pause) are harsher.
        parts, s, err, ctx = [], 0.0, None, None
        for chunk in wav_chunks(wav.read_bytes(), 5):
            body = {"audio": base64.b64encode(chunk).decode(), "prefer": c["lang"], "context": ctx}
            r, t, e = post(a.base, "/api/transcribe", body)
            s += t; err = err or e
            if r and not r.get("silent"):
                parts.append(r); ctx = r["text"][-120:]
        chars = {}  # same rule as the app's mergeResults: the language with the most transcribed characters
        for p in parts:
            if p.get("detectedLanguage"):
                chars[p["detectedLanguage"]] = chars.get(p["detectedLanguage"], 0) + len(p["text"])
        merged = {"text": " ".join(p["text"].strip() for p in parts), "words": [w for p in parts for w in p.get("words", [])],
                  "detectedLanguage": max(chars, key=chars.get) if chars else None}
        res = merged
        if merged["text"] and merged["detectedLanguage"] not in (None, "en"):
            fixed, t, _ = post(a.base, "/api/fix-script", {"text": merged["text"], "language": merged["detectedLanguage"], "words": merged["words"]})
            s += t
            res = {**merged, **(fixed or {})}
        lat["transcribe"].append(s)
        hyp = res.get("text", "")
        clips.append({"id": c["id"], "lang": c["lang"], "ref": c["text"], "hyp": hyp, "error": err, "seconds": round(s, 2),
                      "detected": res.get("detectedLanguage"), "wer": round(wer(c["text"], hyp), 3), "cer": round(cer(c["text"], hyp), 3)})
        analyse(c)
        print(f"  {c['id']:<16} WER {clips[-1]['wer']:.2f}  {clips[-1]['seconds']:.1f}s  {hyp[:60]}", flush=True)

    for c in cases.get("textOnly", []):  # typed-memory cases: tricky inputs (instructions inside, no feeling, a loss)
        analyse(c)

    today = date.today()
    memories = [{"id": c["id"], "date": (today - timedelta(days=i)).strftime("%a %b %d %Y"), "title": c["text"][:40],
                 "text": c["text"], "emotions": [], "place": None} for i, c in enumerate(cases["clips"])]
    for q in cases["questions"]:
        res, s, err = post(a.base, "/api/answer", {"question": q["q"], "replyLang": q["lang"], "today": today.strftime("%a %b %d %Y"), "memories": memories}, timeout=20)
        lat["answer"].append(s)
        ids = (res or {}).get("memoryIds") or []
        ok = not err and ((q["expect"] == "found") == bool(ids)) and not script_problem([(res or {}).get("answer")], q["lang"])
        asks.append({"q": q["q"], "lang": q["lang"], "expect": q["expect"], "ids": ids, "ok": ok, "error": err,
                     "answer": (res or {}).get("answer"), "seconds": round(s, 2)})

    langs = sorted({c["lang"] for c in clips})
    synthetic = any(not c.get("file") for c in cases["clips"])
    lines = [f"# Voice Diary eval — {time.strftime('%Y-%m-%d %H:%M')}", "",
             f"Engine: {health.get('engine')} speech, {health.get('understanding')} understanding · {len(clips)} clips"
             + (" (synthetic macOS voices: accuracy is optimistic; add real recordings)" if synthetic else ""), "",
             "## Transcription", "", "| Language | Clips | Word error rate | Character error rate | Language detected right | Failed |", "| --- | --- | --- | --- | --- | --- |"]
    for l in langs:
        cs = [c for c in clips if c["lang"] == l]
        lines.append(f"| {l} | {len(cs)} | {statistics.mean(c['wer'] for c in cs):.0%} | {statistics.mean(c['cer'] for c in cs):.0%} | "
                     f"{sum(c['detected'] == l for c in cs)}/{len(cs)} | {sum(bool(c['error']) for c in cs)} |")
    n = len(analyses)
    count = lambda p: sum(x["problem"] == p for x in analyses)
    lines += ["", "## Understanding (Gemini, on the reference text)", "",
              f"{n} calls: {count('failed')} failed (app falls back to on-device rules), {count('wrong-script')} in another Indian script, "
              f"{count('english')} mostly in English instead of the speaker's language.", "",
              f"Category right: {sum(x['categoryOk'] is True for x in analyses)}/{sum(x['categoryOk'] is not None for x in analyses)}. "
              f"People or places not in the words: {sum(len(x['invented']) for x in analyses)}"
              + (f" ({'; '.join(f'{x['id']}: ' + ', '.join(x['invented']) for x in analyses if x['invented'])})" if any(x['invented'] for x in analyses) else "") + ".", "",
              *[f"- ❌ {x['id']}: category {x['category']}" for x in analyses if x['categoryOk'] is False], "",
              "## Ask Your Past (grounding)", "",
              f"{sum(x['ok'] for x in asks)}/{len(asks)} correct: cites a memory when one answers it, cites none when none does, in the right script.", ""]
    for x in asks:
        lines.append(f"- {'✅' if x['ok'] else '❌'} ({x['expect']}) {x['q']} → {x['answer'] or x['error']}")
    lines += ["", "## Latency (seconds, through the web container)", "", "| Step | Median | p95 | Calls |", "| --- | --- | --- | --- |"]
    for k, xs in lat.items():
        if xs:
            lines.append(f"| {k} | {statistics.median(xs):.1f} | {pct(xs, 95):.1f} | {len(xs)} |")

    out = HERE / "results"
    out.mkdir(exist_ok=True)
    stem = out / time.strftime("%Y%m%d-%H%M%S")
    stem.with_suffix(".json").write_text(json.dumps({"health": health, "clips": clips, "analyses": analyses, "asks": asks,
                                                    "latency": lat}, ensure_ascii=False, indent=2))
    stem.with_suffix(".md").write_text("\n".join(lines) + "\n")
    print("\n" + "\n".join(lines) + f"\n\nSaved {stem}.md and .json")


if __name__ == "__main__":
    main()
