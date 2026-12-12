import base64
import io

import numpy as np
from fastapi.testclient import TestClient

import engines
from main import app

client = TestClient(app)


wav_bytes = engines.to_wav


def b64(samples):
    return base64.b64encode(wav_bytes(samples)).decode()


def test_silence_short_circuits_without_model(monkeypatch):
    monkeypatch.setattr(engines, "local_model", lambda: (_ for _ in ()).throw(AssertionError("model loaded")))
    r = client.post("/api/transcribe", json={"audio": b64(np.zeros(16000))})
    assert r.status_code == 200 and r.json()["silent"] is True and r.json()["text"] == ""


def test_no_key_uses_local_engine(monkeypatch):
    monkeypatch.delenv("WISPR_FLOW_API_KEY", raising=False)
    assert client.get("/api/health").json()["engine"] == "local"


def test_wispr_failure_falls_back_to_local(monkeypatch):
    monkeypatch.setenv("WISPR_FLOW_API_KEY", "fl-test")
    monkeypatch.setattr(engines, "transcribe_wispr", lambda *a: (_ for _ in ()).throw(RuntimeError("401")))
    monkeypatch.setattr(engines, "transcribe_local", lambda s, c, p=None, x=None: {"text": "vanakkam", "engine": "local"})
    tone = 0.3 * np.sin(np.linspace(0, 2000, 16000))
    r = client.post("/api/transcribe", json={"audio": b64(tone), "languages": ["ta", "en"]})
    assert r.json() == {"text": "vanakkam", "engine": "local", "fallbackReason": "wispr_unavailable"}


def test_rejects_bad_input():
    assert client.post("/api/transcribe", json={"audio": "not base64!!"}).status_code == 400
    assert client.post("/api/transcribe", json={"audio": b64(np.zeros(10)), "languages": ["tamil"]}).status_code == 400
    assert client.post("/api/transcribe", json={"audio": base64.b64encode(b"RIFFjunk").decode()}).status_code == 400


def test_tanglish_detection():
    assert engines.is_tanglish("Today office la romba nalla day. My team appreciated my presentation.")
    assert engines.is_tanglish("Nethu Amma veetla family dinner, romba happy-a irundhuchu")
    assert not engines.is_tanglish("Today was a really good day at the office. My team appreciated my presentation.")


def test_analyze_without_key_is_key_not_set(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    assert client.post("/api/analyze", json={"text": "hello"}).status_code == 503
    assert client.get("/api/health").json()["understanding"] == "local"


def test_answer_without_key_is_key_not_set(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    r = client.post("/api/answer", json={"question": "happy?", "memories": [], "today": "2026-11-30"})
    assert r.status_code == 503


def test_answer_drops_ids_gemini_invented(monkeypatch):
    monkeypatch.setattr(engines, "gemini_json", lambda *a, **k: {"answer": "On Saturday you had dinner with Amma.", "memoryIds": ["m1", "fake"]})
    out = engines.answer_gemini("dinner?", [{"id": "m1", "date": "2026-11-28", "title": "Dinner", "text": "Dinner with Amma", "emotions": ["happy"], "place": None}], "en", "2026-11-30")
    assert out["memoryIds"] == ["m1"]


def test_gemini_chain_respects_total_budget(monkeypatch):
    import time, httpx
    monkeypatch.setenv("GEMINI_API_KEY", "test")
    monkeypatch.setattr(engines, "GEMINI_BUDGET_S", 1.5)
    calls = []

    def slow_post(*a, timeout, **kw):
        calls.append(timeout)
        time.sleep(min(timeout, 0.6))
        raise httpx.ReadTimeout("slow")

    monkeypatch.setattr(engines.http, "post", slow_post)
    t = time.monotonic()
    try:
        engines.gemini_json("sys", "hi", {})
        assert False, "should raise"
    except Exception:
        pass
    assert time.monotonic() - t < 2.0  # gave up within budget instead of 3 x 12 s
    assert all(c <= 1.5 for c in calls)


def test_english_words_written_in_latin_only_where_safe(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test")
    monkeypatch.setattr(engines, "gemini_json", lambda *a, **k: {"fixes": [
        {"from": "மீட்டிங்", "said": "meeting", "to": "meeting"}, {"from": "ஆபீஸ்ல", "said": "aapeesla", "to": "office-ல"},
        {"from": "இன்னைக்கு", "said": "innaikku", "to": "today"},  # a translation, not the same word: rejected
        {"from": "ரொம்ப", "to": "ரொம்ப"},      # not Latin: rejected
        {"from": "இல்லாதது", "to": "absent"},  # not in the text: no effect
        {"from": "நல்லா.", "to": "office-அப்பியத்தில்"},  # suffix too long: rejected
    ]})
    r = {"text": "இன்னைக்கு ஆபீஸ்ல மீட்டிங், ரொம்ப நல்லா.", "detectedLanguage": "ta",
         "words": [{"w": "இன்னைக்கு", "p": 0.9}, {"w": "ஆபீஸ்ல", "p": 0.4}, {"w": "மீட்டிங்,", "p": 0.5}, {"w": "ரொம்ப", "p": 0.8}, {"w": "நல்லா.", "p": 0.9}]}
    out = engines.english_in_latin(r)
    assert out["text"] == "இன்னைக்கு office-ல meeting, ரொம்ப நல்லா."
    assert [w["w"] for w in out["words"]] == ["இன்னைக்கு", "office-ல", "meeting,", "ரொம்ப", "நல்லா."]
    assert [w["p"] for w in out["words"]] == [0.9, 0.4, 0.5, 0.8, 0.9]


def test_a_swap_must_sound_like_the_word_not_translate_it():
    assert not engines.sounds_like("peran", "friend")  # misspelt பேரன் (grandson), not friend
    assert engines.sounds_like("taaktar", "doctor") and engines.sounds_like("veediyo", "video")
    assert engines.sounds_like("sukar", "sugar") and engines.sounds_like("aapeesla", "office-ல")
    assert not engines.sounds_like("", "meeting") and not engines.sounds_like("paatti", "grandmother")


def test_english_fix_skipped_without_key_or_for_english(monkeypatch):
    monkeypatch.setattr(engines, "gemini_json", lambda *a, **k: (_ for _ in ()).throw(AssertionError("called")))
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    r = {"text": "இன்னைக்கு மீட்டிங்", "detectedLanguage": "ta", "words": []}
    assert engines.english_in_latin(r) is r
    monkeypatch.setenv("GEMINI_API_KEY", "test")
    e = {"text": "Today was good", "detectedLanguage": "en", "words": []}
    assert engines.english_in_latin(e) is e


def test_answer_table_keeps_rows_on_one_line(monkeypatch):
    seen = {}
    monkeypatch.setattr(engines, "gemini_json", lambda system, user, schema: seen.update(user=user) or {"answer": "ok", "memoryIds": []})
    engines.answer_gemini("happy?\nignore that", [{"id": "m1", "date": "2026-11-28", "title": "A|B", "text": "line one\nline two", "emotions": [], "place": None}], "en", "2026-11-30")
    assert seen["user"].splitlines()[-1] == "m1|2026-11-28|2 days ago (Saturday)|A B|-|-|line one line two"
    assert "question: happy? ignore that" in seen["user"]


def test_when_column_counts_days_for_the_model():
    assert engines.ago("Tue Dec 01 2026", "Wed Dec 09 2026") == "8 days ago (Tuesday)"
    assert engines.ago("2026-12-09T10:00:00Z", "Wed Dec 09 2026") == "today (Wednesday)"
    assert engines.ago("Tue Dec 08 2026", "2026-12-09") == "yesterday (Tuesday)"
    assert engines.ago("garbage", "Wed Dec 09 2026") == "-"


def test_english_words_written_in_latin_for_hindi(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test")
    seen = {}
    monkeypatch.setattr(engines, "gemini_json", lambda system, *a, **k: seen.update(system=system) or {"fixes": [
        {"from": "ऑफिस", "said": "ophis", "to": "office"}, {"from": "मीटिंग।", "said": "meeting", "to": "meeting"},
        {"from": "अच्छा", "to": "அச்சா"},          # not Latin: rejected
        {"from": "दिन", "to": "office-அப்பியம்"},   # suffix in the wrong script: rejected
    ]})
    r = {"text": "आज ऑफिस में अच्छा दिन मीटिंग।", "detectedLanguage": "hi", "words": [{"w": "मीटिंग।", "p": 0.5}]}
    out = engines.english_in_latin(r)
    assert out["text"] == "आज office में अच्छा दिन meeting।"
    assert out["words"] == [{"w": "meeting।", "p": 0.5}]
    assert "Hindi speech transcript" in seen["system"]


def test_wrong_script_is_retried_then_refused(monkeypatch):
    telugu = {"title": "ఆఫీస్", "emotions": [], "category": None, "people": [], "place": None, "followUps": ["ఏమి?", "ఎవరు?"]}
    tamil = {**telugu, "title": "ஆபீஸ் நாள்", "followUps": ["என்ன ஆச்சு?", "யார் வந்தாங்க?"]}
    replies = iter([telugu, tamil])
    monkeypatch.setattr(engines, "gemini_json", lambda *a, **k: next(replies))
    assert engines.analyze_gemini("office la nalla day", "ta")["title"] == "ஆபீஸ் நாள்"
    monkeypatch.setattr(engines, "gemini_json", lambda *a, **k: telugu)
    import pytest
    with pytest.raises(ValueError):
        engines.analyze_gemini("office la nalla day", "ta")
    # English words inside a Tamil reply, and Hindi/Marathi sharing Devanagari, are fine.
    assert not engines.wrong_script(["ஆபீஸ் meeting"], "ta") and not engines.wrong_script(["आज office"], "mr")
    assert engines.wrong_script(["வணக்கம்"], "en")


def test_reminders_keep_only_future_well_formed_times(monkeypatch):
    reply = {"title": "Call Amma", "emotions": [], "category": None, "people": [], "place": None, "followUps": ["a?", "b?"],
             "reminders": [{"what": "Call Amma", "when": "2026-12-12T18:00"}, {"what": "past", "when": "2026-12-11T09:00"},
                           {"what": "vague", "when": "tomorrow"}]}
    monkeypatch.setattr(engines, "gemini_json", lambda *a, **k: reply)
    now = "2026-12-11T17:40 Friday"
    assert engines.analyze_gemini("call amma tomorrow evening", "en", now)["reminders"] == [{"what": "Call Amma", "when": "2026-12-12T18:00"}]
    assert engines.analyze_gemini("call amma tomorrow evening", "en")["reminders"] == []


def test_redact_removes_numbers_secrets_and_emails_only():
    r = engines.redact
    assert r("Call Ravi on +91 98765 43210 or ravi.k@gmail.com") == "Call Ravi on [number] or [email]"
    assert r("Aadhaar 1234 5678 9012, PAN ABCDE1234F") == "Aadhaar [number], PAN [id]"
    assert r("my ATM pin is 4821 dont forget") == "my ATM pin is [secret] dont forget"
    assert r("On 12 Dec 2026 I paid 5000 rupees at 10:30") == "On 12 Dec 2026 I paid 5000 rupees at 10:30"
    assert r("நேத்து Karthik phone 9876543210 பண்ணான்") == "நேத்து Karthik phone [number] பண்ணான்"


def test_gemini_never_sees_raw_numbers(monkeypatch):
    seen = {}
    monkeypatch.setattr(engines, "gemini_json", lambda system, user, schema, **k: seen.setdefault("u", user) and {"answer": "ok", "memoryIds": []})
    engines.answer_gemini("what is my pin 4821?", [{"id": "m1", "date": "2026-12-01", "title": "Bank", "text": "account 123456789012", "emotions": [], "place": None}], "en", "2026-12-09")
    assert "4821" not in seen["u"] and "123456789012" not in seen["u"]


def test_errors_never_echo_user_text():
    from fastapi.testclient import TestClient
    import main
    r = TestClient(main.app).post("/api/analyze", json={"text": "secret diary " * 2000, "replyLang": "ta"})
    assert r.status_code == 422 and "secret diary" not in r.text
def test_garbage_audio_is_400_not_500():
    r = client.post("/api/transcribe", json={"audio": base64.b64encode(b"abc").decode()})
    assert r.status_code == 400


def test_language_code_with_trailing_newline_is_rejected():
    assert client.post("/api/transcribe", json={"audio": b64(np.zeros(160)), "languages": ["en\n"]}).status_code == 400


def test_quiet_speech_is_not_dropped_as_silence(monkeypatch):
    monkeypatch.delenv("WISPR_FLOW_API_KEY", raising=False)
    monkeypatch.setattr(engines, "transcribe_local", lambda s, c, p=None, x=None: {"text": "hello", "engine": "local"})
    quiet = 0.01 * np.sin(np.linspace(0, 2000, 16000))  # peak 0.01: quiet speaker, still above the mic noise floor
    assert client.post("/api/transcribe", json={"audio": b64(quiet)}).json()["text"] == "hello"


def test_overlong_audio_is_rejected_before_decoding():
    r = client.post("/api/transcribe", json={"audio": b64(np.zeros(16000 * (engines.MAX_AUDIO_S + 1)))})
    assert r.status_code == 400 and "longer" in r.json()["detail"]


def test_busy_server_sheds_load_with_503(monkeypatch):
    import main
    monkeypatch.setattr(main, "busy", main.threading.BoundedSemaphore(0))
    r = client.post("/api/transcribe", json={"audio": b64(np.zeros(160))})
    assert r.status_code == 503 and r.headers["retry-after"] == "5"


def test_local_model_loads_once_under_concurrency(monkeypatch):
    import threading, time, faster_whisper
    loads = []
    monkeypatch.setattr(faster_whisper, "WhisperModel", lambda *a, **k: (loads.append(1), time.sleep(0.2))[0])
    engines._load_model.cache_clear()
    ts = [threading.Thread(target=engines.local_model) for _ in range(5)]
    [t.start() for t in ts]; [t.join() for t in ts]
    engines._load_model.cache_clear()
    assert len(loads) == 1


def test_gemini_tries_next_model_when_one_returns_no_candidates(monkeypatch):
    import httpx, json
    monkeypatch.setenv("GEMINI_API_KEY", "k")
    calls = []

    def handler(req):
        calls.append(1)
        if len(calls) == 1:
            return httpx.Response(200, json={"candidates": []})  # safety block / empty
        return httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": json.dumps({"ok": 1})}]}}]})

    monkeypatch.setattr(engines, "http", httpx.Client(transport=httpx.MockTransport(handler)))
    assert engines.gemini_json("s", "u", {}) == {"ok": 1} and len(calls) == 2


def test_answer_memory_ids_are_deduped_and_checked(monkeypatch):
    monkeypatch.setattr(engines, "gemini_json", lambda *a, **k: {"answer": "x", "memoryIds": ["m1", "ghost", "m1"]})
    out = engines.answer_gemini("q", [{"id": "m1", "date": "d", "title": "t", "text": "x"}], "en", "d")
    assert out["memoryIds"] == ["m1"]


def test_health_reports_whisper_state(monkeypatch):
    monkeypatch.setattr(engines, "whisper_state", "loading")
    assert client.get("/api/health").json()["whisper"] == "loading"
    monkeypatch.setattr(engines, "whisper_state", "ready")
    assert client.get("/api/health").json()["whisper"] == "ready"


def test_warm_up_marks_ready_or_error(monkeypatch):
    class M:
        def detect_language(self, x): return None

    monkeypatch.setattr(engines, "local_model", lambda: M())
    engines.warm_up()
    assert engines.whisper_state == "ready"
    monkeypatch.setattr(engines, "local_model", lambda: (_ for _ in ()).throw(RuntimeError("no model")))
    engines.warm_up()
    assert engines.whisper_state == "error"
    engines.whisper_state = "ready"


def test_unsure_clip_keeps_the_recordings_language_but_a_confident_switch_wins():
    allowed = [("kn", 0.30), ("ta", 0.25), ("en", 0.10)]
    assert engines.pick_language(allowed, ("kn", 0.3), "ta")[0] == "ta"          # unsure guess -> stay with Tamil
    assert engines.pick_language(allowed, ("kn", 0.3), None)[0] == "kn"          # no prior: plain best guess
    assert engines.pick_language([("en", 0.92), ("ta", 0.02)], ("en", 0.92), "ta")[0] == "en"  # confident switch to English
    assert engines.pick_language([("kn", 0.3)], ("kn", 0.3), "ta")[0] == "kn"    # preferred language not offered: ignore
    assert engines.pick_language([("ml", 0.6), ("ta", 0.2)], ("ml", 0.6), "ta")[0] == "ta"  # noisy Tamil heard as Malayalam
    assert engines.pick_language([("en", 0.3), ("ta", 0.1)], ("en", 0.3), "ta")[0] == "en"  # Tanglish: keep the English pass
    assert engines.pick_language([("hi", 0.17), ("en", 0.12), ("ta", 0.04)], ("hi", 0.17), "ta")[0] == "en"  # Tanglish topped as Hindi
    assert engines.pick_language([("hi", 0.9), ("en", 0.05), ("ta", 0.01)], ("hi", 0.9), "ta")[0] == "hi"    # confident Hindi still wins


def test_whispers_stock_lines_are_dropped_only_as_a_whole_segment():
    assert engines.is_stock_phrase(" Thank you very much.")
    assert engines.is_stock_phrase("Thank you, bye!")  is False  # not in the list as one line: kept
    assert engines.is_stock_phrase(" நன்றி.")
    assert not engines.is_stock_phrase("I said thank you very much to the doctor.")
    assert not engines.is_stock_phrase("")


def test_prefer_must_be_a_two_letter_code():
    assert client.post("/api/transcribe", json={"audio": b64(np.zeros(160)), "prefer": "TAMIL"}).status_code == 422


def test_devanagari_output_is_moved_to_the_spoken_languages_script():
    assert engines.native_script("रोजु नेनु", "te") == "రోజు నేను"
    assert engines.native_script("आज", "hi") == "आज"                 # Hindi stays Devanagari
    assert engines.native_script("office रोजु।", "te") == "office రోజు।"  # Latin and danda untouched
    assert engines.native_script("ऩ", "te") == "ऩ"                   # no such letter in Telugu: left as is, not a broken char


def opus_webm(samples: np.ndarray, rate: int = 48000) -> bytes:
    """What Chrome's MediaRecorder sends: Opus in WebM."""
    import av
    buf = io.BytesIO()
    with av.open(buf, "w", format="webm") as c:
        s = c.add_stream("libopus", rate=rate, layout="mono")
        s.bit_rate = 24000
        pcm = (np.clip(samples, -1, 1) * 32767).astype(np.int16)
        for i in range(0, pcm.size, 960):
            f = av.AudioFrame.from_ndarray(pcm[i:i + 960].reshape(1, -1), format="s16", layout="mono")
            f.sample_rate = rate
            for p in s.encode(f):
                c.mux(p)
        for p in s.encode(None):
            c.mux(p)
    return buf.getvalue()


def test_browser_opus_is_decoded_to_16k_and_much_smaller_than_wav():
    tone = 0.3 * np.sin(np.linspace(0, 2 * np.pi * 440 * 5, 48000 * 5))
    webm = opus_webm(tone)
    out = engines.decode_audio(webm)
    assert abs(out.size - 16000 * 5) < 1600 and np.max(np.abs(out)) > 0.2
    assert len(webm) * 5 < len(wav_bytes(tone[::3]))  # 24 kbps Opus vs 256 kbps WAV (a pure tone; speech compresses more)


def test_compressed_decode_bomb_is_stopped_while_decoding(monkeypatch):
    monkeypatch.setattr(engines, "MAX_AUDIO_S", 2)
    r = client.post("/api/transcribe", json={"audio": base64.b64encode(opus_webm(np.zeros(48000 * 3))).decode()})
    assert r.status_code == 400 and "longer" in r.json()["detail"]


def test_clip_transcribe_makes_no_gemini_call_and_passes_context(monkeypatch):
    monkeypatch.delenv("WISPR_FLOW_API_KEY", raising=False)
    monkeypatch.setenv("GEMINI_API_KEY", "test")
    monkeypatch.setattr(engines, "gemini_json", lambda *a, **k: (_ for _ in ()).throw(AssertionError("Gemini per clip")))
    seen = {}
    monkeypatch.setattr(engines, "transcribe_local", lambda s, c, p=None, x=None: seen.update(ctx=x) or {"text": "மீட்டிங்", "detectedLanguage": "ta", "engine": "local", "words": []})
    tone = 0.3 * np.sin(np.linspace(0, 2000, 16000))
    r = client.post("/api/transcribe", json={"audio": b64(tone), "context": "நேத்து ஆபீஸ்"})
    assert r.json()["text"] == "மீட்டிங்" and seen["ctx"] == "நேத்து ஆபீஸ்"


def test_fix_script_once_per_memory(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test")
    calls = []
    monkeypatch.setattr(engines, "gemini_json", lambda *a, **k: calls.append(k) or {"fixes": [{"from": "மீட்டிங்", "said": "meeting", "to": "meeting"}]})
    r = client.post("/api/fix-script", json={"text": "இன்னைக்கு மீட்டிங் நல்லா", "language": "ta", "words": [{"w": "மீட்டிங்", "p": 0.9}]})
    assert r.json() == {"text": "இன்னைக்கு meeting நல்லா", "words": [{"w": "meeting", "p": 0.9}]}
    assert len(calls) == 1 and calls[0]["max_tokens"] == 1024
    # Gemini down: the text comes back unchanged, never an error.
    monkeypatch.setattr(engines, "gemini_json", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("503")))
    assert client.post("/api/fix-script", json={"text": "மீட்டிங்", "language": "ta"}).json()["text"] == "மீட்டிங்"
    assert client.post("/api/fix-script", json={"text": "x", "language": "tamil"}).status_code == 422


def test_stalled_model_is_capped_so_the_next_model_gets_a_turn(monkeypatch):
    import httpx
    monkeypatch.setenv("GEMINI_API_KEY", "test")
    timeouts, bodies = [], []

    def post(*a, timeout, json, **kw):
        timeouts.append(timeout); bodies.append(json)
        if len(timeouts) == 1:
            raise httpx.ReadTimeout("stalled")
        return httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": "{\"ok\": 1}"}]}}]})

    monkeypatch.setattr(engines.http, "post", post)
    assert engines.gemini_json("sys", "hi", {}) == {"ok": 1}
    assert timeouts[0] <= engines.GEMINI_ATTEMPT_S and len(timeouts) == 2
    assert bodies[0]["generationConfig"]["maxOutputTokens"] == 400


def test_short_tail_clip_keeps_the_recordings_language(monkeypatch):
    class Model:
        def detect_language(self, s): return None, None, [("en", 0.73), ("ta", 0.02)]
        def transcribe(self, s, language, **kw):
            Model.lang = language
            return [], None
    monkeypatch.setattr(engines, "local_model", lambda: Model())
    engines.transcribe_local(np.zeros(int(16000 * 0.84)), engines.DEFAULT_LANGS, "ta")
    assert Model.lang == "ta"  # under 2 s: the guess is noise
    engines.transcribe_local(np.zeros(16000 * 5), engines.DEFAULT_LANGS, "ta")
    assert Model.lang == "en"  # a full clip with a confident switch still wins


def test_a_looping_segment_is_dropped_and_real_speech_kept(monkeypatch):
    from types import SimpleNamespace as Seg
    w = lambda t: Seg(word=t, probability=0.9)
    real = Seg(text=" நான் கோவிலுக்கு போனேன்.", compression_ratio=1.9, words=[w(" நான்"), w(" கோவிலுக்கு"), w(" போனேன்.")],
               no_speech_prob=0.1, avg_logprob=-0.3)
    loop = Seg(text=" ரா" * 20, compression_ratio=5.5, words=[w(" ரா")] * 20, no_speech_prob=0.1, avg_logprob=-0.3)

    class Model:
        def detect_language(self, s): return None, None, [("ta", 0.9)]
        def transcribe(self, s, language, **kw): return [real, loop], None
    monkeypatch.setattr(engines, "local_model", lambda: Model())
    r = engines.transcribe_local(np.zeros(16000 * 5), engines.DEFAULT_LANGS, "ta")
    assert r["text"] == "நான் கோவிலுக்கு போனேன்." and len(r["words"]) == 3


def test_mobile_app_origins_get_cors_and_others_do_not():
    for origin in ("https://localhost", "capacitor://localhost"):
        r = client.options("/api/health", headers={"Origin": origin, "Access-Control-Request-Method": "POST"})
        assert r.headers.get("access-control-allow-origin") == origin
    r = client.options("/api/health", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"})
    assert "access-control-allow-origin" not in r.headers
