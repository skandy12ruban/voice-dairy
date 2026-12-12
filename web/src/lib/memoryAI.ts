// On-device "understanding": keyword rules over the user's own words. It never invents facts —
// anything it can't find stays null/empty and the UI shows "Not mentioned".
import type { AIResult, Memory } from './types';

export const EMOTIONS = ['happy', 'proud', 'calm', 'grateful', 'excited', 'nostalgic', 'sad', 'anxious', 'tired', 'frustrated'] as const;
export const CATEGORIES = ['work', 'family', 'friends', 'health', 'travel', 'festival', 'spiritual', 'daily'] as const;

const EMOTION_WORDS: Record<string, string[]> = {
  happy: ['happy', 'happiest', 'glad', 'nalla', 'sandhosham', 'santhosham', 'magizhchi', 'enjoy', 'fun', 'wonderful', 'great', 'semma', 'super', 'smile', 'மகிழ்ச்சி', 'சந்தோஷ', 'நல்ல', 'சிரிப்பு'],
  proud: ['proud', 'appreciat', 'praise', 'award', 'achiev', 'well done', 'perumai', 'பெருமை', 'பாராட்ட'],
  calm: ['calm', 'peace', 'relax', 'nimmadhi', 'nimmathi', 'amaidhi', 'நிம்மதி', 'அமைதி'],
  grateful: ['thank', 'grateful', 'blessed', 'nandri', 'நன்றி'],
  excited: ['excited', 'exciting', "can't wait", 'aarvam', 'ஆர்வ'],
  nostalgic: ['nostalg', 'old days', 'after years', 'school friend', 'remember', 'pazhaya', 'பழைய', 'நினைவு'],
  sad: ['sad', 'kashtam', 'varutham', 'cried', 'crying', 'upset', 'lonely', 'alone', 'passed away', 'miss', 'missed', 'கஷ்ட', 'வருத்த', 'அழு'],
  anxious: ['worried', 'worry', 'anxious', 'tension', 'scared', 'bayam', 'kavalai', 'பயம்', 'கவலை'],
  tired: ['tired', 'tiring', 'exhausted', 'sleepy', 'kalaippu', 'களைப்பு', 'சோர்வு'],
  frustrated: ['angry', 'frustrat', 'irritat', 'kovam', 'கோபம்', 'traffic'],
};

const CATEGORY_WORDS: Record<string, string[]> = {
  work: ['office', 'work', 'worked', 'team', 'boss', 'manager', 'meeting', 'presentation', 'project', 'client', 'job', 'velai', 'வேலை', 'அலுவலக', 'ஆபிஸ்'],
  family: ['amma', 'appa', 'mother', 'father', 'mom', 'dad', 'wife', 'husband', 'son', 'daughter', 'grandson', 'granddaughter', 'paati', 'thatha', 'family', 'kudumbam', 'அம்மா', 'அப்பா', 'குடும்ப', 'பேரன்', 'பேத்தி', 'மகன்', 'மகள்'],
  friends: ['friend', 'nanban', 'nanbar', 'thozhi', 'நண்ப', 'தோழி'],
  health: ['doctor', 'hospital', 'medicine', 'walk', 'yoga', 'exercise', 'health', 'udambu', 'உடம்பு', 'மருத்துவ'],
  travel: ['trip', 'travel', 'beach', 'train', 'flight', 'journey', 'visited', 'payanam', 'பயண', 'கடற்கரை'],
  festival: ['pongal', 'deepavali', 'diwali', 'festival', 'birthday', 'wedding', 'kalyanam', 'பொங்கல்', 'தீபாவளி', 'பிறந்தநாள்', 'கல்யாண', 'திருவிழா'],
  spiritual: ['temple', 'kovil', 'prayer', 'pooja', 'church', 'mosque', 'கோவில்', 'கோயில்', 'பூஜை'],
};

const RELATIONS: Record<string, string> = { amma: 'Amma', appa: 'Appa', paati: 'Paati', thatha: 'Thatha', 'அம்மா': 'அம்மா', 'அப்பா': 'அப்பா' };
const NOT_NAMES = new Set(['I', 'Today', 'Yesterday', 'Tomorrow', 'My', 'The', 'We', 'It', 'He', 'She', 'They', 'This', 'That', 'And', 'But', 'So', 'Then', 'Our', 'A', 'An', 'In', 'At', 'On', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'What', 'When', 'Who', 'How', 'Did', 'Was']);

// Latin words match at a word start (short ones as whole words, so "mom" doesn't match "moments");
// Tamil-script stems match anywhere because Tamil attaches suffixes.
const matchers = new Map<string, (t: string) => boolean>();
function matcher(w: string) {
  let m = matchers.get(w);
  if (!m) {
    if (/^[a-z' ]+$/.test(w)) {
      const re = new RegExp(`\\b${w.trim()}${w.trim().length <= 4 ? '\\b' : ''}`);
      m = (t) => re.test(t);
    } else m = (t) => t.includes(w);
    matchers.set(w, m);
  }
  return m;
}
const has = (text: string, words: string[]) => words.some((w) => matcher(w)(text));

function rank(text: string, table: Record<string, string[]>): string[] {
  return Object.entries(table)
    .map(([k, words]) => [k, words.filter((w) => matcher(w)(text)).length] as const)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([k]) => k);
}

export function findPeople(text: string): string[] {
  const out = new Set<string>();
  for (const [k, v] of Object.entries(RELATIONS)) if (text.toLowerCase().includes(k)) out.add(v);
  // Capitalised words that don't start a sentence. Suggestions only — the user confirms them.
  for (const m of text.matchAll(/(?<![.!?]\s|^)\b([A-Z][a-z]{2,})\b/g)) if (!NOT_NAMES.has(m[1])) out.add(m[1]);
  // A capitalised word before an Indian honorific is a name even at a sentence start ("Karthik sir said…").
  for (const m of text.matchAll(/\b([A-Z][a-z]{2,})\s+(?:sir|madam|anna|akka|aunty|uncle|mama|athai|chithi|ji)\b/g)) if (!NOT_NAMES.has(m[1])) out.add(m[1]);
  return [...out];
}

export function findPlace(text: string): string | null {
  const m = text.match(/\b(?:at|in|to|from)\s+([A-Z][a-zA-Z]+(?:\s[A-Z][a-zA-Z]+)?)/);
  return m && !NOT_NAMES.has(m[1]) ? m[1] : null;
}

/** The day a memory is about, from words like "yesterday" / "nethu". Defaults to the recording day. */
export function memoryDateFrom(text: string, now: Date): Date {
  const t = text.toLowerCase();
  const d = new Date(now);
  if (has(t, ['yesterday', 'nethu', 'nethiku', 'நேற்று'])) d.setDate(d.getDate() - 1);
  return d;
}

const TITLES: Record<string, Record<string, string>> = {
  en: {
    'work:proud': 'A Proud Day at Work', 'work:happy': 'A Good Day at Work', 'work:tired': 'A Long Day at Work', 'work:anxious': 'A Stressful Day at Work', work: 'A Day at Work',
    'family:happy': 'Happy Time with Family', family: 'A Family Moment', friends: 'Time with Friends', 'friends:nostalgic': 'Catching Up with an Old Friend',
    health: 'Looking After My Health', travel: 'A Trip to Remember', festival: 'A Festive Day', spiritual: 'A Peaceful Visit', daily: 'A Day to Remember', 'daily:tired': 'A Tiring Day',
  },
  ta: {
    'work:proud': 'வேலையில் பெருமையான நாள்', 'work:happy': 'வேலையில் நல்ல நாள்', 'work:tired': 'வேலையில் நீண்ட நாள்', 'work:anxious': 'வேலையில் பதற்றமான நாள்', work: 'வேலை நாள்',
    'family:happy': 'குடும்பத்துடன் மகிழ்ச்சியான நேரம்', family: 'குடும்ப நினைவு', friends: 'நண்பர்களுடன் நேரம்', 'friends:nostalgic': 'பழைய நண்பருடன் பேச்சு',
    health: 'உடல்நலம் பற்றி', travel: 'மறக்க முடியாத பயணம்', festival: 'திருவிழா நாள்', spiritual: 'அமைதியான வழிபாடு', daily: 'நினைவில் நிற்கும் நாள்', 'daily:tired': 'களைப்பான நாள்',
  },
};

export function makeTitle(category: string | null, emotions: string[], uiLang: string): string {
  const table = TITLES[uiLang] ?? TITLES.en;
  const cat = category ?? 'daily';
  // "happy" is the least specific feeling, so try the others first.
  const ordered = [...emotions].sort((a, b) => Number(a === 'happy') - Number(b === 'happy'));
  for (const e of ordered) if (table[`${cat}:${e}`]) return table[`${cat}:${e}`];
  return table[cat] ?? table.daily;
}

export const sentences = (text: string) => text.split(/(?<=[.!?।])\s+/).filter(Boolean);

/** First one or two sentences of the user's own words — a summary that can't invent anything. */
export function summarize(text: string): string {
  const s = sentences(text.replace(/\s+/g, ' ').trim()).slice(0, 2).join(' ');
  return s.length > 220 ? s.slice(0, 217).trimEnd() + '…' : s;
}

export function analyze(text: string, uiLang = 'en'): AIResult {
  const t = text.toLowerCase();
  const emotions = rank(t, EMOTION_WORDS).slice(0, 2);
  const category = rank(t, CATEGORY_WORDS)[0] ?? null;
  return {
    mode: 'local',
    title: makeTitle(category, emotions, uiLang),
    summary: summarize(text),
    emotions,
    category,
    people: findPeople(text),
    place: findPlace(text),
  };
}

const FOLLOW_UPS: Record<string, Record<string, [string, string]>> = {
  en: {
    work: ['What did your team appreciate most?', 'How did you feel after it was over?'],
    family: ['Who was there with you?', 'What made this moment special?'],
    friends: ['What did you talk about?', 'When would you like to meet again?'],
    health: ['How is your body feeling now?', 'What would you like to keep doing?'],
    travel: ['What was the best part of the trip?', 'Who were you travelling with?'],
    festival: ['What did you enjoy most about the day?', 'Who did you celebrate with?'],
    spiritual: ['How did you feel there?', 'Was anyone with you?'],
    daily: ['What was the best part of your day?', 'Is there anything you want to remember about it?'],
  },
  ta: {
    work: ['உங்கள் குழுவுக்கு எது மிகவும் பிடித்தது?', 'அதன் பிறகு எப்படி உணர்ந்தீர்கள்?'],
    family: ['உங்களுடன் யார் இருந்தார்கள்?', 'இந்த நேரத்தை சிறப்பாக்கியது எது?'],
    friends: ['நீங்கள் என்ன பேசினீர்கள்?', 'மீண்டும் எப்போது சந்திக்க விரும்புகிறீர்கள்?'],
    health: ['இப்போது உடல் எப்படி இருக்கிறது?', 'எதைத் தொடர விரும்புகிறீர்கள்?'],
    travel: ['பயணத்தில் சிறந்த பகுதி எது?', 'யாருடன் பயணம் செய்தீர்கள்?'],
    festival: ['அந்த நாளில் உங்களுக்கு மிகவும் பிடித்தது எது?', 'யாருடன் கொண்டாடினீர்கள்?'],
    spiritual: ['அங்கே எப்படி உணர்ந்தீர்கள்?', 'உங்களுடன் யாராவது வந்தார்களா?'],
    daily: ['இன்றைய நாளில் சிறந்த பகுதி எது?', 'இதில் நினைவில் வைக்க வேண்டியது ஏதாவது உண்டா?'],
  },
};

export function followUps(ai: AIResult, uiLang = 'en'): string[] {
  const table = FOLLOW_UPS[uiLang] ?? FOLLOW_UPS.en;
  const qs = table[ai.category ?? 'daily'] ?? table.daily;
  // Work + proud gets the more specific opener from the spec's example.
  if (ai.category === 'work' && !ai.emotions.includes('proud')) return [table.daily[0], qs[1]];
  return [...qs];
}

// ---------- Ask Your Past ----------

export type Range = { key: string; from: Date; to: Date };

const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

export function parseRange(q: string, now: Date): Range | null {
  const t = q.toLowerCase();
  const today = day(now);
  const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const weekStart = addDays(today, -((today.getDay() + 6) % 7)); // Monday
  const end = addDays(today, 1);
  if (has(t, ['yesterday', 'nethu', 'நேற்று'])) return { key: 'yesterday', from: addDays(today, -1), to: today };
  if (has(t, ['today', 'inniki', 'innaiku', 'இன்று', 'இன்னைக்கு'])) return { key: 'today', from: today, to: end };
  if (has(t, ['last week', 'pona vaaram', 'pona week', 'போன வாரம்', 'கடந்த வாரம்'])) return { key: 'lastWeek', from: addDays(weekStart, -7), to: weekStart };
  if (has(t, ['this week', 'indha vaaram', 'intha vaaram', 'இந்த வாரம்'])) return { key: 'thisWeek', from: weekStart, to: end };
  if (has(t, ['last month', 'pona maasam', 'pona month', 'போன மாசம்', 'போன மாதம்', 'கடந்த மாதம்']))
    return { key: 'lastMonth', from: new Date(today.getFullYear(), today.getMonth() - 1, 1), to: new Date(today.getFullYear(), today.getMonth(), 1) };
  if (has(t, ['this month', 'indha maasam', 'இந்த மாதம்', 'இந்த மாசம்'])) return { key: 'thisMonth', from: new Date(today.getFullYear(), today.getMonth(), 1), to: end };
  if (has(t, ['this year', 'indha varusham', 'இந்த வருடம்'])) return { key: 'thisYear', from: new Date(today.getFullYear(), 0, 1), to: end };
  return null;
}

const STOP = new Set(['what', 'were', 'was', 'when', 'where', 'who', 'did', 'my', 'me', 'the', 'and', 'with', 'about', 'last', 'this', 'week', 'month', 'year', 'moments', 'moment', 'memories', 'memory', 'happiest', 'show', 'tell', 'have', 'from', 'that', 'time', 'times', 'today', 'yesterday', 'see', 'saw', 'see', 'for', 'any', 'all', 'how', 'many']);

export type AnswerResult = { range: Range | null; emotion: string | null; category: string | null; matches: Memory[] };

export function answer(question: string, memories: Memory[], now = new Date()): AnswerResult {
  const t = question.toLowerCase();
  const range = parseRange(question, now);
  const emotion = rank(t, EMOTION_WORDS)[0] ?? null;
  const category = rank(t, CATEGORY_WORDS)[0] ?? null;
  const words = (t.match(/[\p{L}\p{M}]{3,}/gu) ?? []).filter((w) => !STOP.has(w));

  const scored = memories
    .filter((m) => {
      const d = new Date(m.memoryDate);
      if (range && (d < range.from || d >= range.to)) return false;
      if (emotion && !m.ai.emotions.includes(emotion)) return false;
      if (category && m.ai.category !== category) return false;
      return true;
    })
    .map((m) => {
      const hay = searchText(m);
      return { m, score: words.filter((w) => hay.includes(w)).length };
    });

  // With no structured filter, only memories that share a word with the question count as matches.
  const structured = range || emotion || category;
  const matches = scored
    .filter((s) => structured || s.score > 0)
    .sort((a, b) => b.score - a.score || +new Date(b.m.memoryDate) - +new Date(a.m.memoryDate))
    .map((s) => s.m);
  return { range, emotion, category, matches };
}

/** A memory's current text: the user's edit, else what was transcribed. */
export const textOf = (m: Memory) => m.editedTranscript ?? m.originalTranscript;

/** Everything searchable about a memory, lowercased — shared by timeline search and Ask. */
export const searchText = (m: Memory) =>
  [m.ai.title, m.originalTranscript, m.editedTranscript ?? '', m.ai.people.join(' '), m.ai.place ?? '', ...m.followUps.map((f) => f.answer)].join(' ').toLowerCase();
