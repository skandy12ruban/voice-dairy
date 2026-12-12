import base64
import binascii
import os
import re
import threading

from fastapi.middleware.cors import CORSMiddleware
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

import engines

# No /docs or /openapi.json: nothing about the API's internals is published.
app = FastAPI(title="Voice Diary API", docs_url=None, redoc_url=None, openapi_url=None)
# The Android and iOS apps load the page from the device (these origins), not from this server, so calls need CORS.
app.add_middleware(CORSMiddleware, allow_origins=["https://localhost", "capacitor://localhost"], allow_methods=["GET", "POST"], allow_headers=["Content-Type"])


@app.exception_handler(RequestValidationError)
def bad_request(_: Request, e: RequestValidationError):
    # FastAPI's default echoes the rejected input (a memory's text) back; name only the fields.
    return JSONResponse({"detail": "invalid request", "fields": [".".join(map(str, x["loc"][1:])) for x in e.errors()]}, status_code=422)


@app.exception_handler(Exception)
def server_error(_: Request, e: Exception):
    engines.log.error("unhandled %s", type(e).__name__)  # the type only: messages can quote user data
    return JSONResponse({"detail": "server error"}, status_code=500)


@app.on_event("startup")
def startup():
    threading.Thread(target=engines.warm_up, daemon=True).start()

LANG_RE = re.compile(r"[a-z]{2}")  # used with fullmatch: "$" would accept a trailing newline
# Whisper is CPU-bound, so extra parallel clips only add latency (and starve /api/health): shed load instead.
busy = threading.BoundedSemaphore(int(os.getenv("MAX_TRANSCRIBES", "6")))


class TranscribeIn(BaseModel):
    audio: str = Field(min_length=1, max_length=11_000_000)  # base64 of 240 s of 16 kHz WAV; the app's Opus is ~14x smaller
    languages: list[str] | None = Field(default=None, max_length=12)
    prefer: str | None = Field(default=None, pattern=r"^[a-z]{2}$")  # language heard so far in this recording
    context: str | None = Field(default=None, max_length=300)  # the previous clip's last words, as a Whisper prompt


@app.get("/api/health")
def health():
    return {"ok": True, "engine": engines.engine_name(), "understanding": "gemini" if engines.gemini_key() else "local", "whisper": engines.whisper_state}


@app.post("/api/transcribe")
def transcribe(body: TranscribeIn):
    langs = body.languages
    if langs and not all(LANG_RE.fullmatch(code) for code in langs):
        raise HTTPException(400, "languages must be 2-letter ISO 639-1 codes")
    try:
        audio = base64.b64decode(body.audio, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(400, "audio must be base64")
    if not busy.acquire(blocking=False):
        raise HTTPException(503, "busy, try again in a few seconds", headers={"Retry-After": "5"})
    try:
        return engines.transcribe(audio, langs, body.prefer, body.context)
    except engines.AudioError as e:
        raise HTTPException(413 if isinstance(e, engines.AudioTooLong) else 400, str(e))
    finally:
        busy.release()


class Word(BaseModel):
    w: str = Field(max_length=100)
    p: float


class FixScriptIn(BaseModel):
    text: str = Field(min_length=1, max_length=20000)
    language: str | None = Field(default=None, pattern=r"^[a-z]{2}$")
    words: list[Word] = Field(default=[], max_length=5000)


@app.post("/api/fix-script")
def fix_script(body: FixScriptIn):
    """English words Whisper wrote in an Indian script -> English letters, once per memory (not per clip). Never fails: unchanged on any error."""
    r = engines.english_in_latin({"text": body.text, "detectedLanguage": body.language, "words": [w.model_dump() for w in body.words]})
    return {"text": r["text"], "words": r["words"]}


class AnalyzeIn(BaseModel):
    text: str = Field(min_length=1, max_length=8000)
    replyLang: str = Field(default="en", pattern=r"^[a-z]{2}$")  # the user's spoken language
    now: str = Field(default="", max_length=40)  # the phone's local time, "YYYY-MM-DDTHH:MM Weekday", to place reminders


def call_gemini(name: str, fn, *args):
    if not engines.gemini_key():
        raise HTTPException(503, "Gemini key not set")
    try:
        return fn(*args)
    except Exception as e:  # quota, auth, network, bad JSON: the app falls back to on-device rules
        # RuntimeError carries only "model: HTTP status"; other errors may hold request details, so just their type.
        engines.log.warning("Gemini %s failed: %s %s", name, type(e).__name__, e if isinstance(e, RuntimeError) else "")
        raise HTTPException(502, "Gemini unavailable")


@app.post("/api/analyze")
def analyze(body: AnalyzeIn):
    return call_gemini("analyze", engines.analyze_gemini, body.text, body.replyLang, body.now)


class MemoryBrief(BaseModel):
    id: str = Field(max_length=80)
    date: str = Field(max_length=40)
    title: str = Field(max_length=120)
    text: str = Field(max_length=600)
    emotions: list[str] = Field(default=[], max_length=10)
    place: str | None = Field(default=None, max_length=120)


class AnswerIn(BaseModel):
    question: str = Field(min_length=1, max_length=500)
    memories: list[MemoryBrief] = Field(max_length=120)
    replyLang: str = Field(default="en", pattern=r"^[a-z]{2}$")  # the user's spoken language
    today: str = Field(max_length=40)


@app.post("/api/answer")
def answer(body: AnswerIn):
    return call_gemini("answer", engines.answer_gemini, body.question, [m.model_dump() for m in body.memories], body.replyLang, body.today)
