import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TranscribeError } from './transcribe';
const { transcribeBlob } = vi.hoisted(() => ({ transcribeBlob: vi.fn() }));
vi.mock('./transcribe', async (orig) => ({ ...(await orig()), transcribeBlob }));
import { createStreamTranscriber, mergeResults } from './streamTranscribe';
const r = (text, extra = {}) => ({ text, detectedLanguage: 'en', engine: 'local', words: text ? text.split(' ').map((w) => ({ w, p: 0.9 })) : [], silent: !text, ...extra });
const blob = () => new Blob([new Uint8Array(2000)]);
describe('mergeResults', () => {
    it('joins spoken clips in order, keeps word scores and skips silent clips', () => {
        const m = mergeResults([r('hello there'), r(''), r('how are you')]);
        expect(m.text).toBe('hello there how are you');
        expect(m.words.map((w) => w.w)).toEqual(['hello', 'there', 'how', 'are', 'you']);
        expect(m.silent).toBe(false);
    });
    it('is silent when every clip is, and when there are no clips', () => {
        expect(mergeResults([r(''), r('')]).silent).toBe(true);
        expect(mergeResults([]).silent).toBe(true);
    });
    it('takes the language with the most text, not the last clip', () => {
        const m = mergeResults([r('இன்று நான் அலுவலகம் சென்றேன்', { detectedLanguage: 'ta' }), r('ok bye', { detectedLanguage: 'en' })]);
        expect(m.detectedLanguage).toBe('ta');
    });
});
describe('createStreamTranscriber', () => {
    beforeEach(() => { transcribeBlob.mockReset(); }); // braces: a returned function would run as vitest's teardown
    it('transcribes clips as they arrive, so finish() only waits for what is still pending', async () => {
        transcribeBlob.mockResolvedValueOnce(r('first part')).mockResolvedValueOnce(r('second part'));
        const seen = [];
        const t = createStreamTranscriber(['en'], (x) => seen.push(x));
        t.add(blob());
        t.add(blob());
        expect(transcribeBlob).toHaveBeenCalledTimes(2); // both started immediately, in parallel
        expect((await t.finish()).text).toBe('first part second part');
        expect(seen.at(-1)).toBe('first part second part');
        expect(transcribeBlob).toHaveBeenCalledTimes(2); // finish() did not redo finished clips
    });
    it('ignores a header-only clip (no audio frames) instead of failing the whole recording', async () => {
        transcribeBlob.mockResolvedValue(r('real speech'));
        const t = createStreamTranscriber(['en'], () => { });
        t.add(blob());
        t.add(new Blob([new Uint8Array(110)]));
        expect((await t.finish()).text).toBe('real speech');
        expect(transcribeBlob).toHaveBeenCalledTimes(1);
    });
    it('sends every language each time, with the language heard so far as a hint (not a restriction)', async () => {
        transcribeBlob.mockResolvedValueOnce(r('வணக்கம்', { detectedLanguage: 'ta', languageProb: 0.95 })).mockResolvedValue(r('சரி', { detectedLanguage: 'ta' }));
        const t = createStreamTranscriber(['ta', 'en', 'hi', 'te'], () => { }, 'hi'); // user's chosen language: hi
        t.add(blob());
        await t.finish();
        t.add(blob());
        await t.finish();
        expect(transcribeBlob.mock.calls[0].slice(1, 3)).toEqual([['ta', 'en', 'hi', 'te'], 'hi']); // first clip: their setting
        expect(transcribeBlob.mock.calls[1].slice(1, 3)).toEqual([['ta', 'en', 'hi', 'te'], 'ta']); // then what was actually heard
    });
    it("gives Whisper the previous clip's last words as context, once that clip is done", async () => {
        transcribeBlob.mockResolvedValueOnce(r('x'.repeat(200) + ' Ravi')).mockResolvedValueOnce(r('later'));
        const t = createStreamTranscriber(['ta', 'en'], () => { });
        t.add(blob());
        t.add(blob()); // first still pending: no context, nothing waits
        expect(transcribeBlob.mock.calls[0][3]).toBeUndefined();
        expect(transcribeBlob.mock.calls[1][3]).toBeUndefined();
        await t.finish();
        transcribeBlob.mockResolvedValueOnce(r('end'));
        t.add(blob());
        await t.finish();
        expect(transcribeBlob.mock.calls[2][3]).toBe('later');
        transcribeBlob.mockReset().mockResolvedValueOnce(r('a'.repeat(200) + ' Ravi')).mockResolvedValueOnce(r('b'));
        const u = createStreamTranscriber(['ta'], () => { });
        u.add(blob());
        await u.finish();
        u.add(blob());
        await u.finish();
        expect(transcribeBlob.mock.calls[1][3]).toHaveLength(120);
        expect(transcribeBlob.mock.calls[1][3]).toMatch(/ Ravi$/);
    });
    it('follows the speaker when they switch language confidently, but not on an unsure clip', async () => {
        transcribeBlob.mockResolvedValue(r('ok bye', { detectedLanguage: 'en', languageProb: 0.9 }));
        const t = createStreamTranscriber(['ta', 'en'], () => { }, 'ta');
        t.add(blob());
        await t.finish();
        transcribeBlob.mockResolvedValue(r('hmm', { detectedLanguage: 'kn', languageProb: 0.3 }));
        t.add(blob());
        await t.finish();
        t.add(blob());
        await t.finish();
        expect(transcribeBlob.mock.calls.map((c) => c[2])).toEqual(['ta', 'en', 'en']);
    });
    it('does not pin on a Tanglish clip (said in English letters, so the next clip may be either)', async () => {
        transcribeBlob.mockResolvedValue(r('office la romba nalla day', { detectedLanguage: 'ta', mixed: true, languageProb: 0.9 }));
        const t = createStreamTranscriber(['ta', 'en', 'hi'], () => { }, 'en');
        t.add(blob());
        await t.finish();
        t.add(blob());
        await t.finish();
        expect(transcribeBlob.mock.calls[1][2]).toBe('en');
    });
    it('retries a clip that failed (server busy) and still returns the whole text', async () => {
        vi.useFakeTimers();
        transcribeBlob.mockRejectedValueOnce(new TranscribeError('network', 'busy')).mockResolvedValue(r('recovered'));
        const t = createStreamTranscriber(['en'], () => { });
        t.add(blob());
        const done = t.finish();
        await vi.advanceTimersByTimeAsync(2500);
        expect((await done).text).toBe('recovered');
        vi.useRealTimers();
    });
    it('finish() throws when a clip keeps failing, and a second finish() retries only that clip', async () => {
        vi.useFakeTimers();
        transcribeBlob.mockRejectedValue(new TranscribeError('network', 'down'));
        const t = createStreamTranscriber(['en'], () => { });
        t.add(blob());
        const first = t.finish().catch((e) => e);
        await vi.advanceTimersByTimeAsync(5000);
        expect(await first).toBeInstanceOf(TranscribeError);
        transcribeBlob.mockReset().mockResolvedValue(r('back online'));
        expect((await t.finish()).text).toBe('back online');
        vi.useRealTimers();
    });
    it('does not retry an audio error (a bad clip stays bad)', async () => {
        transcribeBlob.mockRejectedValue(new TranscribeError('audio', 'invalid WAV'));
        const t = createStreamTranscriber(['en'], () => { });
        t.add(blob());
        const err = await t.finish().catch((e) => e);
        expect(err).toBeInstanceOf(TranscribeError);
        expect(err.kind).toBe('audio');
        expect(transcribeBlob).toHaveBeenCalledTimes(2); // original try + finish()'s one retry, no internal retry
    });
});
