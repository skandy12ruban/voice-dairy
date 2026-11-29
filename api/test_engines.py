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
