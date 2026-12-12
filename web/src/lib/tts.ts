// Read-aloud with DhVaani-0.5. The server streams one WAV per sentence as NDJSON; each plays as soon as it
// arrives, queued gap-free on one AudioContext. When the server can't be reached, the device's own voice speaks
// instead (Android: DeviceVoice plugin; browsers: speechSynthesis), only if it has a voice for the text's language.
import { useSyncExternalStore } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { fromB64 } from './backup';
import { getState } from './store';
import { apiUrl } from './api';
import { langInfo } from './languages';

const DeviceVoice = registerPlugin<{ speak(o: { text: string; lang: string }): Promise<void>; stop(): Promise<void> }>('DeviceVoice');

// Each Indian language in the app has its own script, so the text itself says which voice to use.
const SCRIPTS: [RegExp, string][] = [
  [/[\u0B80-\u0BFF]/, 'ta'], [/[\u0C00-\u0C7F]/, 'te'], [/[\u0C80-\u0CFF]/, 'kn'],
  [/[\u0D00-\u0D7F]/, 'ml'], [/[\u0980-\u09FF]/, 'bn'], [/[\u0900-\u097F]/, 'hi'],
];

/** Language code for reading `text` aloud. Devanagari is Hindi unless the person speaks Marathi. */
export function textLang(text: string, speechLang: string): string {
  const hit = SCRIPTS.find(([re]) => re.test(text))?.[1];
  if (!hit) return 'en';
  return hit === 'hi' && speechLang === 'mr' ? 'mr' : hit;
}

async function deviceSpeak(text: string, mine: number): Promise<void> {
  if (mine !== session) return; // stopped, or a newer speak() took over
  const lang = langInfo(textLang(text, getState().settings.speechLang)).bcp47;
  if (Capacitor.getPlatform() === 'android') {
    await DeviceVoice.speak({ text, lang }).catch(() => { /* no voice for this language: stay silent */ });
    return;
  }
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
  if (!synth) return;
  // Without a matching voice the browser would read Tamil with an English voice; silence is better.
  const voices = synth.getVoices();
  if (voices.length && !voices.some((v) => v.lang.replace('_', '-').toLowerCase().startsWith(lang.slice(0, 2)))) return;
  setAudioSession('playback');
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang;
  await new Promise<void>((resolve) => { u.onend = u.onerror = () => resolve(); waiters.push(resolve); synth.speak(u); });
}

let ctx: AudioContext | null = null;
let session = 0;
let controller: AbortController | null = null;
let sources: AudioBufferSourceNode[] = [];
let waiters: (() => void)[] = [];
let speaking: string | null = null; // the text being read, so its button can show "stop"
const listeners = new Set<() => void>();
const setSpeaking = (v: string | null) => { speaking = v; listeners.forEach((l) => l()); };
export const useSpeaking = () => useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => speaking);

/** iOS WebKit (17+): after the mic is used, the session stays "play-and-record" (call audio: quiet, often the earpiece).
 *  'playback' before speaking restores the loudspeaker; 'auto' before recording lets getUserMedia switch it back. */
export function setAudioSession(type: 'auto' | 'playback') {
  const s = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (s && s.type !== type) s.type = type;
}

export function audio() {
  setAudioSession('playback');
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
  setSpeaking(null);
  if (Capacitor.getPlatform() === 'android') DeviceVoice.stop().catch(() => {});
  else if (typeof window !== 'undefined') window.speechSynthesis?.cancel();
}

/** Speak and resolve when playback ends (or is stopped). If the voice service can't be reached, the device's voice
 *  speaks instead; with no voice for the language either, resolves silently. */
export async function speak(text: string): Promise<void> {
  stopSpeaking();
  if (!text.trim()) return;
  const mine = ++session;
  setSpeaking(text);
  // Unreachable server, an error status, or a web page instead of a voice stream (no server configured) all play nothing.
  const played = getState().settings.voice === 'device' ? 0 : await playServer(text, mine).catch(() => 0);
  if (!played) await deviceSpeak(text, mine);
  if (mine === session) setSpeaking(null);
}

/** Streams the server's voice and resolves with how many clips played, once the last one ends. */
async function playServer(text: string, mine: number): Promise<number> {
  const c = audio();
  const ctl = (controller = new AbortController());
  // Venue Wi-Fi stalls: no first sentence within 6 s -> give up, and speak() uses the phone's own voice.
  const stall = setTimeout(() => ctl.abort(), 6000);
  const res = await fetch(apiUrl('/api/tts/speak'), {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }), signal: controller.signal,
  });
  if (!res.ok || !res.body) return 0;

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let playAt = 0;
  let played = 0;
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
        if (mine !== session) return played;
        const src = c.createBufferSource();
        src.buffer = decoded;
        src.connect(c.destination);
        playAt = Math.max(playAt, c.currentTime + 0.05);
        src.start(playAt);
        playAt += decoded.duration;
        played++;
        clearTimeout(stall);
        sources.push(src);
        last = new Promise((resolve) => { src.onended = () => resolve(); waiters.push(resolve); });
      }
    }
  } catch (e) {
    clearTimeout(stall);
    if (!played) throw e; // nothing played: let speak() fall back to the device voice
    return played; // broke mid-way: keep what played rather than read it all again
  }
  clearTimeout(stall);
  await last;
  return played;
}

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
