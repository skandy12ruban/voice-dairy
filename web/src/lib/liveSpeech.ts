// Browser speech recognition, used only for rough live text while recording and as a last-resort
// transcript when the server can't be reached. Chrome sends this audio to Google.
import { langInfo } from './languages';

type SR = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: (() => void) | null; onend: (() => void) | null;
  start(): void; stop(): void;
};

const Ctor = (): (new () => SR) | undefined =>
  typeof window === 'undefined' ? undefined : ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition);

export const liveSpeechSupported = () => !!Ctor();

export function startLiveSpeech(lang: string, onText: (finalText: string, interim: string) => void) {
  const C = Ctor();
  if (!C) return { stop: () => '', };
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
    stop: () => { active = false; try { sr.stop(); } catch { /* ignore */ } return finalText.trim(); },
  };
}
