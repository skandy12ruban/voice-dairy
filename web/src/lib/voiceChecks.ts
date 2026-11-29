import type { TranscribeResult } from './types';

export type VoiceProblem = 'silence' | 'noisy' | null;

export const UNSURE_P = 0.6;

/** Real checks on the recording and the engine's own scores. Nothing is ever filled in. */
export function checkVoice(res: TranscribeResult, peak: number, avgRms: number): VoiceProblem {
  if (res.silent || !res.text.trim() || peak < 0.02 || (res.noSpeechProb ?? 0) > 0.6) return 'silence';
  if (res.avgLogprob != null && res.avgLogprob < -1.0 && avgRms > 0.12) return 'noisy';
  return null;
}

export const unsureCount = (res: TranscribeResult) => res.words.filter((w) => w.p < UNSURE_P).length;
