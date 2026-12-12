import { describe, expect, it } from 'vitest';
import { pieces } from './DiaryBook';

describe('pieces', () => {
  const text = 'One. Two! Three? Four. Five.';
  it('keeps every sentence in order with no photos', () => {
    expect(pieces(text, 0)).toEqual(['One.', 'Two!', 'Three?', 'Four.', 'Five.'].map((t) => ({ text: t })));
  });
  it('spreads photos between sentences, each exactly once', () => {
    const out = pieces(text, 2);
    expect(out.filter((p) => 'photo' in p)).toEqual([{ photo: 0 }, { photo: 1 }]);
    expect(out.map((p) => ('photo' in p ? '#' : p.text)).join(' ')).toBe('One. # Two! Three? # Four. Five.');
  });
  it('places all photos even when there are more photos than sentences', () => {
    expect(pieces('Only one.', 3).filter((p) => 'photo' in p)).toHaveLength(3);
  });
});
