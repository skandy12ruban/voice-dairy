import { textOf } from './memoryAI';
import type { Memory } from './types';

/** A memory as a chat message, in WhatsApp's markup (*bold*, _italic_; Telegram and Signal read it too, other apps
 *  just show the marks). Made on the phone from the person's own words: nothing is rewritten or sent anywhere. */
export function memoryToMessage(m: Memory, locale: string, footer: string): string {
  const date = new Date(m.memoryDate).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const answered = m.followUps.filter((f) => f.answer.trim());
  return [
    `*${m.ai.title.trim()}*`,
    `_${[date, m.ai.place].filter(Boolean).join(' · ')}_`,
    '',
    textOf(m).trim(),
    ...answered.flatMap((f) => ['', `*${f.question.trim()}*`, f.answer.trim()]),
    '',
    `— ${footer}`,
  ].join('\n');
}
