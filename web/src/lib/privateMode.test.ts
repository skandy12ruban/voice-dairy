import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./backup', () => ({ blobToB64: async () => 'AAAA', fromB64: () => new Uint8Array() }));
import { understand } from './analyze';
import { startLiveSpeech } from './liveSpeech';
import { placeName } from './place';
import { updateSettings } from './store';
import { engineStatus, fixScript, transcribeBlob } from './transcribe';
import { markActivity, prewarm, speak, stopSpeaking, voiceStatus } from './tts';

const sent: { path: string; mode?: string; body?: { engine?: string } }[] = [];
const recogniser = { started: 0 };
const voices: { lang: string; localService: boolean }[] = [];
const spoken: { voice?: { localService: boolean } }[] = [];

beforeEach(() => {
  sent.length = spoken.length = voices.length = recogniser.started = 0;
  class Recogniser { start() { recogniser.started++; } stop() {} }
  class Utterance { onend = () => {}; voice?: { localService: boolean }; }
  const speechSynthesis = { getVoices: () => voices, speak: (u: Utterance) => { spoken.push(u); u.onend(); }, cancel: () => {}, addEventListener: () => {} };
  vi.stubGlobal('window', { webkitSpeechRecognition: Recogniser, speechSynthesis });
  vi.stubGlobal('SpeechSynthesisUtterance', Utterance);
  vi.stubGlobal('AudioContext', class { state = 'running'; });
  vi.stubGlobal('navigator', { onLine: true, language: 'ta' });
  vi.stubGlobal('fetch', async (path: string, init: RequestInit = {}) => {
    sent.push({ path, mode: (init.headers as Record<string, string>)?.['X-Diary-Mode'], body: init.body ? JSON.parse(init.body as string) : undefined });
    return new Response('{}', { status: path === '/api/tts/speak' ? 503 : 200 });
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

const tamil = { text: 'இன்னைக்கு மீட்டிங்', words: [], detectedLanguage: 'ta', engine: 'local' as const };
async function useEverything() {
  startLiveSpeech('ta', () => {});
  await transcribeBlob(new Blob(['x']), ['ta']);
  await fixScript(tamil);
  await understand('Dinner with Amma', 'en', 'ta');
  await placeName(12.9, 77.5, 'en');
  await Promise.all([engineStatus(), voiceStatus(), speak('வணக்கம்')]);
  markActivity();
  prewarm(['வணக்கம்']);
  stopSpeaking();
}

describe('what leaves the app', () => {
  it.each([['before choosing', undefined], ['in Private', 'private']] as const)('%s: nothing for Gemini or place names, only our own speech model, no browser recogniser', async (_, privacy) => {
    updateSettings({ privacy, speechEngine: 'sarvam' });
    await useEverything();
    expect(new Set(sent.map((r) => r.path))).toEqual(new Set(['/api/transcribe', '/api/health', '/api/tts/health', '/api/tts/speak', '/api/tts/activity', '/api/tts/prewarm']));
    expect(new Set(sent.map((r) => r.mode))).toEqual(new Set(['private']));
    expect(sent.find((r) => r.path === '/api/transcribe')!.body!.engine).toBe('whisper');
    expect(recogniser.started).toBe(0);
  });

  it('in Standard: every request says so, and the chosen engine is used', async () => {
    updateSettings({ privacy: 'standard', speechEngine: 'sarvam' });
    await useEverything();
    expect(new Set(sent.map((r) => r.path)).size).toBe(9);
    expect(new Set(sent.map((r) => r.mode))).toEqual(new Set(['standard']));
    expect(sent.find((r) => r.path === '/api/transcribe')!.body!.engine).toBe('sarvam');
    expect(recogniser.started).toBe(1);
  });

  it('keeps words about self-harm from Gemini in Standard too', async () => {
    updateSettings({ privacy: 'standard' });
    const text = 'மீட்டிங் முடிஞ்சது, தற்கொலை பண்ணிக்கலாம்னு தோணுது';
    expect((await fixScript({ ...tamil, text })).text).toBe(text);
    await understand(text, 'ta', 'ta');
    expect(sent).toEqual([]);
  });
});

describe("the phone's reading voice", () => {
  const network = { lang: 'ta-IN', localService: false };
  const local = { lang: 'ta_IN', localService: true };

  it('in Private is only one that works on the phone, else our own server reads', async () => {
    updateSettings({ privacy: 'private', voice: 'device' });
    voices.push(network);
    await speak('வணக்கம்');
    expect([spoken.length, sent.map((r) => r.path)]).toEqual([0, ['/api/tts/speak']]);
    voices.push(local);
    await speak('வணக்கம்');
    expect(spoken.map((u) => u.voice)).toEqual([local]);
  });

  it('in Standard may be any voice for the language', async () => {
    updateSettings({ privacy: 'standard', voice: 'device' });
    voices.push(network);
    await speak('வணக்கம்');
    expect([spoken.length, sent.length]).toEqual([1, 0]);
  });
});
