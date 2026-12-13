import { apiUrl } from './api';
import { diaryMode, modeHeader } from './diaryApi';
import { textOf } from './memoryAI';
import { inCrisis } from './safety';
import type { Memory } from './types';

const KEY = 'voice-diary:ideas';
let tried = '';

/** Gemini's "Need an idea?" questions from the latest memories, kept in localStorage: asked again only when the
 *  memories change (one added, deleted or hidden) or the language does. [] while there are none, or when Gemini can't
 *  be reached, and Home shows its own prompts instead. */
export async function loadIdeas(memories: Memory[], lang: string, now = new Date()): Promise<string[]> {
  // A memory about wanting to die is never sent out, the same promise Ask keeps.
  const recent = memories.filter((m) => m.status !== 'hidden' && !inCrisis(`${m.ai.title} ${textOf(m)}`)).slice(0, 12);
  if (!recent.length) { localStorage.removeItem(KEY); return []; }
  if (diaryMode() === 'private') return []; // nothing leaves the phone, and a Standard day's questions aren't kept on show
  const key = [lang, ...recent.map((m) => m.id)].join('|');
  try {
    const cached = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (cached?.key === key) return cached.questions;
  } catch { /* unreadable cache: ask again */ }
  if (tried === key) return [];
  tried = key;
  try {
    const res = await fetch(apiUrl('/api/ideas'), {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...modeHeader() },
      body: JSON.stringify({
        replyLang: lang, today: now.toDateString(),
        memories: recent.map((m) => ({ id: m.id, date: new Date(m.memoryDate).toDateString(), title: m.ai.title, text: textOf(m).slice(0, 400) })),
      }),
      signal: AbortSignal.timeout(14000),
    });
    if (!res.ok) return [];
    const { questions } = await res.json();
    const qs = Array.isArray(questions) ? questions.filter((q): q is string => typeof q === 'string' && !!q.trim()).slice(0, 3) : [];
    if (qs.length) localStorage.setItem(KEY, JSON.stringify({ key, questions: qs }));
    return qs;
  } catch {
    return [];
  }
}
