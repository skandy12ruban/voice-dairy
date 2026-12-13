import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Memory } from './types';

const mem = (id: string, status?: Memory['status']) =>
  ({ id, memoryDate: '2026-12-12T10:00:00Z', originalTranscript: `text ${id}`, followUps: [], status, ai: { title: `T-${id}` } }) as unknown as Memory;
const now = new Date('2026-12-13T10:00:00Z');
let loadIdeas: typeof import('./ideas').loadIdeas;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k) });
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ questions: ['How is Karthik?', 7, ' '] })));
  vi.stubGlobal('fetch', fetchMock);
  vi.resetModules();
  ({ loadIdeas } = await import('./ideas'));
});

describe('loadIdeas', () => {
  it('asks once with visible memories, then serves the cached questions', async () => {
    expect(await loadIdeas([mem('a'), mem('h', 'hidden')], 'ta', now)).toEqual(['How is Karthik?']);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.memories.map((m: { id: string }) => m.id)).toEqual(['a']);
    expect(body.replyLang).toBe('ta');
    expect(await loadIdeas([mem('a')], 'ta', now)).toEqual(['How is Karthik?']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('keeps the cache across days and asks again only when a memory is added', async () => {
    await loadIdeas([mem('a')], 'en', now);
    expect(await loadIdeas([mem('a')], 'en', new Date('2027-01-20T10:00:00Z'))).toEqual(['How is Karthik?']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await loadIdeas([mem('b'), mem('a')], 'en', now);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('gives [] (Home keeps its own prompts) when Gemini fails, and does not retry the same set', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 502 }));
    expect(await loadIdeas([mem('a')], 'en', now)).toEqual([]);
    expect(await loadIdeas([mem('a')], 'en', now)).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('never calls the server without a memory', async () => {
    expect(await loadIdeas([mem('h', 'hidden')], 'en', now)).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
