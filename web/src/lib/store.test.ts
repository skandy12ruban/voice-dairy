import { describe, expect, it } from 'vitest';
import { parseBackup } from './store';

const good = {
  id: 'm1', createdAt: '2026-11-28T10:00:00Z', memoryDate: '2026-11-28T10:00:00Z', language: 'ta',
  originalTranscript: 'Dinner with Amma', transcriptStatus: 'confirmed', engine: 'local', favourite: true,
  followUps: [{ question: 'Who cooked?', answer: 'Amma' }, { question: 1 }],
  ai: { mode: 'gemini', title: 'Dinner', summary: 's', emotions: ['happy', 3], category: 'family', people: ['Amma'], place: null },
};

describe('parseBackup', () => {
  it('keeps well-formed memories and cleans odd fields', () => {
    const [m] = parseBackup({ memories: [good] });
    expect(m.ai.emotions).toEqual(['happy']);
    expect(m.followUps).toHaveLength(1);
    expect(m.favourite).toBe(true);
  });

  it('drops broken entries and rejects non-backups', () => {
    expect(parseBackup({ memories: [{ id: 'x' }, { ...good, createdAt: 'nope' }, null] })).toEqual([]);
    expect(() => parseBackup({ foo: 1 })).toThrow();
    expect(() => parseBackup(null)).toThrow();
  });
});
