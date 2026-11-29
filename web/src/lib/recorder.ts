import { useCallback, useEffect, useRef, useState } from 'react';

export type RecState = 'idle' | 'requesting' | 'recording' | 'paused';
export type RecError = 'denied' | 'unsupported' | 'failed' | null;
export type RecResult = { blob: Blob; durationSec: number; peak: number; avgRms: number };

const BARS = 32;

export const canRecord = () => typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';

/** MediaRecorder + AnalyserNode: real audio, live level bars, and loudness stats for silence/noise checks. */
export function useRecorder() {
  const [state, setState] = useState<RecState>('idle');
  const [error, setError] = useState<RecError>(null);
  const [elapsed, setElapsed] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array(BARS).fill(0));

  const r = useRef({
    stream: null as MediaStream | null, rec: null as MediaRecorder | null, ctx: null as AudioContext | null,
    chunks: [] as Blob[], raf: 0, startedAt: 0, pausedMs: 0, pauseStart: 0,
    peak: 0, rmsSum: 0, rmsN: 0, lastBar: 0,
  });

  const cleanup = useCallback(() => {
    const x = r.current;
    cancelAnimationFrame(x.raf);
    x.stream?.getTracks().forEach((t) => t.stop());
    x.ctx?.close().catch(() => {});
    x.stream = null; x.ctx = null; x.rec = null;
  }, []);

  useEffect(() => cleanup, [cleanup]);

  const start = useCallback(async () => {
    if (!canRecord()) { setError('unsupported'); return false; }
    setError(null); setState('requesting');
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      setState('idle');
      setError((e as DOMException)?.name === 'NotAllowedError' || (e as DOMException)?.name === 'SecurityError' ? 'denied' : 'failed');
      return false;
    }
    const x = r.current;
    Object.assign(x, { stream, chunks: [], peak: 0, rmsSum: 0, rmsN: 0, pausedMs: 0, startedAt: performance.now() });
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    x.ctx = ctx;
    const buf = new Float32Array(analyser.fftSize);

    const rec = new MediaRecorder(stream);
    rec.ondataavailable = (e) => e.data.size && x.chunks.push(e.data);
    rec.start(250);
    x.rec = rec;
    setState('recording');

    const tick = (now: number) => {
      if (x.rec?.state === 'recording') {
        analyser.getFloatTimeDomainData(buf);
        let sum = 0, pk = 0;
        for (const v of buf) { sum += v * v; pk = Math.max(pk, Math.abs(v)); }
        const rms = Math.sqrt(sum / buf.length);
        x.peak = Math.max(x.peak, pk); x.rmsSum += rms; x.rmsN++;
        if (now - x.lastBar > 90) {
          x.lastBar = now;
          setLevels((l) => [...l.slice(1), Math.min(1, rms * 6)]);
          setElapsed((now - x.startedAt - x.pausedMs) / 1000);
        }
      }
      x.raf = requestAnimationFrame(tick);
    };
    x.raf = requestAnimationFrame(tick);
    return true;
  }, []);

  const pause = useCallback(() => {
    const x = r.current;
    if (x.rec?.state === 'recording') { x.rec.pause(); x.pauseStart = performance.now(); setState('paused'); }
  }, []);

  const resume = useCallback(() => {
    const x = r.current;
    if (x.rec?.state === 'paused') { x.pausedMs += performance.now() - x.pauseStart; x.rec.resume(); setState('recording'); }
  }, []);

  const stop = useCallback((): Promise<RecResult | null> => {
    const x = r.current;
    const rec = x.rec;
    if (!rec) return Promise.resolve(null);
    if (rec.state === 'paused') x.pausedMs += performance.now() - x.pauseStart;
    const durationSec = (performance.now() - x.startedAt - x.pausedMs) / 1000;
    return new Promise((resolve) => {
      rec.onstop = () => {
        const blob = new Blob(x.chunks, { type: rec.mimeType || 'audio/webm' });
        const result = { blob, durationSec, peak: x.peak, avgRms: x.rmsN ? x.rmsSum / x.rmsN : 0 };
        cleanup(); setState('idle'); setLevels(Array(BARS).fill(0));
        resolve(result);
      };
      rec.stop();
    });
  }, [cleanup]);

  const cancel = useCallback(() => {
    const x = r.current;
    if (x.rec && x.rec.state !== 'inactive') { x.rec.onstop = null; x.rec.stop(); }
    cleanup(); setState('idle'); setElapsed(0); setLevels(Array(BARS).fill(0));
  }, [cleanup]);

  return { state, error, elapsed, levels, start, pause, resume, stop, cancel, setError };
}
