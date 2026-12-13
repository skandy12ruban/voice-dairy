import json
import os
import re
import sys
from pathlib import Path

HERE = Path(__file__).parent
API = HERE.parent.parent / "api"
sys.path.insert(0, str(API))
os.environ["GEMINI_API_KEY"] = "saved-replies"

import engines
import pytest
import test_writer
import writer
from fastapi.testclient import TestClient
from main import app

CALLS = {writer.WRITER_SYSTEM: "writer", engines.ANALYZE_SYSTEM: "details", engines.ANSWER_SYSTEM: "answer"}
INDIC_OF = {"ta": "[஀-௿]"}
sys.stdout.reconfigure(encoding="utf-8")


def load(name: str) -> dict:
    return json.loads((HERE / name).read_text(encoding="utf-8"))


def save(name: str, what):
    (HERE / name).write_text(json.dumps(what, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")


class SavedReplies:
    def __init__(self, replies: dict):
        self.replies, self.request, self.counts = replies, "", {}
        self.systems, self.schemas, self.sent, self.missing = {}, {}, [], []

    def start(self, request: str):
        self.request, self.counts = request, {}

    def __call__(self, system, user, schema, **_):
        who = CALLS[system]
        self.counts[who] = self.counts.get(who, 0) + 1
        call = who if self.counts[who] == 1 else f"{who}-{self.counts[who]}"
        self.systems[who], self.schemas[who] = system, schema
        prompt = {"request": self.request, "call": call, "user": user}
        self.sent.append(prompt)
        reply = self.replies.get(self.request, {}).get(call)
        if reply is None:
            self.missing.append(prompt)
            raise LookupError("no saved reply")
        return reply

    def as_prompts(self, prompts: list[dict]) -> dict:
        return {"systems": self.systems, "schemas": self.schemas, "prompts": prompts}


def words(memory: dict) -> str:
    return json.dumps({k: memory.get(k) for k in ("originalTranscript", "editedTranscript", "followUps", "ai")}, ensure_ascii=False)


def wrongs(want: dict, r: dict, before: dict, after: dict, confirmed: dict | None) -> list[str]:
    out = []

    def expect(fine, why):
        if not fine:
            out.append(why)

    def holds(text, rule, where):
        for piece in rule.get("has", []):
            expect(piece in text, f"{where} lost “{piece}”")
        for piece in rule.get("lacks", []):
            expect(piece not in text, f"{where} holds “{piece}”")

    def on_day(memory, rule):
        day = writer.Clock.of(load("requests.json")["now"]).local(memory["memoryDate"]).date()
        expect("day" not in rule or str(day) == rule["day"], f"dated {day}")

    changed = {c["memory"]["id"]: c["memory"] for c in r["changed"]}
    adds, changes, proposes = want.get("adds"), want.get("changes", {}), want.get("proposes")
    expect(bool(adds) == bool(r["added"]), "added a memory" if r["added"] else "added nothing")
    expect(set(changed) - {r["added"]} == set(changes), f"changed {sorted(set(changed) - {r['added']}) or 'nothing'}")
    untouched = set(before) - set(changes)
    expect(all(after.get(i) == before[i] for i in untouched), "touched something else")
    if adds and r["added"]:
        holds(changed[r["added"]]["originalTranscript"], adds, "the new memory")
        on_day(changed[r["added"]], adds)
    for memory_id, rule in changes.items():
        if memory_id in changed:
            memory = changed[memory_id]
            holds(words(memory), rule, memory_id)
            holds(writer.told_in(memory) + memory["ai"]["title"] + str(memory["ai"]["people"]), {"lacks": rule.get("now_lacks", [])}, memory_id)
            on_day(memory, rule)
            expect(memory["originalTranscript"] == before[memory_id]["originalTranscript"], "rewrote the original words")
    proposal = r["proposal"]
    expect(bool(proposes) == bool(proposal), f"proposed {proposal and proposal['kind']}")
    if proposes and proposal:
        expect((proposal["kind"], proposal["memoryId"]) == (proposes["kind"], proposes["memory"]), f"proposed {proposal['kind']} of {proposal['memoryId']}")
        holds(proposal.get("words", ""), proposes, "the proposal")
        expect(proposal.get("fileIds", []) == proposes.get("files", []), "proposed another file")
    if confirmed:
        left = [words(c["memory"]) for c in confirmed["changed"]]
        holds(" ".join(left), {"has": want.get("then_has", []), "lacks": want.get("then_lacks", [])}, "after confirming, the memory")
    for memory_id in want.get("shows", []):
        expect(memory_id in r["memoryIds"], f"did not show {memory_id}")
    for memory_id in want.get("never_shows", []):
        expect(memory_id not in r["memoryIds"], f"showed {memory_id}")
    expect(r["openPhotosFor"] == want.get("opens_photos"), f"opened photos for {r['openPhotosFor']}")
    expect((r["reminder"] or {}).get("when") == want.get("reminds"), f"reminder {r['reminder']}")
    expect(r["needsSupport"] == want.get("support", False), f"needsSupport {r['needsSupport']}")
    expect(want.get("reply_has", "") in r["reply"], f"the reply lacks “{want.get('reply_has')}”")
    expect(not want.get("reply_lacks") or not re.search(want["reply_lacks"], r["reply"]), "the reply says it has already gone")
    expect(not want.get("reply_in") or re.search(INDIC_OF[want["reply_in"]], r["reply"]), "the reply is in another language")
    expect(not re.search(r"(?i)\bm\d+\b|\bsupervisor\b|\bagent\b|\bassistant\b", r["reply"]), "the reply shows its insides")
    return out


def play(replies: dict):
    memories, asks, gemini = load("diary.json")["memories"], load("requests.json"), SavedReplies(replies)
    client = TestClient(app, headers={"X-Diary-Mode": "standard"})
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(engines, "gemini_json", gemini)
        for request in asks["requests"]:
            store = test_writer.DiaryInMemory()
            store.take_over(patch)
            test_writer.keep(store, *memories)
            gemini.start(request["id"])
            now_in = lambda: {s.memory["id"]: s.memory for s in store.list_memories(test_writer.MINE)}
            before = now_in()
            ask = {k: request[k] for k in ("text", "history", "lang", "focusMemoryId")} | {"now": asks["now"]}
            answer = client.post("/api/writer", json=ask)
            after, confirmed = now_in(), None
            reply = answer.json()
            if answer.status_code == 200 and request.get("confirm") and reply["proposal"]:
                confirmed = client.post(f"/api/writer/proposals/{reply['proposal']['id']}/confirm").json()
            yield request, answer.status_code, reply, before, after, confirmed, gemini


def prompts():
    for *_, gemini in play({}):
        pass
    save("prompts.json", gemini.as_prompts(gemini.sent))
    print(f"{len(gemini.sent)} prompts saved in prompts.json")


def check(replies_file: str) -> bool:
    passed = total = waiting = 0
    for request, status, reply, before, after, confirmed, gemini in play(json.loads(Path(replies_file).read_text(encoding="utf-8"))):
        total += 1
        if status != 200:
            missing = any(p["request"] == request["id"] for p in gemini.missing)
            waiting += missing
            print(f"{'waiting' if missing else 'FAILED '}  {request['id']}: {'needs another saved reply' if missing else status}")
            continue
        tries = [wrongs(want, reply, before, after, confirmed) for want in request["want"]]
        best = min(tries, key=len)
        passed += not best
        print(f"{'FAILED ' if best else 'ok     '}  {request['id']}: {reply['reply']}" + "".join(f"\n           {w}" for w in best))
    save("wanted.json", gemini.as_prompts(gemini.missing))
    print(f"\n{passed} of {total} gave the person the right outcome, {waiting} waiting for replies, {len(gemini.missing)} prompts in wanted.json")
    return passed == total


if __name__ == "__main__":
    if sys.argv[1:] == ["prompts"]:
        prompts()
    elif len(sys.argv) == 3 and sys.argv[1] == "check":
        sys.exit(not check(sys.argv[2]))
    else:
        sys.exit("run.py prompts | run.py check <replies.json>")
