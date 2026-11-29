"""Speech engines: Wispr Flow (when WISPR_FLOW_API_KEY is set) with a local faster-whisper fallback."""
import base64
import io
import logging
import os
import wave
from functools import lru_cache

import httpx
import numpy as np

log = logging.getLogger("engines")

WISPR_URL = "https://platform-api.wisprflow.ai/api/v1/dash/api"
DEFAULT_LANGS = ["ta", "en", "hi", "te", "kn", "ml", "bn", "mr"]
SILENCE_PEAK = 0.02  # peak amplitude (0..1) below which we treat the clip as silence


class AudioError(ValueError):
    pass


def wispr_key() -> str:
    return os.getenv("WISPR_FLOW_API_KEY", "").strip()


def engine_name() -> str:
    return "wispr" if wispr_key() else "local"


def decode_wav(data: bytes) -> np.ndarray:
    """16-bit PCM mono 16 kHz WAV -> float32 samples in [-1, 1]."""
    try:
        with wave.open(io.BytesIO(data)) as w:
            if w.getsampwidth() != 2 or w.getnchannels() != 1 or w.getframerate() != 16000:
                raise AudioError("audio must be 16 kHz mono 16-bit WAV")
            frames = w.readframes(w.getnframes())
    except wave.Error as e:
        raise AudioError(f"invalid WAV: {e}") from e
    return np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0


def silent_result(engine: str) -> dict:
    return {"text": "", "detectedLanguage": None, "engine": engine, "words": [], "silent": True}


def transcribe(wav: bytes, langs: list[str] | None) -> dict:
    samples = decode_wav(wav)
    if samples.size == 0 or float(np.max(np.abs(samples))) < SILENCE_PEAK:
        return silent_result(engine_name())
    candidates = langs or DEFAULT_LANGS
    if wispr_key():
        try:
            return transcribe_wispr(wav, candidates)
        except Exception as e:  # network, auth, quota: never lose the recording, fall back
            log.warning("Wispr Flow failed, using local engine: %s", e)
            result = transcribe_local(samples, candidates)
            result["fallbackReason"] = "wispr_unavailable"
            return result
    return transcribe_local(samples, candidates)


def transcribe_wispr(wav: bytes, candidates: list[str]) -> dict:
    body = {"audio": base64.b64encode(wav).decode(), "language": candidates}
    r = httpx.post(WISPR_URL, json=body, headers={"Authorization": f"Bearer {wispr_key()}"}, timeout=60)
    r.raise_for_status()
    data = r.json()
    text = (data.get("text") or "").strip()
    # Wispr returns no confidence scores, so no words are flagged as unsure.
    return {"text": text, "detectedLanguage": data.get("detected_language"), "engine": "wispr", "words": [], "silent": not text}


@lru_cache(maxsize=1)
def local_model():
    from faster_whisper import WhisperModel

    return WhisperModel(os.getenv("WHISPER_MODEL", "small"), device="cpu", compute_type="int8", download_root="/models")


def transcribe_local(samples: np.ndarray, candidates: list[str]) -> dict:
    model = local_model()
    _, _, all_probs = model.detect_language(samples)
    allowed = [(lang, p) for lang, p in all_probs if lang in candidates]
    lang, prob = max(allowed, key=lambda x: x[1]) if allowed else all_probs[0]
    # vad_filter drops non-speech audio, so Whisper can't "hear" words in silence or room noise.
    segments, _ = model.transcribe(samples, language=lang, word_timestamps=True, beam_size=5, condition_on_previous_text=False, vad_filter=True)
    segments = list(segments)
    words = [{"w": w.word.strip(), "p": round(w.probability, 3)} for s in segments for w in (s.words or []) if w.word.strip()]
    text = " ".join(s.text.strip() for s in segments).strip()
    n = max(len(segments), 1)
    return {
        "text": text,
        "detectedLanguage": lang,
        "languageProb": round(float(prob), 3),
        "engine": "local",
        "words": words,
        "noSpeechProb": round(sum(s.no_speech_prob for s in segments) / n, 3) if segments else 1.0,
        "avgLogprob": round(sum(s.avg_logprob for s in segments) / n, 3) if segments else None,
        "silent": not text,
    }
