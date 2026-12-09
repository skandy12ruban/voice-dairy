import { analyze, followUps, summarize } from './memoryAI';
import type { AIResult } from './types';

/** Gemini on the server when GEMINI_API_KEY is set; otherwise (or on any failure) the on-device rules. */
export async function understand(text: string, uiLang: string, replyLang: string): Promise<{ ai: AIResult; questions: string[] }> {
  const local = analyze(text, uiLang);
  try {
    const res = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, replyLang }),
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) throw new Error(String(res.status));
    const g = await res.json();
    const ai: AIResult = {
      mode: 'gemini',
      title: g.title || local.title,
      summary: summarize(text), // always the user's own words
      emotions: g.emotions ?? [],
      category: g.category ?? null,
      people: g.people ?? [],
      place: g.place ?? null,
    };
    return { ai, questions: g.followUps?.length === 2 ? g.followUps : followUps(ai, uiLang) };
  } catch {
    return { ai: local, questions: followUps(local, uiLang) };
  }
}
