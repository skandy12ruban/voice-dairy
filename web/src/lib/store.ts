// App state in localStorage (audio blobs are in IndexedDB, see audioDb.ts).
import { useSyncExternalStore } from 'react';
import { clearAudio, deleteAudio } from './audioDb';
import { sampleMemories } from './sampleData';
import type { Draft, Memory, Settings } from './types';

type State = { memories: Memory[]; settings: Settings; draft: Draft | null };

const KEY = 'voice-diary:v1';

const DEFAULT_SETTINGS: Settings = {
  onboarded: false, speechLang: 'ta', appLang: 'en', textSize: 'md', theme: 'light', readAloud: true, handsFree: true,
  userName: '', asked: 0, helpfulYes: 0, helpfulNo: 0,
};

function load(): State {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw) as State;
      return { memories: s.memories ?? [], settings: { ...DEFAULT_SETTINGS, ...s.settings }, draft: s.draft ?? null };
    }
  } catch { /* storage blocked or corrupt: start fresh */ }
  return { memories: sampleMemories(), settings: DEFAULT_SETTINGS, draft: null };
}

let state: State = load();
const listeners = new Set<() => void>();

function set(next: Partial<State>) {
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

export const saveMemory = (m: Memory) => set({ memories: [m, ...state.memories.filter((x) => x.id !== m.id)].sort(byDateDesc) });

export const updateMemory = (id: string, patch: Partial<Memory>) =>
  set({ memories: state.memories.map((m) => (m.id === id ? { ...m, ...patch } : m)).sort(byDateDesc) });

function audioIds(m: Memory) {
  return [m.audioId, ...m.followUps.map((f) => f.audioId)].filter(Boolean) as string[];
}

export async function deleteMemory(id: string) {
  const m = state.memories.find((x) => x.id === id);
  set({ memories: state.memories.filter((x) => x.id !== id) });
  if (m) await Promise.all(audioIds(m).map((a) => deleteAudio(a).catch(() => {})));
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

export const removeSamples = () => set({ memories: state.memories.filter((m) => !m.isSample) });
export const resetSamples = () => set({ memories: [...state.memories.filter((m) => !m.isSample), ...sampleMemories()].sort(byDateDesc) });

export async function deleteAll() {
  set({ memories: [], draft: null });
  await clearAudio().catch(() => {});
}

export const newId = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** No accounts exist — "new user" means wiping this device's diary and showing Welcome again. */
export async function startOver() {
  await clearAudio().catch(() => {});
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
  window.location.hash = '';
  window.location.reload();
}
