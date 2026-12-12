import type { TranscribeResult } from './types';
import { markActivity } from './tts';
import { toB64 } from './backup';
import { apiUrl } from './api';

export class TranscribeError extends Error {
  constructor(public kind: 'network' | 'audio' | 'server', message: string) {
    super(message);
  }
}

export async function transcribeBlob(blob: Blob, languages: string[], prefer?: string, context?: string): Promise<TranscribeResult> {
  markActivity();
  let audio: string;
  try {
    // The recorder's own Opus/WebM (or Safari's MP4) as is: the server decodes it. ~14x smaller than 16 kHz WAV, and no decode on the phone.
    audio = toB64(new Uint8Array(await blob.arrayBuffer()));
  } catch {
    throw new TranscribeError('audio', 'Could not read the recording');
  }
  let res: Response;
  try {
    res = await fetch(apiUrl('/api/transcribe'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audio, languages, prefer, context }),
      // A stalled server shows the retry / type-instead sheet, not an endless spinner. 200 KB is about a minute of speech.
      signal: AbortSignal.timeout(blob.size > 200_000 ? 60_000 : 20_000),
    });
  } catch {
    throw new TranscribeError('network', 'Could not reach the server');
  }
  if (res.status === 400) throw new TranscribeError('audio', await res.text());
  if (!res.ok) throw new TranscribeError(res.status >= 502 ? 'network' : 'server', `Server error ${res.status}`);
  return res.json();
}

const INDIC = /[\u0900-\u0DFF]/;

/** English words Whisper wrote in an Indian script (மீட்டிங்) -> English letters. One Gemini call per memory, not per clip.
 *  Unchanged when there is nothing to fix or on any failure. */
export async function fixScript<T extends { text: string; words: { w: string; p: number }[]; detectedLanguage: string | null }>(r: T): Promise<T> {
  if (!r.detectedLanguage || r.detectedLanguage === 'en' || !INDIC.test(r.text)) return r;
  try {
    const res = await fetch(apiUrl('/api/fix-script'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: r.text, language: r.detectedLanguage, words: r.words }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return r;
    const j = await res.json();
    return { ...r, text: j.text, words: j.words };
  } catch {
    return r;
  }
}

export async function engineStatus(): Promise<{ engine: 'wispr' | 'local' | 'offline'; understanding: 'gemini' | 'local' }> {
  try {
    const r = await fetch(apiUrl('/api/health'));
    if (!r.ok) throw new Error();
    const j = await r.json();
    return { engine: j.engine, understanding: j.understanding ?? 'local' };
  } catch {
    return { engine: 'offline', understanding: 'local' };
  }
}
