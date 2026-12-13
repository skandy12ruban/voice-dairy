import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { useT } from '../i18n';
import { getAudio } from '../lib/audioDb';
import { setAudioSession, stopSpeaking } from '../lib/tts';
import { fmtDuration } from './ui';

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

/** Plays a blob from IndexedDB. Renders nothing if the audio is missing — callers show the "no recording" state. */
export function AudioPlayer({ audioId, blob, compact, onMissing }: { audioId?: string; blob?: Blob; compact?: boolean; onMissing?: () => void }) {
  const { t } = useT();
  const [url, setUrl] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [dur, setDur] = useState(0);
  const [speed, setSpeed] = useState(1);
  const ref = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    let u: string | null = null;
    let alive = true;
    (blob ? Promise.resolve(blob) : audioId ? getAudio(audioId) : Promise.resolve(undefined)).then((b) => {
      if (!alive) return;
      if (!b) { onMissing?.(); return; }
      u = URL.createObjectURL(b);
      setUrl(u);
    }).catch(() => onMissing?.());
    return () => { alive = false; if (u) URL.revokeObjectURL(u); };
  }, [audioId, blob]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!url) return null;
  const toggle = () => { if (ref.current!.paused) { setAudioSession('playback'); ref.current!.play(); } else ref.current!.pause(); };
  const cycleSpeed = () => {
    const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    setSpeed(next);
    ref.current!.playbackRate = next;
  };

  return (
    <div className="flex flex-col gap-2">
      <audio ref={ref} src={url} preload="metadata"
        onPlay={(e) => {
          // A recording the person plays always wins: the app stops talking and any other recording pauses.
          stopSpeaking();
          document.querySelectorAll('audio').forEach((el) => { if (el !== e.currentTarget) el.pause(); });
          setPlaying(true);
        }} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => { const d = e.currentTarget.duration; if (Number.isFinite(d)) setDur(d); }}
        onDurationChange={(e) => { const d = e.currentTarget.duration; if (Number.isFinite(d)) setDur(d); }} />
      <div className="flex items-center gap-3">
        <button onClick={toggle} aria-label={t(playing ? 'rec.pause' : 'voice.play')}
          className={`flex shrink-0 items-center justify-center rounded-full bg-primary text-on-primary cursor-pointer ${compact ? 'size-12' : 'size-14'}`}>
          {playing ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}
        </button>
        <input type="range" min={0} max={dur || 0} step={0.1} value={time} aria-label={t('voice.seek')}
          onChange={(e) => { ref.current!.currentTime = Number(e.target.value); setTime(Number(e.target.value)); }}
          className="h-2 flex-1 cursor-pointer accent-[var(--color-primary)]" />
      </div>
      {!compact && (
        <div className="flex items-center justify-between text-sm text-muted tabular-nums">
          <span>{fmtDuration(time)} / {fmtDuration(dur)}</span>
          <button onClick={cycleSpeed} aria-label={t('voice.speed', { n: speed })}
            className="h-9 rounded-[10px] border-[1.5px] border-line-strong bg-surface px-3 text-sm font-bold text-ink cursor-pointer">{speed}×</button>
        </div>
      )}
    </div>
  );
}
