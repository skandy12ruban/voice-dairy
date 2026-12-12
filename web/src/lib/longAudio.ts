// A saved recording of any length, transcribed by the server: over MAX_PIECE_S it is cut at quiet moments into
// 16 kHz WAV pieces (the server takes 4 minutes at most), sent one after another with the previous text as context.
import { mergeResults } from './streamTranscribe';
import { transcribeBlob } from './transcribe';
import type { TranscribeResult } from './types';

const RATE = 16000;
const MAX_PIECE_S = 120; // well under the server's 240 s, so a cut can wait for a pause
const SEARCH_S = 30; // where to look for that pause: the last 30 s of each piece

/** Sample indexes to cut at: each piece at most maxS long, cut in the quietest 100 ms of its last searchS seconds. */
export function cutPoints(x: Float32Array, rate = RATE, maxS = MAX_PIECE_S, searchS = SEARCH_S): number[] {
  const win = Math.round(rate / 10);
  const cuts: number[] = [];
  for (let start = 0; x.length - start > maxS * rate; ) {
    let best = start + maxS * rate - win;
    let quietest = Infinity;
    for (let i = start + (maxS - searchS) * rate; i + win <= start + maxS * rate; i += win / 2) {
      let e = 0;
      for (let j = i; j < i + win; j++) e += x[j] * x[j];
      if (e < quietest) { quietest = e; best = i + win / 2; }
    }
    cuts.push(best);
    start = best;
  }
  return cuts;
}

/** 16-bit mono PCM WAV, which the server reads directly. */
export function encodeWav(x: Float32Array, rate = RATE): Blob {
  const v = new DataView(new ArrayBuffer(44 + x.length * 2));
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); v.setUint32(4, 36 + x.length * 2, true); text(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  text(36, 'data'); v.setUint32(40, x.length * 2, true);
  x.forEach((s, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
  return new Blob([v.buffer], { type: 'audio/wav' });
}

/** The recording as 16 kHz mono (the web view resamples to the context's rate), or null if it can't decode it. */
async function decode16k(blob: Blob): Promise<Float32Array | null> {
  try {
    const buf = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await blob.arrayBuffer());
    const out = new Float32Array(buf.length);
    for (let c = 0; c < buf.numberOfChannels; c++) buf.getChannelData(c).forEach((s, i) => (out[i] += s / buf.numberOfChannels));
    return out;
  } catch {
    return null;
  }
}

export async function transcribeRecording(blob: Blob, languages: string[], prefer?: string): Promise<TranscribeResult> {
  const pcm = blob.size > 300_000 ? await decode16k(blob) : null; // ~100 s of the app's 24 kbps audio: short ones go as they are
  if (!pcm || pcm.length <= MAX_PIECE_S * RATE) return transcribeBlob(blob, languages, prefer);
  const bounds = [0, ...cutPoints(pcm), pcm.length];
  const parts: TranscribeResult[] = [];
  for (let i = 1; i < bounds.length; i++) {
    const prev = parts.at(-1);
    parts.push(await transcribeBlob(encodeWav(pcm.subarray(bounds[i - 1], bounds[i])), languages, prefer, prev && !prev.silent ? prev.text.slice(-120) : undefined));
  }
  return mergeResults(parts);
}
