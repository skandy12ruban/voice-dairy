import { describe, expect, it } from 'vitest';
import { createEar } from './ear';

const FRAME = 16;
function lastHeard(levelAt: (ms: number) => number, untilMs: number) {
  const ear = createEar();
  let last = 0;
  for (let t = FRAME; t <= untilMs; t += FRAME) if (ear(levelAt(t), t)) last = t;
  return last;
}
const noise = (t: number, loud: number) => loud * (1 + 0.3 * Math.sin(t * 1.7));
const speech = (t: number, loud: number) => (t % 400 < 300 ? loud : loud / 10);

describe('telling a voice from the room', () => {
  it.each([['a quiet room', 0.001], ['a fan', 0.012], ['a loud fan', 0.02]])('notices that someone stopped talking in %s', (_, room) => {
    const heard = lastHeard((t) => (t < 50 ? 0 : noise(t, room) + (t < 6000 ? speech(t, 0.12) : 0)), 12_000);
    expect(heard).toBeGreaterThan(5500);
    expect(heard).toBeLessThan(6600);
  });

  it('keeps hearing someone who trails off into a softer voice', () => {
    const heard = lastHeard((t) => noise(t, 0.001) + speech(t, t < 4000 ? 0.12 : 0.04), 12_000);
    expect(heard).toBeGreaterThan(11_500);
  });
});
