"""Stress-tests local Whisper on eval/clips with real-mic problems: noise, babble, hum, clipping, through 24 kbps Opus.

Runs inside the api container (uses engines.py directly, no HTTP):
    docker compose cp eval api:/app/eval && docker compose exec api python eval/noise_test.py
"""
import io, json, re, sys, time
from pathlib import Path

import av
import numpy as np

sys.path.insert(0, "/app")
import engines  # noqa: E402

HERE = Path(__file__).parent
PUNCT = re.compile(r"[.,!?;:\"'()…“”‘’।॥\-]")


def cer(ref, hyp):  # same as run_eval.cer (not imported: run_eval needs Python 3.12, the api image has older)
    r, h = "".join(PUNCT.sub(" ", ref.lower()).split()), "".join(PUNCT.sub(" ", hyp.lower()).split())
    prev = list(range(len(h) + 1))
    for i, x in enumerate(r, 1):
        cur = [i]
        for j, y in enumerate(h, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x != y)))
        prev = cur
    return prev[-1] / max(len(r), 1)

LANGS = ["ta", "en", "hi", "te", "kn", "bn", "mr"]  # web/src/lib/languages.ts CANDIDATES
rng = np.random.default_rng(0)


def load(p):
    return engines.decode_wav(p.read_bytes())


def snr_mix(x, noise, db):
    noise = np.resize(noise, x.size)
    k = np.sqrt(np.mean(x**2) / (np.mean(noise**2) * 10 ** (db / 10)))
    return x + k * noise


def opus(x):
    """What the browser sends: 24 kbps mono Opus in WebM."""
    buf = io.BytesIO()
    with av.open(buf, "w", format="webm") as c:
        s = c.add_stream("libopus", rate=48000, layout="mono")
        s.bit_rate = 24000
        x48 = np.repeat(np.clip(x, -1, 1), 3)  # 16k -> 48k, crude but fine for speech
        fr = av.AudioFrame.from_ndarray((x48 * 32767).astype(np.int16)[None, :], format="s16", layout="mono")
        fr.sample_rate = 48000
        for p in s.encode(fr):
            c.mux(p)
        for p in s.encode(None):
            c.mux(p)
    return buf.getvalue()


def main():
    cases = {c["id"]: c for c in json.loads((HERE / "cases.json").read_text())["clips"]}
    clips = {p.stem: load(p) for p in sorted((HERE / "clips").glob("*.wav")) if p.stem in cases}
    babble = sum(np.resize(v, 16000 * 8) for v in clips.values())
    t = np.arange(16000 * 8) / 16000
    hum = np.sin(2 * np.pi * 50 * t) + 0.5 * np.sin(2 * np.pi * 150 * t) + 0.3 * rng.standard_normal(t.size)  # fan + mains
    conds = {
        "clean": lambda x: x,
        "white10": lambda x: snr_mix(x, rng.standard_normal(16000 * 8), 10),
        "white5": lambda x: snr_mix(x, rng.standard_normal(16000 * 8), 5),
        "white0": lambda x: snr_mix(x, rng.standard_normal(16000 * 8), 0),
        "babble5": lambda x: snr_mix(x, babble, 5),
        "hum5": lambda x: snr_mix(x, hum, 5),
        "clip8x": lambda x: np.clip(x * 8 / max(np.max(np.abs(x)), 1e-6), -1, 1),  # overdriven mic, peak=1.000 in real logs
        "clip8x+white10": lambda x: np.clip(snr_mix(x, rng.standard_normal(16000 * 8), 10) * 8 / max(np.max(np.abs(x)), 1e-6), -1, 1),
        "quiet": lambda x: x * 0.02 / max(np.max(np.abs(x)), 1e-6),  # far from the phone
    }
    prefer_modes = sys.argv[1:] or ["none", "lang"]
    rows = []
    for cond, f in conds.items():
        for mode in prefer_modes:
            errs, wrong, empty, secs = [], 0, 0, 0.0
            for cid, x in clips.items():
                c = cases[cid]
                prefer = c["lang"] if mode == "lang" else None
                t0 = time.monotonic()
                r = engines.transcribe(opus(f(x).astype(np.float32)), LANGS, prefer)
                secs += time.monotonic() - t0
                e = min(cer(c["text"], r["text"]), 1.5)
                errs.append(e)
                wrong += r["detectedLanguage"] != c["lang"]
                empty += r["silent"]
                if "-v" in sys.argv or e > 0.5:
                    print(f"  {cond:15} {mode:4} {cid:16} lang={r['detectedLanguage']} p={r.get('languageProb')} cer={e:.2f} {r['text'][:70]!r}", flush=True)
            rows.append((cond, mode, np.mean(errs), wrong, empty, secs / len(clips)))
            print(f"{cond:15} prefer={mode:4} CER={np.mean(errs):.2f} wrongLang={wrong}/{len(clips)} empty={empty} avg={secs/len(clips):.1f}s", flush=True)
    return rows


if __name__ == "__main__":
    main()
