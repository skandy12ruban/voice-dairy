import { describe, expect, it } from 'vitest';
import { checkPin, hasPin, isPin, setPin, waitSeconds } from './pin';
import { getState } from './store';

describe('pin', () => {
  it('stores only a salted hash and checks it', async () => {
    expect(isPin('12a4')).toBe(false);
    await expect(setPin('123')).rejects.toThrow();
    await setPin('4821');
    expect(hasPin()).toBe(true);
    expect(getState().settings.pinHash).not.toContain('4821');
    expect(await checkPin('4821')).toBe(true);
    expect(await checkPin('0000')).toBe(false);
  });

  it('makes the user wait after 5 wrong tries', async () => {
    for (let i = 0; i < 5; i++) await checkPin('1111');
    expect(waitSeconds()).toBeGreaterThan(0);
    expect(await checkPin('4821')).toBe(false); // even the right PIN waits
    expect(waitSeconds(Date.now() + 31_000)).toBe(0);
  });
});
