// Read-aloud with DhVaani-0.5 only (no system voice). The server streams one WAV per sentence
// as NDJSON; each plays as soon as it arrives, queued gap-free on one AudioContext.
import { fromB64 } from './backup';
import { getState } from './store';
import { apiUrl } from './api';

let ctx: AudioContext | null = null;
let session = 0;
let controller: AbortController | null = null;
let sources: AudioBufferSourceNode[] = [];
let waiters: (() => void)[] = [];

function audio() {
  if (!ctx) ctx = new AudioContext();
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

export function stopSpeaking() {
  session++;
  controller?.abort();
  controller = null;
  sources.forEach((s) => { try { s.stop(); } catch { /* already stopped */ } });
  sources = [];
  waiters.forEach((w) => w());
  waiters = [];
}

/** Speak and resolve when playback ends (or is stopped). If the voice service isn't ready, resolves silently. */
export async function speak(text: string): Promise<void> {
  stopSpeaking();
  if (!text.trim()) return;
  const mine = ++session;
  const c = audio();
  controller = new AbortController();
  let res: Response;
  try {
    res = await fetch(apiUrl('/api/tts/speak'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }), signal: controller.signal,
    });
  } catch {
    return;
  }
  if (!res.ok || !res.body) return;

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let playAt = 0;
  let last: Promise<void> = Promise.resolve();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        if (!line.trim()) continue;
        // atob, not fetch(data:): the CSP's connect-src 'self' blocks data: URLs, so nothing played in the Docker build.
        const bytes = fromB64(JSON.parse(line).audio).buffer;
        const decoded = await c.decodeAudioData(bytes);
        if (mine !== session) return;
        const src = c.createBufferSource();
        src.buffer = decoded;
        src.connect(c.destination);
        playAt = Math.max(playAt, c.currentTime + 0.05);
        src.start(playAt);
        playAt += decoded.duration;
        sources.push(src);
        last = new Promise((resolve) => { src.onended = () => resolve(); waiters.push(resolve); });
      }
    }
  } catch {
    return;
  }
  if (mine === session) await last;
}

/** Prompts the app speaks on its own follow the Read aloud setting; buttons the user taps call speak() directly. */
export const say = (text: string) => (getState().settings.readAloud ? speak(text) : Promise.resolve());

export type VoiceStatus = 'ready' | 'loading' | 'starting' | 'error' | 'offline';

export async function voiceStatus(): Promise<VoiceStatus> {
  try {
    const r = await fetch(apiUrl('/api/tts/health'));
    return r.ok ? (await r.json()).status : 'offline';
  } catch {
    return 'offline';
  }
}

/** Tell the voice service the user is busy (recording / transcribing) so background work pauses. */
export function markActivity() {
  fetch(apiUrl('/api/tts/activity'), { method: 'POST' }).catch(() => {});
}

/** Ask the server to pre-generate fixed prompts so they play instantly. */
export function prewarm(texts: string[]) {
  fetch(apiUrl('/api/tts/prewarm'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ texts }) }).catch(() => {});
}
