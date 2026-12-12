// App state in localStorage (audio and photo blobs are in IndexedDB, see audioDb.ts).
import { useSyncExternalStore } from 'react';
import { clearAudio, deleteAudio } from './audioDb';
import type { Draft, Memory, Settings } from './types';
import { LANGUAGES, UI_LANGS } from './languages';

type State = { memories: Memory[]; settings: Settings; draft: Draft | null };

const KEY = 'voice-diary:v1';

// A new install starts in the phone's language when the app has it, so the first screen isn't all English.
const phoneLang = typeof navigator === 'undefined' ? 'en' : navigator.language.slice(0, 2).toLowerCase();

const DEFAULT_SETTINGS: Settings = {
  onboarded: false,
  speechLang: LANGUAGES.some((l) => l.code === phoneLang) ? phoneLang : 'en',
  appLang: UI_LANGS.includes(phoneLang) ? phoneLang : 'en', textSize: 'md', theme: 'light', readAloud: true, handsFree: false,
  userName: '', asked: 0, helpfulYes: 0, helpfulNo: 0,
};

function load(): State {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw) as State;
      // Drop sample memories left over from older builds.
      return { memories: (s.memories ?? []).filter((m) => !(m as { isSample?: boolean }).isSample), settings: { ...DEFAULT_SETTINGS, ...s.settings }, draft: s.draft ?? null };
    }
  } catch { /* storage blocked or corrupt: start fresh */ }
  return { memories: [], settings: DEFAULT_SETTINGS, draft: null };
}

let state: State = load();
const listeners = new Set<() => void>();

let wiping = false; // set during startOver so a late write can't restore the old diary before the reload

function set(next: Partial<State>) {
  if (wiping) return;
  state = { ...state, ...next };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch { /* quota or private mode: keep working in memory */ }
  listeners.forEach((l) => l());
}

export function useAppState(): State {
  return useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => state);
}
export const getState = () => state;

export const updateSettings = (patch: Partial<Settings>) => set({ settings: { ...state.settings, ...patch } });

const byDateDesc = (a: Memory, b: Memory) => +new Date(b.memoryDate) - +new Date(a.memoryDate);

/** Ask the browser not to clear the diary when space runs low (a no-op once granted or where unsupported). */
const keepData = () => { globalThis.navigator?.storage?.persist?.().catch(() => {}); };

export const saveMemory = (m: Memory) => {
  set({ memories: [m, ...state.memories.filter((x) => x.id !== m.id)].sort(byDateDesc) });
  keepData();
};

const isDate = (v: unknown) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const str = (v: unknown, max = 20000) => (typeof v === 'string' ? v.slice(0, max) : '');
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 20) : []);

/** Memories from an exported backup file, keeping only well-formed ones. The file is untrusted input. */
export function parseBackup(data: unknown): Memory[] {
  const list = (data as { memories?: unknown })?.memories;
  if (!Array.isArray(list)) throw new Error('not a Voice Diary backup');
  return list.flatMap((raw): Memory[] => {
    const m = raw as Partial<Memory> & Record<string, unknown>;
    if (!m || typeof m.id !== 'string' || !str(m.originalTranscript).trim() || !isDate(m.createdAt) || !isDate(m.memoryDate)) return [];
    const ai = (m.ai ?? {}) as Partial<Memory['ai']>;
    return [{
      id: m.id.slice(0, 100), createdAt: m.createdAt!, memoryDate: m.memoryDate!, language: str(m.language, 10) || 'en',
      originalTranscript: str(m.originalTranscript), editedTranscript: str(m.editedTranscript) || undefined, transcriptStatus: 'confirmed',
      engine: (['wispr', 'local', 'device', 'browser', 'typed'] as const).find((e) => e === m.engine) ?? 'typed',
      followUps: (Array.isArray(m.followUps) ? m.followUps : []).flatMap((f) =>
        f && typeof f.question === 'string' && typeof f.answer === 'string'
          ? [{ question: str(f.question, 1000), answer: str(f.answer), audioId: typeof f.audioId === 'string' ? f.audioId : undefined }] : []),
      ai: {
        mode: ai.mode === 'gemini' ? 'gemini' : 'local', title: str(ai.title, 200) || str(m.originalTranscript, 40), summary: str(ai.summary),
        emotions: strs(ai.emotions), category: typeof ai.category === 'string' ? ai.category : null, people: strs(ai.people),
        place: typeof ai.place === 'string' ? ai.place : null,
      },
      // Recordings aren't in the backup; on another device the memory just shows "no recording".
      audioId: typeof m.audioId === 'string' ? m.audioId : undefined,
      durationSec: typeof m.durationSec === 'number' ? m.durationSec : undefined,
      location: typeof m.location?.lat === 'number' && typeof m.location.lon === 'number'
        && Math.abs(m.location.lat) <= 90 && Math.abs(m.location.lon) <= 180 ? { lat: m.location.lat, lon: m.location.lon } : undefined,
      photos: strs(m.photos).filter((p) => p.startsWith('photo-') && p.length < 100).slice(0, 10),
      favourite: m.favourite === true,
      status: m.status === 'archived' || m.status === 'hidden' ? m.status : undefined,
    }];
  });
}

/** Adds memories from a backup, skipping ones already in the diary. Returns how many were added. */
export function importMemories(data: unknown): number {
  const have = new Set(state.memories.map((m) => m.id));
  const fresh = parseBackup(data).filter((m) => !have.has(m.id));
  if (fresh.length) {
    set({ memories: [...fresh, ...state.memories].sort(byDateDesc) });
    keepData();
  }
  return fresh.length;
}

export const updateMemory = (id: string, patch: Partial<Memory>) =>
  set({ memories: state.memories.map((m) => (m.id === id ? { ...m, ...patch } : m)).sort(byDateDesc) });

function blobIds(m: Memory) {
  return [m.audioId, ...m.followUps.map((f) => f.audioId), ...(m.photos ?? [])].filter(Boolean) as string[];
}

export async function deleteMemory(id: string) {
  const m = state.memories.find((x) => x.id === id);
  set({ memories: state.memories.filter((x) => x.id !== id) });
  if (m) await Promise.all(blobIds(m).map((a) => deleteAudio(a).catch(() => {})));
}

export async function deleteRecording(id: string) {
  const m = state.memories.find((x) => x.id === id);
  if (m?.audioId) await deleteAudio(m.audioId).catch(() => {});
  updateMemory(id, { audioId: undefined });
}

export const setDraft = (draft: Draft | null) => set({ draft });

export async function discardDraft() {
  if (state.draft) await deleteAudio(state.draft.audioId).catch(() => {});
  set({ draft: null });
}


export async function deleteAll() {
  set({ memories: [], draft: null });
  await clearAudio().catch(() => {});
}

export const newId = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** No accounts exist — "new user" means wiping this device's diary and showing Welcome again. */
export async function startOver() {
  wiping = true;
  await clearAudio().catch(() => {});
  await import('./reminders').then((r) => r.setDailyReminder(null)).catch(() => {}); // a fresh start has no daily reminder
  try {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem(KEY, JSON.stringify({ memories: [], settings: DEFAULT_SETTINGS, draft: null }));
  } catch { /* ignore */ }
  window.location.hash = '';
  window.location.reload();
}
