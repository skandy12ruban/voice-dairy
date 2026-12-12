import { TranscribeError, transcribeBlob } from './transcribe';
import type { TranscribeResult } from './types';

const NOTHING: TranscribeResult = { text: '', detectedLanguage: null, engine: 'local', words: [], silent: true };
const mean = (xs: (number | null | undefined)[]) => {
  const v = xs.filter((x): x is number => typeof x === 'number');
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : undefined;
};

/** Per-segment results -> one result, as if the whole recording had been transcribed at once. */
export function mergeResults(parts: TranscribeResult[]): TranscribeResult {
  const spoken = parts.filter((p) => !p.silent && p.text.trim());
  if (!spoken.length) return parts[0] ? { ...parts[0], text: '', words: [], silent: true } : NOTHING;
  const chars: Record<string, number> = {};
  for (const p of spoken) if (p.detectedLanguage) chars[p.detectedLanguage] = (chars[p.detectedLanguage] ?? 0) + p.text.length;
  return {
    text: spoken.map((p) => p.text.trim()).join(' '),
    detectedLanguage: Object.entries(chars).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
    engine: spoken[0].engine,
    words: spoken.flatMap((p) => p.words),
    silent: false,
    languageProb: mean(spoken.map((p) => p.languageProb)),
    noSpeechProb: mean(spoken.map((p) => p.noSpeechProb)),
    avgLogprob: mean(spoken.map((p) => p.avgLogprob)) ?? null,
    fallbackReason: spoken.find((p) => p.fallbackReason)?.fallbackReason,
  };
}

type Slot = { blob: Blob; result?: TranscribeResult; pending: Promise<void> };

/** Transcribes each clip while the person is still talking, so at "stop" only the last clip is left to wait for. */
export function createStreamTranscriber(langs: string[], onText?: (text: string) => void, prefer?: string) {
  const slots: Slot[] = [];
  let pinned: string | null = prefer ?? null; // the language heard so far; the server only uses it when a clip's own guess is unsure

  const run = (s: Slot): Promise<void> => {
    const p = (async () => {
      for (let attempt = 0; ; attempt++) {
        try {
          // Every clip may be any language (people switch); a short clip the server is unsure about keeps `pinned`.
          // The previous clip's text, when ready, is the prompt: names and spellings carry across the cut.
          const prev = slots[slots.indexOf(s) - 1]?.result;
          const r = await transcribeBlob(s.blob, langs, pinned ?? undefined, prev && !prev.silent ? prev.text.slice(-120) : undefined);
          s.result = r;
          if (!r.silent && !r.mixed && (r.languageProb ?? 0) >= 0.7 && r.detectedLanguage) pinned = r.detectedLanguage;
          onText?.(slots.filter((x) => x.result && !x.result.silent).map((x) => x.result!.text.trim()).join(' '));
          return;
        } catch (e) {
          if (attempt || (e instanceof TranscribeError && (e.kind === 'audio' || e.kind === 'tooLong'))) throw e; // server busy (503) or a blip: once more
          await new Promise((r) => setTimeout(r, 2000));
        }
      }
    })();
    p.catch(() => {}); // surfaced by finish(), not as an unhandled rejection
    return (s.pending = p);
  };

  return {
    // A clip under 1 KB is just a container header with no audio frames (seen when the mic stream delivers nothing): it can't be decoded and holds no speech.
    add(blob: Blob) { if (blob.size < 1000) return; const s = { blob } as Slot; slots.push(s); void run(s); },
    /** Resolves when every clip is transcribed; clips that failed are tried again. Throws a TranscribeError if one still fails. */
    async finish(): Promise<TranscribeResult> {
      await Promise.all(slots.map((s) => (s.result ? undefined : s.pending.catch(() => run(s)))));
      return mergeResults(slots.map((s) => s.result!));
    },
  };
}
