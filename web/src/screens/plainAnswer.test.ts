import { describe, expect, it } from 'vitest';
import { plainAnswer } from './plainAnswer';

describe('a spoken answer to a removal question', () => {
  it.each(['Yes', 'Yes, remove it please.', 'ஆமா', 'ஆமா, நீக்குங்க', 'சரி', 'हाँ, हटा दो', 'ಹೌದು', 'అవును', 'aama'])('%s is a yes', (said) => {
    expect(plainAnswer(said)).toBe('yes');
  });
  it.each(['No', "No, don't remove it", 'வேண்டாம்', 'இல்லை, இருக்கட்டும்', 'नहीं', 'ಬೇಡ', 'వద్దు'])('%s is a no', (said) => {
    expect(plainAnswer(said)).toBe('no');
  });
  it.each([
    '', 'hmm', 'remove it', 'நீக்கு', 'yes no', 'ஆமா இல்ல', 'yes but not that one', 'yesterday', 'is that the right one',
    'ஆமா ஆனா அது இல்ல', 'சரி அப்புறம் பார்க்கலாம்', 'हाँ पर बाद में',
  ])('%s is not clear', (said) => {
    expect(plainAnswer(said)).toBeNull();
  });
});
