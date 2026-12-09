"""DhVaani-0.5 (ARTPARK-IISc) text-to-speech, streamed sentence by sentence.

Downloaded on first start into a volume from an ungated CC-BY-NC-4.0 mirror of the official (gated)
ARTPARK-IISc/DhVaani-0.5, so no token is needed. Set DHVAANI_REPO + HF_TOKEN to use the official repo.
"""
import base64
import hashlib
import json
import logging
import os
import queue
import re
import sys
import threading
import time
from pathlib import Path

from fastapi.middleware.cors import CORSMiddleware
from fastapi import FastAPI, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

log = logging.getLogger("tts")
REPO = os.getenv("DHVAANI_REPO") or "skandyruban/DhVaani-0.5"
MODEL_DIR = Path("/models/dhvaani")
CACHE = Path("/models/tts-cache")
# Reference voice: the Tamil sample shipped in the official repo, transcript verified with Whisper.
REF_WAV = MODEL_DIR / "samples" / "tamil.wav"
REF_TEXT = "என் சித்தப்பா தஞ்சையில் இருக்கிறார்."
STEPS = int(os.getenv("DHVAANI_STEPS") or 8)  # 8 ≈ real time on a laptop CPU; 16 = higher quality, ~2.5x slower

app = FastAPI(title="Voice Diary TTS")
# The Android and iOS apps load the page from the device (these origins), not from this server, so calls need CORS.
app.add_middleware(CORSMiddleware, allow_origins=["https://localhost", "capacitor://localhost"], allow_methods=["GET", "POST"], allow_headers=["Content-Type"])
state = {"status": "starting", "error": None}
model = None
lock = threading.Lock()  # one synthesis at a time on CPU
live_waiting = 0  # live /speak sentences queued or running; background prewarm yields to them
last_live = 0.0   # monotonic time of the last live request
IDLE_S = 8.0      # prewarm only after this long without live speech
MAX_CACHE = int(os.getenv("TTS_CACHE_MAX", "1500"))  # ~240 KB per sentence: caps the volume near 350 MB
count_lock = threading.Lock()  # live_waiting += 1 is not atomic across request threads
prewarm_q: queue.Queue[str] = queue.Queue(maxsize=500)
prewarm_pending: set[str] = set()


def load():
    global model
    token = os.getenv("HF_TOKEN", "").strip() or None  # only needed for the gated official repo
    state.update(status="loading")
    try:
        from huggingface_hub import snapshot_download

        try:  # already in the volume: start without asking the Hub
            snapshot_download(REPO, local_dir=MODEL_DIR, token=token, local_files_only=True)
        except Exception:
            snapshot_download(REPO, local_dir=MODEL_DIR, token=token)
        sys.path.insert(0, str(MODEL_DIR))
        import torch

        # The other half of the cores; Whisper (api container) uses the first half.
        cpus = os.cpu_count() or 2
        torch.set_num_threads(int(os.getenv("TTS_THREADS") or 0) or max(1, cpus - cpus // 2))
        torch.set_num_interop_threads(1)
        from dhvaani import DhVaani

        model = DhVaani(model_dir=MODEL_DIR, device="cpu")
        CACHE.mkdir(parents=True, exist_ok=True)
        state.update(status="ready")
    except Exception as e:  # no network, or bad token for the official repo
        log.exception("DhVaani failed to load")
        state.update(status="error", error=type(e).__name__)


@app.on_event("startup")
def startup():
    threading.Thread(target=load, daemon=True).start()
    threading.Thread(target=prewarm_worker, daemon=True).start()


def split_sentences(text: str, max_len: int = 200) -> list[str]:
    """Sentences (then commas) so the first audio arrives quickly and each chunk stays short."""
    text = re.sub(r"\s+", " ", text).strip()
    out: list[str] = []
    for s in re.split(r"(?<=[.!?।])\s+", text):
        while len(s) > max_len:
            cut = s.rfind(",", 0, max_len)
            cut = cut if cut > 40 else s.rfind(" ", 0, max_len)
            cut = cut if cut > 0 else max_len
            out.append(s[: cut + 1].strip())
            s = s[cut + 1 :].strip()
        if s:
            out.append(s)
    return [s for s in out if re.search(r"\w", s)]  # "..." or emoji alone would cost ~4 s of CPU for junk audio


def synth(sentence: str) -> bytes:
    key = hashlib.sha1(f"{STEPS}|{REF_TEXT}|{sentence}".encode()).hexdigest()
    path = CACHE / f"{key}.wav"
    if path.exists():
        path.touch()  # least-recently-used eviction below goes by mtime
        return path.read_bytes()
    with lock:
        if not path.exists():
            tmp = CACHE / f"{key}.tmp.wav"
            model.synthesize(sentence, REF_WAV, REF_TEXT, str(tmp), num_step=STEPS)
            tmp.rename(path)
            for old in sorted(CACHE.glob("*.wav"), key=lambda f: f.stat().st_mtime)[:-MAX_CACHE]:
                old.unlink(missing_ok=True)
    return path.read_bytes()


@app.get("/health")
def health():
    return state


class SpeakIn(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


@app.post("/speak")
def speak(body: SpeakIn):
    if state["status"] != "ready":
        raise HTTPException(503, state["status"])
    parts = split_sentences(body.text)[:40]

    def stream():
        global live_waiting, last_live
        # NDJSON: one line per sentence, each a complete 24 kHz WAV, sent as soon as it is ready.
        for p in parts:
            with count_lock:
                live_waiting += 1
                last_live = time.monotonic()
            try:
                audio = synth(p)
            except Exception:
                log.exception("synthesis failed")
                continue
            finally:  # released before the yield: a client that disconnects while we're suspended there must not pin the counter
                with count_lock:
                    live_waiting -= 1
                    last_live = time.monotonic()
            yield json.dumps({"audio": base64.b64encode(audio).decode()}) + "\n"

    return StreamingResponse(stream(), media_type="application/x-ndjson")


@app.post("/activity")
def activity():
    """The browser pings this when the user records or transcribes, so background prewarm leaves Whisper the CPU."""
    global last_live
    last_live = time.monotonic()
    return {"ok": True}


class PrewarmIn(BaseModel):
    texts: list[str] = Field(max_length=200)


@app.post("/prewarm")
def prewarm(body: PrewarmIn):
    """Pre-generate fixed prompts in the background so they play instantly later."""
    if state["status"] != "ready":
        raise HTTPException(503, state["status"])
    queued = 0
    for s in (s for t in body.texts[:200] for s in split_sentences(t[:600])):
        if s in prewarm_pending:
            continue
        try:
            prewarm_q.put_nowait(s)
        except queue.Full:
            break
        prewarm_pending.add(s)
        queued += 1
    return {"queued": queued}


def prewarm_worker():
    """One background worker (not a thread per request), so repeated /prewarm calls can't pile up threads."""
    while True:
        s = prewarm_q.get()
        # Only use the CPU when nobody is talking to the app: live speech (and the user's
        # recordings, which happen around it) must never queue behind background work.
        while live_waiting or time.monotonic() - last_live < IDLE_S:
            time.sleep(0.5)
        try:
            synth(s)
        except Exception:
            log.exception("prewarm failed")
        finally:
            prewarm_pending.discard(s)
