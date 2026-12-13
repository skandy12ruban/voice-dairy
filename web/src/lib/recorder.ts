import { useCallback, useEffect, useRef, useState } from 'react';
import type { Ear } from './ear';
import { markActivity, setAudioSession, stopSpeaking } from './tts';

export type RecState = 'idle' | 'requesting' | 'recording' | 'paused';
export type RecError = 'denied' | 'unsupported' | 'failed' | null;
export type RecResult = { blob: Blob; durationSec: number; peak: number; avgRms: number };
/** Hands-free: call onAuto once when the speaker goes quiet after talking, never talks, or hits maxMs. */
/** talkMs: a firm stop this long after the speaker starts, for when room noise hides the pause at the end. */
export type AutoStop = { silenceMs?: number; noSpeechMs?: number; maxMs?: number; talkMs?: number; ear?: Ear; onAuto: (heardSpeech: boolean) => void };

export type Segments = { ms: number; onSegment: (blob: Blob) => void };

const OPUS: MediaRecorderOptions = { audioBitsPerSecond: 24_000 };
const BARS = 32;
const quiet = () => Array<number>(BARS).fill(0);

/** Live input levels as a tiny store: only the <Waveform> that subscribes re-renders, not the whole screen. */
export type Meter = { get: () => number[]; subscribe: (fn: () => void) => () => void };

function createMeter() {
  let levels = quiet();
  const subs = new Set<() => void>();
  return {
    get: () => levels,
    subscribe: (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; },
    set: (next: number[]) => { levels = next; subs.forEach((fn) => fn()); },
  };
}

export const canRecord = () => typeof window !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';

/** MediaRecorder + AnalyserNode: real audio, live level bars, and loudness stats for silence/noise checks. */
export function useRecorder() {
  const [state, setState] = useState<RecState>('idle');
  const [error, setError] = useState<RecError>(null);
  const [elapsed, setElapsed] = useState(0);
  const [meter] = useState(createMeter);

  const r = useRef({
    stream: null as MediaStream | null, rec: null as MediaRecorder | null, ctx: null as AudioContext | null,
    chunks: [] as Blob[], raf: 0, startedAt: 0, pausedMs: 0, pauseStart: 0,
    peak: 0, rmsSum: 0, rmsN: 0, lastBar: 0,
    auto: null as AutoStop | null, heard: false, lastVoice: 0, firstVoice: 0, floor: Infinity, fired: false,
    starting: false, // a second tap while the permission prompt is open must not open a second mic
    gen: 0, // bumped by cleanup, so a start still waiting for mic permission knows it was cancelled
    seg: null as MediaRecorder | null, segStart: 0, segPaused0: 0, segSum: 0, segN: 0,
  });

  const cleanup = useCallback(() => {
    const x = r.current;
    cancelAnimationFrame(x.raf);
    x.stream?.getTracks().forEach((t) => t.stop());
    x.ctx?.close().catch(() => {});
    x.stream = null; x.ctx = null; x.rec = null; x.seg = null; x.starting = false;
    x.gen++;
  }, []);

  useEffect(() => cleanup, [cleanup]);

  /** `segments`: also hand over a self-contained clip about every `ms` (cut at a pause), so it can be transcribed while the person is still talking. */
  const start = useCallback(async (auto?: AutoStop, segments?: Segments) => {
    if (!canRecord()) { setError('unsupported'); return false; }
    if (r.current.starting || r.current.rec) return false;
    r.current.starting = true;
    stopSpeaking(); // every recording (memory, follow-up, question) starts with the app silent
    setAudioSession('auto'); // after a 'playback' set by speaking, iOS would refuse the mic
    markActivity();
    setError(null); setState('requesting');
    const gen = r.current.gen;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      if (r.current.gen !== gen) return false;
      r.current.starting = false;
      setState('idle');
      setError((e as DOMException)?.name === 'NotAllowedError' || (e as DOMException)?.name === 'SecurityError' ? 'denied' : 'failed');
      return false;
    }
    // Cancelled, typed instead, or left the screen while the permission prompt was open: never record unseen.
    if (r.current.gen !== gen) { stream.getTracks().forEach((t) => t.stop()); return false; }
    const x = r.current;
    x.starting = false;
    // Mic lost mid-recording (Bluetooth dropped, another app took it): end the turn as if they had gone quiet.
    stream.getAudioTracks().forEach((t) => { t.onended = () => { if (x.auto && !x.fired) { x.fired = true; x.auto.onAuto(x.heard); } }; });
    Object.assign(x, { stream, chunks: [], peak: 0, rmsSum: 0, rmsN: 0, pausedMs: 0, startedAt: performance.now(), auto: auto ?? null, heard: false, floor: Infinity, fired: false });
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(analyser);
    x.ctx = ctx;
    const buf = new Float32Array(analyser.fftSize);

    // 24 kbps mono Opus: ASR is as good as WAV for speech, and a 5 s clip is ~15 KB to upload instead of ~225 KB.
    const rec = new MediaRecorder(stream, OPUS);
    rec.ondataavailable = (e) => e.data.size && x.chunks.push(e.data);
    rec.start(250);
    x.rec = rec;
    // A second recorder on the same stream, restarted per segment: each blob is a complete file (a slice of the main one is not decodable).
    const startSeg = () => {
      const chunks: Blob[] = [];
      const sr = new MediaRecorder(stream, OPUS);
      sr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      sr.onstop = () => { if (chunks.length) segments?.onSegment(new Blob(chunks, { type: sr.mimeType || 'audio/webm' })); };
      sr.start();
      Object.assign(x, { seg: sr, segStart: performance.now(), segPaused0: x.pausedMs, segSum: 0, segN: 0 });
    };
    if (segments) startSeg();
    setState('recording');

    const tick = (now: number) => {
      if (x.rec?.state === 'recording') {
        analyser.getFloatTimeDomainData(buf);
        let sum = 0, pk = 0;
        for (const v of buf) { sum += v * v; pk = Math.max(pk, Math.abs(v)); }
        const rms = Math.sqrt(sum / buf.length);
        x.peak = Math.max(x.peak, pk); x.rmsSum += rms; x.rmsN++;
        const elapsedMs = now - x.startedAt - x.pausedMs;
        if (x.auto && !x.fired) {
          // Noise floor = the quietest recent frame (the gaps between words), rising ~12%/s. Taken from the first 0.5 s only, it
          // was the speaker's own voice when they talked straight away (threshold 0.09 vs speech ~0.04): cut off mid-sentence at ~7 s.
          x.floor = Math.min(rms, x.floor * 1.002);
          if (elapsedMs >= 500) {
            if (x.auto.ear ? x.auto.ear(rms, now) : rms > Math.max(0.006, x.floor * 2)) { if (!x.heard) x.firstVoice = now; x.heard = true; x.lastVoice = now; }
            const a = x.auto;
            const quietAfterSpeech = x.heard && a.silenceMs && now - x.lastVoice > a.silenceMs;
            const neverSpoke = !x.heard && a.noSpeechMs && elapsedMs > a.noSpeechMs;
            const talkedLong = x.heard && a.talkMs && now - x.firstVoice > a.talkMs;
            if (quietAfterSpeech || neverSpoke || talkedLong || (a.maxMs && elapsedMs > a.maxMs)) { x.fired = true; a.onAuto(x.heard); }
          }
        }
        if (segments && x.seg) {
          x.segSum += rms; x.segN++;
          const age = now - x.segStart - (x.pausedMs - x.segPaused0);
          // Cut at the first pause after `ms` (a dip well under the segment's average), never later than 1.3x, so words aren't split.
          // shortcut: requestAnimationFrame stops in a hidden tab, so cutting waits until the tab is visible again.
          if ((age >= segments.ms && rms < 0.3 * (x.segSum / x.segN)) || age >= segments.ms * 1.3) { const old = x.seg; startSeg(); old.stop(); }
        }
        if (now - x.lastBar > 90) {
          x.lastBar = now;
          meter.set([...meter.get().slice(1), Math.min(1, rms * 6)]);
          setElapsed(Math.floor((now - x.startedAt - x.pausedMs) / 1000)); // whole seconds: re-renders once a second
        }
      }
      x.raf = requestAnimationFrame(tick);
    };
    x.raf = requestAnimationFrame(tick);
    return true;
  }, []);

  const pause = useCallback(() => {
    const x = r.current;
    if (x.rec?.state === 'recording') { x.rec.pause(); x.seg?.pause(); x.pauseStart = performance.now(); setState('paused'); }
  }, []);

  const resume = useCallback(() => {
    const x = r.current;
    if (x.rec?.state === 'paused') { x.pausedMs += performance.now() - x.pauseStart; x.rec.resume(); x.seg?.resume(); setState('recording'); }
  }, []);

  const stop = useCallback((): Promise<RecResult | null> => {
    const x = r.current;
    const rec = x.rec;
    if (!rec) { cleanup(); setState('idle'); return Promise.resolve(null); }
    if (rec.state === 'paused') x.pausedMs += performance.now() - x.pauseStart;
    const durationSec = (performance.now() - x.startedAt - x.pausedMs) / 1000;
    const sr = x.seg;
    // The last, partial segment is delivered (via onSegment) before stop() resolves, so callers can await just that one.
    const lastSeg = new Promise<void>((done) => {
      if (!sr || sr.state === 'inactive') return done();
      const handed = sr.onstop;
      sr.onstop = (e) => { handed?.call(sr, e); done(); };
      sr.stop();
    });
    return new Promise((resolve) => {
      const done = async () => {
        await lastSeg;
        const blob = new Blob(x.chunks, { type: rec.mimeType || 'audio/webm' });
        const result = { blob, durationSec, peak: x.peak, avgRms: x.rmsN ? x.rmsSum / x.rmsN : 0 };
        cleanup(); setState('idle'); meter.set(quiet());
        resolve(result);
      };
      // A recorder that already stopped by itself (the mic went away) never fires onstop again.
      if (rec.state === 'inactive') { void done(); return; }
      rec.onstop = done;
      rec.stop();
    });
  }, [cleanup, meter]);

  const cancel = useCallback(() => {
    const x = r.current;
    if (x.rec && x.rec.state !== 'inactive') { x.rec.onstop = null; x.rec.stop(); }
    if (x.seg && x.seg.state !== 'inactive') { x.seg.onstop = null; x.seg.stop(); }
    cleanup(); setState('idle'); setElapsed(0); meter.set(quiet());
  }, [cleanup, meter]);

  return { state, error, elapsed, meter, start, pause, resume, stop, cancel, setError };
}
