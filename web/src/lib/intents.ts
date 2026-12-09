// Spoken replies in English and the 7 detected Indian languages (own script or English letters) -> a small set of intents.
export type Intent = 'yes' | 'no' | 'again' | 'edit' | 'skip' | 'english' | 'native';

const WORDS: Record<Intent, string[]> = {
  yes: ['yes', 'yeah', 'yep', 'yup', 'correct', 'right', 'ok', 'okay', 'sure', 'fine', 'save', 'perfect', 'aamaa', 'aama', 'amaa', 'amam', 'aam', 'sari', 'seri', 'haan', 'ஆமா', 'ஆமாம்', 'ஆம்', 'சரி', 'சேமி',
    'haa', 'han', 'हाँ', 'हां', 'avunu', 'sare', 'అవును', 'సరే', 'haudu', 'ಹೌದು', 'ಸರಿ', 'athe', 'sheri', 'shari', 'അതെ', 'ശരി', 'hyan', 'hya', 'হ্যাঁ', 'ঠিক', 'ho', 'hoy', 'होय'],
  no: ['no', 'nope', 'nah', 'wrong', 'illa', 'illai', 'illay', 'venam', 'vendam', 'nahi', 'இல்லை', 'இல்ல', 'வேண்டாம்', 'தவறு',
    'na', 'naa', 'nahin', 'नहीं', 'ledu', 'vaddu', 'లేదు', 'వద్దు', 'beda', 'ಇಲ್ಲ', 'ಬೇಡ', 'alla', 'venda', 'ഇല്ല', 'അല്ല', 'വേണ്ട', 'না', 'nako', 'नाही', 'नको'],
  again: ['again', 'repeat', 'redo', 'record', 'marubadiyum', 'marupadiyum', 'thirumba', 'மறுபடி', 'திரும்ப', 'மீண்டும்'],
  edit: ['edit', 'change', 'fix', 'maathu', 'thiruthu', 'திருத்து', 'மாற்று', 'बदलो', 'बदलें', 'ಬದಲಿಸು', 'ಬದಲಿಸಿ', 'మార్చు', 'మార్చండి'],
  skip: ['skip', 'next', 'pass', 'nothing', 'later', 'thavir', 'அடுத்த', 'தவிர்', 'छोड़ो', 'छोड़ें', 'ಬಿಡು', 'ಬಿಟ್ಟುಬಿಡಿ', 'వదిలేయి', 'వదిలేయండి'],
  english: ['english', 'inglish', 'ஆங்கிலம்', 'இங்கிலீஷ்', 'इंग्लिश', 'अंग्रेज़ी', 'अंग्रेजी', 'ಇಂಗ್ಲಿಷ್', 'ఇంగ్లీష్'],
  native: ['tamil', 'thamizh', 'tamizh', 'தமிழ்', 'hindi', 'telugu', 'kannada', 'malayalam', 'bengali', 'marathi'],
};

const latin = /^[a-z]+$/;

export function intentOf(text: string | null | undefined, allowed: Intent[]): Intent | null {
  if (!text) return null;
  const t = text.toLowerCase().replace(/[.,!?।"'“”]/g, ' ');
  const tokens = new Set(t.split(/\s+/).filter(Boolean));
  for (const intent of allowed) {
    for (const w of WORDS[intent]) {
      // Native words match inside a longer word (Tamil suffixes), except very short ones like না that hide in other words.
      if (tokens.has(w) || (!latin.test(w) && w.length > 2 && t.includes(w))) return intent;
    }
  }
  return null;
}
