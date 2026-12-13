import { useCallback, useRef, useState } from 'react';
import { useRecorder } from './recorder';
import { createStreamTranscriber } from './streamTranscribe';
import type { TranscribeResult } from './types';

/** undefined = cancelled (step changed); null = nothing understandable was heard. */
export type Heard = (Pick<TranscribeResult, 'text' | 'engine' | 'fallbackReason'> & { blob: Blob; durationSec: number }) | null | undefined;

/** One spoken reply: listen until the person stops talking, then transcribe.
 *  Rejects if the mic can't start (see `error`) or transcription fails (TranscribeError), so callers can tell "silence" from "offline". */
export function useListen() {
  const { start, stop, cancel: cancelRec, meter, error } = useRecorder();
  const [phase, setPhase] = useState<'idle' | 'listening' | 'thinking'>('idle');
  const resolveRef = useRef<(() => void) | null>(null);
  const cancelled = useRef(false);
  const busy = useRef(false);

  const listen = useCallback(async (langs: string[], prefer: string | undefined, opts: { silenceMs?: number; noSpeechMs?: number; maxMs?: number; talkMs?: number } = {}): Promise<Heard> => {
    if (busy.current) return undefined;
    busy.current = true;
    try { return await listenOnce(langs, prefer, opts); } finally { busy.current = false; }
  }, [start, stop]); // eslint-disable-line react-hooks/exhaustive-deps

  async function listenOnce(langs: string[], prefer: string | undefined, opts: { silenceMs?: number; noSpeechMs?: number; maxMs?: number; talkMs?: number }): Promise<Heard> {
    cancelled.current = false;
    const quiet = new Promise<void>((r) => { resolveRef.current = r; });
    // Same as the memory recording: ~5 s clips are transcribed while the person is still talking, so only the last is left at the end.
    const tx = createStreamTranscriber(langs, undefined, prefer);
    const ok = await start({ silenceMs: opts.silenceMs ?? 1400, noSpeechMs: opts.noSpeechMs ?? 6000, maxMs: opts.maxMs ?? 15000, talkMs: opts.talkMs, onAuto: () => resolveRef.current?.() }, { ms: 5_000, onSegment: tx.add });
    if (!ok) throw new Error('microphone unavailable');
    setPhase('listening');
    await quiet;
    const res = await stop();
    if (cancelled.current) { setPhase('idle'); return undefined; }
    if (!res) { setPhase('idle'); return null; }
    setPhase('thinking');
    try {
      const r = await tx.finish();
      setPhase('idle');
      if (cancelled.current) return undefined;
      if (r.silent || !r.text.trim()) return null;
      return { text: r.text.trim(), engine: r.engine, fallbackReason: r.fallbackReason, blob: res.blob, durationSec: res.durationSec };
    } catch (e) {
      setPhase('idle');
      if (cancelled.current) return undefined;
      throw e;
    }
  }

  /** Person tapped "done" — stop now and transcribe what we have. */
  const finish = useCallback(() => resolveRef.current?.(), []);

  const cancel = useCallback(() => {
    cancelled.current = true;
    cancelRec();
    resolveRef.current?.();
    setPhase('idle');
  }, [cancelRec]);

  return { listen, finish, cancel, phase, meter, error };
}
