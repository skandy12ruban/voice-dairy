import { describe, expect, it, vi } from 'vitest';
import { buildResult, forgetOfflineChoice, isSpeech, isTanglish, nativeScript, offlineAllowed, pickLanguage, setOfflineAsk, tokensToWords } from './offlineAsr';

const enc = new TextEncoder();
const tok = (s: string, p = 0.9, lp = -0.2) => ({ bytes: enc.encode(s), p, lp });

describe('offline ASR (the server rules, ported)', () => {
  it('picks the likeliest allowed language, keeping the speaker language over an unsure guess', () => {
    expect(pickLanguage({ ta: 0.6, en: 0.3, ja: 0.9 }, ['ta', 'en'])).toEqual(['ta', 0.6]);
    expect(pickLanguage({ ta: 0.3, en: 0.4 }, ['ta', 'en'], 'ta')).toEqual(['ta', 0.3]);
    expect(pickLanguage({ ta: 0.1, en: 0.8 }, ['ta', 'en'], 'ta')).toEqual(['en', 0.8]); // a confident switch still wins
  });

  it('joins token bytes before decoding, so a Tamil letter split across tokens survives', () => {
    const word = enc.encode(' அம்மா');
    const words = tokensToWords([{ bytes: word.slice(0, 5), p: 0.9 }, { bytes: word.slice(5), p: 0.4 }, tok(' கூட', 0.8)]);
    expect(words).toEqual([{ w: 'அம்மா', p: 0.4 }, { w: 'கூட', p: 0.8 }]);
  });

  it('keeps punctuation with its word', () => {
    expect(tokensToWords([tok(' Hello'), tok(','), tok(' world'), tok('.')]).map((w) => w.w)).toEqual(['Hello,', 'world.']);
  });

  it('drops Whisper captions and likely silence', () => {
    expect(isSpeech({ noSpeech: 0.1, tokens: [tok(' (speaking in foreign language)')] })).toBe(false);
    expect(isSpeech({ noSpeech: 0.9, tokens: [tok(' Thank you', 0.2, -1.5)] })).toBe(false);
    expect(isSpeech({ noSpeech: 0.9, tokens: [tok(' romba nalla', 0.9, -0.3)] })).toBe(true); // sure of its words
  });

  it('marks Tanglish as Tamil and moves Devanagari to the spoken script', () => {
    expect(isTanglish('amma veetla saapitom, romba nalla')).toBe(true);
    expect(isTanglish('this morning I watered the garden')).toBe(false);
    expect(nativeScript('रोजु', 'te')).toBe('రోజు');
    const r = buildResult([{ noSpeech: 0.1, tokens: [tok(' Nethu'), tok(' friends'), tok(' kooda'), tok(' romba'), tok(' jolly')] }], 'en', 0.7, ['ta', 'en']);
    expect(r).toMatchObject({ detectedLanguage: 'ta', mixed: true, engine: 'device', silent: false, text: 'Nethu friends kooda romba jolly' });
  });

  it('is silent when every segment is dropped', () => {
    expect(buildResult([{ noSpeech: 0.1, tokens: [tok(' [Music]')] }], 'en', null, ['en'])).toMatchObject({ silent: true, text: '' });
  });

  it('asks once per spell offline, and again after coming back online', async () => {
    const ask = vi.fn(async () => true);
    setOfflineAsk(ask);
    expect(await Promise.all([offlineAllowed(), offlineAllowed()])).toEqual([true, true]); // two clips, one question
    expect(await offlineAllowed()).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
    forgetOfflineChoice(); // back online
    await offlineAllowed();
    expect(ask).toHaveBeenCalledTimes(2);
    setOfflineAsk(null);
  });
});
