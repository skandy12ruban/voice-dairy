import json
import logging
import re
from copy import deepcopy
from datetime import date

import httpx
import pytest
from fastapi.testclient import TestClient

import db
import diary
import engines
import writer
import writer_prompt
import writer_words
from main import app
from test_diary import Phone, needs_mysql

NOW = "2026-12-13T10:30 Sunday"
MINE, SOMEONE_ELSES = 1, 2


class DiaryInMemory:
    def __init__(self):
        self.diaries, self.kept, self.last_version, self.deleted_files = {MINE: {}, SOMEONE_ELSES: {}}, {}, 0, []
        self.reading = MINE

    def current_diary(self):
        return self.reading

    def list_memories(self, diary_id):
        return deepcopy(list(self.diaries[diary_id].values()))

    def get_memory(self, diary_id, memory_id):
        return deepcopy(self.diaries[diary_id].get(memory_id))

    def put_memory(self, diary_id, memory, base_version):
        current = self.diaries[diary_id].get(memory["id"])
        if current and current.memory == memory:
            return deepcopy(current)
        if base_version != (current.version if current else None):
            raise diary.VersionConflict(current)
        self.last_version += 1
        self.diaries[diary_id][memory["id"]] = diary.StoredMemory(deepcopy(memory), self.last_version)
        return self.get_memory(diary_id, memory["id"])

    def delete_memory(self, diary_id, memory_id, base_version=None):
        current = self.diaries[diary_id].get(memory_id)
        if current and base_version not in (None, current.version):
            raise diary.VersionConflict(current)
        self.diaries[diary_id].pop(memory_id, None)

    def delete_file(self, diary_id, file_id):
        self.deleted_files.append(file_id)

    def keep_proposal(self, diary_id, memory_id, version, removal):
        proposal_id = f"p{len(self.kept) + 1}"
        self.kept[proposal_id] = (diary_id, memory_id, version, json.dumps(removal))
        return proposal_id

    def find_proposal(self, diary_id, proposal_id):
        owner, memory_id, version, removal = self.kept.get(proposal_id) or (None, None, None, "null")
        return (memory_id, version, json.loads(removal)) if owner == diary_id else None

    def drop_proposal(self, diary_id, proposal_id):
        if self.find_proposal(diary_id, proposal_id):
            self.kept[proposal_id] = None

    def take_over(self, patch):
        for name in ("list_memories", "get_memory", "put_memory", "delete_memory", "delete_file"):
            patch.setattr(diary, name, getattr(self, name))
        for name in ("keep_proposal", "find_proposal", "drop_proposal"):
            patch.setattr(writer, name, getattr(self, name))
        patch.setitem(app.dependency_overrides, diary.current_diary, self.current_diary)


def memory(id, day, text, title="A day", **more):
    ai = {"mode": "gemini", "title": title, "summary": "", "emotions": [], "category": None, "people": [], "place": None, **more.pop("ai", {})}
    return {"id": id, "createdAt": f"{day}T06:00:00.000Z", "memoryDate": f"{day}T06:00:00.000Z", "language": "en", "originalTranscript": text,
            "transcriptStatus": "confirmed", "engine": "sarvam", "followUps": [], "ai": ai, "favourite": False, **more}


class Gemini:
    def __init__(self):
        self.plans, self.seen, self.details, self.answer = [], [], None, None

    def __call__(self, system, user, schema, **_):
        if system == engines.ANALYZE_SYSTEM:
            if self.details is None:
                raise RuntimeError("details are down")
            return self.details
        if system == engines.ANSWER_SYSTEM:
            return self.answer
        assert system == writer.WRITER_SYSTEM
        self.seen.append(json.loads(user))
        plan = self.plans.pop(0)
        return {"needs_support": False, "reply": "All right.", **(plan(self.seen[-1]) if callable(plan) else plan)}


@pytest.fixture
def store(monkeypatch):
    store = DiaryInMemory()
    store.take_over(monkeypatch)
    return store


@pytest.fixture
def gemini(monkeypatch):
    fake = Gemini()
    monkeypatch.setattr(engines, "gemini_json", fake)
    monkeypatch.setenv("GEMINI_API_KEY", "test")
    return fake


@pytest.fixture
def client():
    return TestClient(app, headers={"X-Diary-Mode": "standard"})


@pytest.fixture
def ask(store, gemini, client):
    def ask(text, *plans, status=200, **more):
        gemini.plans = list(plans)
        r = client.post("/api/writer", json={"text": text, "history": [], "lang": "en", "now": NOW, "focusMemoryId": None, **more})
        assert r.status_code == status, r.text
        return r.json()
    return ask


def keep(store, *memories, diary_id=MINE):
    for m in memories:
        store.put_memory(diary_id, m, None)


def everything(store):
    return json.dumps([s.memory for s in store.list_memories(MINE)], ensure_ascii=False)


def step(do, **more):
    return {"steps": [{"do": do, **more}]}


TEMPLE = memory("temple", "2026-12-06", "அம்மா கூட கோவிலுக்கு போனேன். பிரசாதம் நல்லா இருந்துச்சு.", "கோவில் நாள்", photos=["photo-1", "photo-2"], language="ta")
WEDDING = memory("wedding", "2026-11-20", "Went to Kavitha's wedding. Kavitha wore a red saree. I shouted at my son Arun in the morning.", "Kavitha's wedding, upset with Arun",
                 ai={"people": ["Kavitha", "Arun"], "emotions": ["happy"]}, audioId="audio-w", durationSec=9)
DOCTOR = memory("doctor", "2026-11-10", "Doctor Ramesh said my sugar is normal.", "Doctor visit", ai={"people": ["Ramesh"]})


def test_finds_memories_and_changes_nothing(ask, store, gemini):
    keep(store, TEMPLE, WEDDING)
    before = everything(store)
    r = ask("show me the temple photos", {"show": ["m1"], "must_have": "photos", "reply": "Here they are."})
    assert r["memoryIds"] == ["temple"] and r["reply"] == "Here they are."
    assert not r["changed"] and not r["proposal"] and everything(store) == before and len(gemini.seen) == 1


def test_photos_that_do_not_exist_get_a_second_look(ask, store, gemini):
    keep(store, WEDDING)
    r = ask("show the wedding photos", {"show": ["m1"], "must_have": "photos", "reply": "Here they are."}, {"reply": "There are no photos with the wedding."})
    assert r["memoryIds"] == [] and "no photos" in r["reply"]
    assert "photos" in gemini.seen[1]["second_look"]["why_not"]


def test_a_new_memory_holds_their_own_words(ask, store, gemini):
    gemini.details = {"emotions": ["happy"], "category": "friends", "people": ["Priya", "Meena"], "place": "Madurai", "title": "Coffee with Priya", "followUps": [], "reminders": []}
    r = ask("Add this to my diary, yesterday I met Priya, we had coffee. My number is 98400 12345.",
            {**step("write", day="2026-12-12", leave_out=["Add this to my diary"]), "reply": "It's in your diary."})
    m = r["changed"][0]["memory"]
    assert r["added"] == m["id"] and r["memoryIds"] == [m["id"]]
    assert m["originalTranscript"] == "yesterday I met Priya, we had coffee. My number is 98400 12345."
    assert m["memoryDate"].startswith("2026-12-12") and m["createdAt"].startswith("2026-12-13")
    assert m["ai"]["people"] == ["Priya"] and m["ai"]["place"] is None and m["ai"]["title"] == "Coffee with Priya"
    assert store.get_memory(MINE, m["id"]).memory == m
    assert "98400" not in json.dumps(gemini.seen)


def test_a_telling_is_kept_when_details_fail_and_only_once(ask, store):
    told = "நேத்து பிரியாவ பாத்தேன், ரொம்ப சந்தோஷமா இருந்துச்சு"
    r = ask(told, {**step("write", day="2026-12-12"), "reply": "எழுதிட்டேன்."}, lang="ta")
    assert r["changed"][0]["memory"]["originalTranscript"] == told and r["changed"][0]["memory"]["language"] == "ta"
    again = ask(told, {**step("write", day="2026-12-12"), "reply": "எழுதிட்டேன்."}, lang="ta")
    assert again["added"] == r["added"] and len(store.list_memories(MINE)) == 1


def test_a_telling_can_span_turns(ask):
    r = ask("She gave me mangoes. Save it.", step("write", turns=[1, 2], leave_out=["Save it."]),
            history=[{"who": "person", "said": "Yesterday I met Priya."}, {"who": "writer", "said": "How nice. Anything else?"}])
    assert r["changed"][0]["memory"]["originalTranscript"] == "Yesterday I met Priya.\nShe gave me mangoes."


LONG_TELLING = "Write this down. I went to the temple with Amma, it was very crowded, and then we met Priya near the tank and she cried about her job."


def test_a_telling_is_never_cut_short(ask, gemini):
    cut = step("write", leave_out=["Write this down.", "it was very crowded, and then we met Priya near the tank and she cried about her job."])
    r = ask(LONG_TELLING, cut, cut)
    assert r["changed"][0]["memory"]["originalTranscript"] == LONG_TELLING and r["leftOut"] == []
    assert "she cried about her job" in gemini.seen[1]["second_look"]["why_not"]


def test_the_writer_can_do_better_on_a_second_look_and_shows_what_it_left_out(ask):
    r = ask(LONG_TELLING, step("write", leave_out=[LONG_TELLING[17:]]), step("write", leave_out=["Write this down."]))
    assert r["changed"][0]["memory"]["originalTranscript"] == LONG_TELLING[17:] and r["leftOut"] == ["Write this down."]


@pytest.mark.parametrize("told, old, right", [
    ("Went to Kavitha's wedding. Kavitha wore red.", "Kavitha", "Kavya"),
    ("கவிதாவோட வீட்டுக்கு போனேன். கவிதா சமைச்சா.", "கவிதா", "காவ்யா"),
])
def test_a_corrected_name_can_be_taken_out_of_the_original(ask, store, client, gemini, told, old, right):
    keep(store, memory("k", "2026-12-01", told, editedTranscript=told.replace(old, right), audioId="audio-k"))
    r = ask("take the old name out completely", {**step("remove_words", memory="m1", words=[old]), "reply": "Shall I take out the old name?"}, focusMemoryId="k")
    assert gemini.seen[0]["opened"][0]["first_told"] == told
    assert r["proposal"]["words"] == old and r["changed"] == [] and old in everything(store)
    done = client.post(f"/api/writer/proposals/{r['proposal']['id']}/confirm").json()
    m = done["changed"][0]["memory"]
    assert old not in everything(store) and m["originalTranscript"] == told.replace(old, right) and "editedTranscript" not in m
    assert done["proposal"]["kind"] == "recording" and done["proposal"]["fileIds"] == ["audio-k"]


def test_a_telling_is_never_dated_in_the_future(ask, gemini):
    plan = {**step("write", day="2026-12-14"), "reply": "Noted."}
    r = ask("Tomorrow I am going to Madurai", plan, plan)
    assert r["changed"][0]["memory"]["memoryDate"].startswith("2026-12-13") and "not come yet" in gemini.seen[1]["second_look"]["why_not"]


def test_a_memory_is_never_moved_to_the_future(ask, store):
    keep(store, DOCTOR)
    later = step("change_day", memory="m1", day="2027-01-01")
    r = ask("that was on January first", later, later)
    assert r["changed"] == [] and store.get_memory(MINE, "doctor").memory == DOCTOR
    r = ask("that was on the ninth", step("change_day", memory="m1", day="2026-11-09"))
    assert r["changed"][0]["memory"]["memoryDate"] == "2026-11-09T06:00:00.000Z"


def test_a_name_is_put_right_everywhere_shown_and_the_original_stays(ask, store):
    keep(store, WEDDING)
    r = ask("her name is Kavya, not Kavitha", step("correct", memory="m1", changes=[{"wrong": "Kavitha", "right": "Kavya"}]), focusMemoryId="wedding")
    m = r["changed"][0]["memory"]
    assert m["editedTranscript"] == WEDDING["originalTranscript"].replace("Kavitha", "Kavya")
    assert m["originalTranscript"] == WEDDING["originalTranscript"]
    assert m["ai"]["title"] == "Kavya's wedding, upset with Arun" and m["ai"]["people"] == ["Kavya", "Arun"]


def test_new_words_get_a_title_written_from_them(ask, store, gemini):
    keep(store, memory("t", "2026-12-01", "நேத்து கோவிலுக்கு போனேன்.", "கோவிலுக்கு போனேன்"))
    gemini.details = {"emotions": [], "category": None, "people": [], "place": "சினிமா", "title": "சினிமாவுக்கு போனேன்", "followUps": [], "reminders": []}
    r = ask("கோவில் இல்ல, சினிமா", step("correct", memory="m1", changes=[{"wrong": "கோவிலுக்கு", "right": "சினிமாவுக்கு"}]), focusMemoryId="t", lang="ta")
    assert r["changed"][0]["memory"]["ai"]["title"] == "சினிமாவுக்கு போனேன்"
    gemini.details = {"emotions": [], "category": None, "people": ["அம்மா"], "place": None, "title": "அம்மாவோட சினிமா", "followUps": [], "reminders": []}
    r = ask("அம்மாவும் வந்தாங்க", step("add_words", memory="m1"), focusMemoryId="t", lang="ta")
    assert r["changed"][0]["memory"]["ai"]["title"] == "அம்மாவோட சினிமா"


def test_a_tamil_name_keeps_its_endings_and_a_name_said_in_english_letters_is_known(ask, store):
    keep(store, memory("k", "2026-12-01", "கவிதாவோட வீட்டுக்கு போனேன். கவிதா சமைச்சா.", "கவிதா வீடு", ai={"people": ["கவிதா"]}))
    r = ask("her name is Kavya, not Kavitha", step("correct", memory="m1", changes=[{"wrong": "கவிதா", "right": "காவ்யா"}]), focusMemoryId="k")
    assert r["changed"][0]["memory"]["editedTranscript"] == "காவ்யாவோட வீட்டுக்கு போனேன். காவ்யா சமைச்சா."
    assert r["changed"][0]["memory"]["ai"]["people"] == ["காவ்யா"]


@pytest.mark.parametrize("change, why", [
    ({"wrong": "I shouted at my son Arun in the morning.", "right": ""}, "lose words"),
    ({"wrong": "wore a red saree", "right": "wore"}, "lose words"),
    ({"wrong": "wedding", "right": "funeral"}, "never said"),
    ({"wrong": "Lakshmi", "right": "Kavya"}, "is not in m1"),
])
def test_a_correction_never_loses_or_invents_words(ask, store, gemini, change, why):
    keep(store, WEDDING)
    plan = step("correct", memory="m1", changes=[change])
    r = ask("her name is Kavya", plan, plan, focusMemoryId="wedding")
    assert r["changed"] == [] and r["reply"] == writer_prompt.LINES["en"]["again"]
    assert store.get_memory(MINE, "wedding").memory == WEDDING and why in gemini.seen[1]["second_look"]["why_not"]


def test_a_word_in_several_memories_is_not_changed_on_a_guess(ask, store, gemini):
    keep(store, WEDDING, memory("walk", "2026-12-02", "Walked with Kavitha."))
    r = ask("her name is Kavya, not Kavitha", step("correct", memory="m1", changes=[{"wrong": "Kavitha", "right": "Kavya"}]),
            {"show": ["m1", "m2"], "reply": "Which one, the walk or the wedding?"})
    assert r["changed"] == [] and r["memoryIds"] == ["walk", "wedding"] and "m2 also say" in gemini.seen[1]["second_look"]["why_not"]


def test_hidden_numbers_are_kept_and_never_written_over(ask, store):
    keep(store, memory("phone", "2026-12-01", "98400 12345 is Kavitha's number. My PIN is 4821."))
    r = ask("that is Kavya's number", step("correct", memory="m1", changes=[{"wrong": "[number] is Kavitha's", "right": "[number] is Kavya's"}]), focusMemoryId="phone")
    assert r["changed"][0]["memory"]["editedTranscript"] == "98400 12345 is Kavya's number. My PIN is 4821."
    plan = step("correct", memory="m1", changes=[{"wrong": "[number]", "right": "[number]"}])
    assert ask("the number is 98400 99999", plan, plan, focusMemoryId="phone")["changed"] == []


def test_more_is_added_without_touching_what_was_told(ask, store):
    keep(store, DOCTOR)
    r = ask("add to that, he asked me to walk daily", step("add_words", memory="m1", leave_out=["add to that"]), focusMemoryId="doctor")
    m = r["changed"][0]["memory"]
    assert m["originalTranscript"] == DOCTOR["originalTranscript"] and m["followUps"][0]["answer"] == "he asked me to walk daily"


def test_words_go_only_after_confirm_and_from_everywhere(ask, store, client, gemini):
    corrected = {**WEDDING, "editedTranscript": WEDDING["originalTranscript"].replace("Kavitha", "Kavya"),
                 "followUps": [{"question": "How is Arun now?", "answer": "He is fine."}, {"question": "What did you eat?", "answer": "Arun made tea. Payasam was good."}]}
    corrected["ai"] = {**WEDDING["ai"], "summary": "I shouted at Arun.", "tags": ["arun", "wedding"]}
    keep(store, corrected)
    before = everything(store)
    r = ask("take out the part about my son", {**step("remove_words", memory="m1", words=["I shouted at my son Arun in the morning.", "Arun made tea."]),
                                                "reply": "Done, I removed it."}, focusMemoryId="wedding")
    p = r["proposal"]
    assert p["kind"] == "words" and p["words"] == "I shouted at my son Arun in the morning.\nArun made tea." and p["memoryId"] == "wedding"
    assert r["reply"] == writer_prompt.LINES["en"]["agree"] and r["changed"] == [] and everything(store) == before
    assert "Arun" not in json.dumps(store.kept)

    done = client.post(f"/api/writer/proposals/{p['id']}/confirm").json()
    m = done["changed"][0]["memory"]
    assert "arun" not in json.dumps(m).lower() and "son" not in m["originalTranscript"]
    assert m["originalTranscript"] == "Went to Kavitha's wedding. Kavitha wore a red saree."
    assert m["editedTranscript"] == "Went to Kavya's wedding. Kavya wore a red saree."
    assert [f["answer"] for f in m["followUps"]] == ["He is fine.", "Payasam was good."]

    assert done["proposal"]["kind"] == "recording" and done["proposal"]["fileIds"] == ["audio-w"] and "your voice" in done["reply"].lower()
    assert client.post(f"/api/writer/proposals/{p['id']}/confirm").status_code == 410
    assert store.deleted_files == []
    last = client.post(f"/api/writer/proposals/{done['proposal']['id']}/confirm").json()
    assert store.deleted_files == ["audio-w"] == last["removedFileIds"] and last["proposal"] is None
    assert "audioId" not in store.get_memory(MINE, "wedding").memory


def test_new_details_come_only_from_the_words_that_are_left(ask, store, client, gemini):
    keep(store, WEDDING)
    r = ask("take out my son", step("remove_words", memory="m1", words=["I shouted at my son Arun in the morning."]), focusMemoryId="wedding")
    gemini.details = {"emotions": ["happy"], "category": "festival", "people": ["Kavitha", "Arun"], "place": None, "title": "Kavitha's wedding", "followUps": [], "reminders": []}
    ai = client.post(f"/api/writer/proposals/{r['proposal']['id']}/confirm").json()["changed"][0]["memory"]["ai"]
    assert ai["title"] == "Kavitha's wedding" and ai["people"] == ["Kavitha"]


def test_a_name_goes_with_its_words_when_new_details_fail(gemini):
    memory = {"originalTranscript": "I renewed my deposit. My son shouted at me.", "followUps": [],
              "ai": {"mode": "gemini", "title": "Hurt by my son", "summary": "", "emotions": [], "category": "family",
                     "people": ["my son"], "place": "my son's house"}}
    writer.take_out_words(memory, [(22, 43)], [], "en")
    assert "son" not in json.dumps(memory)
    assert "my deposit" in memory["originalTranscript"]


def test_a_removal_is_refused_when_the_memory_changed(ask, store, client):
    keep(store, WEDDING)
    for plan in (step("remove_memory", memory="m1"), step("remove_words", memory="m1", words=["Kavitha wore a red saree."]), step("remove_recording", memory="m1")):
        p = ask("take it out", plan)["proposal"]
        current = store.get_memory(MINE, "wedding")
        store.put_memory(MINE, {**current.memory, "favourite": not current.memory["favourite"]}, current.version)
        before = everything(store)
        assert client.post(f"/api/writer/proposals/{p['id']}/confirm").status_code == 409
        assert everything(store) == before and store.deleted_files == []


def test_a_proposal_belongs_to_one_diary_and_can_be_dropped(ask, store, client):
    keep(store, WEDDING)
    p = ask("delete the wedding", {**step("remove_memory", memory="m1"), "reply": "Shall I take out the whole wedding?"})["proposal"]
    store.reading = SOMEONE_ELSES
    assert client.post(f"/api/writer/proposals/{p['id']}/confirm").status_code == 410
    assert client.delete(f"/api/writer/proposals/{p['id']}").status_code == 204
    store.reading = MINE
    assert client.delete(f"/api/writer/proposals/{p['id']}").status_code == 204
    assert client.post(f"/api/writer/proposals/{p['id']}/confirm").status_code == 410
    assert store.get_memory(MINE, "wedding")


def test_a_whole_memory_goes_with_its_files(ask, store, client):
    keep(store, TEMPLE, WEDDING)
    r = ask("delete the temple one", {**step("remove_memory", memory="m1"), "reply": "Shall I take out the whole temple memory?"})
    assert r["proposal"]["kind"] == "memory" and r["reply"].startswith("Shall I")
    done = client.post(f"/api/writer/proposals/{r['proposal']['id']}/confirm").json()
    assert done["removedMemoryIds"] == ["temple"] and done["removedFileIds"] == ["photo-1", "photo-2"]
    assert [s.memory["id"] for s in store.list_memories(MINE)] == ["wedding"]


def test_several_photos_go_with_one_yes(ask, store, client, gemini):
    keep(store, TEMPLE)
    r = ask("remove the photo", step("remove_photos", memory="m1"), {"show": ["m1"], "reply": "Which one, the first or the second?"})
    assert r["proposal"] is None and "2 photos" in gemini.seen[1]["second_look"]["why_not"]
    p = ask("both", step("remove_photos", memory="m1", photos=[2, 1]))["proposal"]
    assert p["fileIds"] == ["photo-2", "photo-1"]
    done = client.post(f"/api/writer/proposals/{p['id']}/confirm").json()
    assert done["changed"][0]["memory"]["photos"] == [] and done["proposal"] is None
    assert store.deleted_files == ["photo-2", "photo-1"] == done["removedFileIds"]


def test_the_writer_hears_how_its_question_was_answered(ask, store, gemini):
    keep(store, TEMPLE)
    ask("show me the roses", {"reply": "Here."}, history=[
        {"who": "person", "said": "remove the photo"}, {"who": "writer", "said": "Shall I take it out?", "answered": "no"}])
    assert [t.get("they_answered") for t in gemini.seen[0]["conversation"]] == [None, "no", None]


def test_photos_can_be_offered_before_the_memory_is_known(ask, store):
    keep(store, TEMPLE, WEDDING)
    r = ask("I want to add photos", {**step("open_photos"), "reply": "Which day are they for?"})
    assert r["offersPhotos"] and r["openPhotosFor"] is None and r["memoryIds"] == ["temple", "wedding"]


def test_a_photo_removal_cut_short_can_be_finished(ask, store, client, monkeypatch):
    keep(store, TEMPLE)
    p = ask("remove the first photo", step("remove_photos", memory="m1", photos=[1]))["proposal"]
    monkeypatch.setattr(diary, "delete_file", lambda *_: (_ for _ in ()).throw(writer.HTTPException(503)))
    assert client.post(f"/api/writer/proposals/{p['id']}/confirm").status_code == 503
    monkeypatch.setattr(diary, "delete_file", store.delete_file)
    assert client.post(f"/api/writer/proposals/{p['id']}/confirm").status_code == 200
    assert store.deleted_files == ["photo-1"] and store.get_memory(MINE, "temple").memory["photos"] == ["photo-2"]


def test_several_things_at_once(ask, store, gemini):
    keep(store, WEDDING)
    plan = {"steps": [
        {"do": "remove_words", "memory": "m1", "words": ["I shouted at my son Arun in the morning."]},
        {"do": "open_photos"}, {"do": "write", "leave_out": ["her name is Kavya not Kavitha, take out the bit about Arun, and", ", let me add a photo to it"]},
        {"do": "correct", "memory": "m1", "changes": [{"wrong": "Kavitha", "right": "Kavya"}]}], "reply": "Shall I take that part out?"}
    r = ask("her name is Kavya not Kavitha, take out the bit about Arun, and today I planted roses, let me add a photo to it", plan, plan, focusMemoryId="wedding")
    assert len(gemini.seen) == 2 and len(r["leftOut"]) == 2
    assert [c["memory"]["id"] for c in r["changed"]] == ["wedding", r["added"]] and r["openPhotosFor"] == r["added"]
    assert r["changed"][1]["memory"]["originalTranscript"] == "today I planted roses"
    assert r["proposal"]["version"] == r["changed"][0]["version"] and r["proposal"]["words"].startswith("I shouted")


def test_a_request_the_diary_cannot_follow_saves_nothing(ask, store):
    keep(store, WEDDING)
    before = everything(store)
    plan = {"steps": [{"do": "correct", "memory": "m1", "changes": [{"wrong": "Kavitha", "right": "Kavya"}]}, {"do": "remove_words", "memory": "m9", "words": ["x"]}]}
    assert ask("Kavya, not Kavitha", plan, plan, focusMemoryId="wedding")["changed"] == [] and everything(store) == before


def test_a_question_is_answered_from_the_full_memories(ask, store, gemini):
    keep(store, *(memory(f"walk-{n}", f"2026-10-{n:02}", "Walked. " + "It was a quiet morning by the lake. " * 60 + f"Saw {n} herons.") for n in range(1, 21)))
    gemini.answer = {"memoryIds": ["m20"], "answer": "You saw one heron."}
    r = ask("how many birds on the first", {"show": ["m20"], "question": "How many herons did I see on October 1?", "reply": "Let me see."})
    assert r["reply"] == "You saw one heron." and r["memoryIds"] == ["walk-1"]


def test_words_outside_the_opened_memories_are_opened_first(ask, store, gemini):
    keep(store, *(memory(f"walk-{n}", f"2026-10-{n:02}", "Walked by the lake. " * 100 + f"Saw {n} herons.") for n in range(1, 21)))
    plan = {**step("remove_words", memory="m20", words=["Saw 1 herons."]), "reply": "This part?"}
    assert ask("take out the birds from the first day", plan, plan)["proposal"]["words"] == "Saw 1 herons."
    assert "m20" not in [p["memory"] for p in gemini.seen[0]["opened"]] and "m20" in [p["memory"] for p in gemini.seen[1]["opened"]]


def test_the_whole_of_a_large_diary_is_listed(ask, store, gemini):
    keep(store, *(memory(f"day-{n}", str(date.fromordinal(739000 + n)), f"Ordinary day {n}. " * 30, f"Day {n}") for n in range(600)),
         memory("old-temple", "1999-01-01", "மதுரை கோவிலுக்கு போனேன்", "மதுரை கோவில்"))
    ask("madurai kovil", {"reply": "ok"})
    seen = gemini.seen[0]
    assert len(seen["diary"]) == 601 and len(json.dumps(seen, ensure_ascii=False)) < 120_000
    assert "மதுரை கோவிலுக்கு போனேன்" in [p["told"] for p in seen["opened"]]


def test_crisis_changes_nothing(ask, store, gemini):
    keep(store, WEDDING)
    r = ask("I can't go on, take everything out", {**step("remove_memory", memory="m1"), "needs_support": True, "reply": "Stay with me."})
    assert r["needsSupport"] and "14416" in r["reply"] and r["proposal"] is None and store.kept == {}
    r = ask("I want to die")
    assert r["needsSupport"] and "14416" in r["reply"] and len(gemini.seen) == 1


def test_memories_about_wanting_to_die_stay_away_from_gemini(ask, store, gemini):
    keep(store, memory("dark", "2026-12-01", "Some days I want to die.", "A dark day"), WEDDING)
    r = ask("delete the one from the first", {**step("remove_memory", memory="m1"), "reply": "This one?"})
    assert r["proposal"]["memoryId"] == "dark" and "dark" not in json.dumps(gemini.seen) and "want to die" not in json.dumps(gemini.seen)


def test_reminders_are_only_for_later(ask):
    r = ask("remind me to call Amma at six", {**step("remind", what="Call Amma", when="2026-12-13T18:00"), "reply": "I will."})
    assert r["reminder"] == {"what": "Call Amma", "when": "2026-12-13T18:00"}
    past = step("remind", what="Call Amma", when="2026-12-12T18:00")
    assert ask("remind me yesterday", past, past)["reminder"] is None


def test_gemini_down_changes_nothing_and_logs_no_words(store, client, monkeypatch, caplog):
    keep(store, WEDDING)
    before = everything(store)
    body = {"text": "take out Arun", "lang": "en", "now": NOW}
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    assert client.post("/api/writer", json=body).status_code == 503
    monkeypatch.setenv("GEMINI_API_KEY", "test")
    with caplog.at_level(logging.DEBUG):
        for broken in (lambda *a, **k: (_ for _ in ()).throw(RuntimeError("Arun")), lambda *a, **k: {"reply": "Arun", "steps": [{"do": "burn"}]}):
            monkeypatch.setattr(engines, "gemini_json", broken)
            assert client.post("/api/writer", json=body).status_code == 502
    assert "Arun" not in caplog.text and everything(store) == before


@pytest.mark.parametrize("status, answer", [(429, 503), (500, 502)])
def test_a_refusal_from_google_is_named_in_the_log(store, client, monkeypatch, caplog, status, answer):
    keep(store, WEDDING)
    before = everything(store)
    monkeypatch.setenv("GEMINI_API_KEY", "test")
    monkeypatch.setattr(engines.http, "post", lambda *a, **k: httpx.Response(status, json={"error": "Arun"}))
    with caplog.at_level(logging.WARNING):
        assert client.post("/api/writer", json={"text": "take out Arun", "lang": "en", "now": NOW}).status_code == answer
    assert f"HTTP {status}" in caplog.text and "Arun" not in caplog.text and everything(store) == before


def test_private_mode_is_refused(client, store):
    for method, path in (("POST", "/api/writer"), ("POST", "/api/writer/proposals/p1/confirm"), ("DELETE", "/api/writer/proposals/p1")):
        assert client.request(method, path, headers={"X-Diary-Mode": "private"}).status_code == 403


def test_a_diary_changed_meanwhile_is_not_written_over(ask, store):
    keep(store, WEDDING)

    def slow(_):
        current = store.get_memory(MINE, "wedding")
        store.put_memory(MINE, {**current.memory, "favourite": True}, current.version)
        return step("correct", memory="m1", changes=[{"wrong": "Kavitha", "right": "Kavya"}])
    ask("Kavya, not Kavitha", slow, status=409, focusMemoryId="wedding")
    assert "Kavya" not in everything(store)


def test_the_writer_speaks_as_the_diary_does():
    for section in ("when_the_memory_is_hard", "when_safety_matters", "how_you_sound"):
        assert writer_prompt.shared_with_the_diary(section) in writer.WRITER_SYSTEM
    assert not re.search(r"(?i)supervisor|\bagent|assistant", writer.WRITER_SYSTEM)


def test_taking_words_out_leaves_tidy_sentences():
    text = "I went, and shouted. Then home."
    assert writer_words.without(text, writer_words.locate("and shouted", text)) == "I went. Then home."
    assert writer_words.without(text, writer_words.locate("Then home", text)) == "I went, and shouted."
    assert writer_words.without(text, writer_words.locate("I went, and shouted", text)) == "Then home."
    assert writer_words.locate("son", "a song for my son") == [(14, 17)]


@needs_mysql
def test_removals_against_the_real_diary(gemini):
    phone = Phone().open_diary()
    for m in (WEDDING, TEMPLE):
        phone.put(m)
    phone.upload("audio-w", memory_id="wedding")

    def propose(text, plan):
        gemini.plans = [plan]
        return phone.call("POST", "/api/writer", json={"text": text, "lang": "en", "now": NOW}).json()["proposal"]

    def confirm(p, who=phone):
        return who.call("POST", f"/api/writer/proposals/{p['id']}/confirm")

    p = propose("take out Arun", step("remove_words", memory="m2", words=["I shouted at my son Arun in the morning."]))
    with db.transaction() as cursor:
        cursor.execute("SELECT removal FROM writer_proposals WHERE id = %s", (p["id"],))
        assert "Arun" not in cursor.fetchone()[0]
    done = confirm(p).json()
    assert "Arun" not in json.dumps(phone.memories()) and confirm(p).status_code == 410
    assert confirm(done["proposal"]).json()["removedFileIds"] == ["audio-w"] and phone.file_ids() == []

    p = propose("delete the temple", step("remove_memory", memory="m1"))
    phone.call("DELETE", "/api/memories/temple")
    assert confirm(p).status_code == 409

    p = propose("delete the wedding", step("remove_memory", memory="m1"))
    with db.transaction() as cursor:
        cursor.execute("UPDATE writer_proposals SET expires_at = UTC_TIMESTAMP() WHERE id = %s", (p["id"],))
    assert confirm(p).status_code == 410 and len(phone.memories()) == 1

    p = propose("delete the wedding", step("remove_memory", memory="m1"))
    phone.call("DELETE", "/api/diary")
    with db.transaction() as cursor:
        assert not cursor.execute("SELECT id FROM writer_proposals WHERE id = %s", (p["id"],))
