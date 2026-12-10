import { describe, expect, it } from 'vitest';
import { textLang } from './tts';
describe('textLang', () => {
    it('picks the voice language from the script', () => {
        expect(textLang('இன்று கோவிலுக்குப் போனேன்', 'en')).toBe('ta');
        expect(textLang('ఈ రోజు గుడికి వెళ్ళాను', 'en')).toBe('te');
        expect(textLang('ಇಂದು ದೇವಸ್ಥಾನಕ್ಕೆ ಹೋದೆ', 'en')).toBe('kn');
        expect(textLang('আজ মন্দিরে গেলাম', 'en')).toBe('bn');
        expect(textLang('ഇന്ന് ക്ഷേത്രത്തിൽ പോയി', 'en')).toBe('ml');
        expect(textLang('आज मंदिर गया', 'en')).toBe('hi');
    });
    it('reads Devanagari as Marathi for a Marathi speaker', () => {
        expect(textLang('आज मंदिरात गेलो', 'mr')).toBe('mr');
    });
    it('falls back to English for Latin text', () => {
        expect(textLang('Went to the temple', 'ta')).toBe('en');
    });
});
