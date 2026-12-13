import { useCallback, useRef, useState } from 'react';
import { createEar } from '../lib/ear';
import { CANDIDATES } from '../lib/languages';
import { useRecorder } from '../lib/recorder';
import { createStreamTranscriber } from '../lib/streamTranscribe';

export type Voice = { blob: Blob; durationSec: number };
export type Heard = { voice: Voice; text: string | null } | 'silence' | 'cancelled' | 'no-microphone';

const SLOW_SPEAKER = { silenceMs: 5_000, noSpeechMs: 30_000, maxMs: 600_000 };
const CLIP_MS = 5_000;

export function useVoiceNote() {
  const { start, stop, cancel: drop, meter } = useRecorder();
  const [phase, setPhase] = useState<'idle' | 'listening' | 'thinking'>('idle');
  const turn = useRef(0);
  const understanding = useRef(false);
  const endRef = useRef(() => {});

  async function listen(prefer: string): Promise<Heard> {
    const mine = ++turn.current;
    const gone = () => turn.current !== mine;
    const finished = new Promise<void>((resolve) => { endRef.current = resolve; });
    const transcriber = createStreamTranscriber(CANDIDATES, undefined, prefer);
    const ear = createEar();
    let spoke = false;
    let gaveUp = false;
    let before: Blob | null = null;
    const passOn = () => { if (before) transcriber.add(before); before = null; };
    const on = await start({
      ...SLOW_SPEAKER,
      ear: (rms, now) => { const voice = ear(rms, now); spoke ||= voice; return voice; },
      onAuto: (heard) => { gaveUp = !heard; endRef.current(); },
    }, { ms: CLIP_MS, onSegment: (clip) => { if (spoke) passOn(); before = clip; if (spoke) passOn(); } });
    if (gone()) return 'cancelled';
    if (!on) return 'no-microphone';
    setPhase('listening');
    await finished;
    if (gone()) return 'cancelled';
    const said = await stop();
    if (gone()) return 'cancelled';
    if (gaveUp) {
      setPhase('idle');
      return 'silence';
    }
    passOn();
    setPhase('thinking');
    understanding.current = true;
    const words = await transcriber.finish().then((r) => (r.silent ? '' : r.text.trim()), () => null);
    understanding.current = false;
    if (gone()) return 'cancelled';
    setPhase('idle');
    if (!said || words === '') return 'silence';
    return { voice: { blob: said.blob, durationSec: said.durationSec }, text: words };
  }

  const finish = useCallback(() => endRef.current(), []);
  const cancel = useCallback(() => {
    turn.current++;
    understanding.current = false;
    drop();
    endRef.current();
    setPhase('idle');
  }, [drop]);

  const leave = useCallback(() => {
    if (!understanding.current) cancel();
    return understanding.current;
  }, [cancel]);

  return { listen, finish, cancel, leave, phase, meter };
}
