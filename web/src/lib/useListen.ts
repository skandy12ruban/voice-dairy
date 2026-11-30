import { useCallback, useRef, useState } from 'react';
import { useRecorder } from './recorder';
import { transcribeBlob } from './transcribe';

/** undefined = cancelled (step changed); null = nothing understandable was heard. */
export type Heard = { text: string; blob: Blob; durationSec: number } | null | undefined;

/** One spoken reply: listen until the person stops talking, then transcribe.
 *  Rejects if the mic can't start (see `error`) or transcription fails (TranscribeError), so callers can tell "silence" from "offline". */
export function useListen() {
  const { start, stop, cancel: cancelRec, meter, error } = useRecorder();
  const [phase, setPhase] = useState<'idle' | 'listening' | 'thinking'>('idle');
  const resolveRef = useRef<(() => void) | null>(null);
  const cancelled = useRef(false);

  const listen = useCallback(async (langs: string[], opts: { silenceMs?: number; noSpeechMs?: number; maxMs?: number } = {}): Promise<Heard> => {
    cancelled.current = false;
    const quiet = new Promise<void>((r) => { resolveRef.current = r; });
    const ok = await start({ silenceMs: opts.silenceMs ?? 1400, noSpeechMs: opts.noSpeechMs ?? 6000, maxMs: opts.maxMs ?? 15000, onAuto: () => resolveRef.current?.() });
    if (!ok) throw new Error('microphone unavailable');
    setPhase('listening');
    await quiet;
    const res = await stop();
    if (cancelled.current) { setPhase('idle'); return undefined; }
    if (!res) { setPhase('idle'); return null; }
    setPhase('thinking');
    try {
      const r = await transcribeBlob(res.blob, langs);
      setPhase('idle');
      if (cancelled.current) return undefined;
      if (r.silent || !r.text.trim()) return null;
      return { text: r.text.trim(), blob: res.blob, durationSec: res.durationSec };
    } catch (e) {
      setPhase('idle');
      if (cancelled.current) return undefined;
      throw e;
    }
  }, [start, stop]);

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
