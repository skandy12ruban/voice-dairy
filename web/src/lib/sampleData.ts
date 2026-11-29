// Sample memories, dated relative to today so "this week" / "last month" questions always find something.
import { analyze } from './memoryAI';
import type { Memory } from './types';

const SAMPLES: { daysAgo: number; lang: string; text: string; secs: number; follow?: [string, string] }[] = [
  { daysAgo: 1, lang: 'ta', secs: 102, text: "Family dinner at Amma's house. Ellarum together-a saapitom, Amma made her special sambar. Romba happy-a irundhuchu.", follow: ['What made this moment special?', 'Everyone laughed at Appa\'s old stories.'] },
  { daysAgo: 3, lang: 'en', secs: 125, text: 'Called my school friend Ravi after years. We talked for an hour about the old days. Felt so nostalgic.' },
  { daysAgo: 4, lang: 'ta', secs: 48, text: 'Long tiring day. Traffic romba mosam, reached home late. Just want to sleep.' },
  { daysAgo: 6, lang: 'ta', secs: 80, text: 'Morning walk at the beach with my husband. Very calm and peaceful, kadal kaathu nalla irundhuchu.' },
  { daysAgo: 12, lang: 'ta', secs: 95, text: 'Kovil poitu vandhom. Prayed for everyone at home. Felt calm and grateful.' },
  { daysAgo: 18, lang: 'en', secs: 140, text: 'My grandson Arjun turned five today. We cut the cake together and he hugged me so tight. Such a happy birthday.' },
  { daysAgo: 34, lang: 'ta', secs: 110, text: 'Office la big project finish pannitom. My manager appreciated the whole team. Very proud and happy.', follow: ['What did your team appreciate most?', 'They liked how we handled the client demo.'] },
  { daysAgo: 41, lang: 'ta', secs: 130, text: 'Deepavali celebration with the whole family. Crackers, sweets, new clothes. Romba santhosham.' },
  { daysAgo: 47, lang: 'en', secs: 150, text: 'Weekend trip to Mahabalipuram with friends. Walked around the shore temple, ate fresh fish. A happy, relaxing trip.' },
];

export function sampleMemories(now = new Date()): Memory[] {
  return SAMPLES.map((s, i) => {
    const d = new Date(now);
    d.setDate(d.getDate() - s.daysAgo);
    d.setHours(19, 30 - i, 0, 0);
    return {
      id: `sample-${i + 1}`,
      createdAt: d.toISOString(),
      memoryDate: d.toISOString(),
      language: s.lang,
      originalTranscript: s.text,
      transcriptStatus: 'confirmed',
      engine: 'sample',
      followUps: s.follow ? [{ question: s.follow[0], answer: s.follow[1] }] : [],
      ai: analyze(s.text),
      durationSec: s.secs,
      favourite: i === 5,
      isSample: true,
    };
  });
}
