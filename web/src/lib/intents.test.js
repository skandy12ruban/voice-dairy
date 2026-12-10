import { describe, expect, it } from 'vitest';
import { intentOf } from './intents';
const yn = ['yes', 'no'];
describe('intentOf', () => {
    it.each([
        ['yes', 'yes'], ['seri', 'yes'], ['ஆமாம்', 'yes'], ['हाँ', 'yes'], ['అవును', 'yes'], ['ಹೌದು', 'yes'],
        ['അതെ', 'yes'], ['হ্যাঁ', 'yes'], ['होय', 'yes'], ['ho', 'yes'],
        ['illa', 'no'], ['இல்லை', 'no'], ['नहीं', 'no'], ['లేదు', 'no'], ['ಇಲ್ಲ', 'no'],
        ['അല്ല', 'no'], ['না', 'no'], ['नाही', 'no'], ['nako', 'no'],
    ])('%s -> %s', (said, want) => expect(intentOf(said, [...yn])).toBe(want));
    it('ignores short native words inside other words', () => {
        expect(intentOf('জানা', [...yn])).toBeNull();
    });
});
