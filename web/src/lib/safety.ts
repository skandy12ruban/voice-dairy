// Words that mean the person may be thinking of ending their life or harming themselves.
// Checked on the phone, so the text of such a memory is never sent to Gemini and never gets probing follow-up questions;
// the app shows helplines instead. In Standard, Sarvam or Google may have heard the recording before its words are known. Phrases, not single words, to avoid "dying to see you" style false alarms.
// api/safety.py holds the same phrases for the server (safety.test.ts checks that they match).
// shortcut: English, Hindi, Tamil and Tanglish phrases only; extend for the other 5 languages before a wider launch.
export const PHRASES = [
  // English
  'want to die', 'wanna die', 'wish i was dead', 'wish i were dead', 'kill myself', 'end my life', 'end it all', 'take my life',
  'suicide', 'suicidal', 'no reason to live', 'better off dead', "don't want to live", 'do not want to live', 'hurt myself', 'harm myself',
  // Hindi
  'आत्महत्या', 'खुदकुशी', 'मरना चाहता', 'मरना चाहती', 'मर जाना चाहता', 'मर जाना चाहती', 'जीना नहीं चाहता', 'जीना नहीं चाहती',
  'जीने का मन नहीं', 'खुद को खत्म', 'अपनी जान',
  // Tamil
  'தற்கொலை', 'சாகணும்', 'சாகப்போறேன்', 'செத்துடலாம்', 'செத்துப் போகணும்', 'செத்துப்போகணும்', 'உயிரை விட', 'வாழ விருப்பமில்ல',
  'வாழப் பிடிக்கல', 'வாழ பிடிக்கல',
  // Tanglish
  'saaganum', 'sethudalam', 'sethu poganum', 'thatkolai', 'tharkolai', 'vaazha pidikkala', 'uyira vida',
];

export const inCrisis = (text: string | null | undefined) => {
  const t = (text ?? '').toLowerCase().replace(/[’']/g, "'");
  return PHRASES.some((p) => t.includes(p));
};

/** India, free, 24x7. Tele-MANAS: government mental-health line in 20+ languages. Elderline: helpline for senior citizens. */
export const HELPLINES = [
  { key: 'safety.teleManas', number: '14416' },
  { key: 'safety.elderline', number: '14567' },
  { key: 'safety.emergency', number: '112' },
] as const;
