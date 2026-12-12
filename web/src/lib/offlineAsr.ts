// Speech-to-text on the phone (whisper.cpp, Whisper small) for when the speech server can't be reached.
// The native plugin only decodes audio and tokens; the choices the server makes in api/engines.py transcribe_local
// (which language, Tanglish, script, silence) are made here, once for iOS and Android.
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { fromB64, toB64 } from './backup';
import type { TranscribeResult } from './types';

type RawToken = { b: string; p: number; lp: number };
type RawSegment = { noSpeech: number; tokens: RawToken[] };
export type ModelState = 'ready' | 'missing' | 'downloading';

interface OfflineWhisperPlugin {
  status(): Promise<{ state: ModelState; bytes: number }>;
  download(): Promise<void>;
  remove(): Promise<void>;
  load(o: { audio: string }): Promise<{ seconds: number; peak: number }>;
  detect(): Promise<{ probs: Record<string, number> }>;
  run(o: { language: string; prompt?: string }): Promise<{ segments: RawSegment[] }>;
  addListener(event: 'progress', fn: (e: { fraction: number }) => void): Promise<PluginListenerHandle>;
}

export const OfflineWhisper = registerPlugin<OfflineWhisperPlugin>('OfflineWhisper');

/** True on a phone build that has the plugin (iOS today); browsers never do. */
export const offlineSupported = () => Capacitor.isPluginAvailable('OfflineWhisper');

export async function modelState(): Promise<ModelState | null> {
  if (!offlineSupported()) return null;
  try { return (await OfflineWhisper.status()).state; } catch { return null; }
}

// ---------- the server's rules, ported (keep in step with api/engines.py) ----------

const SILENCE_PEAK = 0.005;
const SHORT_CLIP_S = 2.0;
const PREFER_BELOW = 0.5;
export const TANGLISH_PROMPT = 'Tanglish, Tamil words in English letters: romba, nalla, inniki, nethu, saapten, ponen, irundhuchu, kooda, veetla, aachu.';
const TANGLISH_WORDS = new Set([
  'la', 'romba', 'nalla', 'enna', 'inniki', 'innaiku', 'nethu', 'naan', 'nee', 'avan', 'aval', 'amma', 'appa', 'veetla', 'veetu',
  'irundhuchu', 'irukku', 'iruku', 'irundhom', 'pannom', 'pannen', 'pannitom', 'ponom', 'vandhom', 'saapitom', 'sonnaru', 'sonnanga',
  'kooda', 'kuda', 'vanakkam', 'sollu', 'seri', 'sari', 'illa', 'aama', 'konjam', 'machan', 'mosam', 'kalyanam', 'kovil', 'paati', 'thatha',
]);
const NATIVE_BLOCK: Record<string, number> = { te: 0x0c00, kn: 0x0c80, ml: 0x0d00, bn: 0x0980, as: 0x0980, gu: 0x0a80, pa: 0x0a00, or: 0x0b00 };

export function isTanglish(text: string): boolean {
  const tokens = text.toLowerCase().match(/[a-z]+(?:-a)?/g) ?? [];
  return tokens.filter((t) => TANGLISH_WORDS.has(t) || t.endsWith('-a')).length >= 2;
}

/** The likeliest allowed language; the speaker's language so far wins over an unsure guess. */
export function pickLanguage(probs: Record<string, number>, candidates: string[], prefer?: string): [string, number] {
  const allowed = candidates.filter((c) => c in probs).map((c) => [c, probs[c]] as [string, number]);
  const [lang, p] = allowed.length
    ? allowed.reduce((a, b) => (b[1] > a[1] ? b : a))
    : (Object.entries(probs).reduce((a, b) => (b[1] > a[1] ? b : a), ['en', 0]) as [string, number]);
  if (prefer && lang !== prefer && p < PREFER_BELOW && prefer in probs && candidates.includes(prefer)) return [prefer, probs[prefer]];
  return [lang, p];
}

/** Devanagari letters -> the same letter in the language's own script (Whisper small writes Telugu etc. in Devanagari). */
export function nativeScript(text: string, lang: string): string {
  const base = NATIVE_BLOCK[lang];
  if (!base) return text;
  return [...text].map((c) => {
    const code = c.codePointAt(0)!;
    if (code < 0x900 || code > 0x97f || c === '।' || c === '॥') return c;
    const t = String.fromCodePoint(code - 0x900 + base);
    return /\p{Cn}/u.test(t) ? c : t; // no such letter in the target script
  }).join('');
}

const utf8 = new TextDecoder();

/** Tokens -> words. A word starts at a token beginning with a space; its confidence is its least sure token.
 *  Bytes are joined before decoding: one Tamil letter can span two tokens. */
export function tokensToWords(tokens: { bytes: Uint8Array; p: number }[]): { w: string; p: number }[] {
  const words: { bytes: number[]; p: number }[] = [];
  for (const t of tokens) {
    if (!words.length || t.bytes[0] === 0x20) words.push({ bytes: [], p: 1 });
    const cur = words[words.length - 1];
    cur.bytes.push(...t.bytes);
    cur.p = Math.min(cur.p, t.p);
  }
  return words.map((x) => ({ w: utf8.decode(new Uint8Array(x.bytes)).trim(), p: Math.round(x.p * 1000) / 1000 })).filter((x) => x.w);
}

type Segment = { noSpeech: number; tokens: { bytes: Uint8Array; p: number; lp: number }[] };
const NOT_SPEECH = /^\s*[([*♪].*[)\]*♪]\s*$/; // "(speaking in foreign language)", "[Music]": Whisper describing, not hearing

/** Whisper's own silence rule (no-speech > 0.6 and unsure text) plus its bracketed captions. */
export function isSpeech(s: Segment): boolean {
  const text = utf8.decode(new Uint8Array(s.tokens.flatMap((t) => [...t.bytes]))).trim();
  const avg = s.tokens.length ? s.tokens.reduce((a, t) => a + t.lp, 0) / s.tokens.length : -Infinity;
  return !!text && !NOT_SPEECH.test(text) && !(s.noSpeech > 0.6 && avg < -1);
}

export function buildResult(raw: Segment[], lang: string, prob: number | null, candidates: string[]): TranscribeResult {
  const segs = raw.filter(isSpeech);
  const words = tokensToWords(segs.flatMap((s) => s.tokens)).map((x) => ({ ...x, w: nativeScript(x.w, lang) }));
  const text = words.map((x) => x.w).join(' ');
  const detected = lang === 'en' && candidates.includes('ta') && isTanglish(text) ? 'ta' : lang;
  const mean = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 1000) / 1000 : undefined);
  return {
    text, detectedLanguage: detected, mixed: detected !== lang, engine: 'device', words, silent: !text,
    languageProb: prob == null ? undefined : Math.round(prob * 1000) / 1000,
    noSpeechProb: mean(raw.map((s) => s.noSpeech)) ?? 1,
    avgLogprob: mean(segs.flatMap((s) => s.tokens.map((t) => t.lp))) ?? null,
  };
}

// ---------- asking first ----------
// The person decides once per spell offline (yes or no); back online, the choice is forgotten so the next spell asks again.
let choice: boolean | null = null;
let asking: Promise<boolean> | null = null;
let ask: (() => Promise<boolean>) | null = null;

/** The UI that asks (components/OfflineAsk.tsx). Without one, the phone model is never used. */
export function setOfflineAsk(fn: (() => Promise<boolean>) | null) { ask = fn; }
export function forgetOfflineChoice() { choice = null; }

/** Asks at most once at a time: the clips of one recording share the same question. */
export function offlineAllowed(): Promise<boolean> {
  if (choice !== null) return Promise.resolve(choice);
  return (asking ??= (ask ? ask() : Promise.resolve(false)).then((v) => { choice = v; asking = null; return v; }));
}

// ---------- running it ----------

let queue: Promise<unknown> = Promise.resolve();

/** One clip at a time: the plugin holds a single loaded clip between load(), detect() and run(). */
export function transcribeOffline(blob: Blob, candidates: string[], prefer?: string, context?: string): Promise<TranscribeResult> {
  const job = queue.then(async () => {
    const { seconds, peak } = await OfflineWhisper.load({ audio: toB64(new Uint8Array(await blob.arrayBuffer())) });
    if (peak < SILENCE_PEAK) return { text: '', detectedLanguage: null, engine: 'device', words: [], silent: true } satisfies TranscribeResult;
    let lang: string, prob: number | null;
    if (prefer && candidates.includes(prefer) && seconds < SHORT_CLIP_S) [lang, prob] = [prefer, null]; // too short to trust a guess
    else [lang, prob] = pickLanguage((await OfflineWhisper.detect()).probs, candidates, prefer);
    const prompt = context ? context.slice(-120) : lang === 'en' && candidates.includes('ta') ? TANGLISH_PROMPT : undefined;
    const { segments } = await OfflineWhisper.run({ language: lang, prompt });
    const decoded = segments.map((s) => ({ noSpeech: s.noSpeech, tokens: s.tokens.map((t) => ({ bytes: fromB64(t.b), p: t.p, lp: t.lp })) }));
    return buildResult(decoded, lang, prob, candidates);
  });
  queue = job.catch(() => {});
  return job;
}
