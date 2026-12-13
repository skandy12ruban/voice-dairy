import { afterEach, describe, expect, it, vi } from 'vitest';

const { transcribeOffline, offlineAllowed } = vi.hoisted(() => ({ transcribeOffline: vi.fn(), offlineAllowed: vi.fn(async () => true) }));
vi.mock('./offlineAsr', () => ({ modelState: async () => 'ready', transcribeOffline, offlineAllowed }));
vi.mock('./tts', () => ({ markActivity: () => {} }));
vi.mock('./backup', () => ({ blobToB64: async () => 'AAAA' })); // no FileReader in the test runner
import { TranscribeError, fixScript, transcribeBlob } from './transcribe';

const blob = () => new Blob([new Uint8Array(2000)]);
const setOnline = (onLine: boolean) => vi.stubGlobal('navigator', { onLine });

describe('which model transcribes', () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); transcribeOffline.mockReset(); });

  it('online with the server down: an error to retry, not the phone model', async () => {
    setOnline(true);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('failed')));
    await expect(transcribeBlob(blob(), ['ta'])).rejects.toBeInstanceOf(TranscribeError);
    expect(transcribeOffline).not.toHaveBeenCalled();
  });

  it('no network at all: the phone model, without trying the server', async () => {
    setOnline(false);
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    transcribeOffline.mockResolvedValue({ text: 'வணக்கம்', engine: 'device' });
    await expect(transcribeBlob(blob(), ['ta'])).resolves.toMatchObject({ engine: 'device' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('offline but the person said "not now": no connection, not the phone model', async () => {
    setOnline(false);
    offlineAllowed.mockResolvedValueOnce(false);
    await expect(transcribeBlob(blob(), ['ta'])).rejects.toMatchObject({ kind: 'network' });
    expect(transcribeOffline).not.toHaveBeenCalled();
  });
});

describe('the engine chosen in Settings', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('goes with every transcription request', async () => {
    const { updateSettings } = await import('./store');
    setOnline(true);
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ text: 'vanakkam', engine: 'local', words: [], silent: false, detectedLanguage: 'ta' })));
    vi.stubGlobal('fetch', fetch);
    updateSettings({ privacy: 'standard', speechEngine: 'whisper' });
    await transcribeBlob(blob(), ['ta']);
    expect(JSON.parse(fetch.mock.calls[0][1].body).engine).toBe('whisper');
  });
});

describe('combining with the live text', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const whisper = { text: 'I feel low power', words: [], detectedLanguage: 'en', engine: 'local' as const };

  it('sends the live text, even for English, and uses the combined result', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ text: 'I feel low', words: [], fused: true })));
    vi.stubGlobal('fetch', fetch);
    await expect(fixScript(whisper, 'I feel low')).resolves.toMatchObject({ text: 'I feel low' });
    expect(JSON.parse(fetch.mock.calls[0][1].body).live).toBe('I feel low');
  });

  it('makes no call for English without live text, or for Sarvam', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await fixScript(whisper);
    await fixScript({ ...whisper, engine: 'sarvam' }, 'I feel low');
    expect(fetch).not.toHaveBeenCalled();
  });
});

it('a device that never chose an engine transcribes with Whisper', async () => {
  vi.resetModules();
  const { getState } = await import('./store');
  expect(getState().settings.speechEngine).toBe('whisper');
});
