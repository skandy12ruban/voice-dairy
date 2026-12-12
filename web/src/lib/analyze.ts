import { analyze, followUps, summarize } from './memoryAI';
import { inCrisis } from './safety';
import type { AIResult } from './types';
import { apiUrl } from './api';
import { type Reminder, localNow } from './reminders';

/** Gemini on the server when GEMINI_API_KEY is set; otherwise (or on any failure) the on-device rules. */
export async function understand(text: string, uiLang: string, replyLang: string): Promise<{ ai: AIResult; questions: string[]; reminders: Reminder[] }> {
  const local = analyze(text, uiLang);
  // A memory about wanting to die stays on the phone: no Gemini, and no questions that probe; the app shows helplines.
  if (inCrisis(text)) return { ai: local, questions: [], reminders: [] };
  try {
    const res = await fetch(apiUrl('/api/analyze'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, replyLang, now: localNow() }),
      signal: AbortSignal.timeout(14000), // server: 9 s across models + 3 s wrong-script retry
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
    return { ai, questions: g.followUps?.length === 2 ? g.followUps : followUps(ai, uiLang), reminders: g.reminders ?? [] };
  } catch {
    return { ai: local, questions: followUps(local, uiLang), reminders: [] };
  }
}
