import { describe, expect, it } from 'vitest';
import { memoryToMessage } from './shareText';
import type { Memory } from './types';

const m = {
  memoryDate: '2026-12-12T10:00:00', originalTranscript: 'Went to the temple. ', editedTranscript: ' Went to the temple with Amma.',
  followUps: [{ question: 'Who was there? ', answer: 'Amma and my cousin.' }, { question: 'Skipped?', answer: ' ' }],
  ai: { title: ' Temple with Amma', place: 'Mylapore' },
} as unknown as Memory;

describe('memoryToMessage', () => {
  it('formats title, date and place, the edited text, answered questions and the footer for chat apps', () => {
    expect(memoryToMessage(m, 'en-GB', 'Shared from my Voice Diary')).toBe(
      '*Temple with Amma*\n_Saturday, 12 December 2026 · Mylapore_\n\nWent to the temple with Amma.\n\n*Who was there?*\nAmma and my cousin.\n\n— Shared from my Voice Diary');
  });
  it('leaves the place out when there is none', () => {
    expect(memoryToMessage({ ...m, ai: { ...m.ai, place: null } } as Memory, 'en-GB', 'x').split('\n')[1]).toBe('_Saturday, 12 December 2026_');
  });
});
