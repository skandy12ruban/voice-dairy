import { markActivity } from './tts';
import { toB64 } from './backup';
import { apiUrl } from './api';
export class TranscribeError extends Error {
    kind;
    constructor(kind, message) {
        super(message);
        this.kind = kind;
    }
}
export async function transcribeBlob(blob, languages, prefer, context) {
    markActivity();
    let audio;
    try {
        // The recorder's own Opus/WebM (or Safari's MP4) as is: the server decodes it. ~14x smaller than 16 kHz WAV, and no decode on the phone.
        audio = toB64(new Uint8Array(await blob.arrayBuffer()));
    }
    catch {
        throw new TranscribeError('audio', 'Could not read the recording');
    }
    let res;
    try {
        res = await fetch(apiUrl('/api/transcribe'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audio, languages, prefer, context }),
            signal: AbortSignal.timeout(60_000), // a stalled server shows the retry / type-instead sheet, not an endless spinner
        });
    }
    catch {
        throw new TranscribeError('network', 'Could not reach the server');
    }
    if (res.status === 400)
        throw new TranscribeError('audio', await res.text());
    if (!res.ok)
        throw new TranscribeError(res.status >= 502 ? 'network' : 'server', `Server error ${res.status}`);
    return res.json();
}
const INDIC = /[\u0900-\u0DFF]/;
/** English words Whisper wrote in an Indian script (மீட்டிங்) -> English letters. One Gemini call per memory, not per clip.
 *  Unchanged when there is nothing to fix or on any failure. */
export async function fixScript(r) {
    if (!r.detectedLanguage || r.detectedLanguage === 'en' || !INDIC.test(r.text))
        return r;
    try {
        const res = await fetch(apiUrl('/api/fix-script'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: r.text, language: r.detectedLanguage, words: r.words }),
            signal: AbortSignal.timeout(8000),
        });
        if (!res.ok)
            return r;
        const j = await res.json();
        return { ...r, text: j.text, words: j.words };
    }
    catch {
        return r;
    }
}
export async function engineStatus() {
    try {
        const r = await fetch(apiUrl('/api/health'));
        if (!r.ok)
            throw new Error();
        const j = await r.json();
        return { engine: j.engine, understanding: j.understanding ?? 'local' };
    }
    catch {
        return { engine: 'offline', understanding: 'local' };
    }
}
