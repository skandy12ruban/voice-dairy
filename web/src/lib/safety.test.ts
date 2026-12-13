import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { PHRASES, inCrisis } from './safety';

describe('inCrisis', () => {
  it('catches self-harm phrases in English, Hindi, Tamil and Tanglish', () => {
    for (const s of ["I don't want to live anymore", 'Sometimes I think about suicide', 'अब मैं जीना नहीं चाहता', 'எனக்கு சாகணும் போல இருக்கு', 'romba kashtam, saaganum pola irukku'])
      expect(inCrisis(s), s).toBe(true);
  });

  it('leaves ordinary sad or figurative memories alone', () => {
    for (const s of ['I miss my husband, it is one year since he died', 'I am dying to see my grandson', 'The traffic was killing me', 'Amma veetla saapitom', null])
      expect(inCrisis(s), String(s)).toBe(false);
  });

  it('uses the same phrases as the server', () => {
    const server = readFileSync('../api/safety.py', 'utf8').split('PHRASES = [')[1].split('\n]')[0];
    expect([...server.matchAll(/"([^"]+)"/g)].map((m) => m[1])).toEqual(PHRASES);
  });
});
