export type LangInfo = { code: string; english: string; native: string; bcp47: string };

export const LANGUAGES: LangInfo[] = [
  { code: 'ta', english: 'Tamil', native: 'தமிழ்', bcp47: 'ta-IN' },
  { code: 'en', english: 'English', native: 'English', bcp47: 'en-IN' },
  { code: 'hi', english: 'Hindi', native: 'हिन्दी', bcp47: 'hi-IN' },
  { code: 'te', english: 'Telugu', native: 'తెలుగు', bcp47: 'te-IN' },
  { code: 'kn', english: 'Kannada', native: 'ಕನ್ನಡ', bcp47: 'kn-IN' },
  { code: 'bn', english: 'Bengali', native: 'বাংলা', bcp47: 'bn-IN' },
  { code: 'mr', english: 'Marathi', native: 'मराठी', bcp47: 'mr-IN' },
];

export const langInfo = (code: string | null | undefined): LangInfo =>
  LANGUAGES.find((l) => l.code === code) ?? LANGUAGES[1];

/** Languages the app interface ships translated into. */
export const UI_LANGS = ['en', 'ta', 'hi', 'kn', 'te'];

/** Candidates sent to the speech engine: every supported language, detected again for each clip, so someone who
 *  switches or mixes languages mid-memory is still understood. Their confirmed language is passed separately as the
 *  `prefer` hint, which wins whenever detection is unsure (see pick_language in api/engines.py). */
export const CANDIDATES: string[] = LANGUAGES.map((l) => l.code);

/** What a memory is transcribed in: the speaker's own language from onboarding, never guessed per clip. English words in it
 *  come out in that script, then /api/fix-script writes them in English letters: native + English, as people speak. */
export const spokenIn = (lang: string) => [lang];
/** Short voice commands ("yes", "remove …") may be English for anyone, so these choose between the two. */
export const commandsIn = (lang: string) => (lang === 'en' ? ['en'] : [lang, 'en']);

/** The language to switch to after detection: never one the person already said was wrong. null: show the list instead. */
export function pickDetected(detected: string | null | undefined, rejected: string[]): string | null {
  const code = LANGUAGES.some((l) => l.code === detected) ? detected! : 'en';
  return rejected.includes(code) ? null : code;
}
