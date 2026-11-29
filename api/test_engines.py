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
    monkeypatch.setattr(engines, "gemini_json", lambda p, s: {"answer": "On Saturday you had dinner with Amma.", "memoryIds": ["m1", "fake"]})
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

    monkeypatch.setattr(engines.httpx, "post", slow_post)
    t = time.monotonic()
    try:
        engines.gemini_json("hi", {})
        assert False, "should raise"
    except Exception:
        pass
    assert time.monotonic() - t < 2.0  # gave up within budget instead of 3 x 12 s
    assert all(c <= 1.5 for c in calls)
