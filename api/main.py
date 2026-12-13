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

import diary
import engines
import privacy
import writer
import places

# No /docs or /openapi.json: nothing about the API's internals is published.
app = FastAPI(title="Kural API", docs_url=None, redoc_url=None, openapi_url=None)
# The Android and iOS apps load the page from the device (these origins), not from this server, so calls need CORS.
app.add_middleware(CORSMiddleware, allow_origins=["https://localhost", "capacitor://localhost"], allow_methods=["GET", "POST", "PUT", "DELETE"], allow_headers=["Content-Type", "Authorization", "X-Diary-Mode"])
app.add_middleware(privacy.DiaryMode)
app.include_router(diary.router)
app.include_router(writer.router)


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
    engines.speech_choice()
    threading.Thread(target=engines.warm_up, daemon=True).start()

LANG_RE = re.compile(r"[a-z]{2}")  # used with fullmatch: "$" would accept a trailing newline
# Whisper is CPU-bound, so extra parallel clips only add latency (and starve /api/health): shed load instead.
busy = threading.BoundedSemaphore(int(os.getenv("MAX_TRANSCRIBES", "6")))


class TranscribeIn(BaseModel):
    audio: str = Field(min_length=1, max_length=11_000_000)  # base64 of 240 s of 16 kHz WAV; the app's Opus is ~14x smaller
    languages: list[str] | None = Field(default=None, max_length=12)
    prefer: str | None = Field(default=None, pattern=r"^[a-z]{2}$")  # language heard so far in this recording
    context: str | None = Field(default=None, max_length=300)  # the previous clip's last words, as a Whisper prompt
    engine: str | None = Field(default=None, pattern=r"^(sarvam|whisper)$")  # Settings' choice; the server's default when absent


@app.get("/api/health")
def health():
    return {"ok": True, "engine": engines.engine_name(), "engines": engines.speech_engines(),
            "understanding": engines.understanding(), "whisper": engines.whisper_state}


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
        return engines.transcribe(audio, langs, body.prefer, body.context, body.engine)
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
    live: str | None = Field(default=None, max_length=20000)  # the browser's live text for the same recording


@app.post("/api/fix-script")
def fix_script(body: FixScriptIn):
    """Whisper's transcript combined with the browser's live text, else English words Whisper wrote in an Indian script ->
    English letters. Once per memory (not per clip). Never fails: unchanged on any error."""
    r = {"text": body.text, "detectedLanguage": body.language, "words": [w.model_dump() for w in body.words]}
    fused = engines.fuse_live(r, body.live or "")
    if fused:
        return {"text": fused["text"], "words": fused["words"], "fused": True}
    r = engines.english_in_latin(r)
    return {"text": r["text"], "words": r["words"], "fused": False}


class AnalyzeIn(BaseModel):
    text: str = Field(min_length=1, max_length=8000)
    replyLang: str = Field(default="en", pattern=r"^[a-z]{2}$")  # the user's spoken language
    now: str = Field(default="", max_length=40)  # the phone's local time, "YYYY-MM-DDTHH:MM Weekday", to place reminders


def call_gemini(name: str, fn, *args):
    if engines.understanding() == "local":
        raise HTTPException(503, "No Bedrock or Gemini key set")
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
    recordedAt: str | None = Field(default=None, max_length=120)  # town and city of the GPS pin (places.py), not the words
    told: str | None = Field(default=None, max_length=40)  # the day it was recorded; `date` is the day it is about
    tags: list[str] = Field(default=[], max_length=16)  # hidden search words from analyze, in several languages


class EarlierTurn(BaseModel):
    question: str = Field(max_length=500)
    answer: str = Field(max_length=800)


class AnswerIn(BaseModel):
    question: str = Field(min_length=1, max_length=500)
    earlier: list[EarlierTurn] = Field(default=[], max_length=3)  # the conversation so far, for follow-ups ("who was with me?")
    memories: list[MemoryBrief] = Field(max_length=120)
    replyLang: str = Field(default="en", pattern=r"^[a-z]{2}$")  # the user's spoken language
    today: str = Field(max_length=40)


class PlaceIn(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    lang: str = Field(default="en", pattern=r"^[a-z]{2}$")


@app.post("/api/place")  # POST: the location stays out of access logs
def place(body: PlaceIn):
    try:
        return {"name": engines.place_name(body.lat, body.lon, body.lang)}
    except Exception as e:
        engines.log.warning("place lookup failed: %s", type(e).__name__)
        raise HTTPException(502, "place lookup failed")


@app.post("/api/answer")
def answer(body: AnswerIn):
    return call_gemini("answer", engines.answer_gemini, body.question, [m.model_dump() for m in body.memories], body.replyLang, body.today,
                       [e.model_dump() for e in body.earlier])


class IdeasIn(BaseModel):
    memories: list[MemoryBrief] = Field(min_length=1, max_length=20)
    replyLang: str = Field(default="en", pattern=r"^[a-z]{2}$")  # the app's language: the questions show on Home
    today: str = Field(max_length=40)


@app.post("/api/ideas")
def ideas(body: IdeasIn):
    return call_gemini("ideas", engines.ideas_gemini, [m.model_dump() for m in body.memories], body.replyLang, body.today)


class PlaceNamesIn(BaseModel):
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)


@app.post("/api/place-names")
def place_names(body: PlaceNamesIn):
    """GPS -> town and city names Ask can search, offline (places.py); /api/place is the "City, State" shown on a memory. POST: a location is not put in a URL, where logs keep it."""
    try:
        return {"names": places.names_near(body.lat, body.lon)}
    except OSError:  # place data missing (a dev run outside the image): the memory just has no place names
        raise HTTPException(503, "place names unavailable")
