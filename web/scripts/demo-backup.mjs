// Writes a demo diary to restore in Settings -> Restore from backup, with dates counted back from today
// so "this week" / "last month" questions in Ask Your Past always find something.
// Usage: node web/scripts/demo-backup.mjs [out.json]   (default: demo-backup.json in the current folder)
import { writeFileSync } from 'node:fs';

const day = 864e5;
const at = (daysAgo, hour) => {
  const d = new Date(Date.now() - daysAgo * day);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};

// [daysAgo, hour, language, transcript, title, emotions, category, people, place, [lat, lon] | null, extra]
const rows = [
  [1, 19, 'ta', 'இன்னைக்கு பேரன் கார்த்திக் வீட்டுக்கு வந்தான். நாங்க ரெண்டு பேரும் சேர்ந்து Marina beach போனோம், சுண்டல் சாப்பிட்டோம். ரொம்ப சந்தோஷமா இருந்துச்சு.',
    'பேரனுடன் Marina beach', ['happy', 'grateful'], 'family', ['Karthik'], 'Marina beach', [13.0500, 80.2824], { favourite: true }],
  [2, 9, 'ta', 'Morning walk la Ramesh sir-a paathen. Avar knee operation-ku apram ippo nalla nadakkaraaru. Romba relief-a irundhuchu.',
    'Walk-la Ramesh sir', ['calm', 'grateful'], 'friends', ['Ramesh sir'], 'Nageswara Rao park', [13.0336, 80.2685], {}],
  [3, 18, 'en', 'My daughter called from Pune. She got the promotion she was waiting for. I told her Appa would have been so proud.',
    'A call from Pune', ['proud', 'nostalgic'], 'family', ['daughter', 'Appa'], null, [13.0418, 80.2341], {}],
  [5, 7, 'ta', 'கார்த்திகை தீபம் அன்னைக்கு வீடு முழுக்க விளக்கு ஏத்தினோம். அம்மா சொல்லிக்கொடுத்த மாதிரியே கோலம் போட்டேன்.',
    'கார்த்திகை தீபம் வீட்டில்', ['happy', 'nostalgic'], 'festival', ['Amma'], 'home', [13.0418, 80.2341], { favourite: true }],
  [6, 11, 'hi', 'आज doctor के पास गया था। Sugar report normal आया। Doctor ने कहा walk जारी रखो।',
    'Doctor से अच्छी खबर', ['calm', 'happy'], 'health', ['doctor'], 'hospital', [13.0108, 80.2550], {}],
  [9, 17, 'ta', 'Kapaleeshwarar temple-ku poyirundhen. Kootam kammiya irundhuchu, amaidhiya saami kumbitten.',
    'Kapaleeshwarar kovil', ['calm'], 'spiritual', [], 'Kapaleeshwarar temple', [13.0339, 80.2696], {}],
  [13, 20, 'en', 'Old office friends met for lunch in T. Nagar after twenty years. We laughed about the typewriter days.',
    'Lunch with old office friends', ['happy', 'nostalgic'], 'friends', ['office friends'], 'T. Nagar', [13.0418, 80.2337], {}],
  [20, 16, 'ta', 'Bus-la Bangalore-ku ponen, thangachi veetukku. Journey konjam tired-a irundhuchu, aana avala paathadhum ellaam marandhu poochu.',
    'Thangachi veetu payanam', ['tired', 'happy'], 'travel', ['thangachi'], 'Bengaluru', [12.9716, 77.5946], {}],
  [27, 10, 'en', 'Power cut the whole morning and the pension office was closed again. Quite a frustrating day.',
    'A frustrating pension day', ['frustrated'], 'daily', [], 'pension office', null, { status: 'archived' }],
  [40, 19, 'ta', 'அப்பாவோட பழைய போட்டோ ஆல்பம் எடுத்து பார்த்தேன். கல்யாண போட்டோ பார்த்ததும் கண்ணு கலங்கிடுச்சு.',
    'அப்பாவின் பழைய ஆல்பம்', ['nostalgic', 'sad'], 'family', ['Appa'], 'home', null, {}],
];

const memories = rows.map(([ago, hour, language, text, title, emotions, category, people, place, loc, extra], i) => ({
  id: `demo-${i + 1}`,
  createdAt: at(ago, hour),
  memoryDate: at(ago, hour),
  language,
  originalTranscript: text,
  transcriptStatus: 'confirmed',
  engine: 'local',
  followUps: [],
  ai: { mode: 'gemini', title, summary: text, emotions, category, people, place },
  favourite: false,
  ...(loc ? { location: { lat: loc[0], lon: loc[1] } } : {}),
  ...extra,
}));

const out = process.argv[2] || 'demo-backup.json';
writeFileSync(out, JSON.stringify({ memories, exportedAt: new Date().toISOString() }, null, 2));
console.log(`Wrote ${memories.length} demo memories to ${out}`);
