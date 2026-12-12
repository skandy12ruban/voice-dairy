// App lock: Face ID / fingerprint, with the app's 4-digit PIN (lib/pin.ts) as the fallback. Like the PIN for hidden
// memories it keeps the diary from someone picking up the phone; the data itself is not encrypted.
import { useSyncExternalStore } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { getState } from './store';

export type Biometry = 'face' | 'touch' | 'biometric' | 'none';
const Bio = registerPlugin<{
  available(): Promise<{ type: Biometry }>;
  verify(o: { reason: string; cancel: string }): Promise<{ ok: boolean }>;
}>('BiometricUnlock');

// Asked once: what the phone has doesn't change while the app runs (Settings, the lock screen and PIN sheets ask).
let bioType: Promise<Biometry> | undefined;
export const biometry = () => (bioType ??= Capacitor.isPluginAvailable('BiometricUnlock')
  ? Bio.available().then((r) => r.type, () => 'none' as const)
  : Promise.resolve('none' as const));
/** False when cancelled or not recognised: the lock screen then offers the PIN. */
export const verifyBiometric = (reason: string, cancel: string) => Bio.verify({ reason, cancel }).then((r) => r.ok, () => false);

export const GRACE_MS = 60_000; // a quick switch to another app doesn't lock; a minute away does
let locked = !!getState().settings.appLock; // opening the app
let hiddenAt = 0;
const listeners = new Set<() => void>();
const setLocked = (v: boolean) => { locked = v; listeners.forEach((l) => l()); };

/** Whether coming back after `awayMs` in the background locks the app. */
export const locksAfter = (awayMs: number) => !!getState().settings.appLock && awayMs > GRACE_MS;

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (locksAfter(Date.now() - hiddenAt)) setLocked(true);
  });
}

export const useAppLocked = () => useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => locked);
export const unlockApp = () => setLocked(false);
