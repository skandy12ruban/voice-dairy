import base64
import io
import wave

import numpy as np
from fastapi.testclient import TestClient

import engines
from main import app

client = TestClient(app)


def wav_bytes(samples: np.ndarray) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes((samples * 32767).astype(np.int16).tobytes())
    return buf.getvalue()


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
    monkeypatch.setattr(engines, "transcribe_local", lambda s, c: {"text": "vanakkam", "engine": "local"})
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
        {"from": "மீட்டிங்", "to": "meeting"}, {"from": "ஆபீஸ்ல", "to": "office-ல"},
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
        {"from": "ऑफिस", "to": "office"}, {"from": "मीटिंग।", "to": "meeting"},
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
