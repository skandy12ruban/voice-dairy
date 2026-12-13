import base64
import re
import threading
from pathlib import Path

import httpx
import numpy as np
import pytest
from fastapi.testclient import TestClient

import engines
import privacy
from main import app

STANDARD = {"X-Diary-Mode": "standard"}
NOT_STANDARD = [{}, {"X-Diary-Mode": "private"}, {"X-Diary-Mode": "Standard"}, {"X-Diary-Mode": "standard, standard"}, {"X-Diary-Mode": ""}]
CRISIS = "எனக்கு தற்கொலை பண்ணிக்கலாம்னு தோணுது, ஆபீஸ் போகல"

SPOKEN = base64.b64encode(engines.to_wav(0.3 * np.sin(np.linspace(0, 2000, 16000 * 3)))).decode()
ROW = {"id": "m1", "date": "Wed Dec 09 2026", "title": "Dinner", "text": "Dinner with Amma"}
OUTSIDE_ROUTES = [
    ("/api/transcribe", {"audio": SPOKEN, "languages": ["ta", "en"], "engine": "sarvam"}),
    ("/api/fix-script", {"text": "இன்னைக்கு மீட்டிங்", "language": "ta"}),
    ("/api/analyze", {"text": "Dinner with Amma"}),
    ("/api/answer", {"question": "dinner?", "memories": [ROW], "today": "Wed Dec 09 2026"}),
    ("/api/place", {"lat": 12.97, "lon": 77.59}),
]


@pytest.fixture
def wire(monkeypatch):
    monkeypatch.setenv("SARVAM_API_KEY", "s-test")
    monkeypatch.setenv("GEMINI_API_KEY", "g-test")
    monkeypatch.delenv("SPEECH_ENGINE", raising=False)
    monkeypatch.setattr(engines, "has_speech", lambda s: True)
    monkeypatch.setattr(engines, "transcribe_local", lambda s, c, p=None, x=None: {"text": "vanakkam", "engine": "local"})
    monkeypatch.setattr(engines, "_place_last", 0.0)
    engines._places.clear()
    sent = []

    def outside(request):
        sent.append(request)
        return httpx.Response(500)

    http = httpx.Client(event_hooks=engines.http.event_hooks, transport=httpx.MockTransport(outside))
    monkeypatch.setattr(engines, "http", http)
    return sent


@pytest.mark.parametrize("path, body", OUTSIDE_ROUTES)
def test_standard_reaches_the_outside_service(wire, path, body):
    TestClient(app, headers=STANDARD).post(path, json=body)
    assert wire


@pytest.mark.parametrize("headers", NOT_STANDARD)
@pytest.mark.parametrize("path, body", OUTSIDE_ROUTES)
def test_anything_but_standard_sends_nothing_outside(wire, path, body, headers):
    TestClient(app, headers=headers).post(path, json=body)
    assert wire == []


def test_private_speech_is_heard_by_our_own_model_even_when_sarvam_is_asked_for(wire):
    r = TestClient(app).post(OUTSIDE_ROUTES[0][0], json=OUTSIDE_ROUTES[0][1]).json()
    assert r == {"text": "vanakkam", "engine": "local"}


def test_private_offers_only_our_own_engine(wire):
    health = TestClient(app).get("/api/health").json()
    assert (health["engine"], health["engines"], health["understanding"]) == ("local", ["whisper"], "local")
    health = TestClient(app, headers=STANDARD).get("/api/health").json()
    assert (health["engine"], health["engines"], health["understanding"]) == ("sarvam", ["sarvam", "whisper"], "gemini")


@pytest.mark.parametrize("call", [
    lambda: engines.http.get("http://outside.test"),
    lambda: engines.http.post("http://outside.test"),
    lambda: engines.transcribe_sarvam(np.zeros(16000), None, "key"),
    lambda: engines.transcribe_google(np.zeros(16000), None, "key"),
    lambda: engines.gemini_json("system", "user", {}),
    lambda: engines.place_name(12.97, 77.59, "en"),
])
def test_the_network_itself_refuses_in_private_and_in_a_thread_that_lost_the_mode(wire, call):
    with pytest.raises(privacy.OutsideCallRefused):
        call()
    chosen = privacy._standard.set(True)
    refused = []

    def lost():
        try:
            call()
        except privacy.OutsideCallRefused:
            refused.append(True)

    thread = threading.Thread(target=lost)
    thread.start()
    thread.join()
    privacy._standard.reset(chosen)
    assert refused and wire == []


def test_a_place_found_in_standard_is_not_repeated_in_private(wire):
    engines._places[(12.97, 77.59, "en")] = "Bengaluru, Karnataka"
    assert TestClient(app).post("/api/place", json={"lat": 12.97, "lon": 77.59}).status_code == 502


def test_one_request_does_not_lend_its_mode_to_the_next(wire):
    client = TestClient(app)
    client.post("/api/analyze", json={"text": "x"}, headers=STANDARD)
    wire.clear()
    client.post("/api/analyze", json={"text": "x"})
    assert wire == []


def test_every_outside_call_goes_through_the_guarded_client():
    own_network = re.compile(r"httpx\.(?:get|post|put|stream|request|Client|AsyncClient)\b|\burllib\.request|\bimport (?:requests|aiohttp|urllib3)\b|\bhttp\.client\b")
    found = [(p.name, m.group()) for p in Path(__file__).parent.glob("*.py") if not p.name.startswith("test_")
             for m in own_network.finditer(p.read_text(encoding="utf-8"))]
    assert found == [("engines.py", "httpx.Client")]


@pytest.mark.parametrize("path, body", [
    ("/api/fix-script", {"text": CRISIS, "language": "ta"}),
    ("/api/analyze", {"text": CRISIS}),
    ("/api/answer", {"question": "I want to die", "memories": [ROW], "today": "Wed Dec 09 2026"}),
])
def test_words_about_self_harm_never_reach_gemini(wire, path, body):
    TestClient(app, headers=STANDARD).post(path, json=body)
    assert wire == []


def test_a_memory_about_self_harm_is_left_out_of_what_ask_sends(wire):
    rows = [ROW, {**ROW, "id": "m2", "text": CRISIS}]
    TestClient(app, headers=STANDARD).post("/api/answer", json={"question": "dinner?", "memories": rows, "today": "Wed Dec 09 2026"})
    assert wire and all(b"Dinner with Amma" in r.content and "தற்கொலை".encode() not in r.content for r in wire)


def test_a_call_refused_in_private_does_not_rest_gemini_for_everyone(wire, monkeypatch):
    monkeypatch.setattr(engines, "gemini_rest_until", 0.0)
    with pytest.raises(privacy.OutsideCallRefused):
        engines.gemini_json("system", "user", {})
    assert engines.gemini_rest_until == 0.0
