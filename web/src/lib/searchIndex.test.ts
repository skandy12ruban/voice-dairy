import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Memory } from './types';

// The real store, on a fresh in-memory localStorage per test; Gemini (understand) and /api/place-names are faked.
const understand = vi.fn();
vi.mock('./analyze', () => ({ understand: (...a: unknown[]) => understand(...a) }));

function mem(id: string, text: string, extra: Partial<Memory> = {}): Memory {
  return { id, createdAt: '2026-11-28T10:00:00Z', memoryDate: '2026-11-28T10:00:00Z', language: 'ta', originalTranscript: text,
    transcriptStatus: 'confirmed', engine: 'typed', followUps: [], favourite: false,
    ai: { mode: 'local', title: 't', summary: 's', emotions: [], category: null, people: [], place: null }, ...extra };
}

let places: { lat: number; lon: number }[];
let placeStatus: number;

async function setup(memories: Memory[], settings: object = { privacy: 'standard' }) {
  vi.resetModules();
  const data = new Map<string, string>([['voice-diary:v1', JSON.stringify({ memories, settings, draft: null })]]);
  vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v),
    removeItem: (k: string) => data.delete(k), clear: () => data.clear() });
  const store = await import('./store');
  const idx = await import('./searchIndex');
  return { ...store, ...idx, get: (id: string) => store.getState().memories.find((m) => m.id === id)! };
}

beforeEach(() => {
  vi.useFakeTimers();
  understand.mockReset().mockResolvedValue({ ai: { mode: 'gemini', tags: ['temple', 'கோவில்'] } });
  places = []; placeStatus = 200;
  vi.stubGlobal('fetch', vi.fn(async (_u: string, init: RequestInit) => {
    places.push(JSON.parse(init.body as string));
    return new Response(JSON.stringify({ names: ['chennai', 'சென்னை'] }), { status: placeStatus });
  }));
});

describe('searchIndex', () => {
  it('names where a memory was recorded, and again only when the pin moves', async () => {
    const s = await setup([mem('m1', 'x', { location: { lat: 13.03, lon: 80.26 }, ai: { ...mem('', '').ai, tags: [] } })]);
    await s.enrichMemories();
    expect(s.get('m1').placeNames).toEqual({ at: '13.03,80.26', names: ['chennai', 'சென்னை'] });
    await vi.advanceTimersByTimeAsync(1000);
    expect(places).toHaveLength(1);
    s.updateMemory('m1', { location: { lat: 9.92, lon: 78.12 } });
    await vi.advanceTimersByTimeAsync(1000);
    await s.enrichMemories();
    expect(places).toHaveLength(2);
  });

  it('adds tags to older memories one at a time, keeping what the user edited meanwhile', async () => {
    const s = await setup([mem('m1', 'kovil ponen'), mem('m2', 'market')]);
    await s.enrichMemories();
    expect(s.get('m1').ai.tags).toEqual(['temple', 'கோவில்']);
    expect(s.get('m2').ai.tags).toBeUndefined(); // paced: the next waits 20 s
    s.updateMemory('m2', { ai: { ...s.get('m2').ai, title: 'My edit' } });
    await s.enrichMemories(); // a change during the gap doesn't skip the wait
    expect(understand).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(s.get('m2').ai).toMatchObject({ title: 'My edit', tags: ['temple', 'கோவில்'] });
  });

  it('never sends hidden memories or ones about wanting to die to Gemini', async () => {
    const s = await setup([mem('m1', 'kovil', { status: 'hidden' }), mem('m2', 'I want to die')]);
    await s.enrichMemories();
    expect(understand).not.toHaveBeenCalled();
  });

  it('Gemini down: no tags saved, tried again later', async () => {
    understand.mockResolvedValueOnce({ ai: { mode: 'local' } });
    const s = await setup([mem('m1', 'kovil ponen')]);
    await s.enrichMemories();
    expect(s.get('m1').ai.tags).toBeUndefined();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.get('m1').ai.tags).toEqual(['temple', 'கோவில்']);
  });

  it('a server without place data is not asked again', async () => {
    placeStatus = 503;
    const s = await setup([mem('m1', 'x', { location: { lat: 1, lon: 1 }, ai: { ...mem('', '').ai, tags: [] } }),
      mem('m2', 'y', { location: { lat: 2, lon: 2 }, ai: { ...mem('', '').ai, tags: [] } })]);
    await s.enrichMemories();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(places).toHaveLength(1);
  });

  it('one memory whose place lookup fails does not hold up the others', async () => {
    placeStatus = 500;
    const s = await setup([mem('m1', 'x', { location: { lat: 1, lon: 1 }, ai: { ...mem('', '').ai, tags: [] } }), mem('m2', 'kovil ponen')]);
    await s.enrichMemories();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(s.get('m2').ai.tags).toEqual(['temple', 'கோவில்']);
  });

  it('a server without a Gemini key is not asked for tags again', async () => {
    understand.mockResolvedValue({ ai: { mode: 'local' } });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ understanding: 'local' }))));
    const s = await setup([mem('m1', 'kovil ponen'), mem('m2', 'sambar nalla')]);
    await s.enrichMemories();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(understand).toHaveBeenCalledTimes(1);
    expect(s.get('m1').ai.tags).toBeUndefined();
  });

  it('waits while a memory is being recorded, so recording keeps the Gemini quota', async () => {
    vi.stubGlobal('location', { hash: '#/record?auto=1' });
    const s = await setup([mem('m1', 'kovil ponen')]);
    await s.enrichMemories();
    expect(understand).not.toHaveBeenCalled();
    (globalThis.location as { hash: string }).hash = '#/home';
    await vi.advanceTimersByTimeAsync(20_000);
    expect(s.get('m1').ai.tags).toEqual(['temple', 'கோவில்']);
    vi.unstubAllGlobals();
  });
});


describe('what background search may send', () => {
  const pinned = { location: { lat: 13.03, lon: 80.26 } };

  it.each([['before choosing', {}], ['in Private', { privacy: 'private' }]])('%s: nothing', async (_, settings) => {
    const s = await setup([mem('m1', 'kovil ponen', pinned)], settings);
    await s.enrichMemories();
    expect(understand).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('never where a hidden memory was recorded', async () => {
    const s = await setup([mem('m1', 'kovil', { ...pinned, status: 'hidden' })]);
    await s.enrichMemories();
    expect(fetch).not.toHaveBeenCalled();
  });
});
