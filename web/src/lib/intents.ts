// Spoken replies in English, Tamil script, Tanglish and a little Hindi -> a small set of intents.
export type Intent = 'yes' | 'no' | 'again' | 'edit' | 'skip' | 'english' | 'native';

const WORDS: Record<Intent, string[]> = {
  yes: ['yes', 'yeah', 'yep', 'yup', 'correct', 'right', 'ok', 'okay', 'sure', 'fine', 'save', 'perfect', 'aamaa', 'aama', 'amaa', 'amam', 'aam', 'sari', 'seri', 'haan', 'ஆமா', 'ஆமாம்', 'ஆம்', 'சரி', 'சேமி'],
  no: ['no', 'nope', 'nah', 'wrong', 'illa', 'illai', 'illay', 'venam', 'vendam', 'nahi', 'இல்லை', 'இல்ல', 'வேண்டாம்', 'தவறு'],
  again: ['again', 'repeat', 'redo', 'record', 'marubadiyum', 'marupadiyum', 'thirumba', 'மறுபடி', 'திரும்ப', 'மீண்டும்'],
  edit: ['edit', 'change', 'fix', 'maathu', 'thiruthu', 'திருத்து', 'மாற்று'],
  skip: ['skip', 'next', 'pass', 'nothing', 'later', 'thavir', 'அடுத்த', 'தவிர்'],
  english: ['english', 'inglish', 'ஆங்கிலம்', 'இங்கிலீஷ்'],
  native: ['tamil', 'thamizh', 'tamizh', 'தமிழ்', 'hindi', 'telugu', 'kannada', 'malayalam', 'bengali', 'marathi'],
};

const latin = /^[a-z]+$/;

export function intentOf(text: string | null | undefined, allowed: Intent[]): Intent | null {
  if (!text) return null;
  const t = text.toLowerCase().replace(/[.,!?।"'“”]/g, ' ');
  const tokens = new Set(t.split(/\s+/).filter(Boolean));
  for (const intent of allowed) {
    for (const w of WORDS[intent]) {
      if (latin.test(w) ? tokens.has(w) : t.includes(w)) return intent;
    }
  }
  return null;
}
