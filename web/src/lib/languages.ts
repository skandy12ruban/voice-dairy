export type LangInfo = { code: string; english: string; native: string; bcp47: string };

export const LANGUAGES: LangInfo[] = [
  { code: 'ta', english: 'Tamil', native: 'தமிழ்', bcp47: 'ta-IN' },
  { code: 'en', english: 'English', native: 'English', bcp47: 'en-IN' },
  { code: 'hi', english: 'Hindi', native: 'हिन्दी', bcp47: 'hi-IN' },
  { code: 'te', english: 'Telugu', native: 'తెలుగు', bcp47: 'te-IN' },
  { code: 'kn', english: 'Kannada', native: 'ಕನ್ನಡ', bcp47: 'kn-IN' },
  { code: 'ml', english: 'Malayalam', native: 'മലയാളം', bcp47: 'ml-IN' },
  { code: 'bn', english: 'Bengali', native: 'বাংলা', bcp47: 'bn-IN' },
  { code: 'mr', english: 'Marathi', native: 'मराठी', bcp47: 'mr-IN' },
];

export const langInfo = (code: string | null | undefined): LangInfo =>
  LANGUAGES.find((l) => l.code === code) ?? LANGUAGES[1];

/** Languages the app interface ships translated into. */
export const UI_LANGS = ['en', 'ta', 'hi', 'kn', 'te'];

/** Once the person's language is confirmed (Welcome), only it is sent to the speech engine: the server then skips
 *  language detection, and noisy speech can't be misheard as another language. English words mixed in are moved to
 *  English letters once per memory by /api/fix-script. Only Welcome's detection offers every language. */
export const confirmed = (speechLang: string): string[] => [speechLang];
