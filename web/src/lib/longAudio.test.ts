import { describe, expect, it } from 'vitest';
import { cutPoints, encodeWav } from './longAudio';

describe('cutPoints', () => {
  it('leaves a recording within the limit whole', () => {
    expect(cutPoints(new Float32Array(10 * 100).fill(0.5), 100, 10, 3)).toEqual([]);
  });
  it('cuts each piece at its quietest moment near the end, never past the limit', () => {
    const rate = 100; // 100 samples a second keeps the test small
    const x = new Float32Array(25 * rate).fill(0.5);
    x.fill(0, 8 * rate, 8 * rate + 20); // a pause at 8 s: inside the 7-10 s search window of the first piece
    const cuts = cutPoints(x, rate, 10, 3);
    expect(cuts[0]).toBeGreaterThanOrEqual(8 * rate);
    expect(cuts[0]).toBeLessThanOrEqual(8 * rate + 20);
    cuts.reduce((start, c) => { expect(c - start).toBeLessThanOrEqual(10 * rate); return c; }, 0);
    expect(x.length - cuts.at(-1)!).toBeLessThanOrEqual(10 * rate);
  });
});

describe('encodeWav', () => {
  it('writes a 16 kHz mono 16-bit WAV header and clamps samples', async () => {
    const v = new DataView(await encodeWav(new Float32Array([0, 1, -2])).arrayBuffer());
    expect(String.fromCharCode(...new Uint8Array(v.buffer, 0, 4))).toBe('RIFF');
    expect([v.getUint16(22, true), v.getUint32(24, true), v.getUint16(34, true), v.getUint32(40, true)]).toEqual([1, 16000, 16, 6]);
    expect([v.getInt16(44, true), v.getInt16(46, true), v.getInt16(48, true)]).toEqual([0, 32767, -32767]);
  });
});
