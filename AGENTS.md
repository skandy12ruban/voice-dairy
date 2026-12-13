# Working on Kural

Kural lets people speak a memory in Tamil, English or both and get back exactly what they said. Work here succeeds when a speaker would save a memory without editing it, and the app never loses or invents a word.

## What we're focused on

The current goal lives in `.ai/goal.md`, with side findings in `.ai/parked.md`. Both are local notes, kept out of git. Read the goal before starting. Something useful but outside it is best written down in parked.md and left for later, so the work stays on the goal.

## How the app fits together

Three Docker services, and no server database:

| Service | Port | Role |
|---|---|---|
| `web` | 3000 | React app served by nginx; passes `/api` calls on |
| `api` | 8000 | Speech-to-text with Whisper (or Wispr Flow with a key); calls Gemini when a key is set |
| `tts` | 8001 | The app's voice, using the DhVaani model |

Memories and settings live in the browser's localStorage. Audio and photos live in IndexedDB. Without API keys everything still works, using local Whisper and on-device rules.

## Running and checking

```bash
docker compose up --build -d                                # first build takes 5–10 minutes
cd web && npm test                                          # front-end tests
docker compose run --rm --no-deps api python -m pytest -q   # API tests
python eval/run_eval.py                                     # scores the running app on recorded clips
```

The app runs at http://localhost:3000. Browsers allow the microphone only on `localhost` or HTTPS. `/api/health` and `/api/tts/health` show whether speech and voice are ready.

## How we like to work

- Code is written through the poteto-mode skill. The code itself carries no comments; names and structure should make it clear.
- Prompts and briefs for other agents describe the outcome wanted and how to weigh choices. Lists of rules and step-by-step scripts tend to make models brittle.
- A change is believable once it has been seen working in the running app or measured on real clips. Passing tests alone don't prove it.
- Secrets stay in `.env`, which is read only by the containers.
