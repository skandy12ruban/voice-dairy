import { afterEach, describe, expect, it, vi } from 'vitest';

const { transcribeOffline, offlineAllowed } = vi.hoisted(() => ({ transcribeOffline: vi.fn(), offlineAllowed: vi.fn(async () => true) }));
vi.mock('./offlineAsr', () => ({ modelState: async () => 'ready', transcribeOffline, offlineAllowed }));
vi.mock('./tts', () => ({ markActivity: () => {} }));
import { TranscribeError, transcribeBlob } from './transcribe';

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
