// Password-encrypted backup file: memories + photos, AES-GCM with a key from PBKDF2-SHA256 (Web Crypto, no server).
// Recordings stay out: they'd make the file too big to email or keep on a phone.
import { getAudio, putAudio } from './audioDb';
import { getState, importMemories, parseBackup } from './store';

const FORMAT = 'voice-diary-encrypted';
const ITERATIONS = 310_000; // OWASP 2023 figure for PBKDF2-SHA256
const MAX_PHOTO = 8 * 1024 * 1024;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

const enc = new TextEncoder();

export function toB64(bytes: Uint8Array) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
/** A recording as base64, encoded by the browser in one pass (no byte-by-byte string built in JS first). */
export const blobToB64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve((r.result as string).slice((r.result as string).indexOf(',') + 1)); // drop "data:...;base64,"
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});
export const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function key(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function encrypt(data: unknown, password: string, iterations = ITERATIONS) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(password, salt, iterations), enc.encode(JSON.stringify(data)));
  return { format: FORMAT, v: 1, iterations, salt: toB64(salt), iv: toB64(iv), data: toB64(new Uint8Array(ct)) };
}

export const isEncrypted = (f: unknown): f is Awaited<ReturnType<typeof encrypt>> => (f as { format?: unknown })?.format === FORMAT;

/** Throws on a wrong password or a changed file (AES-GCM checks both). */
export async function decrypt(f: Awaited<ReturnType<typeof encrypt>>, password: string): Promise<unknown> {
  const iterations = Number.isInteger(f.iterations) && f.iterations >= 100_000 && f.iterations <= 5_000_000 ? f.iterations : ITERATIONS;
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(f.iv) }, await key(password, fromB64(f.salt), iterations), fromB64(f.data));
  return JSON.parse(new TextDecoder().decode(pt));
}

/** Everything in the diary as one object, photos inlined as base64. */
export async function snapshot() {
  const { memories } = getState();
  const photos: Record<string, { type: string; data: string }> = {};
  for (const id of memories.flatMap((m) => m.photos ?? [])) {
    const blob = await getAudio(id).catch(() => undefined);
    if (blob) photos[id] = { type: blob.type, data: toB64(new Uint8Array(await blob.arrayBuffer())) };
  }
  return { memories, photos, exportedAt: new Date().toISOString() };
}

/** Adds a decrypted (or old plain) backup: photos first, so restored memories never point at missing pictures. */
export async function restore(data: unknown): Promise<number> {
  const wanted = new Set(parseBackup(data).flatMap((m) => m.photos ?? []));
  const photos = (data as { photos?: Record<string, { type?: unknown; data?: unknown }> }).photos ?? {};
  for (const [id, p] of Object.entries(photos)) {
    if (!wanted.has(id) || typeof p?.data !== 'string' || !PHOTO_TYPES.includes(p.type as string) || p.data.length > MAX_PHOTO * 1.4) continue;
    await putAudio(id, new Blob([fromB64(p.data)], { type: p.type as string }));
  }
  return importMemories(data);
}
