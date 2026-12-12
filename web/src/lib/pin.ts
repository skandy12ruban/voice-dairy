// 4-digit PIN in front of hidden memories. It keeps hidden notes from someone glancing at the phone;
// the notes themselves stay readable in local storage (it is a lock, not encryption). Backups are encrypted.
import { useSyncExternalStore } from 'react';
import { deleteMemory, getState, updateSettings } from './store';
import { verifyBiometric } from './appLock';

let unlocked = false;
let wrong = 0;
let waitUntil = 0;
const listeners = new Set<() => void>();
const setUnlocked = (v: boolean) => { unlocked = v; listeners.forEach((l) => l()); };

// Lock again whenever the app goes to the background (phone handed over, screen off).
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.hidden) setUnlocked(false); });

export const useUnlocked = () => useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => unlocked);
export const hasPin = () => !!getState().settings.pinHash;
export const isPin = (pin: string) => /^\d{4}$/.test(pin);

async function hash(pin: string, salt: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}:${pin}`));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function setPin(pin: string) {
  if (!isPin(pin)) throw new Error('PIN must be 4 digits');
  const salt = crypto.randomUUID();
  updateSettings({ pinHash: `${salt}:${await hash(pin, salt)}` });
  setUnlocked(true);
}

/** Seconds left to wait after 5 wrong tries; 0 when the PIN may be tried. */
export const waitSeconds = (now = Date.now()) => Math.max(0, Math.ceil((waitUntil - now) / 1000));

export async function checkPin(pin: string): Promise<boolean> {
  const [salt, want] = (getState().settings.pinHash ?? '').split(':');
  if (!salt || !want || waitSeconds() > 0) return false;
  const ok = (await hash(pin, salt)) === want;
  if (ok) { wrong = 0; setUnlocked(true); } else if (++wrong >= 5) { wrong = 0; waitUntil = Date.now() + 30_000; }
  return ok;
}

/** Face ID / fingerprint passed instead of the PIN (lib/appLock.ts checks it). */
export const unlockByBiometric = () => { wrong = 0; setUnlocked(true); };

/** What "Forgot PIN" may do. A reset clears the PIN and the app lock with it, so while the lock is on only the owner
 *  (Face ID / fingerprint) may reset; anyone else can only erase the diary and start again. */
export async function forgotPinChoice(reason: string, cancel: string): Promise<'reset' | 'erase'> {
  return !getState().settings.appLock || (await verifyBiometric(reason, cancel)) ? 'reset' : 'erase';
}

/** Forgotten PIN: there is no account to prove who you are, so the hidden memories go with it.
 *  They can come back from an encrypted backup. Returns how many were deleted. */
export async function resetPin() {
  const hidden = getState().memories.filter((m) => m.status === 'hidden');
  for (const m of hidden) await deleteMemory(m.id);
  updateSettings({ pinHash: undefined, appLock: false }); // no PIN left to lock the app with
  wrong = 0; waitUntil = 0;
  setUnlocked(false);
  return hidden.length;
}
