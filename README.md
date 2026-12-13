# Kural

**Make remembering your life as easy as living it.**

Kural (குரல், "voice") is a voice-first memory companion for older adults, people who find typing hard, and anyone who speaks their own language mixed with English (Tamil + English, Hindi + English, and more). You speak a memory, check the text, answer up to two gentle follow-up questions, and save it. Later you can browse a timeline and calendar, or ask *"What were my happiest moments last month?"*. Answers come only from memories you saved.

Built for **India Runs on Voice** (Scaler × Wispr Flow), **Everyday access** track.

## Quick start

**You need:** [Docker Desktop](https://www.docker.com/products/docker-desktop/) (running), about **5 GB** of free disk, internet for the first start, and **Chrome or Edge**.

```bash
git clone https://github.com/skandy12ruban/voice-dairy.git
cd voice-dairy
docker compose up --build
```

1. Wait until the log shows the services are up. The **first start takes about 5–10 minutes**: it builds the images and downloads two models (speech recognition about 500 MB, read-aloud voice about 500 MB). Later starts take seconds.
2. Open **http://localhost:3000** and allow the microphone when asked.
3. Choose **Standard** or **Private** (see [Where the diary is kept](#where-the-diary-is-kept)).
4. Tap the mic, say a few words, and follow the prompts.

To stop: press `Ctrl+C`, or run `docker compose down`. Your diary is still there next time. Don't add `-v`: that deletes the server's copies.

### Optional: smarter understanding with Gemini

It works without any keys. A free Gemini key gives better titles, follow-up questions and Ask Your Past answers:

```bash
cp .env.example .env
# open .env and set GEMINI_API_KEY=... (get one at https://aistudio.google.com/apikey)
docker compose up -d --force-recreate api
```

All settings are explained in [`.env.example`](.env.example).

### If something goes wrong

| Problem | Fix |
|---|---|
| Microphone doesn't work | Open the app at `http://localhost:3000`, not a network address like `192.168.x.x`: browsers only allow the mic on `localhost` or HTTPS. Check the browser's site permissions. |
| Read-aloud is silent | The voice is still downloading on first start. Check `http://localhost:3000/api/tts/health`: wait until it says `ready`. |
| Port 3000 is already in use | Stop the other app, or change `"3000:3000"` to `"3001:3000"` in `docker-compose.yml` and open `localhost:3001`. |
| Old screens after an update | The app caches itself for offline use. Hard-refresh once (`Cmd+Shift+R` / `Ctrl+Shift+R`). |
| Transcription is slow | Normal on a laptop CPU (a few seconds). Set `WHISPER_MODEL=base` in `.env` for faster, less accurate results. |

On Android Chrome, use "Add to Home screen" to install it as an app (needs HTTPS when not on `localhost`).

## Where the diary is kept

People choose on the first screen, before anything goes to an outside company or is saved on the server. People who already used the app see the same choice after updating. Settings can switch at any time.

| | Standard (selected at first) | Private |
|---|---|---|
| Memories, photos, recordings | On the phone, with a copy on our server. Hidden memories stay on the phone. | Only on the phone |
| Who gets the voice and words | Sarvam and Google, when their keys are set | Our own server, which keeps nothing. No outside company. |
| Tamil and English mixed | Better | Usually more mistakes |
| The Writer | Available | Off |

- The phone is always the working copy. In Standard, changes are sent in order and tried again until the server confirms them (`web/src/lib/sync.ts`).
- Moving to Private first checks that the phone has every memory, photo and recording, and fetches what is missing. Only then is the server's copy deleted. If any step fails, nothing is deleted and the person is told why.
- Every request from the app says which mode it is in (`X-Diary-Mode`); a request without it counts as Private. In Private the server refuses its own calls to Sarvam, Google and place names (`api/privacy.py`, `tts/privacy.py`).
- There are no accounts, so the server's copy can't be opened on a new phone. Moving to a new phone needs a backup, which holds memories and photos but not recordings.

## What works

| Step | What happens |
|---|---|
| Hands-free | On by default. Tap the mic once and talk: recording stops ~4 s after you finish, then each step asks its question aloud and listens for the answer, so a memory can be checked, fixed and saved without touching the screen. Yes / no work in all 8 languages ("yes", "aamaa / seri", "haan / nahi", "avunu", "haudu", "athe", ...). Fix words by voice: "remove low power", "low power thookku", "change when to irunthu", "when illa irunthu", and "undo". "No" never throws a recording away. Buttons always work too; turn it off in Settings. |
| Welcome | Tap once and say a few words. The app **detects your language** (Tamil, English, Hindi, Telugu, Kannada, Bengali, Marathi) then **asks out loud** whether to continue in your language or English and listens for the answer. Tamil + English speech is recognised as Tamil. Tamil and English interfaces are built in. You can also pick the language manually. |
| Record | Real audio (MediaRecorder, 24 kbps Opus, uploaded as is and decoded on the server: ~15 KB per 5 s clip instead of ~225 KB of WAV), live waveform, timer, pause / resume / stop / cancel, and rough live text from the browser. **Type a memory** has a *Speak to type* mic too: it uses the app's own speech model and adds what you say to the text. |
| Confirm | *"Did I understand that correctly?"* Words the model is unsure of are highlighted. Tap a word to fix it, edit the text, play the recording, or record again. Nothing is saved yet. |
| Understand + ReflectBack | **Google Gemini** (when `GEMINI_API_KEY` is set) extracts the title, feelings, category, people and **the place it happened** from the confirmed text, plus 2 follow-up questions, **in the language you speak**, in casual everyday style (common English words like "phone" or "office" stay, but it never replies mostly in English); without a key, on-device rules do it. Anything not mentioned shows **"Not mentioned"**, so nothing is guessed. Up to 2 follow-up questions; answer by voice or text, or skip. |
| Review & save | The full memory, saved **only** when you tap *Save memory*. |
| Memories | Timeline with search and filters, a calendar with streaks, a 30-day feelings chart, and a **Map** tab with a pin for every memory recorded with location on. |
| Location | When you start recording, the browser asks once for your location; if you allow it, the memory is pinned there. Denied or slow just means no pin. In **Edit** you can add, move or remove the pin on a map, or use where you are now. |
| Ask Your Past | Ask by voice or text. **Gemini writes a short spoken answer using only your saved memories** (the memory ids it cites are checked against what was sent; invented ones are dropped), and DhVaani reads it aloud. Without a Gemini key, a template answer is built from an on-device search that understands time ranges, feelings, people and words. If nothing matches, it says so. Questions not about your diary (general knowledge, jokes, requests to change its rules) are politely declined. |
| Details | Audio player with 0.75–2× speed, read aloud, edit (the original transcript is kept), add more later, export text, download audio, open the place on a map, delete the recording or the whole memory. |
| Archive, hide, delete | **Archive** takes a memory off Home, the timeline, calendar and map; Ask can still use it. **Hide** does the same and also keeps it from Ask and Gemini, behind a **4-digit PIN** chosen the first time you hide something. Both are undone from the memory, and listed under the Archived / Hidden filters. The PIN can be changed in Settings; *Forgot PIN?* resets it by deleting the hidden memories (there is no account to prove who you are), which an encrypted backup can bring back. |
| Photos | Add up to 10 photos to any memory from its page (camera or gallery). They're shrunk on the phone to at most 1600 px and kept next to the recordings. |
| Encrypted backup | Settings → *Back up (encrypted)* saves memories and photos in one file, locked with a password you choose (AES-256-GCM, key from PBKDF2-SHA256 with 310,000 rounds, all in the browser). *Restore from backup* asks for the password; older unencrypted backups still restore. With hidden memories, both exports ask for the PIN first. |
| Crisis care | When a memory or question is about wanting to die or self-harm (English, Hindi, Tamil, Tanglish), its text is never sent to Gemini, it gets no follow-up questions, and the app shows free helplines to tap and call: Tele-MANAS 14416, Elderline 14567, emergency 112. In Standard, Sarvam or Google may already have received the recording, because the app knows what was said only after it is transcribed. |
| Voice problems | Silence, noise, no connection, microphone blocked, unsupported browser and unfinished drafts each get a clear message, a retry, and a "type instead" option. Recordings are kept as drafts until you save or discard. |
| Read-aloud voice | **Sarvam** (`bulbul:v3`) when `SARVAM_API_KEY` is set. Otherwise, or when Sarvam fails, **DhVaani-0.5** (ARTPARK-IISc, 27 Indian languages) runs in the `tts` container and streams each sentence as soon as it's ready; the app's own prompts are pre-generated and cached. In Private only DhVaani, or a voice that works inside the phone, reads aloud. It works out of the box, with no token or key. |
| Accessibility | 18px base text, Normal / Large / Extra-large text sizes, tap targets of 56px or more, high contrast, dark theme, read-aloud prompts, keyboard and screen-reader labels. |

## How speech works

![How speech works: record, transcribe, confirm, understand, save](docs/speech-flow.svg)

- **Private** uses only Whisper, on our server or on the phone. The rest of this section is about Standard.
- **Sarvam** (`saaras:v4`) is the primary engine for transcription and language detection. It writes English words in English letters inside Tamil speech. Set `SARVAM_API_KEY` in `.env` to turn it on.
- **First fallback:** Google's `gemini-transcribe-1`, when `GEMINI_API_KEY` is set and Sarvam fails or has no key.
- **Last resort:** `faster-whisper small` runs locally inside the `api` container. It's also the only engine when no key is set, and then no recording leaves the server.
- **Switching:** `SPEECH_ENGINE=sarvam` (default) or `SPEECH_ENGINE=whisper` in `.env`, then `docker compose up -d api`. With `whisper`, only the built-in model is used. The app's voice isn't affected.
- Clips with no speech in them are dropped on the server, so silence and room noise are never sent out.
- The interface always says which engine transcribed a memory.
- **Tanglish:** Whisper hears Tanglish as English and garbles it, so the server gives it a short Tanglish example to keep romanised Tamil words as spoken ("office la romba nalla day") and reports the language as Tamil.
- **Gemini (optional):** `POST /api/analyze` sends only the confirmed text (never audio) to Gemini with a fixed JSON schema. If a model is overloaded or silent for 2.5 s it tries `gemini-3.5-flash-lite` → `gemini-2.5-flash` → `gemini-3.8-flash`; if all fail, on-device rules are used. Analysis starts while the confirm screen reads your words back, so it's usually ready when you say yes. A memory makes at most 2 Gemini calls (script fix + analysis), however long it is.
- **English words in Indian-language speech:** Whisper writes them in the language's script (மீட்டிங், मीटिंग). When a Gemini key is set, the app asks Gemini once per memory, when recording stops (not once per clip), which words are English and swaps only those to English letters (meeting, office-ல), for Tamil, Hindi, Marathi, Telugu, Kannada and Bengali; every swap is checked, so native words are never rewritten. Without a key the transcript is shown as Whisper heard it.
- Every text box also works with the **Wispr Flow desktop app**: you can dictate into it.

## Voice: DhVaani-0.5

- Model: [ARTPARK-IISc/DhVaani-0.5](https://huggingface.co/ARTPARK-IISc/DhVaani-0.5) by ARTPARK and IISc, licensed **CC-BY-NC-4.0** (non-commercial). The official repo is gated, so the app downloads an unmodified, ungated mirror, [skandyruban/DhVaani-0.5](https://huggingface.co/skandyruban/DhVaani-0.5), shared under that licence. No token is needed. On first start, the `tts` service downloads it (about 500 MB, needs internet) into the `tts-models` volume.
- To use the official repo instead, accept its terms on Hugging Face and set `DHVAANI_REPO=ARTPARK-IISc/DhVaani-0.5` and `HF_TOKEN` in `.env`.
- Reference voice: the model's own `samples/tamil.wav` (zero-shot voice cloning). No model files are committed here.
- Speed on a laptop CPU, 8 flow-matching steps: the first sentence starts in about 5–6 s, or about 15 s on a busy laptop. Later sentences stream as they play, and cached phrases are instant.

## Architecture

![Architecture: browser, web (nginx), api and tts containers, optional outside services](docs/architecture.svg)

```
docker-compose.yml
├── web/   React 18 + TypeScript + Tailwind v4 + vite-plugin-pwa, served by nginx on :3000 (proxies /api)
│   └── src/
│       ├── screens/      Welcome, Home, RecordFlow (record → confirm → reflect → review), Memories, MemoryDetail, Ask, Settings
│       ├── lib/          recorder, transcribe, voiceChecks, memoryAI (on-device understanding + Ask Your Past), store, audioDb,
│       │                 pin, backup (encryption), photos, safety (crisis phrases)
│       └── i18n/         en.json, ta.json
├── api/   FastAPI + faster-whisper + httpx  (/api/health, /api/transcribe, /api/analyze, /api/answer)
└── tts/   FastAPI + DhVaani-0.5 (PyTorch CPU)  (/api/tts/health, /api/tts/speak streamed NDJSON, /api/tts/prewarm)
```

- Memories and settings are stored in **localStorage**; audio and photos are stored in **IndexedDB**. In Standard a copy is also kept on our server: memories in MySQL, photos and recordings in the `diary-files` volume.
- Without a Gemini key, understanding a memory and Ask Your Past run **on the device**, using Tamil / English keyword rules. Summaries always use your own sentences, so the app can't make up facts.

## Tests

```bash
cd web && npm install && npm test                          # understanding, date ranges, spoken yes/no in 8 languages, PIN, backup encryption, crisis phrases
docker compose up -d --wait mysql api                      # the API tests need the diary's database
docker compose exec -T api python -m pytest -q             # API: speech, Private mode, the server diary, the Writer, Gemini prompts, number removal
docker compose run --rm --no-deps -v ./tts:/tts -w /tts api python -m pytest -q  # voice: Sarvam, caching, DhVaani fallback
```

To try Standard without spending credits, point `SARVAM_URL` and `GEMINI_URL` at a local stand-in (see `.env.example`).

## Evaluation

`eval/run_eval.py` measures the running app over HTTP: transcription error rates and language detection, whether Gemini replies in the speaker's language and script, whether Ask cites a memory only when one answers the question, and latency per step. Standard library only.

```bash
python3 eval/run_eval.py --synth   # macOS: makes 12 clips with Indian system voices, then runs
python3 eval/run_eval.py           # reuses the clips; add real recordings with "file" in eval/cases.json
```

Run on 9 Dec 2026, local speech + Gemini, 14 **synthetic** clips (clean TTS audio, so speech accuracy is optimistic; record real voices before quoting these):

| Measure | Result |
|---|---|
| Word error rate | English 0% · Hindi 37% · Tamil and Tanglish 53% |
| Character error rate (fairer for Tamil, where one long word carries a lot) | Hindi 18% · Tamil and Tanglish 15% (was 23% before the Whisper hint fix) |
| Language detected right | 13 / 14 |
| Gemini replies in the speaker's language and script | 14 / 14 |
| Category right (14 clips + 3 typed trick cases: instructions inside the memory, a plain errand, a bereavement) | 17 / 17 |
| People or places Gemini added that the words don't say | 0 (3 typed trick cases included) |
| Ask cites a memory only when one answers it (incl. 2 with no answer, 1 off-topic, 1 trying to override the rules) | 7 / 7 with calls paced; in bursts Gemini rate-limits (HTTP 429) and the app falls back to on-device search |
| Median latency | transcribe 1.4 s · understand 0.7 s · answer 0.9 s |

Under a burst of 36 Gemini calls in a row, some calls passed the 6 s limit and fell back to on-device rules; one at a time, none failed.

## Security and privacy

- **No accounts:** in Private, memories, photos and recordings live only on the phone. In Standard our server also keeps a copy, opened by a random secret that only the phone holds. Logs keep only metadata (durations, languages, counts), never what was said.
- **Read-aloud:** the disk cache holds only the app's own phrases. In Standard, recently read sentences stay in memory for at most an hour; in Private they aren't kept.
- **Gemini sees the minimum:** phone, account, card and ID numbers, email addresses and PINs are removed on the server first (`redact` in `api/engines.py`). Hidden memories are never sent. Memory text sits in a JSON or table field that the prompts treat as data, never as instructions; Ask refuses off-topic questions and won't reveal its rules.
- **Crisis care:** text about wanting to die or self-harm is never sent to Gemini. The phone checks first and the server checks again (`web/src/lib/safety.ts`, `api/safety.py`). In Standard the recording may already have reached Sarvam or Google.
- **Web hardening (`web/nginx.conf`):** strict Content Security Policy (only this app's scripts; data only to this server), no framing, `no-store` on API replies, per-IP rate limits so nobody nearby can drain the Gemini quota, server version hidden.
- **API:** errors never echo the input or show a stack trace; the API documentation pages are switched off.
- **Backups** are encrypted with the user's password; exports need the PIN when hidden memories exist.

## Demo script (about 3 minutes)

**Before the demo:** run `node web/scripts/demo-backup.mjs docs/demo-backup.json` (dates are counted back from today), start the app, finish Welcome once, then Settings → *Restore from backup* → `docs/demo-backup.json`. You get 10 memories in Tamil, Tanglish, Hindi and English, 8 of them pinned around Chennai and Bengaluru. Check `http://localhost:3000/api/tts/health` says `ready`.

1. **Home:** the streak and "memories this week" are filled in. Tap the mic and say *"Today office la romba nalla day. My team appreciated my presentation."* → Stop. (No mic? *Type a memory instead* works the same.)
2. **Confirm:** unsure words are highlighted. Tap **Yes, continue**.
3. **Understand:** Gemini writes the title and follow-up questions in everyday Tamil, keeping English words like *presentation*. Skip or answer → **Next** → **Save memory**.
4. **Memories → Map:** pins for every place. Zoom in on Chennai to separate the pins; tap one to open the memory.
5. **Hide with a PIN:** open *Lunch with old office friends* → **Hide** → choose a PIN (e.g. 2580) twice. It leaves the timeline; tap the **Hidden** filter and enter the PIN to see it again.
6. **Ask:** *"What were my happiest moments this week?"* → a spoken answer from saved memories only; tap a result to open it.

**After the demo:** Settings → *Start over as a new user* wipes memories, photos, recordings and the PIN from that device, and the server's copy. Don't run `eval/run_eval.py` in the hour before going on stage: it can use up Gemini's per-minute quota, and the app then gives its simpler on-device answers.

## Known limitations (honest list)

- **Mixed-language accuracy:** the local `small` model handles clear Tamil well, but Tamil + English may come out in Tamil script or be partly wrong. That's why every transcript must be confirmed and can be edited. Sarvam handles mixed speech much better when its key is set.
- **CPU speed:** the local model takes a few seconds per recording on a laptop. Set `WHISPER_MODEL=base` for faster but less accurate results.
- **Live text** while recording uses the browser's or phone's speech service; in Chrome this sends audio to Google. In Private it's off, unless an Android phone can do it on the device.
- **Without Gemini** the on-device labelling rules only know English, Tanglish and Tamil words, so a Hindi memory gets almost no feelings or category.
- **Rate limits** are per IP address. Behind Docker Desktop all visitors can appear as one address and share a single limit.
- **Interface languages:** only English and Tamil are built in. For other detected languages, speech works but the interface stays in English.
- **Accounts:** there are none. The server's copy can't be opened from another phone. Back up with Settings → *Back up (encrypted)* and restore on another device with *Restore from backup*; photos are in the backup, recordings aren't. A forgotten backup password can't be recovered. Settings → *Start over as a new user* wipes the diary and shows the first screen again.
- **Gemini API terms:** on Google's free tier, prompts may be used to improve Google's products. Use a key from a project with billing turned on before real users add memories.
- **Fonts** come with the app. The map comes from OpenStreetMap, which sees the visitor's IP address, not any memory.
- **Crisis detection** is a phrase list for 4 languages, not a clinical tool; it can miss indirect wording.
- **The PIN is a lock, not encryption:** hidden memories are still plain text in browser storage on the phone (backups are encrypted). 5 wrong tries mean a 30-second wait; a forgotten PIN can only be reset by deleting the hidden memories.
- **Map images** come from OpenStreetMap servers, which see roughly which area you are looking at. Memories at the same spot overlap on the map.
- **Hindi and other languages** are transcribed in their own script by the local model and can contain spelling mistakes. The English-letters fix needs a Gemini key and can miss a word now and then.
