import base64
import binascii
import re

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

import engines

app = FastAPI(title="Voice Diary API")


@app.on_event("startup")
def startup():
    engines.threading.Thread(target=engines.warm_up, daemon=True).start()

LANG_RE = re.compile(r"^[a-z]{2}$")


class TranscribeIn(BaseModel):
    audio: str = Field(min_length=1, max_length=34_000_000)  # base64 of a <=25 MB WAV
    languages: list[str] | None = Field(default=None, max_length=12)


@app.get("/api/health")
def health():
    return {"ok": True, "engine": engines.engine_name(), "understanding": "gemini" if engines.gemini_key() else "local"}


@app.post("/api/transcribe")
def transcribe(body: TranscribeIn):
    langs = body.languages
    if langs and not all(LANG_RE.match(code) for code in langs):
        raise HTTPException(400, "languages must be 2-letter ISO 639-1 codes")
    try:
        wav = base64.b64decode(body.audio, validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(400, "audio must be base64")
    try:
        return engines.transcribe(wav, langs)
    except engines.AudioError as e:
        raise HTTPException(400, str(e))


class AnalyzeIn(BaseModel):
    text: str = Field(min_length=1, max_length=8000)
    uiLang: str = Field(default="en", pattern=r"^[a-z]{2}$")


@app.post("/api/analyze")
def analyze(body: AnalyzeIn):
    if not engines.gemini_key():
        raise HTTPException(503, "Gemini key not set")
    try:
        return engines.analyze_gemini(body.text, body.uiLang)
    except Exception as e:  # quota, auth, network, bad JSON: the app falls back to on-device rules
        engines.log.warning("Gemini analyze failed: %s", type(e).__name__)
        raise HTTPException(502, "Gemini unavailable")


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
    uiLang: str = Field(default="en", pattern=r"^[a-z]{2}$")
    today: str = Field(max_length=40)


@app.post("/api/answer")
def answer(body: AnswerIn):
    if not engines.gemini_key():
        raise HTTPException(503, "Gemini key not set")
    try:
        return engines.answer_gemini(body.question, [m.model_dump() for m in body.memories], body.uiLang, body.today)
    except Exception as e:
        engines.log.warning("Gemini answer failed: %s", type(e).__name__)
        raise HTTPException(502, "Gemini unavailable")
