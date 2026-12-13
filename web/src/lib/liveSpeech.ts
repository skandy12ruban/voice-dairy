// Speech recognition running alongside a recording: rough live text, and the transcript used when the speech
// server can't be reached. Browsers use the Web Speech API (Chrome sends this audio to Google); the Android app
// uses the phone's recognizer through the OfflineSpeech plugin, on-device when the phone has it. Private allows only that one.
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { langInfo } from './languages';
import { diaryMode } from './diaryApi';

export type Live = { stop: () => Promise<string> };
type OfflineSpeechPlugin = {
  start(o: { lang: string; onlyOnPhone: boolean }): Promise<void>;
  stop(): Promise<void>;
  addListener(e: 'result', f: (r: { text: string; final: boolean }) => void): Promise<PluginListenerHandle>;
  addListener(e: 'end', f: () => void): Promise<PluginListenerHandle>;
};
const OfflineSpeech = registerPlugin<OfflineSpeechPlugin>('OfflineSpeech');
const STOP_WAIT_MS = 1500; // the recognizer's last words arrive after stop; don't hold up saving longer than this

type SR = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: (() => void) | null; onend: (() => void) | null;
  start(): void; stop(): void;
};

const Ctor = (): (new () => SR) | undefined =>
  typeof window === 'undefined' ? undefined : ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition);


export function startLiveSpeech(lang: string, onText: (finalText: string, interim: string) => void): Live {
  if (Capacitor.getPlatform() === 'android') return startAndroid(lang, onText);
  const C = Ctor();
  if (!C || diaryMode() === 'private') return { stop: async () => '' };
  const sr = new C();
  sr.lang = langInfo(lang).bcp47;
  sr.continuous = true;
  sr.interimResults = true;
  let finalText = '';
  let active = true;
  sr.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) finalText += r[0].transcript + ' ';
      else interim += r[0].transcript;
    }
    onText(finalText.trim(), interim);
  };
  sr.onerror = () => {};
  sr.onend = () => { if (active) try { sr.start(); } catch { /* already running */ } };
  try { sr.start(); } catch { /* not allowed */ }
  return {
    stop: async () => { active = false; try { sr.stop(); } catch { /* ignore */ } return finalText.trim(); },
  };
}

function startAndroid(lang: string, onText: (finalText: string, interim: string) => void): Live {
  let finalText = '';
  let interim = '';
  let ended = () => {};
  const subs = [
    OfflineSpeech.addListener('result', (r) => {
      if (r.final) { finalText += r.text + ' '; interim = ''; } else interim = r.text;
      onText(finalText.trim(), interim);
    }),
    OfflineSpeech.addListener('end', () => ended()),
  ];
  OfflineSpeech.start({ lang: langInfo(lang).bcp47, onlyOnPhone: diaryMode() === 'private' }).catch(() => { /* no recognizer: recording still works */ });
  return {
    stop: async () => {
      const done = new Promise<void>((r) => { ended = r; setTimeout(r, STOP_WAIT_MS); });
      await OfflineSpeech.stop().catch(() => {});
      await done;
      subs.forEach((h) => h.then((x) => x.remove()));
      // A sentence cut off by stop may only exist as interim text.
      return `${finalText} ${interim}`.trim();
    },
  };
}
