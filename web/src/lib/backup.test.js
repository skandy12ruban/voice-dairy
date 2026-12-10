import { describe, expect, it } from 'vitest';
import { decrypt, encrypt, fromB64, isEncrypted, toB64 } from './backup';
import { parseBackup } from './store';
describe('encrypted backup', () => {
    const data = { memories: [{ id: 'a', text: 'நேத்து கோவிலுக்கு போனேன்' }] };
    it('round-trips with the right password and keeps no plain text in the file', async () => {
        const file = await encrypt(data, 'correct horse', 100_000);
        expect(isEncrypted(file)).toBe(true);
        expect(JSON.stringify(file)).not.toContain('கோவில்');
        expect(await decrypt(file, 'correct horse')).toEqual(data);
    });
    it('refuses a wrong password and a changed file', async () => {
        const file = await encrypt(data, 'correct horse', 100_000);
        await expect(decrypt(file, 'wrong horse')).rejects.toThrow();
        const bytes = fromB64(file.data);
        bytes[0] ^= 1;
        await expect(decrypt({ ...file, data: toB64(bytes) }, 'correct horse')).rejects.toThrow();
    });
    it('base64 survives large binary data', () => {
        const big = Uint8Array.from({ length: 100_000 }, (_, i) => i % 256);
        expect(fromB64(toB64(big))).toEqual(big);
    });
    it('keeps only well-formed photo ids from a backup', () => {
        const [m] = parseBackup({ memories: [{ id: 'm', originalTranscript: 'x', createdAt: '2026-12-01', memoryDate: '2026-12-01',
                    photos: ['photo-1', 'not-a-photo', 42, `photo-${'x'.repeat(200)}`] }] });
        expect(m.photos).toEqual(['photo-1']);
    });
});
