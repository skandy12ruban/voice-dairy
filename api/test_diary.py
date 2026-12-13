import json
import os
import threading
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

import db
import diary
from main import app

client = TestClient(app)


def mysql_is_running():
    try:
        with db.transaction():
            return True
    except Exception:
        return False


needs_mysql = pytest.mark.skipif(not mysql_is_running(), reason="MySQL is not running: docker compose up -d --wait mysql")


class Phone:
    def __init__(self, mode="standard"):
        self.headers = {"X-Diary-Mode": mode}

    def call(self, method, path, **request):
        return client.request(method, path, headers={**self.headers, **request.pop("headers", {})}, **request)

    def open_diary(self):
        self.headers["Authorization"] = f"Bearer {self.call('POST', '/api/diary').json()['secret']}"
        return self

    def put(self, memory, base=None):
        return self.call("PUT", f"/api/memories/{memory['id']}", json={"memory": memory, "baseVersion": base})

    def upload(self, file_id, data=b"photo", memory_id="m1", content_type="image/jpeg"):
        return self.call("PUT", f"/api/files/{file_id}?memoryId={memory_id}", content=data, headers={"Content-Type": content_type})

    def memories(self):
        return self.call("GET", "/api/memories").json()["memories"]

    def file_ids(self):
        return self.call("GET", "/api/files").json()["ids"]


@pytest.fixture
def new_phone():
    phones = []

    def start():
        phones.append(Phone().open_diary())
        return phones[-1]

    yield start
    for phone in phones:
        phone.call("DELETE", "/api/diary")


@pytest.fixture
def phone(new_phone):
    return new_phone()


def days_ahead(days):
    return (datetime.now(timezone.utc) + timedelta(days=days)).isoformat()


def a_memory(**changes):
    return {
        "id": "m1", "createdAt": "2026-12-01T10:00:00.000Z", "memoryDate": "2026-12-01T10:00:00.000Z", "language": "ta",
        "originalTranscript": "இன்னைக்கு பேரன் வந்தான் 🙂", "transcriptStatus": "confirmed", "engine": "sarvam",
        "followUps": [{"question": "Who came?", "answer": "பேரன்", "audioId": "answer-1"}],
        "ai": {"mode": "local", "title": "A Family Moment", "summary": "", "emotions": ["happy"], "category": "family", "people": ["பேரன்"], "place": None},
        "audioId": "recording-1", "durationSec": 12.5, "location": {"lat": 13.05, "lon": 80.28}, "photos": ["photo-1"], "favourite": False, **changes,
    }


def still_on_disk(data):
    return any(p.stat().st_size == len(data) and p.read_bytes() == data for p in diary.FILES.iterdir())


@needs_mysql
def test_a_memory_comes_back_exactly_as_it_was_sent(phone):
    version = phone.put(a_memory()).json()["version"]
    assert phone.memories() == [{"memory": a_memory(), "version": version}]


@needs_mysql
def test_a_half_emoji_left_by_shortening_a_title_does_not_block_the_diary(phone):
    broken = '{"memory": %s, "baseVersion": null}' % json.dumps(a_memory(originalTranscript="கடல் 🙂\ud83d!"))
    assert phone.call("PUT", "/api/memories/m1", content=broken, headers={"Content-Type": "application/json"}).status_code == 200
    assert phone.memories()[0]["memory"]["originalTranscript"] == "கடல் 🙂\ufffd!"


@needs_mysql
def test_one_phone_cannot_reach_another_phones_diary(new_phone):
    owner, stranger = new_phone(), new_phone()
    owner.put(a_memory())
    owner.upload("photo-1", b"owner's photo")

    assert stranger.memories() == [] and stranger.file_ids() == []
    assert stranger.call("GET", "/api/files/photo-1").status_code == 404
    assert stranger.upload("photo-1", b"stranger's photo").status_code == 404
    stranger.call("DELETE", "/api/memories/m1")
    stranger.call("DELETE", "/api/files/photo-1")
    stranger.put(a_memory(originalTranscript="another diary"))
    stranger.upload("photo-1", b"stranger's photo")
    stranger.call("DELETE", "/api/diary")

    assert [stored["memory"] for stored in owner.memories()] == [a_memory()]
    assert owner.call("GET", "/api/files/photo-1").content == b"owner's photo"


@needs_mysql
@pytest.mark.parametrize("authorization", [None, "", "Bearer ", "Bearer wrong", "Basic wrong"])
def test_an_unknown_diary_is_refused(authorization):
    phone = Phone()
    if authorization is not None:
        phone.headers["Authorization"] = authorization
    for method, path in [("GET", "/api/memories"), ("GET", "/api/files"), ("GET", "/api/files/photo-1"), ("DELETE", "/api/memories/m1"), ("DELETE", "/api/files/photo-1")]:
        assert phone.call(method, path).status_code == 401
    assert phone.put(a_memory()).status_code == 401 and phone.upload("photo-1").status_code == 401


@needs_mysql
@pytest.mark.parametrize("mode", ["private", "", "Standard"])
def test_private_mode_refuses_everything_except_removing_the_diary(phone, mode):
    phone.put(a_memory())
    phone.headers["X-Diary-Mode"] = mode
    for method, path in [("POST", "/api/diary"), ("GET", "/api/memories"), ("GET", "/api/files"), ("GET", "/api/files/photo-1"), ("DELETE", "/api/memories/m1"), ("DELETE", "/api/files/photo-1")]:
        assert phone.call(method, path).status_code == 403
    assert phone.put(a_memory()).status_code == 403 and phone.upload("photo-1").status_code == 403

    assert phone.call("DELETE", "/api/diary").status_code == 204
    assert phone.call("DELETE", "/api/diary").status_code == 204
    phone.headers["X-Diary-Mode"] = "standard"
    assert phone.call("GET", "/api/memories").status_code == 401


@needs_mysql
def test_a_change_made_to_an_old_version_returns_the_current_memory(phone):
    first = phone.put(a_memory()).json()["version"]
    second = phone.put(a_memory(favourite=True), first).json()["version"]
    current = {"memory": a_memory(favourite=True), "version": second}
    for base in (first, None):
        refused = phone.put(a_memory(editedTranscript="stale"), base)
        assert refused.status_code == 409 and refused.json() == current
    assert phone.memories() == [current]


@needs_mysql
def test_repeating_a_write_or_removal_changes_nothing_more(phone):
    first = phone.put(a_memory()).json()
    assert phone.put(a_memory()).json() == first
    second = phone.put(a_memory(favourite=True), first["version"]).json()
    assert phone.put(a_memory(favourite=True), first["version"]).json() == second
    for _ in range(2):
        assert phone.upload("photo-1", b"same photo").status_code == 204
    assert phone.file_ids() == ["photo-1"]
    for path in ("/api/files/photo-1", "/api/memories/m1"):
        assert [phone.call("DELETE", path).status_code for _ in range(2)] == [204, 204]
    assert phone.memories() == [] and phone.file_ids() == []


@needs_mysql
def test_only_one_of_many_changes_at_the_same_moment_wins(phone):
    base = phone.put(a_memory()).json()["version"]
    ready, answers = threading.Barrier(8), {}

    def change(n):
        ready.wait()
        answers[n] = phone.put(a_memory(editedTranscript=f"edit {n}"), base)

    threads = [threading.Thread(target=change, args=(n,)) for n in range(8)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    won = [n for n, answer in answers.items() if answer.status_code == 200]
    assert len(won) == 1 and sorted(a.status_code for a in answers.values()) == [200] + [409] * 7
    assert phone.memories() == [{"memory": a_memory(editedTranscript=f"edit {won[0]}"), "version": answers[won[0]].json()["version"]}]


@needs_mysql
def test_a_removed_memory_is_not_brought_back_by_a_late_change(phone):
    old = phone.put(a_memory()).json()["version"]
    phone.call("DELETE", "/api/memories/m1")
    late = phone.put(a_memory(favourite=True), old)
    assert late.status_code == 409 and late.json() is None
    assert phone.put(a_memory()).json()["version"] > old
    assert phone.put(a_memory(favourite=True), old).status_code == 409


@needs_mysql
@pytest.mark.parametrize("remove", ["/api/files/photo-1", "/api/memories/m1", "/api/diary"])
def test_removing_also_removes_the_bytes_from_the_server(phone, remove):
    photo = os.urandom(4321)
    phone.put(a_memory())
    phone.upload("photo-1", photo)
    assert still_on_disk(photo)
    assert phone.call("DELETE", remove).status_code == 204
    assert not still_on_disk(photo)
    if remove != "/api/diary":
        assert phone.call("GET", "/api/files/photo-1").status_code == 404 and phone.file_ids() == []


@needs_mysql
def test_a_photo_whose_removal_was_interrupted_is_unreadable_and_removed_later(phone, monkeypatch):
    photo = os.urandom(4322)
    phone.put(a_memory())
    phone.upload("photo-1", photo)
    with monkeypatch.context() as interrupted:
        interrupted.setattr(diary, "_remove_released_files", lambda: None)
        phone.call("DELETE", "/api/memories/m1")
    assert still_on_disk(photo) and phone.call("GET", "/api/files/photo-1").status_code == 404
    phone.call("DELETE", "/api/memories/m1")
    assert not still_on_disk(photo)


@needs_mysql
def test_a_file_needs_its_memory_and_enough_bytes(phone):
    assert phone.upload("photo-1").status_code == 404
    phone.put(a_memory())
    assert phone.upload("photo-1", b"").status_code == 422
    assert phone.upload("photo-1", bytes(diary.MAX_FILE_BYTES + 1)).status_code == 413
    assert phone.file_ids() == []


@needs_mysql
@pytest.mark.parametrize("sent, served", [
    ("image/jpeg", "image/jpeg"), ("audio/webm;codecs=opus", "audio/webm;codecs=opus"), ('audio/mp4; codecs="mp4a.40.2"', 'audio/mp4; codecs="mp4a.40.2"'),
    ("text/html", "application/octet-stream"), ("image/svg+xml", "application/octet-stream"), ("image/jpeg, text/html", "application/octet-stream"),
])
def test_a_stored_file_never_opens_as_a_page(phone, sent, served):
    phone.put(a_memory())
    phone.upload("photo-1", b"<script>alert(1)</script>", content_type=sent)
    answer = phone.call("GET", "/api/files/photo-1")
    assert answer.content == b"<script>alert(1)</script>" and answer.headers["content-type"] == served
    assert answer.headers["x-content-type-options"] == "nosniff" and answer.headers["content-disposition"] == "attachment"
    assert "sandbox" in answer.headers["content-security-policy"]


@needs_mysql
@pytest.mark.parametrize("changes", [
    {"status": "hidden"}, {"memoryDate": days_ahead(2)}, {"memoryDate": "someday"}, {"originalTranscript": 5}, {"favourite": "yes"},
    {"ai": {}}, {"photos": ["../secret"]}, {"audioId": "a/b"}, {"location": {"lat": 95, "lon": 0}}, {"followUps": [{"question": "private words"}]},
])
def test_a_memory_the_diary_must_not_keep_is_refused_without_repeating_it(phone, changes):
    refused = phone.put(a_memory(**changes))
    assert refused.status_code == 422
    assert set(refused.json()) == {"detail", "fields"} and "private words" not in refused.text
    assert phone.memories() == []


@needs_mysql
def test_a_memory_larger_than_a_person_could_write_is_refused(phone):
    assert phone.put(a_memory(originalTranscript="அ" * 400_000)).status_code == 413


@needs_mysql
@pytest.mark.parametrize("date", [days_ahead(0.9), (datetime.now(timezone.utc) + timedelta(hours=14)).strftime("%Y-%m-%d"), "1950-01-01"])
def test_today_anywhere_in_the_world_and_long_ago_are_accepted(phone, date):
    assert phone.put(a_memory(memoryDate=date)).status_code == 200


def test_without_mysql_the_diary_says_try_again_and_speech_still_answers(monkeypatch):
    monkeypatch.setattr(db, "_retry_at", 0.0)
    monkeypatch.setitem(db.CONNECTION, "host", "127.0.0.1")
    monkeypatch.setitem(db.CONNECTION, "port", 1)
    phone = Phone()
    phone.headers["Authorization"] = "Bearer any"
    for method, path in [("POST", "/api/diary"), ("GET", "/api/memories"), ("DELETE", "/api/diary")]:
        answer = phone.call(method, path)
        assert answer.status_code == 503 and int(answer.headers["retry-after"]) > 0
    assert client.get("/api/health").status_code == 200
