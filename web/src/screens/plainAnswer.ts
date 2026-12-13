const YES = new Set([
  'yes', 'yeah', 'yep', 'ok', 'okay', 'sure', 'aama', 'aamaa', 'aamaam', 'amaam', 'aam', 'sari', 'seri', 'haan', 'haa', 'haudu', 'houdu', 'avunu', 'sare',
  'ஆமா', 'ஆமாம்', 'ஆமாங்க', 'ஆம்', 'சரி', 'சரிங்க', 'हाँ', 'हां', 'जी', 'ठीक', 'ಹೌದು', 'ಸರಿ', 'అవును', 'సరే',
]);
const NO = new Set([
  'no', 'nope', 'nah', 'dont', 'keep', 'stop', 'illa', 'illai', 'vendaam', 'vendam', 'venam', 'nahi', 'nahin', 'beda', 'illaa', 'ledu', 'kaadu', 'vaddu',
  'இல்லை', 'இல்ல', 'இல்லீங்க', 'வேண்டாம்', 'வேணாம்', 'வேண்டாங்க', 'இருக்கட்டும்', 'नहीं', 'ना', 'मत', 'रहने', 'ಇಲ್ಲ', 'ಬೇಡ', 'ಇರಲಿ', 'కాదు', 'లేదు', 'వద్దు', 'ఉండనివ్వండి',
]);
const PLAIN = new Set([
  'please', 'it', 'that', 'this', 'now', 'remove', 'delete', 'thanks', 'you',
  'நீக்கு', 'நீக்குங்க', 'நீக்கிடுங்க', 'எடுத்துடு', 'எடுத்துடுங்க', 'அழிச்சிடுங்க', 'அதை', 'இதை',
  'हटा', 'हटाओ', 'हटाइए', 'दो', 'दीजिए', 'दें', 'है', 'इसे', 'ತೆಗೆಯಿರಿ', 'ತೆಗೆದುಬಿಡಿ', 'ಅದನ್ನು', 'తీసివేయండి', 'తీసేయండి', 'దాన్ని',
]);

export const wordsOf = (text: string) =>
  text.normalize('NFC').toLowerCase().replace(/['’]/g, '').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);

export function plainAnswer(text: string): 'yes' | 'no' | null {
  const words = wordsOf(text);
  const yes = words.some((w) => YES.has(w));
  const no = words.some((w) => NO.has(w));
  const clear = words.every((w) => YES.has(w) || NO.has(w) || PLAIN.has(w));
  if (!clear || yes === no) return null;
  return yes ? 'yes' : 'no';
}
