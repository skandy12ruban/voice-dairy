// Search words added to memories in the background, never shown: Gemini tags (English + the speaker's language) for memories
// saved without them (before tags existed, or while Gemini was down), and town/city names for where a memory was recorded.
import { understand } from './analyze';
import { apiUrl } from './api';
import { diaryMode, modeHeader } from './diaryApi';
import { textOf } from './memoryAI';
import { inCrisis } from './safety';
import { getState, updateMemory } from './store';
import type { Memory } from './types';

const TAG_GAP_MS = 20_000; // one Gemini call per 20 s: the free tier allows ~15 a minute, and recording needs most of them
const RETRY_MS = 60_000; // Gemini down, over quota or offline: try again later (the free tier's limit resets each minute)
let nextAt = 0;
let running = false;
let placesOff = false; // the server has no place data: don't ask again this session
let tagsOff = false; // the server has no Gemini key: tags can't be made, don't ask again this session
// Memories whose lookup failed: skipped while others wait, so one failing memory doesn't hold up the rest; all retried once
// nothing else is left to do.
const failed = { place: new Set<string>(), tags: new Set<string>() };

const placeKey = (m: Memory) => (m.location ? `${m.location.lat},${m.location.lon}` : '');
const fullText = (m: Memory) => [textOf(m), ...m.followUps.map((f) => f.answer)].join('\n');

/** Hidden memories never go to Gemini; ones about wanting to die stay on the phone (README: crisis care). */
const needsTags = (m: Memory) => !m.ai.tags && m.status !== 'hidden' && !inCrisis(fullText(m));
const needsPlace = (m: Memory) => m.status !== 'hidden' && !!m.location && m.placeNames?.at !== placeKey(m);

async function addPlace(m: Memory): Promise<boolean> {
  const res = await fetch(apiUrl('/api/place-names'), {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...modeHeader() },
    body: JSON.stringify({ lat: m.location!.lat, lon: m.location!.lon }), signal: AbortSignal.timeout(8000),
  });
  if (res.status === 503 || res.status === 404) { placesOff = true; return true; } // no place data on this server
  if (!res.ok) return false;
  const { names } = await res.json();
  updateMemory(m.id, { placeNames: { at: placeKey(m), names } });
  return true;
}

async function addTags(m: Memory): Promise<boolean> {
  const { settings } = getState();
  const { ai } = await understand(fullText(m), settings.appLang, settings.speechLang);
  if (ai.mode !== 'gemini') { // fell back to on-device rules: busy or over quota (try again later), or no key at all
    tagsOff = await fetch(apiUrl('/api/health'), { headers: modeHeader() }).then((r) => r.json()).then((h) => h.understanding === 'local').catch(() => false);
    return false;
  }
  const now = getState().memories.find((x) => x.id === m.id);
  if (now) updateMemory(m.id, { ai: { ...now.ai, tags: ai.tags ?? [] } }); // only the tags: keep what the user edited
  return true;
}

/** Runs one job, then schedules the next. Safe to call on every change: one loop at a time. */
export async function enrichMemories(): Promise<void> {
  if (diaryMode() === 'private' || running || Date.now() < nextAt) return; // a change during the gap waits for the timer already set: keeps the pace
  running = true;
  let next = 0;
  try {
    const all = getState().memories;
    const find = () => [placesOff ? undefined : all.find((m) => needsPlace(m) && !failed.place.has(m.id)),
      tagsOff ? undefined : all.find((m) => needsTags(m) && !failed.tags.has(m.id))] as const;
    let [place, tags] = find();
    if (!place && !tags) { failed.place.clear(); failed.tags.clear(); [place, tags] = find(); } // all had a turn: retry
    if (place) {
      const ok = await addPlace(place).catch(() => false);
      if (!ok) failed.place.add(place.id);
      next = ok ? 300 : RETRY_MS; // our own server: quick, no quota
    } else if (tags && globalThis.location?.hash.startsWith('#/record')) {
      next = TAG_GAP_MS; // the memory being recorded needs the Gemini quota: tag older ones once it's saved
    } else if (tags) {
      const ok = await addTags(tags).catch(() => false);
      if (!ok) failed.tags.add(tags.id);
      next = ok ? TAG_GAP_MS : RETRY_MS;
    }
  } finally {
    running = false;
  }
  nextAt = Date.now() + next;
  if (next) setTimeout(() => void enrichMemories(), next);
}
