import type { TranscribeResult } from './types';
import { markActivity } from './tts';
import { blobToWav16kBase64 } from './wav';

export class TranscribeError extends Error {
  constructor(public kind: 'network' | 'audio' | 'server', message: string) {
    super(message);
  }
}

export async function transcribeBlob(blob: Blob, languages: string[], prefer?: string): Promise<TranscribeResult> {
  markActivity();
  let audio: string;
  try {
    audio = await blobToWav16kBase64(blob);
  } catch {
    throw new TranscribeError('audio', 'Could not read the recording');
  }
  let res: Response;
  try {
    res = await fetch('/api/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audio, languages, prefer }),
      signal: AbortSignal.timeout(60_000), // a stalled server shows the retry / type-instead sheet, not an endless spinner
    });
  } catch {
    throw new TranscribeError('network', 'Could not reach the server');
  }
  if (res.status === 400) throw new TranscribeError('audio', await res.text());
  if (!res.ok) throw new TranscribeError(res.status >= 502 ? 'network' : 'server', `Server error ${res.status}`);
  return res.json();
}

export async function engineStatus(): Promise<{ engine: 'wispr' | 'local' | 'offline'; understanding: 'gemini' | 'local' }> {
  try {
    const r = await fetch('/api/health');
    if (!r.ok) throw new Error();
    const j = await r.json();
    return { engine: j.engine, understanding: j.understanding ?? 'local' };
  } catch {
    return { engine: 'offline', understanding: 'local' };
  }
}
