// Spoken replies in English and the 7 detected Indian languages (own script or English letters) -> a small set of intents.
export type Intent = 'yes' | 'no' | 'again' | 'edit' | 'skip' | 'english' | 'native' | 'dontSave';

const WORDS: Record<Exclude<Intent, 'dontSave'>, string[]> = {
  yes: ['yes', 'yeah', 'yep', 'yup', 'correct', 'right', 'ok', 'okay', 'sure', 'fine', 'save', 'perfect', 'aamaa', 'aama', 'amaa', 'amam', 'aam', 'sari', 'seri', 'haan', 'ஆமா', 'ஆமாம்', 'ஆம்', 'சரி', 'சேமி',
    'எஸ்', 'யெஸ்', 'ஓகே', 'यस', 'येस', 'ओके', 'ఎస్', 'ఓకే', 'ಎಸ್', 'ಓಕೆ', // English "yes" / "ok" heard in an Indian script
    'haa', 'han', 'हाँ', 'हां', 'avunu', 'sare', 'అవును', 'సరే', 'haudu', 'ಹೌದು', 'ಸರಿ', 'athe', 'sheri', 'shari', 'അതെ', 'ശരി', 'hyan', 'hya', 'হ্যাঁ', 'ঠিক', 'ho', 'hoy', 'होय'],
  no: ['நோ', 'नो', 'నో', 'ನೋ', 'no', 'nope', 'nah', 'wrong', 'illa', 'illai', 'illay', 'venam', 'vendam', 'venaam', 'vendaam', 'nahi', 'இல்லை', 'இல்ல', 'வேண்டாம்', 'வேணாம்', 'தவறு',
    'na', 'naa', 'nahin', 'नहीं', 'ledu', 'vaddu', 'kaadu', 'లేదు', 'వద్దు', 'కాదు', 'beda', 'ಇಲ್ಲ', 'ಬೇಡ', 'ಅಲ್ಲ', 'alla', 'venda', 'না', 'nako', 'नाही', 'नको'],
  again: ['again', 'repeat', 'redo', 'record', 'marubadiyum', 'marupadiyum', 'thirumba', 'மறுபடி', 'திரும்ப', 'மீண்டும்'],
  edit: ['edit', 'change', 'fix', 'maathu', 'thiruthu', 'திருத்து', 'மாற்று', 'बदलो', 'बदलें', 'ಬದಲಿಸು', 'ಬದಲಿಸಿ', 'మార్చు', 'మార్చండి'],
  skip: ['ஸ்கிப்', 'स्किप', 'స్కిప్', 'ಸ್ಕಿಪ್', 'நெக்ஸ்ட்', 'नेक्स्ट', 'skip', 'next', 'pass', 'nothing', 'later', 'thavir', 'அடுத்த', 'தவிர்', 'छोड़ो', 'छोड़ें', 'ಬಿಡು', 'ಬಿಟ್ಟುಬಿಡಿ', 'వదిలేయి', 'వదిలేయండి'],
  english: ['english', 'inglish', 'ஆங்கிலம்', 'இங்கிலீஷ்', 'इंग्लिश', 'अंग्रेज़ी', 'अंग्रेजी', 'ಇಂಗ್ಲಿಷ್', 'ఇంగ్లీష్'],
  native: ['tamil', 'thamizh', 'tamizh', 'தமிழ்', 'hindi', 'telugu', 'kannada', 'bengali', 'marathi'],
};

const SAVE = ['save', 'சேமி'];
const REFUSALS = ['not', 'dont', 'doesnt', 'isnt', 'wont', 'never', 'mat', 'மாட்டே', 'காதே', 'காதீ', 'मत', 'చేయకు', 'చేయకండి', 'యొద్దు', 'cheyaku', 'cheyakandi', 'cheyyaku', 'cheyyakandi',
  'cheyyaruthu', 'രുത്', 'വേണ്ട', 'അല്ല', 'ഇല്ല'];
const ROMAN_REFUSAL = /^(pann|seyy)a+(dh|th)[aei][a-z]*$|bed[ai]$/;

const latin = /^[a-z]+$/;

export function intentOf(text: string | null | undefined, allowed: Intent[]): Intent | null {
  if (!text) return null;
  const t = text.toLowerCase().replace(/['’]/g, '').replace(/[.,!?।"“”]/g, ' ');
  const tokens = new Set(t.split(/\s+/).filter(Boolean));
  // Native words match inside a longer word (Tamil suffixes), except very short ones like na that hide in other words.
  const says = (w: string) => tokens.has(w) || (!latin.test(w) && w.length > 2 && t.includes(w));
  const intent = allowed.find((i): i is Exclude<Intent, 'dontSave'> => i !== 'dontSave' && WORDS[i].some(says));
  const refuses = [...WORDS.no, ...REFUSALS].some(says) || [...tokens].some((w) => ROMAN_REFUSAL.test(w));
  if (intent !== 'yes' || !refuses) return intent ?? null;
  const agrees = WORDS.yes.some((w) => !SAVE.includes(w) && says(w));
  return !agrees && allowed.includes('dontSave') ? 'dontSave' : null;
}

export type Edit = { find: string; with?: string } | 'undo';

const REPLACE = [
  /^(?:please\s+)?(?:change|replace|make)\s+(.+?)\s+(?:to|with|into|as)\s+(.+)$/i,
  /^(.+?)\s+(?:illa|illai|illa,|இல்ல|இல்லை|nahi|nahin|नहीं)\s+(.+)$/i,
];
const REMOVE = [
  /^(?:please\s+)?(?:remove|delete|cut|erase|drop|hatao|nikalo)\s+(?:the\s+)?(?:words?\s+|part\s+)?(.+)$/i,
  /^(.+?)\s+(?:thookku|thooku|eduthudu|eduthuru|neekku|vendam|venam|hatao|hata do|nikalo|remove|delete|நீக்கு|எடுத்துடு|தூக்கு|வேண்டாம்|हटाओ|हटा दो|निकालो)$/i,
];
const UNDO = /^(?:undo|undo that|go back|put it back|munnadi maadhiri|पहले जैसा)$/i;

/** A spoken change to the transcript: "remove low power", "low power thookku", "change when to irunthu", "when illa irunthu". */
export function editOf(said: string | null | undefined): Edit | null {
  const s = (said ?? '').trim().replace(/[.!?।]+$/, '');
  if (UNDO.test(s)) return 'undo';
  for (const re of REPLACE) { const m = s.match(re); if (m) return { find: m[1], with: m[2] }; }
  for (const re of REMOVE) { const m = s.match(re); if (m) return { find: m[1] }; }
  return null;
}

const bare = (w: string) => w.toLowerCase().replace(/[.,!?;:"'“”‘’()…।]/g, '');

/** The text with the first run of words matching `find` removed or replaced; null when those words aren't in it. */
export function applyEdit(edit: { find: string; with?: string }, text: string): string | null {
  const words = text.split(/\s+/).filter(Boolean);
  const want = edit.find.split(/\s+/).map(bare).filter(Boolean);
  if (!want.length) return null;
  for (let i = 0; i + want.length <= words.length; i++) {
    if (want.every((w, j) => bare(words[i + j]) === w)) {
      const before = words.slice(0, i);
      const added = edit.with?.split(/\s+/) ?? [];
      const stop = words[i + want.length - 1].match(/[.,!?;:।]+$/)?.[0];
      const keeper = added.length ? added : before; // the sentence's full stop stays with the words now ending it
      if (stop && keeper.length && !/[.,!?;:।]$/.test(keeper[keeper.length - 1])) keeper[keeper.length - 1] += stop;
      return [...before, ...added, ...words.slice(i + want.length)].join(' ');
    }
  }
  return null;
}
