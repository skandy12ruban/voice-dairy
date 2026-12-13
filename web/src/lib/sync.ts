import { useSyncExternalStore } from 'react';
import { audioIds, getAudio, putAudio } from './audioDb';
import {
  DiaryApiError, type StoredMemory, type WriterReply,
  createDiary, diaryMode, diarySecret, getFile, listFiles, listMemories, putFile, putMemory, removeFile, removeMemory, setDiarySecret,
} from './diaryApi';
import { leaveDiary, leftDiaries, removeLeftDiaries, returnToDiary } from './leftDiaries';
import {
  blobIds, deleteMemory, forgetFile, forgetRemoved, getState, isSaved, keepMemories, newId, readOtherTabs, subscribe, updateMemory, updateSettings,
} from './store';
import type { Memory } from './types';

export type Privacy = NonNullable<import('./types').Settings['privacy']>;

export type SwitchResult = { ok: true } | { ok: false; reason: 'offline' | 'storage' | 'server' };

type Parts = Record<string, string>;
type Ledger = { secret: string; memories: Record<string, { version: number; parts: Parts }>; files: string[] };
type Outcome = 'done' | 'later' | 'paused';
type Change =
  | { kind: 'removeMemory' | 'removeFile'; id: string }
  | { kind: 'putMemory'; memory: Memory }
  | { kind: 'putFile'; id: string; memoryId: string };

class PhoneFull extends Error {}
class DiaryChanged extends Error {}

const LEDGER = 'voice-diary:sync';
const REQUEST_MS = 60_000;
const FILE_MS = 300_000;
const FIRST_RETRY_MS = 5_000;
const LAST_RETRY_MS = 300_000;

const sorted = (_: string, v: unknown) =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x != null).sort(([a], [b]) => (a < b ? -1 : 1))) : v;

function digest(value: unknown): string {
  const text = JSON.stringify(value, sorted);
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 2654435761);
    b = Math.imul(b ^ text.charCodeAt(i), 1597334677);
  }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}.${text.length}`;
}

const flat = ({ ai, ...rest }: Memory): Record<string, unknown> => ({ ...rest, ...Object.fromEntries(Object.entries(ai).map(([k, v]) => [`ai.${k}`, v])) });

function unflat(fields: Record<string, unknown>): Memory {
  const memory: Record<string, unknown> = { ai: {} };
  for (const [k, v] of Object.entries(fields)) {
    if (k.startsWith('ai.')) (memory.ai as Record<string, unknown>)[k.slice(3)] = v;
    else if (v !== undefined) memory[k] = v;
  }
  return memory as Memory;
}

const known = new WeakMap<Memory, Parts>();
function partsOf(m: Memory): Parts {
  let parts = known.get(m);
  if (!parts) {
    parts = Object.fromEntries(Object.entries(flat(m)).filter(([, v]) => v != null).map(([k, v]) => [k, digest(v)]));
    known.set(m, parts);
  }
  return parts;
}
const same = (a: Parts, b?: Parts) => !!b && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k]);

export function merge(phone: Memory, server: Memory, seen?: Parts): Memory {
  const [mine, theirs, mineNow, theirsNow] = [flat(phone), flat(server), partsOf(phone), partsOf(server)];
  const fields: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    const changedHere = seen ? mineNow[k] !== seen[k] : k in mineNow;
    fields[k] = changedHere || mineNow[k] === theirsNow[k] ? mine[k] : theirs[k];
  }
  return unflat(fields);
}

function readLedger(secret: string): Ledger {
  try {
    const ledger = JSON.parse(localStorage.getItem(LEDGER) ?? '') as Ledger;
    if (ledger.secret === secret) return ledger;
  } catch { /* none yet */ }
  return { secret, memories: {}, files: [] };
}

function saveLedger(ledger: Ledger) {
  if (!isSaved() || diarySecret() !== ledger.secret) return;
  try { localStorage.setItem(LEDGER, JSON.stringify(ledger)); } catch { /* phone full: the same changes are sent again */ }
}

async function within<T>(ms: number, request: Promise<T>): Promise<T> {
  let limit: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { limit = setTimeout(() => reject(new Error('no answer')), ms); });
  try {
    return await Promise.race([request, late]);
  } finally {
    clearTimeout(limit);
  }
}

async function ask<T>(secret: string, request: () => Promise<T>, ms = REQUEST_MS): Promise<T> {
  const stillHere = () => { if (diarySecret() !== secret || diaryMode() !== 'standard') throw new DiaryChanged(); };
  stillHere();
  const answer = await within(ms, request());
  stillHere();
  return answer;
}

function adopt(stored: StoredMemory[], ledger: Ledger) {
  const phone = new Map(getState().memories.map((m) => [m.id, m]));
  const removed = new Set(getState().removed);
  const changed: Memory[] = [];
  for (const { memory, version } of stored) {
    const mine = phone.get(memory.id);
    const seen = ledger.memories[memory.id];
    if (mine && seen?.version === version) continue;
    ledger.memories[memory.id] = { version, parts: partsOf(memory) };
    if (!mine && removed.has(memory.id)) continue;
    const next = mine ? merge(mine, memory, seen?.parts) : memory;
    if (!mine || !same(partsOf(next), partsOf(mine))) changed.push(next);
    phone.set(memory.id, next);
  }
  if (changed.length) keepMemories(changed);
}

async function bringHome(ledger: Ledger): Promise<{ complete: boolean }> {
  const { memories } = await ask(ledger.secret, listMemories);
  const onServer = new Set(memories.map((s) => s.memory.id));
  for (const id of Object.keys(ledger.memories)) if (!onServer.has(id)) delete ledger.memories[id];
  adopt(memories, ledger);
  ledger.files = (await ask(ledger.secret, listFiles)).ids;
  const onPhone = new Set(await audioIds());
  const wanted = new Set(getState().memories.flatMap(blobIds));
  let complete = true;
  for (const id of ledger.files.filter((f) => wanted.has(f) && !onPhone.has(f))) {
    try {
      const blob = await ask(ledger.secret, () => getFile(id), FILE_MS);
      await putAudio(id, blob).catch(() => { throw new PhoneFull(); });
      if ((await getAudio(id))?.size !== blob.size) throw new PhoneFull();
    } catch (e) {
      if (!(e instanceof DiaryApiError) || e.status === 401) throw e;
      complete = false;
    }
  }
  saveLedger(ledger);
  return { complete };
}

const sendable = () => getState().memories.filter((m) => m.status !== 'hidden');

function nextChange(ledger: Ledger, skip: Set<string>): Change | null {
  const { memories, removed } = getState();
  const onPhone = new Set(memories.map((m) => m.id));
  const gone = removed.find((id) => !onPhone.has(id) && !skip.has(id))
    ?? memories.find((m) => m.status === 'hidden' && ledger.memories[m.id] && !skip.has(m.id))?.id;
  if (gone) return { kind: 'removeMemory', id: gone };
  const oldestFirst = sendable().reverse();
  const memory = oldestFirst.find((m) => !skip.has(m.id) && !same(partsOf(m), ledger.memories[m.id]?.parts));
  if (memory) return { kind: 'putMemory', memory };
  const onServer = new Set(ledger.files);
  for (const m of oldestFirst) {
    const id = ledger.memories[m.id] && blobIds(m).find((f) => !onServer.has(f) && !skip.has(f));
    if (id) return { kind: 'putFile', id, memoryId: m.id };
  }
  const phoneIsWhole = Object.keys(ledger.memories).every((id) => onPhone.has(id) || removed.includes(id));
  const used = new Set(memories.flatMap(blobIds));
  const unused = phoneIsWhole && ledger.files.find((f) => !used.has(f) && !skip.has(f));
  return unused ? { kind: 'removeFile', id: unused } : null;
}

async function send(change: Change, ledger: Ledger): Promise<'sent' | 'nothing to send'> {
  const { secret } = ledger;
  if (change.kind === 'putMemory') {
    const { memory } = change;
    const { version } = await ask(secret, () => putMemory(memory, ledger.memories[memory.id]?.version ?? null));
    ledger.memories[memory.id] = { version, parts: partsOf(memory) };
  } else if (change.kind === 'putFile') {
    const blob = await getAudio(change.id);
    if (!blob?.size) return 'nothing to send';
    await ask(secret, () => putFile(change.id, change.memoryId, blob), FILE_MS);
    ledger.files.push(change.id);
  } else if (change.kind === 'removeMemory') {
    await ask(secret, () => removeMemory(change.id));
    delete ledger.memories[change.id];
    const here = getState().memories.find((m) => m.id === change.id);
    const files = new Set(here ? blobIds(here) : []);
    ledger.files = ledger.files.filter((f) => !files.has(f));
    forgetRemoved(change.id);
  } else {
    await ask(secret, () => removeFile(change.id));
    ledger.files = ledger.files.filter((f) => f !== change.id);
  }
  saveLedger(ledger);
  return 'sent';
}

const changeId = (c: Change) => (c.kind === 'putMemory' ? c.memory.id : c.id);
const REFUSED = [400, 413, 422];
const OUT_OF_STEP = [404, 409];

let behind = true;

async function sendChanges(openDiary: boolean): Promise<Outcome> {
  if (diaryMode() !== 'standard') return 'later';
  readOtherTabs();
  if (!diarySecret()) {
    if (!openDiary && !sendable().length) return 'done';
    setDiarySecret((await within(REQUEST_MS, createDiary())).secret);
  }
  const secret = diarySecret()!;
  const ledger = readLedger(secret);
  let complete = true;
  if (behind) {
    ({ complete } = await bringHome(ledger));
    behind = false;
  }
  const skip = new Set<string>();
  let refused = false;
  let checks = 0;
  for (let change = nextChange(ledger, skip); change; change = nextChange(ledger, skip)) {
    if (urgent) return 'paused';
    setStatus('saving');
    try {
      if ((await send(change, ledger)) === 'nothing to send') skip.add(changeId(change));
    } catch (e) {
      if (!(e instanceof DiaryApiError)) throw e;
      if (OUT_OF_STEP.includes(e.status) && ++checks <= 5) await bringHome(ledger);
      else if (REFUSED.includes(e.status)) { skip.add(changeId(change)); refused = true; }
      else throw e;
    }
  }
  return complete && !refused ? 'done' : 'later';
}

async function trySending(openDiary: boolean): Promise<Outcome> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await sendChanges(openDiary);
    } catch (e) {
      behind = true;
      const diaryIsGone = e instanceof DiaryApiError && e.status === 401;
      if (diaryIsGone) setDiarySecret(null);
      if (attempt || !(diaryIsGone || e instanceof DiaryChanged)) return 'later';
    }
  }
}

let urgent = 0;
let queue: Promise<unknown> = Promise.resolve();

function oneAtATime<T>(job: () => Promise<T>): Promise<T> {
  const alone = () => (globalThis.navigator?.locks ? navigator.locks.request('voice-diary-sync', job) : job()) as Promise<T>;
  const result = queue.then(alone);
  queue = result.catch(() => {});
  return result;
}

function beforeSending<T>(job: () => Promise<T>): Promise<T> {
  urgent++;
  return oneAtATime(job).finally(() => { urgent--; });
}

export type SyncStatus = 'saved' | 'saving' | 'waiting' | 'removing' | 'phone';
let status: SyncStatus = 'phone';
const watchers = new Set<() => void>();
const setStatus = (next: SyncStatus) => { if (next !== status) { status = next; watchers.forEach((w) => w()); } };
export const useSyncStatus = () => useSyncExternalStore((w) => (watchers.add(w), () => watchers.delete(w)), () => status);

let timer: ReturnType<typeof setTimeout> | undefined;
let retryMs = FIRST_RETRY_MS;
const soon = (ms = 400) => { clearTimeout(timer); timer = setTimeout(() => void catchUp(false), ms); };

async function catchUp(openDiary: boolean): Promise<boolean> {
  let outcome: Outcome;
  do outcome = await oneAtATime(() => trySending(openDiary)); while (outcome === 'paused');
  const cleared = await removeLeftDiaries();
  const standard = diaryMode() === 'standard';
  if ((standard && outcome === 'later') || !cleared) {
    soon(retryMs);
    retryMs = Math.min(retryMs * 2, LAST_RETRY_MS);
  } else retryMs = FIRST_RETRY_MS;
  setStatus(standard ? (outcome === 'done' ? 'saved' : 'waiting') : leftDiaries().length ? 'removing' : 'phone');
  return standard && outcome === 'done';
}

export function startSync() {
  if (diaryMode() !== 'standard') leaveDiary();
  subscribe(() => soon());
  window.addEventListener('online', recheckServer);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) soon(0); });
  soon(0);
}

export function recheckServer() {
  behind = true;
  soon(0);
}

export const flushChanges = (): Promise<boolean> => catchUp(true);

async function backToThisPhone(): Promise<SwitchResult> {
  readOtherTabs();
  const secret = diarySecret();
  if (secret) {
    try {
      const { complete } = await bringHome(readLedger(secret));
      if (!complete) return { ok: false, reason: 'server' };
    } catch (e) {
      const alreadyGone = e instanceof DiaryApiError && e.status === 401;
      if (!alreadyGone) return { ok: false, reason: e instanceof PhoneFull ? 'storage' : e instanceof DiaryApiError || e instanceof DiaryChanged ? 'server' : 'offline' };
    }
  }
  updateSettings({ privacy: 'private' });
  if (!isSaved()) {
    updateSettings({ privacy: 'standard' });
    return { ok: false, reason: 'storage' };
  }
  leaveDiary();
  if (secret && !(await removeLeftDiaries()) && leftDiaries().includes(secret)) {
    returnToDiary(secret);
    updateSettings({ privacy: 'standard' });
    return { ok: false, reason: 'offline' };
  }
  localStorage.removeItem(LEDGER);
  return { ok: true };
}

export async function choosePrivacy(next: Privacy): Promise<SwitchResult> {
  if (next === 'private' && diaryMode() === 'standard') {
    const result = await beforeSending(backToThisPhone);
    if (!result.ok) recheckServer();
    return result;
  }
  updateSettings({ privacy: next });
  behind = true;
  return { ok: true };
}

export function applyWriterReply(reply: WriterReply): Promise<void> {
  return beforeSending(async () => {
    const secret = diarySecret();
    if (!secret) return;
    const ledger = readLedger(secret);
    adopt(reply.changed.filter(({ memory, version }) => version > (ledger.memories[memory.id]?.version ?? 0)), ledger);
    const files = new Set(reply.removedFileIds);
    for (const id of reply.removedMemoryIds) {
      getState().memories.filter((m) => m.id === id).flatMap(blobIds).forEach((f) => files.add(f));
      delete ledger.memories[id];
      await deleteMemory(id);
    }
    for (const id of files) await forgetFile(id);
    ledger.files = ledger.files.filter((f) => !files.has(f));
    saveLedger(ledger);
  });
}

export async function attachVoice(memoryId: string, voice: { blob: Blob; durationSec: number }): Promise<Memory> {
  const find = () => getState().memories.find((m) => m.id === memoryId);
  if (!find()) throw new Error('no such memory');
  if (find()!.audioId) throw new Error('the memory already has a recording');
  const id = newId();
  await putAudio(id, voice.blob);
  updateMemory(memoryId, { audioId: id, durationSec: voice.durationSec });
  return find()!;
}
