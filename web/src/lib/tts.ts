import { langInfo } from './languages';

/** Speak text and resolve when finished (or after a safety timeout — some browsers never fire onend). */
export function speak(text: string, lang: string): Promise<void> {
  if (typeof speechSynthesis === 'undefined' || !text) return Promise.resolve();
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const bcp = langInfo(lang).bcp47;
  const voices = speechSynthesis.getVoices();
  const voice = voices.find((v) => v.lang === bcp) ?? voices.find((v) => v.lang.startsWith(lang)) ?? voices.find((v) => v.lang === 'en-IN');
  if (voice) u.voice = voice;
  u.lang = voice?.lang ?? bcp;
  u.rate = 0.95;
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(done, Math.max(3000, text.length * 110));
    u.onend = done;
    u.onerror = done;
    speechSynthesis.speak(u);
  });
}

/** Language to read a transcript in: Tamil voice for Tamil script, Indian English voice otherwise (incl. Tanglish). */
export const voiceLangFor = (text: string) => (/[஀-௿]/.test(text) ? 'ta' : 'en');

export const stopSpeaking = () => typeof speechSynthesis !== 'undefined' && speechSynthesis.cancel();
