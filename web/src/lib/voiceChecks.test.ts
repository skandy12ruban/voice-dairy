import { describe, expect, it } from 'vitest';
import { checkVoice } from './voiceChecks';
import type { TranscribeResult } from './types';

const r = (o: Partial<TranscribeResult>): TranscribeResult => ({ text: 'இன்னிக்கு காலையில', detectedLanguage: 'ta', engine: 'local', words: [], silent: false, ...o });

describe('checkVoice', () => {
  it('keeps real speech whose no-speech score is high from mid-sentence clips', () => {
    expect(checkVoice(r({ noSpeechProb: 0.85, avgLogprob: -0.3 }), 0.4, 0.13)).toBeNull();
  });
  it('flags silence when no-speech is high and the words are unsure, or nothing was heard', () => {
    expect(checkVoice(r({ noSpeechProb: 0.85, avgLogprob: -1.4 }), 0.4, 0.05)).toBe('silence');
    expect(checkVoice(r({ noSpeechProb: 0.85, avgLogprob: null }), 0.4, 0.05)).toBe('silence');
    expect(checkVoice(r({ text: '' }), 0.4, 0.1)).toBe('silence');
    expect(checkVoice(r({}), 0.001, 0)).toBe('silence');
  });
  it('flags a loud recording with unsure words as noisy', () => {
    expect(checkVoice(r({ noSpeechProb: 0.1, avgLogprob: -1.3 }), 0.9, 0.2)).toBe('noisy');
  });
});
