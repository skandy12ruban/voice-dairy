import type { TranscribeResult } from './types';

export type VoiceProblem = 'silence' | 'noisy' | null;

export const UNSURE_P = 0.6;

// 0.005 is the server's SILENCE_PEAK: a quiet speaker is not silence.
/** Real checks on the recording and the engine's own scores. Nothing is ever filled in. */
export function checkVoice(res: TranscribeResult, peak: number, avgRms: number): VoiceProblem {
  // Whisper's own rule: "no speech" only counts when the words are also unsure. Its no-speech score is high (0.8-0.9) on clips
  // cut mid-sentence, so averaged over a streamed recording it alone flagged real Tamil speech as silence.
  if (res.silent || !res.text.trim() || peak < 0.005 || ((res.noSpeechProb ?? 0) > 0.6 && (res.avgLogprob ?? -Infinity) < -1.0)) return 'silence';
  if (res.avgLogprob != null && res.avgLogprob < -1.0 && avgRms > 0.12) return 'noisy';
  return null;
}
