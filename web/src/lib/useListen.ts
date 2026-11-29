import { useCallback, useRef, useState } from 'react';
import { useRecorder } from './recorder';
import { transcribeBlob } from './transcribe';
import { stopSpeaking } from './tts';

/** undefined = cancelled (step changed); null = nothing understandable was heard. */
export type Heard = { text: string; blob: Blob; durationSec: number } | null | undefined;

/** One spoken reply: listen until the person stops talking, then transcribe. null = nothing heard / cancelled / error. */
export function useListen() {
  const { start, stop, cancel: cancelRec, levels, error } = useRecorder();
  const [phase, setPhase] = useState<'idle' | 'listening' | 'thinking'>('idle');
  const resolveRef = useRef<(() => void) | null>(null);
  const cancelled = useRef(false);

  const listen = useCallback(async (langs: string[], opts: { silenceMs?: number; noSpeechMs?: number; maxMs?: number } = {}): Promise<Heard> => {
    cancelled.current = false;
    stopSpeaking(); // the mic must never hear the app's own voice
    const quiet = new Promise<void>((r) => { resolveRef.current = r; });
    const ok = await start({ silenceMs: opts.silenceMs ?? 1400, noSpeechMs: opts.noSpeechMs ?? 6000, maxMs: opts.maxMs ?? 15000, onAuto: () => resolveRef.current?.() });
    if (!ok) return null;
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
    } catch {
      setPhase('idle');
      return cancelled.current ? undefined : null;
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

  return { listen, finish, cancel, phase, levels, error };
}
