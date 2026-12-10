import { describe, expect, it } from 'vitest';
import { checkPin, hasPin, isPin, setPin, waitSeconds } from './pin';
import { getState } from './store';
describe('pin', () => {
    it('stores only a salted hash and checks it', async () => {
        expect(isPin('12a4')).toBe(false);
        await expect(setPin('123')).rejects.toThrow();
        await setPin('4821');
        expect(hasPin()).toBe(true);
        expect(getState().settings.pinHash).not.toContain('4821');
        expect(await checkPin('4821')).toBe(true);
        expect(await checkPin('0000')).toBe(false);
    });
    it('makes the user wait after 5 wrong tries', async () => {
        for (let i = 0; i < 5; i++)
            await checkPin('1111');
        expect(waitSeconds()).toBeGreaterThan(0);
        expect(await checkPin('4821')).toBe(false); // even the right PIN waits
        expect(waitSeconds(Date.now() + 31_000)).toBe(0);
    });
});
describe('resetPin', () => {
    it('deletes only hidden memories and clears the PIN', async () => {
        const { resetPin } = await import('./pin');
        const { saveMemory } = await import('./store');
        const base = { createdAt: '2026-12-01T10:00:00Z', memoryDate: '2026-12-01T10:00:00Z', language: 'en', transcriptStatus: 'confirmed',
            engine: 'typed', followUps: [], favourite: false, ai: { mode: 'local', title: 't', summary: 's', emotions: [], category: null, people: [], place: null } };
        saveMemory({ ...base, id: 'open', originalTranscript: 'open' });
        saveMemory({ ...base, id: 'secret', originalTranscript: 'secret', status: 'hidden' });
        await setPin('4821');
        expect(await resetPin()).toBe(1);
        expect(hasPin()).toBe(false);
        expect(getState().memories.map((m) => m.id)).toEqual(['open']);
    });
});
