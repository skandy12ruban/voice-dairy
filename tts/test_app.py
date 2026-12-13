import base64
import io
import json
import threading
import urllib.error

import pytest
from fastapi.testclient import TestClient

import app
import privacy


@pytest.fixture
def voice(tmp_path, monkeypatch):
    sent = []

    def sarvam(req, timeout):
        sent.append(json.loads(req.data))
        return io.BytesIO(json.dumps({"audios": [base64.b64encode(b"sarvam audio").decode()]}).encode())

    class DhVaani:
        def synthesize(self, sentence, ref_wav, ref_text, out, num_step, speed):
            with open(out, "wb") as f:
                f.write(b"dhvaani audio")

    monkeypatch.setattr(app, "CACHE", tmp_path / "cache")
    app.heard.clear()
    monkeypatch.setattr(app, "model", DhVaani())
    monkeypatch.setattr(app.urllib.request, "urlopen", sarvam)
    monkeypatch.setenv("SARVAM_API_KEY", "s-test")
    monkeypatch.setenv("TTS_ENGINE", "sarvam")
    monkeypatch.setitem(app.state, "status", "ready")
    chosen = privacy._standard.set(True)
    yield sent
    privacy._standard.reset(chosen)


def read_aloud(text, mode=None):
    reply = TestClient(app.app).post("/speak", json={"text": text}, headers={"X-Diary-Mode": mode} if mode else {})
    return [base64.b64decode(json.loads(line)["audio"]) for line in reply.text.splitlines()]


def test_sarvam_speaks_in_the_language_of_the_text(voice):
    assert app.synth("வணக்கம் Ravi") == b"sarvam audio"
    app.synth("Good morning")
    assert [s["language_code"] for s in voice] == ["ta-IN", "en-IN"]


def test_a_repeated_line_is_not_paid_for_twice(voice):
    assert app.synth("வணக்கம்") == app.synth("வணக்கம்")
    assert len(voice) == 1


def test_dhvaani_speaks_when_sarvam_fails_and_sarvam_returns_later(voice, monkeypatch):
    with monkeypatch.context() as m:
        m.setattr(app.urllib.request, "urlopen", lambda *a, **k: (_ for _ in ()).throw(urllib.error.URLError("down")))
        assert app.synth("வணக்கம்") == b"dhvaani audio"
    assert app.synth("வணக்கம்") == b"sarvam audio"


def test_dhvaani_speaks_without_a_key(voice, monkeypatch):
    monkeypatch.delenv("SARVAM_API_KEY")
    assert app.synth("வணக்கம்") == b"dhvaani audio" and voice == []


def test_standard_reading_uses_sarvam_through_the_streaming_threads(voice):
    assert read_aloud("வணக்கம். நல்லா இருக்கீங்களா?", "standard") == [b"sarvam audio"] * 2


@pytest.mark.parametrize("mode", [None, "private", "Standard", ""])
def test_private_reading_is_ours_and_leaves_nothing_behind(voice, mode, caplog):
    assert read_aloud("என் ரகசியம்.", mode) == [b"dhvaani audio"]
    assert voice == [] and not app.heard and not list(app.CACHE.glob("*")) and "ரகசியம்" not in caplog.text


def test_private_does_not_reuse_what_sarvam_spoke(voice):
    read_aloud("வணக்கம்.", "standard")
    assert read_aloud("வணக்கம்.", "private") == [b"dhvaani audio"]


def test_the_network_call_refuses_when_the_mode_is_lost(voice):
    refused = []

    def lost():
        try:
            app.synth_sarvam("வணக்கம்")
        except privacy.OutsideCallRefused:
            refused.append(True)

    thread = threading.Thread(target=lost)
    thread.start()
    thread.join()
    assert refused and voice == []


def test_words_read_aloud_are_never_written_to_the_phrase_folder(voice):
    read_aloud("வணக்கம்.", "standard")
    app.keep_phrase("சரியா?")
    assert len(list(app.CACHE.glob("*.wav"))) == 1


def test_failed_speech_is_logged_without_the_words(voice, monkeypatch, caplog):
    class Broken:
        def synthesize(self, sentence, *rest, **options):
            raise ValueError(f"cannot say {sentence}")

    monkeypatch.setattr(app, "model", Broken())
    assert read_aloud("ரகசியம்.", "private") == [] and "ரகசியம்" not in caplog.text


def test_private_health_names_our_own_voice(voice):
    assert TestClient(app.app).get("/health").json()["engine"] == "dhvaani"
    assert TestClient(app.app).get("/health", headers={"X-Diary-Mode": "standard"}).json()["engine"] == "sarvam"


def test_dhvaani_is_the_voice_even_with_a_sarvam_key(voice, monkeypatch):
    monkeypatch.delenv("TTS_ENGINE")
    assert app.synth("வணக்கம்") == b"dhvaani audio" and voice == []
    assert app.health()["engine"] == "dhvaani"


def test_sarvam_speaks_while_dhvaani_is_still_loading(voice, monkeypatch):
    monkeypatch.delenv("TTS_ENGINE")
    monkeypatch.setitem(app.state, "status", "loading")
    assert app.synth("வணக்கம்") == b"sarvam audio"
