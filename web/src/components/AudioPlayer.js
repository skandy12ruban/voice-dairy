import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { getAudio } from '../lib/audioDb';
import { fmtDuration } from './ui';
const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
/** Plays a blob from IndexedDB. Renders nothing if the audio is missing — callers show the "no recording" state. */
export function AudioPlayer({ audioId, blob, compact, onMissing }) {
    const [url, setUrl] = useState(null);
    const [playing, setPlaying] = useState(false);
    const [time, setTime] = useState(0);
    const [dur, setDur] = useState(0);
    const [speed, setSpeed] = useState(1);
    const ref = useRef(null);
    useEffect(() => {
        let u = null;
        let alive = true;
        (blob ? Promise.resolve(blob) : audioId ? getAudio(audioId) : Promise.resolve(undefined)).then((b) => {
            if (!alive)
                return;
            if (!b) {
                onMissing?.();
                return;
            }
            u = URL.createObjectURL(b);
            setUrl(u);
        }).catch(() => onMissing?.());
        return () => { alive = false; if (u)
            URL.revokeObjectURL(u); };
    }, [audioId, blob]); // eslint-disable-line react-hooks/exhaustive-deps
    if (!url)
        return null;
    const toggle = () => (ref.current.paused ? ref.current.play() : ref.current.pause());
    const cycleSpeed = () => {
        const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
        setSpeed(next);
        ref.current.playbackRate = next;
    };
    return (_jsxs("div", { className: "flex flex-col gap-2", children: [_jsx("audio", { ref: ref, src: url, preload: "metadata", onPlay: () => setPlaying(true), onPause: () => setPlaying(false), onEnded: () => setPlaying(false), onTimeUpdate: (e) => setTime(e.currentTarget.currentTime), onLoadedMetadata: (e) => { const d = e.currentTarget.duration; if (Number.isFinite(d))
                    setDur(d); }, onDurationChange: (e) => { const d = e.currentTarget.duration; if (Number.isFinite(d))
                    setDur(d); } }), _jsxs("div", { className: "flex items-center gap-3", children: [_jsx("button", { onClick: toggle, "aria-label": playing ? 'Pause' : 'Play', className: `flex shrink-0 items-center justify-center rounded-full bg-primary text-on-primary cursor-pointer ${compact ? 'size-12' : 'size-14'}`, children: playing ? _jsx(Pause, { size: 22, fill: "currentColor" }) : _jsx(Play, { size: 22, fill: "currentColor" }) }), _jsx("input", { type: "range", min: 0, max: dur || 0, step: 0.1, value: time, "aria-label": "Seek", onChange: (e) => { ref.current.currentTime = Number(e.target.value); setTime(Number(e.target.value)); }, className: "h-2 flex-1 cursor-pointer accent-[var(--color-primary)]" })] }), !compact && (_jsxs("div", { className: "flex items-center justify-between text-sm text-muted tabular-nums", children: [_jsxs("span", { children: [fmtDuration(time), " / ", fmtDuration(dur)] }), _jsxs("button", { onClick: cycleSpeed, "aria-label": `Playback speed ${speed}x`, className: "h-9 rounded-[10px] border-[1.5px] border-line-strong bg-surface px-3 text-sm font-bold text-ink cursor-pointer", children: [speed, "\u00D7"] })] }))] }));
}
