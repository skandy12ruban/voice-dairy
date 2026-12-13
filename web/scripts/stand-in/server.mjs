import { randomUUID } from 'node:crypto';

const diary = new Map();
const proposals = new Map();

const nothing = { reply: '', memoryIds: [], added: null, changed: [], removedMemoryIds: [], removedFileIds: [], proposal: null, openPhotosFor: null, reminder: null, needsSupport: false };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const store = (memory) => {
  const was = diary.get(memory.id);
  if (was && same(was.memory, memory)) return was;
  const now = { memory, version: (was?.version ?? 0) + 1 };
  diary.set(memory.id, now);
  return now;
};
const newest = () => [...diary.values()].sort((a, b) => b.memory.memoryDate.localeCompare(a.memory.memoryDate));

const propose = (at, what, reply) => {
  const { memory, version } = at;
  const proposal = { id: randomUUID(), memoryId: memory.id, title: memory.ai.title, memoryDate: memory.memoryDate, version, ...what };
  proposals.set(proposal.id, proposal);
  return { ...nothing, reply, proposal };
};

const RULES = [
  [/photos? (to|for)|படம் சேர்/i, (at, _, ta) => ({ ...nothing, reply: ta ? 'சரி. எந்தப் படம் வேணும்னு நீங்களே தேர்ந்தெடுங்க.' : 'Of course. Please choose the photos for this memory.', memoryIds: [at.memory.id], openPhotosFor: at.memory.id })],
  [/remove the photo|படத்தை எடு/i, (at, _, ta) => propose(at, { kind: 'photo', fileIds: at.memory.photos }, ta ? 'இந்தப் படத்தை எடுத்துடட்டுமா?' : 'Shall I remove this photo?')],
  [/remove my voice|குரலை எடு/i, (at, _, ta) => propose(at, { kind: 'recording', fileIds: [at.memory.audioId] }, ta ? 'உங்க குரலை எடுத்துடட்டுமா? எழுதினது அப்படியே இருக்கும்.' : 'Shall I remove your voice? The words stay.')],
  [/remove the words|வார்த்தைகளை எடு/i, (at, _, ta) => propose(at, { kind: 'words', words: at.memory.originalTranscript.split(/[.!?]\s*/)[0] }, ta ? 'இந்த வார்த்தைகளை எடுத்துடட்டுமா?' : 'Shall I remove these words?')],
  [/remove|delete|எடுத்துடு/i, (at, _, ta) => propose(at, { kind: 'memory' }, ta ? 'இந்த நினைவை முழுசா எடுத்துடட்டுமா?' : 'Shall I remove this whole memory?')],
  [/correct|திருத்து/i, (at, _, ta) => {
    const changed = store({ ...at.memory, editedTranscript: at.memory.originalTranscript.replace('Ravi', 'Raghavi') });
    return { ...nothing, reply: ta ? 'திருத்திட்டேன்.' : 'I have corrected the name.', changed: [changed], memoryIds: [at.memory.id] };
  }],
  [/remind|ஞாபகப்படுத்து/i, (_at, _, ta) => ({ ...nothing, reply: ta ? 'நினைவூட்டல் வைக்கலாம்.' : 'I can set a reminder for that.', reminder: { what: ta ? 'அம்மாவுக்கு போன்' : 'Call Amma', when: `${new Date(Date.now() + 864e5).toISOString().slice(0, 10)}T18:00` } })],
  [/so heavy|பாரமா/i, (_at, _, ta) => ({ ...nothing, reply: ta ? 'நீங்க தனியா இல்லை. யார்கிட்டயாவது பேசுங்க.' : 'You are not alone in this. Please talk to someone today.', needsSupport: true })],
  [/^(today|yesterday|இன்னைக்கு|நேத்து)/i, (_at, text, ta) => {
    const at = new Date().toISOString();
    const added = store({
      id: randomUUID(), createdAt: at, memoryDate: at, language: ta ? 'ta' : 'en', originalTranscript: text, transcriptStatus: 'confirmed', engine: 'sarvam', followUps: [], favourite: false,
      ai: { mode: 'gemini', title: text.split(' ').slice(0, 4).join(' '), summary: '', emotions: ['happy'], category: 'family', people: [], place: null },
    });
    return { ...nothing, reply: ta ? 'எழுதிட்டேன்.' : 'I have written it down.', added: added.memory.id, changed: [added], memoryIds: [added.memory.id] };
  }],
  [/nothing|எதுவும்/i, (_at, _, ta) => ({ ...nothing, reply: ta ? 'அதைப் பத்தி எதுவும் எழுதலை.' : 'I could not find anything about that.' })],
  [/./, (_at, _, ta) => ({ ...nothing, reply: ta ? 'இதோ, நீங்க எழுதி வெச்ச நினைவுகள்.' : 'Here is what you have written.', memoryIds: newest().slice(0, 3).map((m) => m.memory.id) })],
];

const LEAVES = ['originalTranscript', 'editedTranscript'];

function carryOut(p) {
  const { memory } = diary.get(p.memoryId);
  const ta = memory.language === 'ta';
  const done = ta ? 'எடுத்துட்டேன்.' : 'It is removed.';
  if (p.kind === 'memory') {
    diary.delete(p.memoryId);
    return { ...nothing, reply: done, removedMemoryIds: [p.memoryId], removedFileIds: [memory.audioId, ...(memory.photos ?? [])].filter(Boolean) };
  }
  if (p.kind === 'words') {
    const left = Object.fromEntries(LEAVES.filter((k) => memory[k]).map((k) => [k, memory[k].replace(p.words, '').replace(/^[.!?\s]+/, '')]));
    const changed = store({ ...memory, ...left });
    if (!memory.audioId) return { ...nothing, reply: done, changed: [changed], memoryIds: [p.memoryId] };
    return { ...propose(changed, { kind: 'recording', fileIds: [memory.audioId] }, ta ? 'வார்த்தைகளை எடுத்துட்டேன். உங்க குரலில் அது இன்னும் இருக்கு. அதையும் எடுத்துடட்டுமா?' : 'The words are removed. Your voice still holds them. Shall I remove it too?'), changed: [changed] };
  }
  const changed = p.kind === 'photo'
    ? store({ ...memory, photos: memory.photos.filter((id) => !p.fileIds.includes(id)) })
    : store({ ...memory, audioId: undefined });
  return { ...nothing, reply: done, changed: [changed], memoryIds: [p.memoryId], removedFileIds: p.fileIds };
}

const tone = () => {
  const rate = 8000, seconds = 5, n = rate * seconds, wav = Buffer.alloc(44 + n * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round(Math.sin(i / 6) * 400), 44 + i * 2);
  return wav.toString('base64');
};

const ROUTES = [
  ['PUT /stand-in/diary', ({ changed, removed, first }) => { if (first) diary.clear(); changed.forEach(store); removed.forEach((id) => diary.delete(id)); return [204]; }],
  ['GET /api/memories', () => [200, { memories: newest() }]],
  ['POST /api/writer', (ask) => {
    const at = diary.get(ask.focusMemoryId) ?? newest()[0];
    return [200, RULES.find(([said]) => said.test(ask.text))[1](at, ask.text, /[஀-௿]/.test(ask.text))];
  }],
  ['POST /api/writer/proposals/:id/confirm', (_, id) => {
    const p = proposals.get(id);
    proposals.delete(id);
    if (!p) return [410, {}];
    return diary.get(p.memoryId)?.version === p.version ? [200, carryOut(p)] : [409, {}];
  }],
  ['DELETE /api/writer/proposals/:id', (_, id) => { proposals.delete(id); return [204]; }],
  ['POST /api/transcribe', () => [200, { text: 'என் நினைவுகளைக் காட்டு', detectedLanguage: 'ta', engine: 'sarvam', words: [], silent: false, languageProb: 1 }]],
  ['POST /api/tts/speak', () => [200, { audio: tone() }]],
  ['GET /api/tts/health', () => [200, { engine: 'local', status: 'ready' }]],
  ['GET /api/health', () => [200, { engine: 'local', engines: ['whisper'], understanding: 'local' }]],
];

const routeOf = (line) => {
  for (const [pattern, run] of ROUTES) {
    const hit = new RegExp(`^${pattern.replace(':id', '([^/]+)')}$`).exec(line);
    if (hit) return (body) => run(body, hit[1]);
  }
  return null;
};

export async function answer(req, res, next) {
  if (!/^\/(api|stand-in)\//.test(req.url)) return next();
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString();
  const run = routeOf(`${req.method} ${req.url.split('?')[0]}`);
  const [status, body] = run ? run(text ? JSON.parse(text) : null) : [503, {}];
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(body ? `${JSON.stringify(body)}\n` : '');
}
