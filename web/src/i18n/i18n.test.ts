import { describe, expect, it } from 'vitest';
import en from './en.json';
import hi from './hi.json';
import kn from './kn.json';
import ta from './ta.json';
import te from './te.json';

const LANGUAGES: Record<string, Record<string, string>> = { en, ta, hi, kn, te };
const blanksIn = (text: string) => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort();

describe.each(Object.entries(LANGUAGES))('%s', (lang, texts) => {
  it('has every text the others have, with words in it', () => {
    const everyKey = [...new Set(Object.values(LANGUAGES).flatMap(Object.keys))].sort();
    expect(everyKey.filter((k) => !texts[k]?.trim())).toEqual([]);
  });

  it('fills in the same names and numbers as English', () => {
    const english = en as Record<string, string>;
    const different = Object.keys(texts).filter((k) => blanksIn(texts[k]).join() !== blanksIn(english[k] ?? '').join());
    expect(different).toEqual([]);
  });

  it('never calls a saved voice a recording, or the Writer a machine', () => {
    const recording = { en: /\brecord(ing|ed|s)?\b|\baudio\b/i, ta: /ஒலிப்பதிவு|ஆடியோ|பதிவு செய்/, hi: /रिकॉर्ड|ऑडियो/, kn: /ರೆಕಾರ್ಡ|ಆಡಿಯ/, te: /రికార్డ|ఆడియ/ }[lang]!;
    expect(Object.entries(texts).filter(([, s]) => recording.test(s) || /\bsupervisor\b|\bagent\b|\bAI\b/i.test(s))).toEqual([]);
  });
});
