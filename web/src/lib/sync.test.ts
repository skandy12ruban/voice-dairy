import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error a plain script that only tests and manual checks load
import { createDiaryStandIn } from '../../stand-in/diary.mjs';
import type { WriterReply } from './diaryApi';
import type { Memory } from './types';

const blobs = new Map<string, Blob>();
const phoneStorage = { full: false };
vi.mock('./audioDb', () => ({
  putAudio: async (id: string, blob: Blob) => { if (phoneStorage.full) throw new Error('QuotaExceededError'); blobs.set(id, blob); },
  getAudio: async (id: string) => blobs.get(id),
  deleteAudio: async (id: string) => { blobs.delete(id); },
  clearAudio: async () => { blobs.clear(); },
  audioIds: async () => [...blobs.keys()],
}));

type File = { memoryId: string; bytes: { length: number } };
type Diary = { memories: Map<string, { memory: Memory; version: number }>; files: Map<string, File>; versions: number };
type Server = {
  diaries: Map<string, Diary>; only: () => Diary; log: { method: string; path: string; mode: string | null }[];
  fault: (method: string, path: string) => string | number | null; listen: () => Promise<string>; close: () => Promise<void>;
};

let server: Server;
let offline = false;

const memory = (id: string, more: Partial<Memory> = {}): Memory => ({
  id, createdAt: '2026-12-01T10:00:00Z', memoryDate: '2026-12-01T10:00:00Z', language: 'ta', originalTranscript: `words of ${id}`,
  transcriptStatus: 'confirmed', engine: 'local', followUps: [], favourite: false,
  ai: { mode: 'local', title: id, summary: 's', emotions: [], category: null, people: [], place: null }, ...more,
});
const reply = (more: Partial<WriterReply>): WriterReply => ({
  reply: '', memoryIds: [], added: null, changed: [], removedMemoryIds: [], removedFileIds: [], proposal: null, openPhotosFor: null, reminder: null, needsSupport: false, ...more,
});

async function openApp() {
  vi.resetModules();
  return { ...(await import('./store')), ...(await import('./sync')) };
}
type App = Awaited<ReturnType<typeof openApp>>;

async function standardApp(memories: Memory[] = []) {
  const app = await openApp();
  memories.forEach(app.saveMemory);
  await app.choosePrivacy('standard');
  expect(await app.flushChanges()).toBe(true);
  return app;
}
const onPhone = (app: App) => app.getState().memories.map((m) => m.id).sort();
const onServer = () => [...server.diaries.values()].flatMap((d) => [...d.memories.keys()]).sort();
const filesOnServer = () => [...server.diaries.values()].flatMap((d) => [...d.files.keys()]).sort();
const addVoice = (id: string) => { blobs.set(id, new Blob([`sound of ${id}`], { type: 'audio/webm' })); return id; };
const changesSent = () => server.log.filter((r) => r.method !== 'GET').map((r) => `${r.method} ${r.path}`);

beforeEach(async () => {
  const items = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => { if (phoneStorage.full && v.length > (items.get(k)?.length ?? 0)) throw new Error('QuotaExceededError'); items.set(k, v); },
    removeItem: (k: string) => { items.delete(k); }, clear: () => items.clear(),
  });
  blobs.clear();
  phoneStorage.full = false;
  offline = false;
  server = createDiaryStandIn() as Server;
  const address = await server.listen();
  const realFetch = globalThis.fetch;
  vi.stubGlobal('fetch', (path: string, init?: RequestInit) => (offline ? Promise.reject(new TypeError('Failed to fetch')) : realFetch(address + path, init)));
});
afterEach(async () => { vi.unstubAllGlobals(); await server.close(); });

describe('before choosing', () => {
  it('sends nothing at all, however much is already in the diary', async () => {
    const app = await openApp();
    app.saveMemory(memory('a', { audioId: addVoice('v') }));
    expect(await app.flushChanges()).toBe(false);
    expect(server.log).toEqual([]);
  });
});

describe('Standard', () => {
  it('copies every memory and file, and repeating it changes nothing', async () => {
    const app = await standardApp([memory('a', { audioId: addVoice('v') }), memory('b', { photos: [addVoice('photo-1')], followUps: [{ question: 'q', answer: 'a', audioId: addVoice('f') }] })]);
    expect(onServer()).toEqual(['a', 'b']);
    expect(filesOnServer()).toEqual(['f', 'photo-1', 'v']);
    server.log.length = 0;
    await app.choosePrivacy('standard');
    expect(await app.flushChanges()).toBe(true);
    expect(changesSent()).toEqual([]);
  });

  it('is interrupted at every request in turn, the app closed and reopened, and still ends complete without duplicates', async () => {
    for (const fault of ['lost request', 'lost reply', 503]) {
      for (let at = 0; at < 8; at++) {
        server.diaries.clear(); localStorage.clear(); blobs.clear();
        let n = 0;
        server.fault = () => (n++ >= at ? fault : null);
        let app = await openApp();
        [memory('a', { audioId: addVoice('v') }), memory('b', { photos: [addVoice('photo-1')] })].forEach(app.saveMemory);
        await app.choosePrivacy('standard');
        await app.flushChanges();
        server.fault = () => null;
        app = await openApp();
        expect(await app.flushChanges()).toBe(true);
        expect(onPhone(app)).toEqual(['a', 'b']);
        const diary = server.diaries.get(localStorage.getItem('voice-diary:secret')!)!;
        expect([...diary.memories.keys()].sort()).toEqual(['a', 'b']);
        expect([...diary.files.keys()].sort()).toEqual(['photo-1', 'v']);
      }
    }
  });

  it('keeps changes made offline through a closed app and sends them later', async () => {
    let app = await standardApp([memory('a'), memory('b')]);
    offline = true;
    app.updateMemory('a', { favourite: true });
    await app.deleteMemory('b');
    app.saveMemory(memory('c'));
    expect(await app.flushChanges()).toBe(false);
    app = await openApp();
    expect(await app.flushChanges()).toBe(false);
    offline = false;
    expect(await app.flushChanges()).toBe(true);
    expect(onServer()).toEqual(['a', 'c']);
    expect(server.only().memories.get('a')!.memory.favourite).toBe(true);
  });

  it('takes a hidden memory and its files off the server and brings them back when shown again', async () => {
    const app = await standardApp([memory('a', { audioId: addVoice('v') }), memory('b')]);
    app.updateMemory('a', { status: 'hidden' });
    expect(await app.flushChanges()).toBe(true);
    expect([onServer(), filesOnServer()]).toEqual([['b'], []]);
    expect(blobs.has('v')).toBe(true);
    app.updateMemory('a', { status: undefined });
    expect(await app.flushChanges()).toBe(true);
    expect([onServer(), filesOnServer()]).toEqual([['a', 'b'], ['v']]);
  });

  it('never sends a memory that was already hidden', async () => {
    const app = await standardApp([memory('a', { status: 'hidden', audioId: addVoice('v') })]);
    expect([onServer(), filesOnServer(), onPhone(app)]).toEqual([[], [], ['a']]);
  });

  it('removes a recording or photo from the server once the phone has removed it', async () => {
    const app = await standardApp([memory('a', { audioId: addVoice('v'), photos: [addVoice('photo-1')] })]);
    await app.deleteRecording('a');
    expect(await app.flushChanges()).toBe(true);
    expect(filesOnServer()).toEqual(['photo-1']);
    expect(server.only().memories.get('a')!.memory.audioId).toBeUndefined();
  });

  it('brings back what the phone lost instead of removing it from the server', async () => {
    await standardApp([memory('a', { audioId: addVoice('v') }), memory('b')]);
    const state = JSON.parse(localStorage.getItem('voice-diary:v1')!);
    localStorage.setItem('voice-diary:v1', JSON.stringify({ ...state, memories: state.memories.filter((m: Memory) => m.id === 'b') }));
    blobs.clear();
    const app = await openApp();
    expect(await app.flushChanges()).toBe(true);
    expect([onPhone(app), onServer(), filesOnServer(), [...blobs.keys()]]).toEqual([['a', 'b'], ['a', 'b'], ['v'], ['v']]);
  });

  it('sends again everything when the server no longer knows the diary', async () => {
    const app = await standardApp([memory('a', { audioId: addVoice('v') })]);
    server.diaries.clear();
    app.updateMemory('a', { favourite: true });
    expect(await app.flushChanges()).toBe(true);
    expect([onServer(), filesOnServer()]).toEqual([['a'], ['v']]);
  });

  it('still saves the others when the server refuses one memory, and says not everything is there', async () => {
    const app = await standardApp();
    server.fault = (method, path) => (method === 'PUT' && path.endsWith('/bad') ? 422 : null);
    ['a', 'bad', 'c'].forEach((id) => app.saveMemory(memory(id)));
    expect(await app.flushChanges()).toBe(false);
    expect(onServer()).toEqual(['a', 'c']);
    expect(onPhone(app)).toEqual(['a', 'bad', 'c']);
  });

  it('keeps a memory that did not fit on the phone, through the server', async () => {
    let app = await standardApp([memory('a')]);
    phoneStorage.full = true;
    app.saveMemory(memory('b'));
    app.updateMemory('a', { originalTranscript: 'a much longer set of words' });
    await app.flushChanges();
    expect(onServer()).toEqual(['a', 'b']);
    phoneStorage.full = false;
    app = await openApp();
    expect(await app.flushChanges()).toBe(true);
    expect(onPhone(app)).toEqual(['a', 'b']);
    expect(app.getState().memories.find((m) => m.id === 'a')!.originalTranscript).toBe('a much longer set of words');
  });

  it('flushes from two places at once without getting stuck', async () => {
    const app = await standardApp();
    ['a', 'b', 'c'].forEach((id) => app.saveMemory(memory(id)));
    expect(await Promise.all([app.flushChanges(), app.flushChanges(), app.flushChanges()])).toEqual([true, true, true]);
    expect(changesSent().filter((c) => c.startsWith('PUT'))).toHaveLength(3);
  });
});

describe('the Writer', () => {
  const writerChanges = (id: string, change: (m: Memory) => Memory) => {
    const diary = server.only();
    const stored = { memory: change(diary.memories.get(id)?.memory ?? memory(id)), version: ++diary.versions };
    diary.memories.set(id, stored);
    return stored;
  };

  it('stores what it added and changed without sending it back', async () => {
    const app = await standardApp([memory('a')]);
    const changed = [writerChanges('a', (m) => ({ ...m, originalTranscript: 'corrected' })), writerChanges('new', (m) => m)];
    server.log.length = 0;
    await app.applyWriterReply(reply({ changed: [...changed, changed[1]], added: 'new' }));
    expect(app.getState().memories.find((m) => m.id === 'a')!.originalTranscript).toBe('corrected');
    expect(onPhone(app)).toEqual(['a', 'new']);
    expect(await app.flushChanges()).toBe(true);
    expect(server.log).toEqual([]);
  });

  it('stores what it removed without sending it back', async () => {
    const app = await standardApp([memory('a', { audioId: addVoice('v') }), memory('b', { photos: [addVoice('photo-1'), addVoice('photo-2')] })]);
    const diary = server.only();
    diary.memories.delete('a'); diary.files.delete('v'); diary.files.delete('photo-1');
    const changed = [writerChanges('b', (m) => ({ ...m, photos: ['photo-2'] }))];
    server.log.length = 0;
    await app.applyWriterReply(reply({ changed, removedMemoryIds: ['a'], removedFileIds: ['v', 'photo-1'] }));
    expect([onPhone(app), [...blobs.keys()], app.getState().memories[0].photos]).toEqual([['b'], ['photo-2'], ['photo-2']]);
    expect(await app.flushChanges()).toBe(true);
    expect(changesSent()).toEqual(['DELETE /api/memories/a']);
  });

  it('does not bring back a removed memory that had an edit waiting', async () => {
    const app = await standardApp([memory('a'), memory('b')]);
    server.only().memories.delete('a');
    app.updateMemory('a', { favourite: true });
    await app.flushChanges();
    await app.applyWriterReply(reply({ removedMemoryIds: ['a'] }));
    expect(await app.flushChanges()).toBe(true);
    expect([onPhone(app), onServer()]).toEqual([['b'], ['b']]);
    const reopened = await openApp();
    await reopened.flushChanges();
    expect(onPhone(reopened)).toEqual(['b']);
  });

  it('keeps an edit made on the phone while the reply was on its way', async () => {
    const app = await standardApp([memory('a')]);
    const changed = [writerChanges('a', (m) => ({ ...m, originalTranscript: 'corrected', ai: { ...m.ai, summary: 'corrected' } }))];
    app.updateMemory('a', { favourite: true, ai: { ...app.getState().memories[0].ai, title: 'My title' } });
    await app.applyWriterReply(reply({ changed }));
    expect(await app.flushChanges()).toBe(true);
    for (const m of [app.getState().memories[0], server.only().memories.get('a')!.memory]) {
      expect(m).toMatchObject({ originalTranscript: 'corrected', favourite: true, ai: { title: 'My title', summary: 'corrected' } });
    }
  });

  it('finds changes whose reply never arrived', async () => {
    const app = await standardApp([memory('a')]);
    writerChanges('a', (m) => ({ ...m, originalTranscript: 'corrected' }));
    writerChanges('new', (m) => m);
    app.updateMemory('a', { favourite: true });
    expect(await app.flushChanges()).toBe(true);
    expect(onPhone(app)).toEqual(['a', 'new']);
    expect(app.getState().memories.find((m) => m.id === 'a')).toMatchObject({ originalTranscript: 'corrected', favourite: true });
  });

  it('saves a recording onto a memory it just added', async () => {
    const app = await standardApp();
    await app.applyWriterReply(reply({ changed: [writerChanges('new', (m) => m)], added: 'new' }));
    const saved = await app.attachVoice('new', { blob: new Blob(['hello']), durationSec: 3 });
    expect(saved.durationSec).toBe(3);
    expect(await app.flushChanges()).toBe(true);
    expect(filesOnServer()).toEqual([saved.audioId]);
    await expect(app.attachVoice('new', { blob: new Blob(['again']), durationSec: 1 })).rejects.toThrow();
    expect(blobs.has(saved.audioId!)).toBe(true);
  });
});

describe('moving to Private', () => {
  const full = () => [memory('a', { audioId: addVoice('v') }), memory('b', { photos: [addVoice('photo-1')] })];

  it('fetches what the phone is missing, then empties the server', async () => {
    const app = await standardApp(full());
    const diary = server.only();
    diary.memories.set('writer', { memory: memory('writer'), version: ++diary.versions });
    blobs.delete('v');
    expect(await app.choosePrivacy('private')).toEqual({ ok: true });
    expect([onPhone(app), [...blobs.keys()].sort(), onServer()]).toEqual([['a', 'b', 'writer'], ['photo-1', 'v'], []]);
    expect(await blobs.get('v')!.text()).toBe('sound of v');
    server.log.length = 0;
    app.saveMemory(memory('c'));
    expect(await app.flushChanges()).toBe(false);
    expect(server.log).toEqual([]);
  });

  it('deletes nothing when a file cannot be fetched, the phone is full or there is no internet, and says why', async () => {
    const app = await standardApp(full());
    blobs.delete('v');
    server.fault = (method, path) => (method === 'GET' && path === '/api/files/v' ? 500 : null);
    expect(await app.choosePrivacy('private')).toEqual({ ok: false, reason: 'server' });
    server.fault = () => null;
    phoneStorage.full = true;
    expect(await app.choosePrivacy('private')).toEqual({ ok: false, reason: 'storage' });
    phoneStorage.full = false;
    offline = true;
    expect(await app.choosePrivacy('private')).toEqual({ ok: false, reason: 'offline' });
    offline = false;
    expect(app.getState().settings.privacy).toBe('standard');
    expect([onServer(), filesOnServer()]).toEqual([['a', 'b'], ['photo-1', 'v']]);
    expect(await app.flushChanges()).toBe(true);
    expect(blobs.has('v')).toBe(true);
  });

  it('loses nothing wherever it is interrupted, and works when tried again', async () => {
    for (const fault of ['lost request', 'lost reply', 503]) {
      for (let at = 0; at < 4; at++) {
        server.fault = () => null;
        server.diaries.clear(); localStorage.clear(); blobs.clear();
        const app = await standardApp(full());
        blobs.delete('v');
        let n = 0;
        server.fault = () => (n++ >= at ? fault : null);
        expect((await app.choosePrivacy('private')).ok).toBe(false);
        server.fault = () => null;
        expect(onPhone(app)).toEqual(['a', 'b']);
        expect(blobs.has('v') || filesOnServer().includes('v')).toBe(true);
        expect(await app.flushChanges()).toBe(true);
        expect([onServer(), filesOnServer()]).toEqual([['a', 'b'], ['photo-1', 'v']]);
        expect(await app.choosePrivacy('private')).toEqual({ ok: true });
        expect([onPhone(app), [...blobs.keys()].sort(), onServer(), filesOnServer()]).toEqual([['a', 'b'], ['photo-1', 'v'], [], []]);
      }
    }
  });

  it('finishes emptying the server when the app closed in the middle', async () => {
    const { startSync } = await standardApp(full());
    expect(startSync).toBeDefined();
    const state = JSON.parse(localStorage.getItem('voice-diary:v1')!);
    localStorage.setItem('voice-diary:v1', JSON.stringify({ ...state, settings: { ...state.settings, privacy: 'private' } }));
    vi.stubGlobal('window', { addEventListener: () => {} });
    vi.stubGlobal('document', { addEventListener: () => {} });
    const app = await openApp();
    app.startSync();
    await vi.waitFor(() => expect(onServer()).toEqual([]));
    expect([onPhone(app), localStorage.getItem('voice-diary:left')]).toEqual([['a', 'b'], null]);
  });

  it('can go back to Standard afterwards with everything, once', async () => {
    const app = await standardApp(full());
    await app.choosePrivacy('private');
    await app.choosePrivacy('standard');
    expect(await app.flushChanges()).toBe(true);
    expect([server.diaries.size, onServer(), filesOnServer()]).toEqual([1, ['a', 'b'], ['photo-1', 'v']]);
  });
});

describe('Delete all', () => {
  it('clears the phone and the server', async () => {
    const app = await standardApp([memory('a', { audioId: addVoice('v') })]);
    expect(await app.deleteAll()).toBe(true);
    expect(await app.flushChanges()).toBe(true);
    expect([onPhone(app), blobs.size, onServer(), filesOnServer()]).toEqual([[], 0, [], []]);
  });

  it('offline, clears the phone now and the server later, and keeps what is saved after it', async () => {
    let app = await standardApp([memory('a')]);
    offline = true;
    expect(await app.deleteAll()).toBe(false);
    app.saveMemory(memory('new'));
    app = await openApp();
    expect(await app.flushChanges()).toBe(false);
    offline = false;
    expect(await app.flushChanges()).toBe(true);
    await vi.waitFor(() => expect(onServer()).toEqual(['new']));
    expect(onPhone(app)).toEqual(['new']);
  });
});
