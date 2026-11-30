# Voice Diary

**Make remembering your life as easy as living it.**

Voice Diary is a voice-first personal memory companion for older adults, people who find typing hard, and Tamil / Tanglish / Indian English speakers. You speak a memory, check the text, answer up to two gentle follow-up questions (ReflectBack), and approve it. Later you can browse a timeline and calendar, or ask questions like *"What were my happiest moments last month?"*. The answers come only from memories you saved.

Built for the ScalerX × Wispr Flow hackathon.

## Run it (one command, no keys)

```bash
docker compose up --build
```

Open **http://localhost:3000** in **Chrome or Edge**. Use `localhost`, not a LAN IP: browsers only allow the microphone on `localhost` or HTTPS.

- The first build downloads the speech model (about 500 MB, `faster-whisper small`), so it takes a few minutes. After that it starts in seconds and works offline.
- No `.env` is needed. Optional settings are in `.env.example`.
- The app is a PWA. On Android Chrome, use "Add to Home screen" to install it.

## What works

| Step | What happens |
|---|---|
| Hands-free | On by default. Each step is read aloud and the app **listens for your answer**: recording stops by itself when you stop talking; Confirm, follow-ups and Save are answered by voice ("yes / aamaa / sari", "no / illa", "edit", "skip"). Buttons always work as a fallback. |
| Welcome | Tap once and say a few words. The app **detects your language** (Tamil, English, Hindi, Telugu, Kannada, Malayalam, Bengali, Marathi) then **asks out loud** whether to continue in your language or English and listens for the answer. Tanglish speech is recognised as Tamil. Tamil and English interfaces are built in. You can also pick the language manually. |
| Record | Real audio (MediaRecorder), live waveform, timer, pause / resume / stop / cancel, and rough live text from the browser. |
| Confirm | *"Did I understand that correctly?"* Words the model is unsure of are highlighted. Tap a word to fix it, edit the text, play the recording, or record again. Nothing is saved yet. |
| Understand + ReflectBack | **Google Gemini** (when `GEMINI_API_KEY` is set) extracts the title, feelings, category, people and **the place it happened** from the confirmed text, plus 2 follow-up questions; without a key, on-device rules do it. Anything not mentioned shows **"Not mentioned"**, so nothing is guessed. Up to 2 follow-up questions; answer by voice or text, or skip. |
| Review & save | The full memory, saved **only** when you tap *Save memory*. |
| Memories | Timeline with search and filters, a calendar with streaks, and a 30-day feelings chart. |
| Ask Your Past | Ask by voice or text. **Gemini writes a short spoken answer using only your saved memories** (the memory ids it cites are checked against what was sent; invented ones are dropped), and DhVaani reads it aloud. Without a Gemini key, a template answer is built from the same on-device search, which understands The app understands time ranges, feelings, people and words, and answers only from saved memories. If nothing matches, it says so. |
| Details | Audio player with 0.75–2× speed, read aloud, edit (the original transcript is kept), add more later, export text, download audio, delete the recording or the whole memory. |
| Voice problems | Silence, noise, no connection, microphone blocked, unsupported browser and unfinished drafts each get a clear message, a retry, and a "type instead" option. Recordings are kept as drafts until you save or discard. |
| Read-aloud voice | **DhVaani-0.5** (ARTPARK-IISc, 27 Indian languages) runs in the `tts` container and streams each sentence as soon as it's ready; common prompts are pre-generated and cached. It works out of the box, with no token or key. |
| Accessibility | 18px base text, Normal / Large / Extra-large text sizes, tap targets of 56px or more, high contrast, dark theme, read-aloud prompts, keyboard and screen-reader labels. |

## How speech works

```
Browser ── MediaRecorder (webm) ─► converted to 16 kHz WAV in the browser ─► POST /api/transcribe
                                                                              │
                                    WISPR_FLOW_API_KEY set? ── yes ─► Wispr Flow API (text + detected_language)
                                                              │                │ fails (401/5xx/network)
                                                              no               ▼
                                                              └──────► faster-whisper (local, CPU): language ID + transcript
                                                                       + word confidence, no-speech and noise scores
```

- **Wispr Flow** is the primary engine for transcription and language detection (`api/engines.py`, `transcribe_wispr`). The Wispr Flow API is invite-only, and **this integration hasn't been tested against a live key yet**: we're waiting for API access. It follows the documented REST contract (`POST /api/v1/dash/api`, base64 16 kHz WAV, `language` candidates, response `text` + `detected_language`). Set `WISPR_FLOW_API_KEY` in `.env` to turn it on.
- **Fallback:** `faster-whisper small` runs locally inside the `api` container. It needs no key and sends nothing to third parties.
- The interface always says which engine transcribed a memory.
- **Tanglish:** Whisper hears Tanglish as English and garbles it, so the server gives it a short Tanglish example to keep romanised Tamil words as spoken ("office la romba nalla day") and reports the language as Tamil.
- **Gemini (optional):** `POST /api/analyze` sends only the confirmed text (never audio) to Gemini with a fixed JSON schema. If a model is overloaded it tries `gemini-3.5-flash-lite` → `gemini-2.5-flash` → `gemini-3.8-flash`; if all fail, on-device rules are used.
- Every text box also works with the **Wispr Flow desktop app**: you can dictate into it.

## Voice: DhVaani-0.5

- Model: [ARTPARK-IISc/DhVaani-0.5](https://huggingface.co/ARTPARK-IISc/DhVaani-0.5) by ARTPARK and IISc, licensed **CC-BY-NC-4.0** (non-commercial). The official repo is gated, so the app downloads an unmodified, ungated mirror, [skandyruban/DhVaani-0.5](https://huggingface.co/skandyruban/DhVaani-0.5), shared under that licence. No token is needed. On first start, the `tts` service downloads it (about 500 MB, needs internet) into the `tts-models` volume.
- To use the official repo instead, accept its terms on Hugging Face and set `DHVAANI_REPO=ARTPARK-IISc/DhVaani-0.5` and `HF_TOKEN` in `.env`.
- Reference voice: the model's own `samples/tamil.wav` (zero-shot voice cloning). No model files are committed here.
- Speed on a laptop CPU, 8 flow-matching steps: the first sentence starts in about 5–6 s, later sentences stream as they play, and cached phrases are instant.

## Architecture

```
docker-compose.yml
├── web/   React 18 + TypeScript + Tailwind v4 + vite-plugin-pwa, served by nginx on :3000 (proxies /api)
│   └── src/
│       ├── screens/      Welcome, Home, RecordFlow (record → confirm → reflect → review), Memories, MemoryDetail, Ask, Settings
│       ├── lib/          recorder, wav, transcribe, voiceChecks, memoryAI (on-device understanding + Ask Your Past), store, audioDb
│       └── i18n/         en.json, ta.json
├── api/   FastAPI + faster-whisper + httpx  (/api/health, /api/transcribe, /api/analyze, /api/answer)
└── tts/   FastAPI + DhVaani-0.5 (PyTorch CPU)  (/api/tts/health, /api/tts/speak streamed NDJSON, /api/tts/prewarm)
```

- Memories and settings are stored in **localStorage**; audio is stored in **IndexedDB**. Nothing is synced to a cloud.
- Understanding a memory (feelings, category, people, place, dates, follow-up questions) and Ask Your Past both run **on the device**, using Tamil / English / Tanglish keyword rules. Summaries use your own sentences, so the app can't make up facts.

## Tests

```bash
cd web && npm install && npm test                                    # memoryAI: understanding, date ranges, no invented matches
docker compose run --rm --no-deps api python -m pytest -q            # API: silence, Wispr fallback, input validation
```

## Demo script (about 2 minutes)

1. Open the app. Tap the setup mic and say *"Vanakkam, inniki romba nalla naal"* → "We heard தமிழ்" → choose an app language.
2. Tap **Start Recording** and say *"Today office la romba nalla day. My team appreciated my presentation."* → Stop.
3. Check the text (fix any highlighted words) → **Yes, continue**.
4. See *A Proud Day at Work · Proud · Work · Place: Not mentioned*. Answer the follow-up by voice → **Next** → **Save memory**.
5. The memory appears at the top of the timeline and on today in the calendar. **Refresh the page**: it's still there.
6. **Ask Your Past** → *"What were my happiest moments this week?"* → tap the result → play the recording.

## Known limitations (honest list)

- **Tamil / Tanglish accuracy:** the local `small` model handles clear Tamil well, but mixed Tanglish may come out in Tamil script or be partly wrong. That's why every transcript must be confirmed and can be edited. Wispr Flow should do better once a key is available.
- **CPU speed:** the local model takes a few seconds per recording on a laptop. Set `WHISPER_MODEL=base` for faster but less accurate results.
- **Live text** while recording uses the browser's speech service; in Chrome this sends audio to Google. The saved transcript comes from our own server.
- **Interface languages:** only English and Tamil are built in. For other detected languages, speech works but the interface stays in English.
- **Accounts:** there are none. Everything is stored on the device. Settings → *Start over as a new user* wipes this device's diary and shows Welcome again.
- **Sample memories** are marked "Sample" and can be removed in Settings.
