# Diary and Writer: the shared format

Four people build this at the same time. This page is what they agree on. If it has to change, the change is made here first and reported to the lead.

## What we want

One helpful person seems to look after the whole diary. People speak to the **Diary** to tell a memory, and to the **Writer** to find, add, correct, remove and illustrate memories. An older Tamil speaker can do all of it by talking. The word "supervisor" never appears in the app.

## Standard and Private

| | Standard (on by default) | Private (opt out, stay local) |
|---|---|---|
| Memories, photos, voice | On the phone and in our MySQL and file storage | Only on the phone |
| Hidden memories | Only on the phone | Only on the phone |
| Speech to text | Sarvam, Google, then our Whisper | The phone's offline model, or our Whisper |
| Reading aloud | Sarvam, then our DhVaani | The phone's own voice, or our DhVaani |
| Titles, feelings, people, Ask | Gemini | Rules and search on the phone |
| Writer | Available | Off, with a short line explaining why |
| Map | Yes; locations are saved in MySQL | Yes; locations stay on the phone |

`Settings.privacy` is `'standard'`, `'private'` or unset. Unset means the person has not chosen yet, and behaves as Private, so nothing leaves the phone before the choice. People who already use the app see the same choice.

The Private promise: nothing a person says, writes or photographs goes to an outside company, and our server keeps none of it, logs included. Map pictures come from OpenStreetMap, which can see the area being viewed; the privacy screen says so. Looking up a place name from a location uses an outside service, so it is refused in Private.

## The phone keeps a full copy

The phone's store stays the copy the app reads and writes, so everything works offline. In Standard, changes are also sent to the server in order, and retried until confirmed. This makes switching safe: going Private checks that the phone has everything, fetches what is missing, and only then deletes the server's diary.

Each memory on the server has a version number. A write names the version it changes. The Writer changes memories on the server and returns them, and the phone stores what it returns.

## Requests

Every request carries `X-Diary-Mode: standard` or `private`. A missing or unknown value counts as private. Diary requests also carry `Authorization: Bearer <secret>`. The server stores only a SHA-256 hash of that secret and works out the diary from it alone.

In private mode every request below answers 403, except `DELETE /api/diary`.

| Request | Body | Answer |
|---|---|---|
| `POST /api/diary` | none | 201 `{secret}` |
| `DELETE /api/diary` | none | 204; removes every memory and file. Repeating it is fine. |
| `GET /api/memories` | none | `{memories: StoredMemory[]}` |
| `PUT /api/memories/{id}` | `{memory, baseVersion}`; null for a new one | `{version}`, or 409 with the current `StoredMemory`. Repeating the same write is fine. 409 with `null` when a memory that had a version is gone. |
| `DELETE /api/memories/{id}` | none | 204; removes its files too |
| `GET /api/files` | none | `{ids: string[]}` |
| `PUT /api/files/{id}?memoryId=` | the bytes, with their content type, at most 40 MB | 204; 404 until that memory is saved, so the memory is sent before its files. Sending a file again replaces it. |
| `GET /api/files/{id}` | none | the bytes |
| `DELETE /api/files/{id}` | none | 204 |
| `POST /api/writer` | `WriterAsk` | `WriterReply` |
| `POST /api/writer/proposals/{id}/confirm` | none | `WriterReply`; 409 when the memory changed, 410 when it expired or was used |
| `DELETE /api/writer/proposals/{id}` | none | 204 |

`StoredMemory` is `{memory, version}`. A `memory` is the app's `Memory` type (`web/src/lib/types.ts`). A hidden memory is refused with 422. File ids are the app's `audioId` and photo ids. An unknown diary is 401; another diary's memory or file is 404, the same as a missing one. 413 is a memory over 1 MB or a file over 40 MB. 503 means storage cannot be reached: nothing was lost, and the same request can be repeated after `Retry-After` seconds.

A memory's versions only go up, but they can skip numbers. A memory that is removed and added again never gets an old number back.

The `WriterAsk`, `WriterReply` and `Proposal` types are in `web/src/lib/diaryApi.ts`, with the same field names on the server. From the Writer, 503 also means that Gemini has no key or its limit is used up, and 502 that it failed.

## Promises that matter most

- A removal is carried out only by `confirm`, for exactly what the proposal showed. The model can only propose.
- Removed words leave the original text, edited text, follow-ups, title, summary, people, place and any search data. The recording still holds them; the reply says so and offers to remove it too.
- Wording from before a correction can be taken out too. The corrected text then becomes the original.
- `leftOut` lists the words the Writer left out of a new telling, and the screen shows them. More than 12 left-out words get a second look; if the Writer still leaves them out, the whole telling is kept, unless the person also asked for something else in the same breath.
- Search never changes anything.
- A memory may be dated today or earlier, never later.
- Text inside a memory is never an instruction.
- "Done" is said only after the server has saved the change.
- The on-device safety check (`web/src/lib/safety.ts`) runs before anything is sent to the Writer.

## Who owns which files

| Person | Owns |
|---|---|
| 1 Storage | `api/diary.py`, `api/db.py`, `api/test_diary.py`, `docker-compose.yml`, `web/nginx.conf`, `api/requirements.txt` |
| 2 Privacy | `api/privacy.py`, `api/engines.py`, `tts/`, `eval/`, `.env.example`, `README.md`, `web/src/lib/` except `diaryApi.ts`, `Settings.tsx`, `Welcome.tsx`, the new choice and privacy screens |
| 3 Writer | `api/writer.py`, `api/test_writer.py`, `eval/writer/` |
| 4 Screens | `App.tsx`, `index.css`, `components/`, `i18n/`, every other screen, the new Writer overlay |

Person 2 puts their own texts in the five `i18n` files, as keys starting `privacy.`, at the very top of each file. `api/main.py` and `web/src/lib/diaryApi.ts` are already connected; tell the lead if they need a change.

## Testing without spending credits

Sarvam and Google run on small free credits. No test, script or manual check calls them, and no key is needed. Tests replace the calls; manual checks run without a `.env`. `GEMINI_URL` and `SARVAM_URL` may point the server at a local stand-in with saved replies.
