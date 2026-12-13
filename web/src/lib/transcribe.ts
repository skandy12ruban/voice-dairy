import type { SpeechEngine, TranscribeResult } from './types';
import { markActivity } from './tts';
import { blobToB64 } from './backup';
import { apiUrl } from './api';
import { getState } from './store';
import { diaryMode, modeHeader } from './diaryApi';
import { inCrisis } from './safety';
import { modelState, offlineAllowed, transcribeOffline } from './offlineAsr';

export class TranscribeError extends Error {
  constructor(public kind: 'network' | 'audio' | 'tooLong' | 'server', message: string) {
    super(message);
  }
}

export async function transcribeBlob(blob: Blob, languages: string[], prefer?: string, context?: string): Promise<TranscribeResult> {
  markActivity();
  if (!navigator.onLine) return offlineOr(new TranscribeError('network', 'No connection')); // don't wait for a fetch that can't work
  let audio: string;
  try {
    // The recorder's own Opus/WebM (or Safari's MP4) as is: the server decodes it. ~14x smaller than 16 kHz WAV, and no decode on the phone.
    audio = await blobToB64(blob);
  } catch {
    throw new TranscribeError('audio', 'Could not read the recording');
  }
  let res: Response;
  try {
    res = await fetch(apiUrl('/api/transcribe'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...modeHeader() },
      body: JSON.stringify({ audio, languages, prefer, context, engine: diaryMode() === 'private' ? 'whisper' : getState().settings.speechEngine }),
      // A stalled server shows the retry / type-instead sheet, not an endless spinner. At 24 kbps, bytes / 3 is about the
      // recording's length in ms: the server needs ~0.6x that, so a whole long memory (transcribed again) isn't cut off.
      signal: AbortSignal.timeout(Math.max(40_000, blob.size / 3)),
    });
  } catch {
    return offlineOr(new TranscribeError('network', 'Could not reach the server'));
  }
  if (res.status === 413) throw new TranscribeError('tooLong', await res.text()); // over the server's 4 minutes
  if (res.status === 400) throw new TranscribeError('audio', await res.text());
  if (res.status >= 502) return offlineOr(new TranscribeError('network', `Server error ${res.status}`));
  if (!res.ok) throw new TranscribeError('server', `Server error ${res.status}`);
  return res.json();

  // The phone's own Whisper is only for a phone with no network at all, once its model is downloaded and the person has
  // said yes (asked once per spell offline). Online, the server always transcribes; a server problem then shows as one
  // (retry / type instead), never as a silent switch. Its own failure counts as an audio problem, not "offline".
  async function offlineOr(e: TranscribeError): Promise<TranscribeResult> {
    if (navigator.onLine || (await modelState()) !== 'ready' || !(await offlineAllowed())) throw e;
    try {
      return await transcribeOffline(blob, languages, prefer, context);
    } catch (err) {
      throw new TranscribeError('audio', (err as Error)?.message ?? 'On-device transcription failed');
    }
  }
}

const INDIC = /[\u0900-\u0DFF]/;

/** One Gemini call per memory, not per clip: Whisper's text combined with the browser's live text (`live`) when there is
 *  some, else English words Whisper or Google wrote in an Indian script (மீட்டிங்) -> English letters.
 *  Unchanged when there is nothing to fix (Sarvam already writes English in English letters) or on any failure. */
export async function fixScript<T extends Pick<TranscribeResult, 'text' | 'words' | 'detectedLanguage' | 'engine' | 'fallbackReason'>>(r: T, live = ''): Promise<T> {
  const sarvamOnly = r.engine === 'sarvam' && !r.fallbackReason;
  const scriptFix = !!r.detectedLanguage && r.detectedLanguage !== 'en' && INDIC.test(r.text);
  if (diaryMode() === 'private' || inCrisis(r.text) || inCrisis(live)) return r;
  if (sarvamOnly || !r.text.trim() || !(live.trim() || scriptFix)) return r;
  try {
    const res = await fetch(apiUrl('/api/fix-script'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...modeHeader() },
      body: JSON.stringify({ text: r.text, language: r.detectedLanguage, words: r.words, live: live.trim() || undefined }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return r;
    const j = await res.json();
    return { ...r, text: j.text, words: j.words };
  } catch {
    return r;
  }
}

/** `engines`: what Settings may offer (sarvam only when the server allows it and has its key). */
export async function engineStatus(): Promise<{ engine: SpeechEngine | 'offline'; engines: ('sarvam' | 'whisper')[]; understanding: 'bedrock' | 'gemini' | 'local' }> {
  try {
    const r = await fetch(apiUrl('/api/health'), { headers: modeHeader() });
    if (!r.ok) throw new Error();
    const j = await r.json();
    return { engine: j.engine, engines: Array.isArray(j.engines) ? j.engines : [], understanding: j.understanding ?? 'local' };
  } catch {
    return { engine: 'offline', engines: [], understanding: 'local' };
  }
}
