import { describe, expect, it, vi } from 'vitest';

const settings: { appLock?: boolean } = { appLock: true };
vi.mock('./store', () => ({ getState: () => ({ settings }) }));
const LN = vi.hoisted(() => ({ cancel: vi.fn(async () => {}), schedule: vi.fn(async () => ({})), requestPermissions: vi.fn(async () => ({ display: 'granted' })) }));
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: LN }));

const { locksAfter, GRACE_MS } = await import('./appLock');
const { setDailyReminder } = await import('./reminders');
const { forgotPinChoice } = await import('./pin');

describe('app lock', () => {
  it('locks after a minute away, not after a quick app switch, and never when off', () => {
    expect(locksAfter(5_000)).toBe(false);
    expect(locksAfter(GRACE_MS + 1)).toBe(true);
    settings.appLock = false;
    expect(locksAfter(10 * GRACE_MS)).toBe(false);
  });
});

describe('daily reminder', () => {
  it('replaces the earlier daily reminder, repeats at the chosen time, and turns off', async () => {
    expect(await setDailyReminder('20:30', 'T', 'B')).toBe(true);
    expect(LN.cancel).toHaveBeenCalledWith({ notifications: [{ id: 1 }] });
    expect(LN.schedule).toHaveBeenCalledWith({ notifications: [{ id: 1, title: 'T', body: 'B', schedule: { on: { hour: 20, minute: 30 }, allowWhileIdle: true } }] });
    LN.schedule.mockClear();
    expect(await setDailyReminder(null)).toBe(true);
    expect(LN.schedule).not.toHaveBeenCalled();
  });

  it('says so when notifications are not allowed', async () => {
    LN.requestPermissions.mockResolvedValueOnce({ display: 'denied' });
    expect(await setDailyReminder('08:00')).toBe(false);
  });
});

describe('forgot PIN', () => {
  it('may reset when the app lock is off, but only erase while it is on and Face ID / fingerprint is not passed', async () => {
    settings.appLock = false;
    expect(await forgotPinChoice('r', 'c')).toBe('reset');
    settings.appLock = true; // no biometric plugin here: like a cancelled or failed Face ID
    expect(await forgotPinChoice('r', 'c')).toBe('erase');
  });
});
