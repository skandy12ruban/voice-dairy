import { langInfo } from './languages';

export function speak(text: string, lang: string) {
  if (typeof speechSynthesis === 'undefined' || !text) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const bcp = langInfo(lang).bcp47;
  const voices = speechSynthesis.getVoices();
  const voice = voices.find((v) => v.lang === bcp) ?? voices.find((v) => v.lang.startsWith(lang)) ?? voices.find((v) => v.lang === 'en-IN');
  if (voice) u.voice = voice;
  u.lang = voice?.lang ?? bcp;
  u.rate = 0.95;
  speechSynthesis.speak(u);
}

export const stopSpeaking = () => typeof speechSynthesis !== 'undefined' && speechSynthesis.cancel();
