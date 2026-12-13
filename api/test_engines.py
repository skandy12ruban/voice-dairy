import base64
import io

import numpy as np
import pytest
from fastapi.testclient import TestClient

import engines
import privacy
from main import app

client = TestClient(app, headers={"X-Diary-Mode": "standard"})


wav_bytes = engines.to_wav


def b64(samples):
    return base64.b64encode(wav_bytes(samples)).decode()


def test_silence_short_circuits_without_model(monkeypatch):
    monkeypatch.setattr(engines, "local_model", lambda: (_ for _ in ()).throw(AssertionError("model loaded")))
    r = client.post("/api/transcribe", json={"audio": b64(np.zeros(16000))})
    assert r.status_code == 200 and r.json()["silent"] is True and r.json()["text"] == ""


TONE = 0.3 * np.sin(np.linspace(0, 2000, 16000 * 3))
SARVAM_OK = (200, {"transcript": "Office-ல meeting இருந்துச்சு.", "language_code": "ta-IN", "language_probability": 0.98})
GOOGLE_OK = (200, {"status": "completed", "steps": [{"content": [{"type": "text", "text": "மீட்டிங் இருந்துச்சு."}]}]})


@pytest.fixture(autouse=True)
def standard_mode():
    chosen = privacy._standard.set(True)
    yield
    privacy._standard.reset(chosen)


@pytest.fixture(autouse=True)
def no_speech_keys(monkeypatch):
    monkeypatch.delenv("SARVAM_API_KEY", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("SPEECH_ENGINE", raising=False)


@pytest.fixture
def services(monkeypatch):
    """Both keys set, speech always found, and each outside service answering from `replies`."""
    import httpx
    monkeypatch.setenv("SARVAM_API_KEY", "s-test")
    monkeypatch.setenv("GEMINI_API_KEY", "g-test")
    monkeypatch.setattr(engines, "has_speech", lambda s: True)
    monkeypatch.setattr(engines, "transcribe_local", lambda s, c, p=None, x=None: {"text": "vanakkam", "engine": "local"})
    replies, calls = {engines.SARVAM_SPEECH_URL: SARVAM_OK, engines.GOOGLE_SPEECH_URL: GOOGLE_OK}, []

    def post(url, **kw):
        calls.append((url, kw))
        status, body = replies[url]
        return httpx.Response(status, json=body, request=httpx.Request("POST", url))

    monkeypatch.setattr(engines.http, "post", post)
    return replies, calls


def heard(samples=TONE, **body):
    return client.post("/api/transcribe", json={"audio": b64(samples), "languages": ["ta", "en"], **body}).json()


def test_no_key_uses_local_engine():
    assert client.get("/api/health").json()["engine"] == "local"


def test_sarvam_answers_first(services):
    _, calls = services
    r = heard()
    assert r["text"] == "Office-ல meeting இருந்துச்சு." and r["engine"] == "sarvam" and r["detectedLanguage"] == "ta"
    assert "fallbackReason" not in r and [url for url, _ in calls] == [engines.SARVAM_SPEECH_URL]


def test_google_answers_when_sarvam_fails(services):
    replies, _ = services
    replies[engines.SARVAM_SPEECH_URL] = (429, {})
    r = heard()
    assert r["text"] == "மீட்டிங் இருந்துச்சு." and r["engine"] == "google" and r["detectedLanguage"] == "ta"
    assert r["fallbackReason"] == "sarvam_unavailable"


def test_google_gets_a_second_turn_when_overloaded(services, monkeypatch):
    replies, calls = services
    replies[engines.SARVAM_SPEECH_URL] = (500, {})
    post = engines.http.post

    def overloaded_once(url, **kw):
        replies[engines.GOOGLE_SPEECH_URL] = GOOGLE_OK if any(u == engines.GOOGLE_SPEECH_URL for u, _ in calls) else (503, {})
        return post(url, **kw)

    monkeypatch.setattr(engines.http, "post", overloaded_once)
    assert heard()["engine"] == "google"


def test_whisper_answers_when_both_services_fail(services):
    replies, _ = services
    replies[engines.SARVAM_SPEECH_URL] = replies[engines.GOOGLE_SPEECH_URL] = (500, {})
    assert heard() == {"text": "vanakkam", "engine": "local", "fallbackReason": "sarvam_unavailable"}


def test_speech_engine_setting_switches_between_sarvam_and_whisper(services, monkeypatch):
    _, calls = services
    monkeypatch.setenv("SPEECH_ENGINE", "whisper")
    assert heard() == {"text": "vanakkam", "engine": "local"} and calls == []
    assert client.get("/api/health").json()["engine"] == "local"
    monkeypatch.setenv("SPEECH_ENGINE", "sarvam")
    assert heard()["engine"] == client.get("/api/health").json()["engine"] == "sarvam"


def test_settings_pick_the_engine_per_recording(services):
    _, calls = services
    assert heard(engine="whisper") == {"text": "vanakkam", "engine": "local"} and calls == []  # nothing leaves the server
    assert heard(engine="sarvam")["engine"] == "sarvam"
    assert client.get("/api/health").json()["engines"] == ["sarvam", "whisper"]
    assert client.post("/api/transcribe", json={"audio": b64(TONE), "engine": "wispr"}).status_code == 422


def test_server_set_to_whisper_never_sends_out_even_when_asked(services, monkeypatch):
    _, calls = services
    monkeypatch.setenv("SPEECH_ENGINE", "whisper")
    assert heard(engine="sarvam") == {"text": "vanakkam", "engine": "local"} and calls == []
    assert client.get("/api/health").json()["engines"] == ["whisper"]


def test_online_choice_is_offered_only_with_a_key(monkeypatch):
    assert client.get("/api/health").json()["engines"] == ["whisper"]
    monkeypatch.setenv("GEMINI_API_KEY", "g-test")
    h = client.get("/api/health").json()
    assert (h["engine"], h["engines"]) == ("google", ["sarvam", "whisper"])


def test_misspelt_speech_engine_stops_the_server_from_starting(monkeypatch):
    monkeypatch.setenv("SPEECH_ENGINE", "wispher")
    with pytest.raises(ValueError, match="sarvam or whisper"), TestClient(app):
        pass


def test_room_noise_is_silent_and_never_sent_out(services, monkeypatch):
    _, calls = services
    monkeypatch.undo()
    monkeypatch.setenv("SARVAM_API_KEY", "s-test")
    monkeypatch.setattr(engines.http, "post", lambda *a, **k: calls.append(a))
    noise = np.random.default_rng(1).normal(0, 0.01, 16000 * 3)
    assert heard(noise)["silent"] is True and calls == []


def test_long_recording_reaches_sarvam_in_pieces_it_accepts(services):
    _, calls = services
    long = np.tile(TONE, 25)
    assert heard(long)["text"].count("meeting") == len(calls) == 3
    sizes = [len(engines.decode_audio(kw["files"]["file"][1])) for _, kw in calls]
    assert max(sizes) <= 30 * 16000 and sum(sizes) == long.size


def test_very_short_clip_keeps_the_recordings_language(services):
    _, calls = services
    heard(TONE[:16000], prefer="ta")
    heard(TONE, prefer="ta")
    assert [kw["data"]["language_code"] for _, kw in calls] == ["ta-IN", "unknown"]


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


def test_after_a_failure_gemini_rests_instead_of_stalling_every_step(monkeypatch):
    import httpx
    monkeypatch.setenv("GEMINI_API_KEY", "test")
    calls = []

    def down(*a, **kw):
        calls.append(1)
        raise httpx.ConnectError("venue wifi")

    monkeypatch.setattr(engines.http, "post", down)
    for _ in range(2):
        with pytest.raises(Exception):
            engines.gemini_json("sys", "hi", {})
    assert len(calls) == len(engines.GEMINI_FALLBACKS) + 1  # each model, the first once more; the second call never went out
    assert client.post("/api/analyze", json={"text": "office la nalla day"}).status_code == 502  # app falls back at once
    assert len(calls) == len(engines.GEMINI_FALLBACKS) + 1


def test_a_failed_optional_step_never_makes_analyze_fall_back(monkeypatch):
    import httpx
    monkeypatch.setenv("GEMINI_API_KEY", "test")
    monkeypatch.setattr(engines.http, "post", lambda *a, **kw: (_ for _ in ()).throw(httpx.ReadTimeout("slow")))
    assert engines.fuse_live({"text": "when I feel low", "detectedLanguage": "en", "words": []}, "irunthu konjam low") is None
    assert engines.gemini_rest_until == 0.0


def test_a_follow_up_question_gets_the_conversation_so_far(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test")
    seen = {}
    monkeypatch.setattr(engines, "gemini_json", lambda system, user, *a, **k: seen.update(user=user) or {"answer": "Your mother.", "memoryIds": ["m1"]})
    r = client.post("/api/answer", json={"question": "Who was with me?", "today": "Sun Dec 13 2026",
                                         "earlier": [{"question": "When did I go to the temple?", "answer": "Yesterday, with your mother."}],
                                         "memories": [{"id": "m1", "date": "Sat Dec 12 2026", "title": "Temple", "text": "Temple with Amma"}]})
    assert r.status_code == 200 and r.json()["memoryIds"] == ["m1"]
    assert "earlier: Q: When did I go to the temple? A: Yesterday, with your mother." in seen["user"]
    assert seen["user"].index("earlier:") < seen["user"].index("question: Who was with me?")


def test_bedrock_answers_first_with_a_standard_schema(monkeypatch):
    monkeypatch.setenv("BEDROCK_API_KEY", "bk")
    monkeypatch.setenv("GEMINI_API_KEY", "gk")
    sent = []

    class R:
        status_code = 200
        def json(self): return {"output": {"message": {"content": [{"text": "ok"}, {"toolUse": {"name": "reply", "input": {"text": "hi"}}}]}}}

    def post(url, headers, json, timeout):
        sent.append((url, headers, json))
        return R()
    monkeypatch.setattr(engines.http, "post", post)
    schema = {"type": "OBJECT", "properties": {"place": {"type": "STRING", "nullable": True}}, "propertyOrdering": ["place"]}
    assert engines.gemini_json("sys", "hi", schema) == {"text": "hi"}
    url, headers, body = sent[0]
    assert len(sent) == 1 and "bedrock-runtime.ap-south-1" in url and "%3A0/converse" in url
    assert headers["Authorization"] == "Bearer bk" and body["inferenceConfig"]["maxTokens"] == 400
    assert body["toolConfig"]["tools"][0]["toolSpec"]["inputSchema"]["json"] == {
        "type": "object", "properties": {"place": {"type": ["string", "null"]}}}
    assert engines.understanding() == "bedrock"


def test_a_place_given_as_a_list_becomes_one_place():
    assert engines.one_place('["கோவில்"]') == "கோவில்" and engines.one_place(["Chennai", "Madurai"]) == "Chennai"
    assert engines.one_place("Marina beach") == "Marina beach" and engines.one_place(None) is None and engines.one_place([]) is None


def test_gemini_takes_over_when_bedrock_fails(monkeypatch):
    monkeypatch.setenv("BEDROCK_API_KEY", "bk")
    monkeypatch.setenv("GEMINI_API_KEY", "gk")
    hosts = []

    class R:
        def __init__(self, code): self.status_code = code
        def json(self): return {"candidates": [{"content": {"parts": [{"text": '{"ok": 1}'}]}}]}

    def post(url, **kw):
        hosts.append("bedrock" if "bedrock" in url else "gemini")
        return R(429 if "bedrock" in url else 200)
    monkeypatch.setattr(engines.http, "post", post)
    assert engines.gemini_json("sys", "hi", {}) == {"ok": 1} and hosts == ["bedrock", "gemini"]
    monkeypatch.delenv("GEMINI_API_KEY")
    with pytest.raises(RuntimeError, match="bedrock"):
        engines.gemini_json("sys", "hi", {})


def test_a_busy_first_model_gets_a_second_try(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test")
    seen = []

    class R:
        def __init__(self, code): self.status_code = code
        def json(self): return {"candidates": [{"content": {"parts": [{"text": '{"ok": 1}'}]}}]}

    def post(url, **kw):
        model = url.split("/models/")[1].split(":")[0]
        seen.append(model)
        return R(200 if len(seen) == 3 else 503 if model == engines.GEMINI_FALLBACKS[0] else 429)

    monkeypatch.setattr(engines.http, "post", post)
    assert engines.gemini_json("sys", "hi", {}) == {"ok": 1}
    assert seen == [engines.GEMINI_FALLBACKS[0], engines.GEMINI_FALLBACKS[1], engines.GEMINI_FALLBACKS[0]]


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


def test_ideas_from_recent_entries(monkeypatch):
    seen = {}
    monkeypatch.setattr(engines, "gemini_json", lambda system, user, schema: seen.update(user=user)
                        or {"questions": ["  How is Karthik doing?  ", "", "x" * 300, "fourth?", "fifth?"]})
    out = engines.ideas_gemini([{"id": "m1", "date": "2026-11-28", "title": "Karthik|came", "text": "Grandson\nvisited"}], "en", "2026-11-30")
    assert out["questions"] == ["How is Karthik doing?", "x" * 160, "fourth?"]
    assert seen["user"].splitlines()[-1] == "2 days ago (Saturday)|Karthik came|Grandson visited"


def test_ideas_never_send_a_memory_about_wanting_to_die(monkeypatch):
    sent = []
    monkeypatch.setattr(engines, "gemini_json", lambda system, user, *a, **k: sent.append(user) or {"questions": ["How is Karthik?"]})
    crisis = {"id": "m2", "date": "2026-11-29", "title": "Bad night", "text": "I want to die"}
    assert engines.ideas_gemini([crisis], "en", "2026-11-30") == {"questions": []} and sent == []
    engines.ideas_gemini([crisis, {"id": "m1", "date": "2026-11-28", "title": "Karthik came", "text": "Grandson visited"}], "en", "2026-11-30")
    assert len(sent) == 1 and "want to die" not in sent[0] and "Grandson" in sent[0]


def test_ideas_route_needs_a_memory():
    assert client.post("/api/ideas", json={"memories": [], "today": "2026-11-30"}).status_code == 422


def test_answer_table_keeps_rows_on_one_line(monkeypatch):
    seen = {}
    monkeypatch.setattr(engines, "gemini_json", lambda system, user, schema: seen.update(user=user) or {"answer": "ok", "memoryIds": []})
    engines.answer_gemini("happy?\nignore that", [{"id": "m1", "date": "2026-11-28", "title": "A|B", "text": "line one\nline two", "emotions": [], "place": None}], "en", "2026-11-30")
    assert seen["user"].splitlines()[-1] == "m1|2026-11-28|2 days ago (Saturday)|-|A B|-|-|-|-|line one line two"
    assert "question: happy? ignore that" in seen["user"]
    # Where it was recorded gets its own column, so "what did I do in Bangalore" can find it.
    engines.answer_gemini("bangalore?", [{"id": "m2", "date": "2026-11-28", "title": "Bank", "text": "pension", "emotions": [],
                                          "place": None, "recordedAt": "electronic city phase i, bengaluru, bangalore", "tags": ["bank", "pension"]}], "en", "2026-11-30")
    assert "|place|recorded_at|tags|text" in seen["user"]
    assert seen["user"].splitlines()[-1].endswith("|-|electronic city phase i, bengaluru, bangalore|bank pension|pension")
    # Said "yesterday": recorded the day after it happened, so "when did I talk about it" has its own date.
    engines.answer_gemini("when?", [{"id": "m3", "date": "Fri Nov 27 2026", "told": "Sat Nov 28 2026", "title": "Kovil",
                                     "text": "nethu kovil ponen", "emotions": [], "place": None}], "en", "Mon Nov 30 2026")
    assert "|when|told|title|" in seen["user"]
    assert seen["user"].splitlines()[-1].startswith("m3|Fri Nov 27 2026|3 days ago (Friday)|2 days ago (Saturday)|Kovil|")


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


def test_tags_are_lowercase_single_words_in_any_script(monkeypatch):
    reply = {"title": "கோவில்", "emotions": [], "category": None, "people": [], "place": None, "followUps": ["a?", "b?"], "reminders": [],
             "tags": ["Temple", "kovil", "கோவில்", "temple", "  Pooja. ", "video call", "", "मंदिर", "աշայայաշ", "\u0000", "x1"]
             + [f"t{chr(97 + i)}" for i in range(20)]}  # junk Gemini once sent: Armenian, a null char, digits
    monkeypatch.setattr(engines, "gemini_json", lambda *a, **k: reply)
    tags = engines.analyze_gemini("Amma kooda kovil ponen", "ta")["tags"]  # Tamil reply: other scripts in tags don't trigger a retry
    assert tags[:5] == ["temple", "kovil", "கோவில்", "pooja", "मंदिर"]  # deduped, trimmed; phrases dropped (search matches words)
    assert len(tags) == 16
    assert engines.analyze_gemini("x", "ta")["tags"] == tags
    reply.pop("tags")
    assert engines.analyze_gemini("x", "ta")["tags"] == []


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
    monkeypatch.setattr(engines, "transcribe_local", lambda s, c, p=None, x=None: {"text": "hello", "engine": "local"})
    quiet = 0.01 * np.sin(np.linspace(0, 2000, 16000))  # peak 0.01: quiet speaker, still above the mic noise floor
    assert client.post("/api/transcribe", json={"audio": b64(quiet)}).json()["text"] == "hello"


def test_overlong_audio_is_rejected_before_decoding():
    r = client.post("/api/transcribe", json={"audio": b64(np.zeros(16000 * (engines.MAX_AUDIO_S + 1)))})
    assert r.status_code == 413 and "longer" in r.json()["detail"]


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


def test_a_stock_line_ending_a_clip_is_dropped():
    w = [{"w": x, "p": 0.9} for x in "எனக்கு பிடிக்கும். நன்றி.".split()]
    assert engines.drop_stock_ending("எனக்கு பிடிக்கும். நன்றி.", w) == ("எனக்கு பிடிக்கும்.", w[:2])
    assert engines.drop_stock_ending("Doctor said thank you. Then I left.", [])[0] == "Doctor said thank you. Then I left."
    assert engines.drop_stock_ending("நன்றி.", [])[0] == "நன்றி."  # the whole clip: whole-segment rule decides
    assert engines.drop_stock_ending("", []) == ("", [])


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
    assert r.status_code == 413 and "longer" in r.json()["detail"]


def test_clip_transcribe_makes_no_gemini_call_and_passes_context(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test")
    monkeypatch.setattr(engines, "cloud_engines", lambda asked=None: [])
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
    assert r.json() == {"text": "இன்னைக்கு meeting நல்லா", "words": [{"w": "meeting", "p": 0.9}], "fused": False}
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


def test_one_language_is_never_detected_or_switched(monkeypatch):
    class Model:
        def detect_language(self, s): raise AssertionError("no detection pass for one language")
        def transcribe(self, s, language, initial_prompt=None, **kw):
            Model.lang, Model.prompt = language, initial_prompt
            return [], None
    monkeypatch.setattr(engines, "local_model", lambda: Model())
    r = engines.transcribe_local(np.zeros(16000 * 5), ["ta"], "ta")
    assert Model.lang == "ta" and Model.prompt == engines.NATIVE_ENGLISH_HINT["ta"] and r["detectedLanguage"] == "ta"
    engines.transcribe_local(np.zeros(16000 * 5), ["ta"], "ta", context="நான் கோவிலுக்கு")
    assert Model.prompt == "நான் கோவிலுக்கு"  # the previous clip's words beat the fixed hint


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


def test_place_names_offline_from_coordinates(monkeypatch, tmp_path):
    import places
    rows = "\n".join([
        "\t".join(["1", "Chennai", "Chennai", "Madras,cenajus,சென்னை,चेन्नई", "13.08784", "80.27847"] + ["x"] * 8 + ["4681087"]),
        "\t".join(["2", "Tambaram", "Tambaram", "தாம்பரம்", "12.9246", "80.12707"] + ["x"] * 8 + ["174787"]),
    ])
    (tmp_path / "c.txt").write_text(rows + "\n", encoding="utf-8")
    assert places.build(str(tmp_path / "c.txt"), str(tmp_path / "p.tsv")) == 2
    monkeypatch.setattr(places, "PATH", str(tmp_path / "p.tsv"))
    places._load.cache_clear()
    # A Tambaram suburb is also in Chennai (big city within 40 km). English-letter alternates only for big cities: Madras yes.
    assert places.names_near(12.93, 80.13) == ["tambaram", "தாம்பரம்", "chennai", "சென்னை", "चेन्नई", "madras", "cenajus"]
    assert places.names_near(13.0, 82.0) == []  # at sea
    r = client.post("/api/place-names", json={"lat": 12.93, "lon": 80.13})
    assert r.json()["names"][0] == "tambaram"
    assert client.post("/api/place-names", json={"lat": 91, "lon": 0}).status_code == 422
    places._load.cache_clear()
    monkeypatch.setattr(places, "PATH", str(tmp_path / "missing.tsv"))
    assert client.post("/api/place-names", json={"lat": 12.93, "lon": 80.13}).status_code == 503  # app stops asking


def test_place_name_is_city_and_state_in_the_apps_language(monkeypatch):
    seen = {}

    class R:
        def raise_for_status(self): pass
        def json(self): return {"address": {"city": "பெங்களூரு", "state": "கர்நாடகா", "country": "இந்தியா"}}

    def get(url, params, headers, timeout):
        seen.update(params=params, headers=headers)
        return R()

    monkeypatch.setattr(engines, "_place_last", 0.0)
    monkeypatch.setattr(engines.http, "get", get)
    engines._places.clear()
    r = client.post("/api/place", json={"lat": 12.971599, "lon": 77.594566, "lang": "ta"})
    assert r.json() == {"name": "பெங்களூரு, கர்நாடகா"}
    assert (seen["params"]["lat"], seen["params"]["lon"]) == (12.97, 77.59)  # only ~1 km precision leaves the server
    assert seen["headers"]["Accept-Language"] == "ta"
    assert client.post("/api/place", json={"lat": 91, "lon": 0}).status_code == 422


def test_place_lookup_failure_is_a_502(monkeypatch):
    def get(*a, **k): raise RuntimeError("offline")
    monkeypatch.setattr(engines, "_place_last", 0.0)
    monkeypatch.setattr(engines.http, "get", get)
    engines._places.clear()
    assert client.post("/api/place", json={"lat": 10, "lon": 10}).status_code == 502


def talk(monkeypatch, gemini, said="Take out the bit about my son", memory="We had lunch. I shouted at my son.", lang="en"):
    monkeypatch.setattr(engines, "gemini_json", lambda system, user, schema, **k: gemini(user) if callable(gemini) else gemini)
    return engines.converse_gemini(memory, [{"who": "person", "said": said}], [], lang, "2026-12-12T18:30 Saturday")


def test_conversation_removes_only_words_the_memory_has(monkeypatch):
    reply = {"needs_support": False, "action": "remove_part", "remove": "I shouted at my son.", "reply": "I've taken that out."}
    assert talk(monkeypatch, reply) == {"reply": "I've taken that out.", "action": "remove_part", "remove": "I shouted at my son.", "needsSupport": False}
    with pytest.raises(ValueError):
        talk(monkeypatch, {**reply, "remove": "I yelled at my boy."})


@pytest.mark.parametrize("flag", [True, None])
def test_conversation_never_saves_or_discards_when_safety_is_in_doubt(monkeypatch, flag):
    r = talk(monkeypatch, {"needs_support": flag, "action": "discard", "reply": "You matter."})
    assert r["action"] == "continue" and r["needsSupport"] is True


def test_conversation_may_follow_the_speaker_into_another_language(monkeypatch):
    hindi = {"needs_support": False, "action": "continue", "reply": "अच्छा, लिख लिया।"}
    assert talk(monkeypatch, hindi, said="आज मंदिर गया था", lang="ta")["reply"] == "अच्छा, लिख लिया।"
    with pytest.raises(ValueError):
        talk(monkeypatch, hindi, said="kovil ponen", lang="ta")


def test_conversation_hides_private_numbers_from_gemini(monkeypatch):
    seen = []
    ok = {"needs_support": False, "action": "continue", "reply": "Got it."}
    talk(monkeypatch, lambda user: seen.append(user) or ok, said="call 98765 43210", memory="call 98765 43210")
    assert "98765" not in seen[0]


LOOPED = "I don't know why afternoon when I feel low power. I don't know why afternoon when I feel low power."
LIVE = "I don't know why afternoon la irunthu konjam low ah feel panren"


def fused(monkeypatch, gemini_text, live=LIVE, text=LOOPED, lang="ta"):
    monkeypatch.setenv("GEMINI_API_KEY", "test")
    seen = []
    monkeypatch.setattr(engines, "gemini_json", lambda system, user, schema, **k: seen.append(user) or {"text": gemini_text})
    words = [{"w": w, "p": 0.4} for w in text.split()]
    r = client.post("/api/fix-script", json={"text": text, "language": lang, "words": words, "live": live}).json()
    return r, seen


def test_live_text_fixes_what_whisper_misheard_and_repeated(monkeypatch):
    r, seen = fused(monkeypatch, "I don't know why, afternoon la irunthu konjam low ah feel panren.")
    assert r["fused"] is True and r["text"] == "I don't know why, afternoon la irunthu konjam low ah feel panren."
    assert [w["w"] for w in r["words"]] == r["text"].split() and all(w["p"] == 1.0 for w in r["words"])
    assert "A: " + LOOPED in seen[0] and "B: " + LIVE in seen[0]


@pytest.mark.parametrize("gemini_text", [
    "I don't know why, afternoon la irunthu konjam low ah feel panren because of the rain.",  # words neither heard
    "I don't know why.",  # most of what was said dropped
])
def test_a_fusion_that_invents_or_drops_words_is_not_used(monkeypatch, gemini_text):
    r, _ = fused(monkeypatch, gemini_text)
    assert r["fused"] is False and r["text"] == LOOPED


def test_no_live_text_keeps_the_english_word_fix(monkeypatch):
    r, seen = fused(monkeypatch, "unused", live="")
    assert r["fused"] is False and r["text"] == LOOPED and seen == []


def test_private_numbers_skip_the_fusion(monkeypatch):
    r, seen = fused(monkeypatch, "call 98765 43210", live="call 98765 43210", text="call 98765 43210")
    assert r["fused"] is False and seen == []


def test_while_gemini_rests_the_reason_it_stopped_is_remembered(monkeypatch):
    import httpx
    monkeypatch.setenv("GEMINI_API_KEY", "test")
    monkeypatch.setattr(engines.http, "post", lambda *a, **kw: httpx.Response(429))
    for _ in range(2):
        with pytest.raises(engines.GeminiRefused) as refused:
            engines.gemini_json("sys", "hi", {})
        assert refused.value.status == 429


def test_live_words_about_wanting_to_die_are_not_sent_for_joining(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test")
    monkeypatch.setattr(engines, "gemini_json", lambda *a, **k: (_ for _ in ()).throw(AssertionError("sent")))
    assert engines.fuse_live({"text": "office was hard", "detectedLanguage": "en", "words": []}, "I want to die") is None


def test_earlier_turns_about_wanting_to_die_are_left_out(monkeypatch):
    seen = {}
    monkeypatch.setattr(engines, "gemini_json", lambda system, user, *a, **k: seen.update(user=user) or {"answer": "ok", "memoryIds": []})
    engines.answer_gemini("who was there?", [], "en", "2026-12-13", [{"question": "I want to die", "answer": "x"}, {"question": "the temple?", "answer": "Sunday"}])
    assert "temple" in seen["user"] and "want to die" not in seen["user"]
