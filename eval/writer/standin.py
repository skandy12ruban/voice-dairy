import argparse
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).parent
NO_REPLY = {
    "writer": {"needs_support": False, "reply": "(stand-in) There is no saved reply for that."},
    "details": {"emotions": [], "category": None, "people": [], "place": None, "title": "", "followUps": [], "reminders": []},
    "answer": {"memoryIds": [], "answer": "(stand-in) There is no saved answer for that."},
}


def titles(user: str) -> dict[str, str]:
    """Names like m3 follow the order of the diary, so a saved reply is carried over by the memory's title."""
    return {cells[0]: cells[2] for cells in (line.split("|") for line in json.loads(user)["diary"])}


class Replies:
    def __init__(self, replies: dict):
        prompts = json.loads((HERE / "prompts.json").read_text(encoding="utf-8"))
        texts = {r["text"]: r["id"] for r in json.loads((HERE / "requests.json").read_text(encoding="utf-8"))["requests"]}
        self.who = {system: name for name, system in prompts["systems"].items()}
        self.who_by_fields = {frozenset(schema["properties"]): name for name, schema in prompts["schemas"].items()}
        self.titles = {p["request"]: titles(p["user"]) for p in prompts["prompts"] if p["call"] == "writer"}
        self.texts, self.replies, self.latest = texts, replies, ""

    def find(self, body: dict) -> dict:
        system, user = body["systemInstruction"]["parts"][0]["text"], body["contents"][0]["parts"][0]["text"]
        fields = frozenset(body["generationConfig"]["responseSchema"]["properties"])
        who = self.who.get(system) or self.who_by_fields.get(fields) or ("details" if "followUps" in fields else "answer")
        if who != "writer":
            return self.replies.get(self.latest, {}).get(who) or NO_REPLY[who]
        seen = json.loads(user)
        self.latest = self.texts.get(seen["conversation"][-1]["said"], "")
        reply = self.replies.get(self.latest, {}).get("writer-2" if "second_look" in seen else "writer") or NO_REPLY["writer"]
        return self.renamed(reply, titles(user))

    def renamed(self, reply: dict, here: dict[str, str]) -> dict:
        names = {title: name for name, title in here.items()}
        now = lambda name: names.get(self.titles.get(self.latest, {}).get(name), name)
        return {**reply, "show": [now(n) for n in reply.get("show") or []],
                "steps": [{**s, **({"memory": now(s["memory"])} if s.get("memory") else {})} for s in reply.get("steps") or []]}


def handler(replies: Replies):
    class StandIn(BaseHTTPRequestHandler):
        def do_POST(self):
            try:
                reply = replies.find(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
                status, out = 200, {"candidates": [{"content": {"parts": [{"text": json.dumps(reply, ensure_ascii=False)}]}}]}
            except (ValueError, KeyError, IndexError, TypeError):
                status, out = 400, {"error": "not a request the stand-in knows"}
            data = json.dumps(out).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *_):
            pass

    return StandIn


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("replies")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8099)
    args = parser.parse_args()
    saved = Replies(json.loads(Path(args.replies).read_text(encoding="utf-8")))
    print(f"saved replies on http://{args.host}:{args.port}", flush=True)
    ThreadingHTTPServer((args.host, args.port), handler(saved)).serve_forever()
