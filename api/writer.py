import json
import uuid
from collections import Counter
from contextlib import contextmanager
from copy import deepcopy
from dataclasses import asdict, dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

import db
import diary
import engines
import privacy
import safety
from writer_prompt import LINES, STEPS, TOLD_LATER, WRITER_SCHEMA, WRITER_SYSTEM
from writer_words import (HIDDEN_PIECE, WORD, beginning, digits_in, find_quote, locate, mentions, merged, only_difference, put_right, same_part,
                          same_word, skeleton, summary_of, without, words_of)

router = APIRouter(dependencies=[Depends(privacy.standard_only)])

TURNS_SEEN = 12
LISTED_AT_MOST = 900
LEFT_OUT_AT_MOST = 12
LIST_CHARS = 60_000
OPENED_CHARS = 12_000
ALIKE_OPENED = 6
NEWEST_OPENED = 3
REPLY_TOKENS = 900
FIRST_LOOK_S = 9.0
SECOND_LOOK_S = 7.0
PROPOSAL_MINUTES = 60
SAID_TWICE_MINUTES = 10
INDIA = timedelta(hours=5, minutes=30)


class Change(BaseModel):
    wrong: str
    right: str


class Step(BaseModel):
    do: Literal[STEPS]
    memory: str | None = None
    turns: list[int] | None = None
    leave_out: list[str] | None = None
    changes: list[Change] | None = None
    words: list[str] | None = None
    photos: list[int] | None = None
    day: str | None = None
    what: str | None = None
    when: str | None = None


class Plan(BaseModel):
    needs_support: bool
    show: list[str] | None = None
    must_have: Literal["photos", "recordings"] | None = None
    question: str | None = None
    steps: list[Step] | None = None
    reply: str = Field(pattern=r"\S")


class Turn(BaseModel):
    who: Literal["person", "writer"]
    said: str = Field(max_length=8000)
    answered: Literal["yes", "no"] | None = None


class WriterAsk(BaseModel):
    text: str = Field(max_length=8000, pattern=r"\S")
    history: list[Turn] = Field(default=[], max_length=200)
    lang: str = Field(default="en", pattern=r"^[a-z]{2}$")
    now: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}", max_length=40)
    focusMemoryId: str | None = Field(default=None, max_length=100)


def text_of(memory: dict) -> str:
    return memory.get("editedTranscript") or memory["originalTranscript"]


def told_in(memory: dict) -> str:
    return "\n".join([text_of(memory), *(f["answer"] for f in memory["followUps"])])


def recordings_of(memory: dict) -> list[str]:
    return [a for a in [memory.get("audioId"), *(f.get("audioId") for f in memory["followUps"])] if a]


def photos_of(memory: dict) -> list[str]:
    return memory.get("photos") or []


def set_text(memory: dict, text: str):
    memory.pop("editedTranscript", None)
    if text != memory["originalTranscript"]:
        memory["editedTranscript"] = text


@dataclass(frozen=True)
class Clock:
    minute: str
    today: date
    instant: datetime
    offset: timedelta

    @classmethod
    def of(cls, phone_now: str):
        try:
            local = datetime.strptime(phone_now[:16], "%Y-%m-%dT%H:%M")
        except ValueError:
            raise HTTPException(422, "now is not a date")
        ahead = local - datetime.now(timezone.utc).replace(tzinfo=None)
        offset = timedelta(minutes=15 * round(ahead / timedelta(minutes=15)))
        if abs(offset) > timedelta(hours=14):
            offset = INDIA
        return cls(phone_now[:16], local.date(), local - offset, offset)

    def local(self, iso: str) -> datetime:
        at = datetime.fromisoformat(iso)
        return (at.astimezone(timezone.utc).replace(tzinfo=None) if at.tzinfo else at) + self.offset

    def on(self, day: date, like: datetime | None = None) -> str:
        at = datetime.combine(day, like.time()) - self.offset if like else self.instant - (self.today - day)
        return min(at, self.instant).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def details(text: str, lang: str, now: str = "", before: dict | None = None) -> tuple[dict, dict | None]:
    try:
        seen = engines.analyze_gemini(text, lang, now)
    except Exception as e:
        engines.log.warning("Gemini details for the Writer failed: %s", type(e).__name__)
        seen = {k: v for k, v in (before or {}).items() if k != "tags"}
        still_told = lambda words: all(mentions(text, w) for w in words_of(words))
        seen |= {k: seen[k] if still_told(seen.get(k)) else None for k in ("title", "place") if k in seen}
        seen["people"] = [p for p in seen.get("people") or [] if still_told(p)]
    seen.pop("followUps", None)
    reminders = seen.pop("reminders", None) or []
    place = seen.get("place")
    return {
        "mode": "local", "emotions": [], "category": None, **seen, "title": seen.get("title") or beginning(text),
        "summary": summary_of(text), "people": [p for p in seen.get("people") or [] if mentions(text, p)],
        "place": place if place and mentions(text, place) else None,
    }, next(iter(reminders), None)


def take_out_words(memory: dict, text_spans, answer_spans, lang: str, original_spans=()) -> list[str]:
    removed = [memory["originalTranscript"][s:e] for s, e in original_spans]
    still_saying = [memory["audioId"]] if memory.get("audioId") and (text_spans or original_spans) else []
    if text_spans:
        shown, original = text_of(memory), memory["originalTranscript"]
        left = without(shown, text_spans)
        original_left = without(original, same_part(shown, text_spans, original))
        removed += [shown[s:e] for s, e in text_spans]
        gone = set(words_of(" ".join(removed))) - set(words_of(left))
        memory["originalTranscript"] = left if not WORD.search(original_left) or gone & set(words_of(original_left)) else original_left
        set_text(memory, left)
    if original_spans:
        memory["originalTranscript"] = text_of(memory)
        set_text(memory, text_of(memory))
    for at in sorted({i for i, _, _ in answer_spans}):
        later = memory["followUps"][at]
        spans = [(s, e) for i, s, e in answer_spans if i == at]
        removed += [later["answer"][s:e] for s, e in spans]
        later["answer"] = without(later["answer"], spans)
        still_saying += [later["audioId"]] if later.get("audioId") else []
    memory["followUps"] = [f for f in memory["followUps"] if f["answer"].strip() or f.get("audioId")]
    left = told_in(memory)
    gone = [w for w in words_of(" ".join(removed)) if len(w) > 2 and not mentions(left, w)]
    for later in memory["followUps"]:
        if any(mentions(later["question"], w) for w in gone):
            later["question"] = TOLD_LATER.get(lang, TOLD_LATER["en"])
    memory["ai"], _ = details(left, lang, before=memory["ai"])
    return still_saying


def take_out_file(memory: dict, file_id: str):
    if file_id in photos_of(memory):
        memory["photos"] = [p for p in memory["photos"] if p != file_id]
    if memory.get("audioId") == file_id:
        memory.pop("audioId")
        memory.pop("durationSec", None)
    for later in memory["followUps"]:
        if later.get("audioId") == file_id:
            later.pop("audioId")
    memory["followUps"] = [f for f in memory["followUps"] if f["answer"].strip() or f.get("audioId")]


def sounds_in(text: str) -> set[str]:
    return {key for w in words_of(text) if len(w) > 2 for key in (w[:5], skeleton(w)) if len(key) > 2}


class Book:
    def __init__(self, stored: list[diary.StoredMemory], ask: WriterAsk, clock: Clock):
        self.clock = clock
        self.conversation = [t for t in ask.history if not safety.in_crisis(t.said)][-TURNS_SEEN:] + [Turn(who="person", said=ask.text)]
        self.said = [t.said for t in self.conversation if t.who == "person"]
        visible = sorted((s for s in stored if s.memory.get("status") != "hidden"),
                         key=lambda s: (clock.local(s.memory["memoryDate"]), s.memory["id"]), reverse=True)
        self.pages = {f"m{n}": s for n, s in enumerate(visible, 1)}
        self.kept_back = {name for name, s in self.pages.items()
                          if safety.in_crisis(" ".join([told_in(s.memory), s.memory["originalTranscript"], s.memory["ai"]["title"]]))}
        self.focus = next((name for name, s in self.pages.items() if s.memory["id"] == ask.focusMemoryId), None)
        alike = self._most_alike(" ".join(self.said[-3:]))
        listed = {*list(dict.fromkeys([*alike, *self.pages]))[:LISTED_AT_MOST], self.focus}
        self.listed = [name for name in self.pages if name in listed]
        self.opened: list[str] = []
        self.open([self.focus])
        for name in dict.fromkeys([*alike[:ALIKE_OPENED], *list(self.pages)[:NEWEST_OPENED]]):
            if sum(len(told_in(self.pages[n].memory)) for n in {*self.opened, name}) <= OPENED_CHARS:
                self.open([name])

    def _most_alike(self, wanted: str) -> list[str]:
        sounds = {name: sounds_in(" ".join([s.memory["ai"]["title"], *s.memory["ai"]["people"], s.memory["ai"]["place"] or "", told_in(s.memory)]))
                  for name, s in self.pages.items()}
        common = Counter(key for keys in sounds.values() for key in keys)
        asked = sounds_in(wanted)
        score = {name: sum(1 / common[key] for key in asked & keys) for name, keys in sounds.items()}
        return sorted((n for n in score if score[n]), key=lambda n: -score[n])

    def open(self, names):
        self.opened += [n for n in dict.fromkeys(names) if n in self.pages and n not in self.kept_back and n not in self.opened]

    def _line(self, name: str, room: int) -> str:
        memory, ai = self.pages[name].memory, self.pages[name].memory["ai"]
        day = self.clock.local(memory["memoryDate"]).date()
        if name in self.kept_back:
            return f"{name}|{day}|kept private from you"
        near = f" {engines.ago(str(day), str(self.clock.today))}" if (self.clock.today - day).days <= 31 else ""
        told_from = (memory.get("location") or {}).get("area")
        photos, recordings = len(photos_of(memory)), recordings_of(memory)
        cells = [ai["title"], ", ".join(ai["people"]), "; ".join(filter(None, [ai["place"], told_from and f"told from {told_from}"])),
                 ", ".join(ai["emotions"]), ", ".join(filter(None, [photos and f"photos: {photos}", recordings and "recording"])),
                 "opened" if name in self.opened else beginning(text_of(memory), room)]
        return "|".join([name, f"{day}{near}", *(engines._cell(engines.redact(c)) for c in cells)])

    def _open_page(self, name: str) -> dict:
        memory = self.pages[name].memory
        page = {"memory": name, "title": engines.redact(memory["ai"]["title"]), "told": engines.redact(text_of(memory))}
        if text_of(memory) != memory["originalTranscript"]:
            page["first_told"] = engines.redact(memory["originalTranscript"])
        if memory["followUps"]:
            page["told_later"] = [engines.redact(f["answer"]) for f in memory["followUps"]]
        return page

    def as_seen(self, lang: str, second_look: dict | None = None) -> str:
        today = self.clock.today
        days = [today - timedelta(days=n) for n in range(-1, 15)]
        near = {-1: "yesterday, ", 0: "today, ", 1: "tomorrow, "}
        room = min(160, max(30, LIST_CHARS // max(1, len(self.listed)) - 90))
        conversation, turn = [], 0
        for t in self.conversation:
            turn += t.who == "person"
            conversation.append(({"turn": turn} if t.who == "person" else {}) | {"who": t.who, "said": engines.redact(t.said)}
                                | ({"they_answered": t.answered} if t.answered else {}))
        seen = {
            "reply_language": engines.LANG_NAMES.get(lang, "English"),
            "now": self.clock.minute,
            "days": {str(d): f"{near.get((d - today).days, '')}{d:%A}" for d in days},
            "diary": [self._line(n, room) for n in self.listed],
            "opened": [self._open_page(n) for n in self.opened],
            "looking_at": self.focus,
            "conversation": conversation,
        }
        return json.dumps(seen | ({"second_look": second_look} if second_look else {}), ensure_ascii=False)


class SecondLook(Exception):
    def __init__(self, why: str, open=()):
        super().__init__("the Writer needs another look")
        self.why, self.open = why, open


@dataclass
class Work:
    book: Book
    last_try: bool
    asked_for_more: bool = False
    copies: dict[str, dict] = field(default_factory=dict)
    changed: list[str] = field(default_factory=list)
    new: dict | None = None
    removal: tuple[str, dict] | None = None
    photos_for: str | None = None
    offers_photos: bool = False
    left_out: list[str] = field(default_factory=list)
    reminder: dict | None = None

    def copy_of(self, step: Step) -> tuple[str, dict]:
        name = step.memory
        if name not in self.book.pages:
            raise SecondLook(f"There is no memory called {name}. Choose one from the list, or ask them.")
        return name, self.copies.setdefault(name, deepcopy(self.book.pages[name].memory))

    def open_copy(self, step: Step) -> tuple[str, dict]:
        name, copy = self.copy_of(step)
        if name in self.book.kept_back:
            raise SecondLook(f"The words in {name} are kept private from you. They can change it themselves on its own page.")
        if name not in self.book.opened:
            raise SecondLook(f"{name} is opened in full now, so that you can see its exact words.", [name])
        return name, copy

    def save(self, name: str):
        self.changed = list(dict.fromkeys([*self.changed, name]))

    def propose(self, name: str, removal: dict):
        if self.removal and not self.last_try:
            raise SecondLook("They can agree to one removal at a time. Choose the first, and tell them you will come to the next one after.")
        self.removal = self.removal or (name, removal)


def day_given(step: Step, clock: Clock) -> date:
    try:
        day = date.fromisoformat(step.day or "")
    except ValueError:
        raise SecondLook("The day was not a date like 2026-12-09.")
    if day.year < 1900:
        raise SecondLook("That day is too long ago to be right. Ask them which day they mean.")
    if day > clock.today:
        raise SecondLook("That day has not come yet, and a memory can only be about today or a day that has passed.")
    return day


def telling(step: Step, work: Work) -> str:
    book = work.book
    chosen = [book.said[n - 1] for n in sorted(set(step.turns or [])) if 1 <= n <= len(book.said)] or book.said[-1:]
    spans = [merged(span for phrase in step.leave_out or [] for span in locate(phrase, text)) for text in chosen]
    kept = [without(text, going).strip(" ,:;-–—\n") for text, going in zip(chosen, spans)]
    left_out = [text[s:e] for text, going in zip(chosen, spans) for s, e in going]
    words = "\n".join(k for k in kept if WORD.search(k))
    if not words:
        raise SecondLook("Nothing they told is left once those phrases are left out. If they haven't told you anything yet, ask them to.")
    if len(words_of(" ".join(left_out))) > LEFT_OUT_AT_MOST:
        if not work.last_try:
            raise SecondLook(f"This would be lost from their telling: “{' … '.join(left_out)}”. Leave out only what was spoken to you, and keep the rest.")
        if not work.asked_for_more:
            return "\n".join(text.strip() for text in chosen)
    work.left_out += left_out
    return words


def write(step: Step, work: Work):
    if work.new:
        raise SecondLook("Write one new memory at a time.")
    clock = work.book.clock
    try:
        day = day_given(step, clock) if step.day else clock.today
    except SecondLook:
        if not work.last_try:
            raise
        day = clock.today
    work.new = {"words": telling(step, work), "memoryDate": clock.on(day)}


def add_words(step: Step, work: Work):
    name, copy = work.open_copy(step)
    words = telling(step, work)
    if words in told_in(copy):
        raise SecondLook(f"{name} already has those words.")
    copy["followUps"].append({"question": TOLD_LATER.get(copy["language"], TOLD_LATER["en"]), "answer": words})
    work.save(name)


def check_correction(change: Change, copy: dict, book: Book):
    wrong, right = words_of(change.wrong), words_of(change.right)
    unread = iter(wrong)
    if len(right) < len(wrong) and (all(w in unread for w in right) or len(wrong) - len(right) > 2):
        raise SecondLook("That would lose words they said. Change only the words that are wrong, or use remove_words so they can agree to it.")
    hidden = HIDDEN_PIECE.findall(change.right)
    if hidden and (change.wrong.strip() == change.right.strip() or hidden != HIDDEN_PIECE.findall(change.wrong)):
        raise SecondLook("What is in [brackets] is hidden from you, so you can't change it. They can, on the memory's own page.")
    said = {w for text in book.said for w in words_of(text)}
    numbers_said = {digits_in(w) for w in said} - {""}
    known = said | set(words_of(told_in(copy)))
    for word in words_of(HIDDEN_PIECE.sub(" ", change.right)):
        number = digits_in(word)
        if not any(same_word(word, k) for k in known) and not (number and (not numbers_said or number in numbers_said)):
            raise SecondLook(f"They never said “{word}”. Use only words they said, or ask them how it should be.")


def correct(step: Step, work: Work):
    name, copy = work.open_copy(step)
    book = work.book
    if not step.changes:
        raise SecondLook("Say which words are wrong and what they should be.")
    for change in step.changes:
        wrong, right = change.wrong.strip(), change.right.strip()
        check_correction(change, copy, book)
        others = [n for n in book.listed if n not in {name, *book.kept_back}
                  and find_quote(wrong, told_in(book.pages[n].memory), with_endings=True)]
        if others and not work.last_try and name != book.focus:
            raise SecondLook(f"{', '.join(others[:8])} also say “{wrong}”. If what they said doesn't settle which memory "
                             "they mean, show them and ask. If it does, go ahead.", others[:3])
        before, ai = deepcopy(copy), copy["ai"]
        set_text(copy, put_right(text_of(copy), wrong, right))
        narrow = only_difference(wrong, right)
        for later in copy["followUps"]:
            later["answer"] = put_right(later["answer"], wrong, right)
            later["question"] = put_right(later["question"], *narrow)
        ai["title"] = put_right(ai["title"], *narrow)
        ai["people"] = list(dict.fromkeys(put_right(p, *narrow) for p in ai["people"]))
        ai["place"] = put_right(ai["place"], *narrow) if ai["place"] else None
        if "tags" in ai:
            ai["tags"] = [put_right(t, *narrow) for t in ai["tags"]]
        if copy == before:
            raise SecondLook(f"“{wrong}” is not in {name}. Copy the words exactly as they are there, or ask them.")
        ai["summary"] = summary_of(text_of(copy))
    work.save(name)


def change_day(step: Step, work: Work):
    name, copy = work.copy_of(step)
    clock = work.book.clock
    copy["memoryDate"] = clock.on(day_given(step, clock), like=clock.local(copy["memoryDate"]))
    work.save(name)


def remove_words(step: Step, work: Work):
    name, copy = work.open_copy(step)
    text, answers = text_of(copy), [f["answer"] for f in copy["followUps"]]
    in_text, in_answers, in_original = [], [[] for _ in answers], []
    for phrase in step.words or []:
        found = locate(phrase, text), *(locate(phrase, a) for a in answers)
        if not any(found):
            in_original += [m.span() for m in find_quote(phrase, copy["originalTranscript"], with_endings=True)]
        if not any(found) and not in_original:
            raise SecondLook(f"“{phrase}” is not in {name}. Copy the words exactly as they are there, or ask them.")
        in_text += found[0]
        for spans, more in zip(in_answers, found[1:]):
            spans += more
    if not in_text and not any(in_answers) and not in_original:
        raise SecondLook("Say which words should go.")
    if not WORD.search(without(text, in_text)):
        raise SecondLook(f"That is everything {name} says. If they want all of it gone, use remove_memory; if not, choose less.")
    work.propose(name, {"kind": "words", "text": merged(in_text), "answers": [[i, *span] for i, spans in enumerate(in_answers) for span in merged(spans)],
                        "original": merged(in_original)})


def remove_memory(step: Step, work: Work):
    name, _ = work.copy_of(step)
    work.propose(name, {"kind": "memory"})


def remove_photos(step: Step, work: Work):
    name, copy = work.copy_of(step)
    photos = photos_of(copy)
    chosen = [photos[n - 1] for n in dict.fromkeys(step.photos or []) if 1 <= n <= len(photos)] or (photos if len(photos) == 1 else [])
    if not chosen:
        raise SecondLook(f"{name} has {len(photos)} photos. " + ("Ask which ones, by number, or whether they mean all of them." if photos else "Tell them there is none to take out."))
    work.propose(name, {"kind": "photo", "files": chosen})


def remove_recording(step: Step, work: Work):
    name, copy = work.copy_of(step)
    if not recordings_of(copy):
        raise SecondLook(f"{name} has no recording.")
    work.propose(name, {"kind": "recording", "files": recordings_of(copy)})


def open_photos(step: Step, work: Work):
    if step.memory or work.new:
        work.photos_for = work.copy_of(step)[0] if step.memory else "new"
    else:
        work.offers_photos = True


def remind(step: Step, work: Work):
    what, when = (step.what or "").strip(), step.when or ""
    if not what or not engines.WHEN.match(when) or when <= work.book.clock.minute:
        raise SecondLook("A reminder needs what to do and a time that is still to come. Ask them if they didn't say.")
    work.reminder = {"what": what[:80], "when": when}


DO = {"write": write, "add_words": add_words, "correct": correct, "change_day": change_day, "remind": remind, "open_photos": open_photos,
      "remove_words": remove_words, "remove_memory": remove_memory, "remove_photos": remove_photos, "remove_recording": remove_recording}


def worked_out(plan: Plan, book: Book, last_try: bool) -> Work:
    work = Work(book, last_try, asked_for_more=any(s.do not in ("write", "add_words") for s in plan.steps or []))
    for step in sorted(plan.steps or [], key=lambda s: list(DO).index(s.do)):
        DO[step.do](step, work)
    return work


def shown(plan: Plan, book: Book) -> list[str]:
    names = [n for n in dict.fromkeys(plan.show or []) if n in book.pages]
    if plan.show and not names:
        raise SecondLook("None of those memories are in the diary. Choose from the list, or tell them it isn't there.")
    things_of = {"photos": photos_of, "recordings": recordings_of}.get(plan.must_have)
    with_things = [n for n in names if not things_of or things_of(book.pages[n].memory)]
    if names and not with_things:
        raise SecondLook(f"None of those memories have {plan.must_have}. Choose ones that do, or tell them there are none.")
    return with_things


def think(book: Book, lang: str) -> tuple[Plan, Work | None, list[str]]:
    second_look = None
    for last_try in (False, True):
        plan = Plan.model_validate(engines.gemini_json(WRITER_SYSTEM, book.as_seen(lang, second_look), WRITER_SCHEMA,
                                                       budget=SECOND_LOOK_S if last_try else FIRST_LOOK_S, max_tokens=REPLY_TOKENS, optional=True))
        if plan.needs_support:
            break
        try:
            if lang in engines.SCRIPTS and engines.wrong_script([plan.reply], lang):
                raise SecondLook(f"The reply was not written in {engines.LANG_NAMES.get(lang)}.")
            work, names = worked_out(plan, book, last_try), shown(plan, book)
            return plan, work, names or (list(book.pages)[:NEWEST_OPENED] if work.offers_photos else [])
        except SecondLook as missed:
            book.open(missed.open)
            second_look = {"you_chose": plan.model_dump(exclude_none=True), "why_not": engines.redact(missed.why)}
    return plan, None, []


def answered(plan: Plan, book: Book, names: list[str], lang: str) -> tuple[str, list[str]]:
    readable = [n for n in names if n not in book.kept_back]
    if not plan.question or plan.steps or set(readable) <= set(book.opened):
        return plan.reply, names
    briefs = [{"id": n, "date": str(book.clock.local(m["memoryDate"]).date()), "title": m["ai"]["title"], "emotions": m["ai"]["emotions"],
               "place": m["ai"]["place"], "text": told_in(m)} for n in readable for m in [book.pages[n].memory]]
    found = engines.answer_gemini(plan.question, briefs, lang, str(book.clock.today))
    return (found["answer"], found["memoryIds"]) if found["answer"] else (plan.reply, names)


def keep_proposal(diary_id: int, memory_id: str, version: int, removal: dict) -> str:
    proposal_id = uuid.uuid4().hex
    with db.transaction() as cursor:
        cursor.execute("DELETE FROM writer_proposals WHERE expires_at <= UTC_TIMESTAMP()")
        cursor.execute("INSERT INTO writer_proposals (id, diary_id, memory_id, version, removal, expires_at)"
                       " VALUES (%s, %s, %s, %s, %s, UTC_TIMESTAMP() + INTERVAL %s MINUTE)",
                       (proposal_id, diary_id, memory_id, version, json.dumps(removal), PROPOSAL_MINUTES))
    return proposal_id


def find_proposal(diary_id: int, proposal_id: str) -> tuple[str, int, dict] | None:
    with db.transaction() as cursor:
        cursor.execute("SELECT memory_id, version, removal FROM writer_proposals"
                       " WHERE id = %s AND diary_id = %s AND expires_at > UTC_TIMESTAMP()", (proposal_id, diary_id))
        row = cursor.fetchone()
    return (row[0], row[1], json.loads(row[2])) if row else None


def drop_proposal(diary_id: int, proposal_id: str):
    with db.transaction() as cursor:
        cursor.execute("DELETE FROM writer_proposals WHERE id = %s AND diary_id = %s", (proposal_id, diary_id))


def propose(diary_id: int, stored: diary.StoredMemory, removal: dict, lang: str) -> dict:
    memory, kind = stored.memory, removal["kind"]
    what = {}
    if kind == "words":
        what["words"] = "\n".join([text_of(memory)[s:e] for s, e in removal["text"]]
                                  + [memory["followUps"][i]["answer"][s:e] for i, s, e in removal["answers"]]
                                  + list(dict.fromkeys(memory["originalTranscript"][s:e] for s, e in removal["original"])))
    elif kind != "memory":
        what["fileIds"] = removal["files"]
    return {"id": keep_proposal(diary_id, memory["id"], stored.version, {**removal, "lang": lang}), "memoryId": memory["id"],
            "title": memory["ai"]["title"], "memoryDate": memory["memoryDate"], "version": stored.version, "kind": kind, **what}


def writer_reply(reply: str, **what) -> dict:
    return {"reply": reply, "memoryIds": [], "added": None, "changed": [], "removedMemoryIds": [], "removedFileIds": [],
            "proposal": None, "openPhotosFor": None, "offersPhotos": False, "reminder": None, "needsSupport": False, "leftOut": [], **what}


def line(lang: str, key: str) -> str:
    return LINES.get(lang, LINES["en"])[key]


@contextmanager
def gemini_needed():
    if not engines.gemini_key():
        raise HTTPException(503, "Gemini key not set")
    try:
        yield
    except engines.GeminiRefused as e:
        engines.log.warning("Writer failed: %s", e)
        if e.status == 429:
            raise HTTPException(503, "Gemini limit reached")
        raise HTTPException(502, "Gemini unavailable")
    except Exception as e:
        engines.log.warning("Writer failed: %s", type(e).__name__)
        raise HTTPException(502, "Gemini unavailable")


@contextmanager
def unless_changed():
    try:
        yield
    except diary.VersionConflict:
        raise HTTPException(409, "the memory changed")


def retitle(memory: dict, told_before: str, lang: str, clock: Clock):
    """New words can change what a memory is about, so its title is written again from them. If that fails, the title
    keeps its corrected words."""
    told = told_in(memory)
    if told == told_before:
        return
    try:
        title = engines.analyze_gemini(told, lang, f"{clock.minute} {clock.today:%A}")["title"]
    except Exception as e:
        engines.log.warning("Writer could not retitle a memory: %s", type(e).__name__)
        return
    if title:
        memory["ai"]["title"] = title


def keep_telling(diary_id: int, new: dict, stored: list[diary.StoredMemory], clock: Clock, lang: str) -> tuple[diary.StoredMemory, dict | None]:
    recently = clock.instant - timedelta(minutes=SAID_TWICE_MINUTES)
    for s in stored:
        if s.memory["originalTranscript"] == new["words"] and clock.local(s.memory["createdAt"]) - clock.offset >= recently:
            return s, None
    ai, reminder = details(new["words"], lang, f"{clock.minute} {clock.today:%A}")
    return diary.put_memory(diary_id, {
        "id": str(uuid.uuid4()), "createdAt": clock.on(clock.today), "memoryDate": new["memoryDate"],
        "language": engines.script_language(new["words"], lang) or lang, "originalTranscript": new["words"],
        "transcriptStatus": "confirmed", "engine": "typed", "followUps": [], "ai": ai, "favourite": False,
    }, None), reminder


@router.post("/api/writer")
def ask_writer(ask: WriterAsk, diary_id: int = Depends(diary.current_diary)):
    clock = Clock.of(ask.now)
    lang = engines.script_language(ask.text, ask.lang) or ask.lang if engines.INDIC.search(ask.text) else ask.lang
    if safety.in_crisis(ask.text):
        return writer_reply(line(lang, "support"), needsSupport=True)
    stored = diary.list_memories(diary_id)
    with gemini_needed():
        book = Book(stored, ask, clock)
        plan, work, names = think(book, lang)
        if plan.needs_support:
            return writer_reply(plan.reply if "14416" in plan.reply else line(lang, "support"), needsSupport=True)
        if not work:
            return writer_reply(line(lang, "again"))
        reply, names = answered(plan, book, names, lang)

    for n in work.changed:
        retitle(work.copies[n], told_in(book.pages[n].memory), lang, clock)
    with unless_changed():
        latest = book.pages | {n: diary.put_memory(diary_id, work.copies[n], book.pages[n].version) for n in work.changed}
        if work.new:
            latest["new"], told_to_do = keep_telling(diary_id, work.new, stored, clock, lang)
            work.reminder = work.reminder or told_to_do
    changed = [latest[n] for n in [*work.changed, *(["new"] if work.new else [])]]
    proposal = None
    if work.removal:
        name, removal = work.removal
        proposal = propose(diary_id, latest[name], removal, lang)
        reply = reply if "?" in reply else line(lang, "agree")
    concerned = [*(s.memory["id"] for s in changed), *([proposal["memoryId"]] if proposal else []), *(latest[n].memory["id"] for n in names)]
    return writer_reply(
        reply.strip()[:800], memoryIds=list(dict.fromkeys(concerned)), added=latest["new"].memory["id"] if work.new else None,
        changed=[asdict(s) for s in changed], proposal=proposal, reminder=work.reminder, leftOut=work.left_out, offersPhotos=work.offers_photos,
        openPhotosFor=latest[work.photos_for].memory["id"] if work.photos_for else None)


@router.post("/api/writer/proposals/{proposal_id}/confirm")
def confirm(proposal_id: str, diary_id: int = Depends(diary.current_diary)):
    found = find_proposal(diary_id, proposal_id)
    if not found:
        raise HTTPException(410, "the proposal expired or was used")
    memory_id, version, removal = found
    kind, lang, files = removal["kind"], removal["lang"], removal.get("files") or []
    stored = diary.get_memory(diary_id, memory_id)
    finishing = stored and files and not {*files} & {*recordings_of(stored.memory), *photos_of(stored.memory)}
    if not stored or (stored.version != version and not finishing):
        drop_proposal(diary_id, proposal_id)
        raise HTTPException(409, "the memory changed")

    with unless_changed():
        if kind == "memory":
            diary.delete_memory(diary_id, memory_id, version)
            drop_proposal(diary_id, proposal_id)
            return writer_reply(line(lang, "gone"), removedMemoryIds=[memory_id],
                                removedFileIds=recordings_of(stored.memory) + photos_of(stored.memory))
        memory, still_saying = deepcopy(stored.memory), []
        if kind == "words":
            still_saying = take_out_words(memory, removal["text"], removal["answers"], lang, removal.get("original", ()))
        for file_id in files:
            take_out_file(memory, file_id)
        if not finishing:
            stored = diary.put_memory(diary_id, memory, version)
    for file_id in files:
        diary.delete_file(diary_id, file_id)
    drop_proposal(diary_id, proposal_id)
    reply = line(lang, "gone")
    if still_saying:
        reply += " " + line(lang, "recording_left")
    return writer_reply(reply, memoryIds=[memory_id], changed=[asdict(stored)], removedFileIds=files,
                        proposal=propose(diary_id, stored, {"kind": "recording", "files": still_saying}, lang) if still_saying else None)


@router.delete("/api/writer/proposals/{proposal_id}", status_code=204)
def drop(proposal_id: str, diary_id: int = Depends(diary.current_diary)):
    drop_proposal(diary_id, proposal_id)
