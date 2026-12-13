export type Ear = (rms: number, now: number) => boolean;

const FAINT = 0.006;
const SMOOTH_MS = 150;

export function createEar(): Ear {
  let level = 0;
  let room = Infinity;
  let voice = 0;
  let last = 0;
  return (rms, now) => {
    if (!rms) return false;
    const passed = last ? Math.min(now - last, SMOOTH_MS) : SMOOTH_MS;
    last = now;
    level += (rms - level) * (passed / SMOOTH_MS);
    room = Math.min(rms, room * (1 + 0.00012 * passed));
    voice = Math.max(level, voice);
    return level > Math.max(FAINT, room * 2, voice * 0.15);
  };
}
