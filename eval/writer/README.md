# Trying the Writer without Gemini

`requests.json` holds things people ask the Writer about the small diary in `diary.json`. Each `want` describes the outcome that helps the person. Wording is free, and where several outcomes are fine, any one passes.

Run from the repository root, with an API image built after MySQL storage was added (`docker compose build api`; its name starts with the Compose project's). The container has no network, so nothing can reach Google or Sarvam.

```bash
writer-eval() { MSYS_NO_PATHCONV=1 docker run --rm --network none -v "$(pwd -W):/repo" -w /repo/eval/writer voice-dairy-api python run.py "$@"; }
writer-eval prompts                          # writes prompts.json: what the Writer sends for every request
writer-eval check replies.example.json       # plays saved replies back and judges the outcomes
```

## Saving replies

`prompts.json` has each system prompt and schema once, under `systems` and `schemas`, and a list of `prompts` with `request`, `call` and `user`. Give a model `systems[call]` and `user`, ask for JSON that fits `schemas[call]`, and save its reply as it came:

```json
{"temple-photos-en": {"writer": {"needs_support": false, "show": ["m1"], "must_have": "photos", "reply": "Here they are."}}}
```

A call is named after who is asked: `writer`, `details` (title, people, feelings) or `answer`. A second call to the same one is `writer-2`. Some calls depend on the first reply. `check` writes any it still needs to `wanted.json` (kept out of git), in the same shape as `prompts.json`; add those replies and run it again.

## Trying the app by hand

`standin.py` answers in Gemini's place with the same saved replies. It only listens: it has no code that opens a connection, and it logs nothing people say.

```bash
python eval/writer/standin.py eval/writer/replies.example.json
```

Run the API with `GEMINI_URL=http://host.docker.internal:8099` and any made-up `GEMINI_API_KEY`, without the real `.env`, and load `diary.json` through the app's backup import. Type a request's `text` as it stands in `requests.json`. For anything else the stand-in says it has no saved reply.
