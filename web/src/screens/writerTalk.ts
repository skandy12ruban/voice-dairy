import { toast } from '../components/ui';
import { type Key, translate } from '../i18n';
import { DiaryApiError, type Proposal, type WriterReply, askWriter, confirmProposal, dropProposal, listMemories } from '../lib/diaryApi';
import { CANDIDATES } from '../lib/languages';
import { transcribeRecording } from '../lib/longAudio';
import { type Reminder, localNow, setReminder } from '../lib/reminders';
import { inCrisis } from '../lib/safety';
import { getState } from '../lib/store';
import { applyWriterReply, attachVoice, flushChanges, recheckServer } from '../lib/sync';
import { speak, stopSpeaking } from '../lib/tts';
import { plainAnswer, wordsOf } from './plainAnswer';
import type { Voice } from './useVoiceNote';

export type Said = { id: number; who: 'person'; text: string; voice?: Voice; answering: number | null };
export type Removal = { proposal: Proposal; asked: Said; state: 'asking' | 'unreached' | 'working' | 'unsure' | 'removed' | 'kept' };
export type Told = {
  id: number; who: 'writer'; text: string; note?: Key; memoryIds: string[]; support?: boolean;
  photosFor?: string; offersPhotos?: boolean; leftOut?: string[]; removal?: Removal; reminder?: Reminder & { answered?: 'yes' | 'no' };
};
const REASONS: Record<number, Key> = { 401: 'writer.noDiary', 409: 'writer.meanwhile', 413: 'writer.tooLong', 422: 'writer.refused', 429: 'writer.tooFast', 503: 'writer.resting' };
const reasonFor = (e: unknown): Key => (e instanceof DiaryApiError && REASONS[e.status]) || 'writer.unreached';

type Unsent = { said: Said; why: Key };
export type Talk = { lines: (Said | Told)[]; busy: boolean; unsent: Unsent | null; photosFor: string | null; yourTurn: boolean };

const HISTORY = 20;
const NOTHING: WriterReply = {
  reply: '', memoryIds: [], added: null, changed: [], removedMemoryIds: [], removedFileIds: [],
  proposal: null, openPhotosFor: null, reminder: null, needsSupport: false,
};

let lastId = 0;
let left: { talk: WriterTalk; hadMemories: boolean } | null = null;

const diaryHasMemories = () => getState().memories.length > 0;

export type WriterTalk = ReturnType<typeof newTalk>;

export function createWriterTalk(uiLang: string): WriterTalk {
  const wiped = left?.hadMemories && !diaryHasMemories();
  return left && !wiped ? left.talk : newTalk(uiLang);
}

function newTalk(uiLang: string) {
  const t = (key: Key) => translate(uiLang, key);
  const listeners = new Set<() => void>();
  let state: Talk = { lines: [], busy: false, unsent: null, photosFor: null, yourTurn: false };
  let open = true;
  let aloud = true;
  let focus: string | null = null;

  const put = (next: Partial<Talk>) => { state = { ...state, ...next }; listeners.forEach((l) => l()); };
  const person = (text: string, voice: Voice | undefined, answering: number | null) => {
    const said: Said = { id: ++lastId, who: 'person', text, voice, answering };
    put({ lines: [...state.lines, said], unsent: null, yourTurn: false });
    return said;
  };
  const tell = (told: Omit<Told, 'id' | 'who' | 'memoryIds'> & { memoryIds?: string[] }) =>
    put({ lines: [...state.lines, { memoryIds: [], ...told, id: ++lastId, who: 'writer' }] });
  const revise = (id: number, next: Partial<Told>) =>
    put({ lines: state.lines.map((l) => (l.id === id && l.who === 'writer' ? { ...l, ...next } : l)) });

  const say = (text: string) => {
    if (!open || !aloud) return;
    void speak(text);
    put({ yourTurn: true });
  };
  const answerTo = ({ removal, reminder }: Told) =>
    removal ? ({ removed: 'yes', kept: 'no' } as const)[removal.state as 'removed' | 'kept'] : reminder?.answered;

  const question = (): Told | undefined => {
    const last = state.lines.filter((l): l is Told => l.who === 'writer' && !!(l.removal || l.reminder)).at(-1);
    const waiting = last?.removal ? ['asking', 'unreached', 'unsure'].includes(last.removal.state) : !!last?.reminder && !last.reminder.answered;
    return waiting ? last : undefined;
  };

  const settle = (line: Told, next: Removal['state']) => {
    put({ busy: false });
    revise(line.id, { removal: { ...line.removal!, state: next } });
    if (open) return;
    if (next === 'unreached') toast(t('writer.notRemoved'));
    if (next === 'unsure') toast(t('writer.unsure'));
  };

  const keepUnsent = (said: Said, why: Key) => {
    put({ busy: false, unsent: { said, why } });
    if (!open) toast(t(why));
  };

  const historyBefore = (said: Said) =>
    state.lines.slice(0, state.lines.findIndex((l) => l.id === said.id)).filter((l) => l.text && !inCrisis(l.text))
      .slice(-HISTORY).map((l) => ({ who: l.who, said: l.text, answered: l.who === 'writer' ? answerTo(l) : undefined }));

  const voiceThatTold = (reply: WriterReply, said: Said) => {
    const memory = reply.changed.find((c) => c.memory.id === reply.added)?.memory;
    const written = new Set(wordsOf(memory?.originalTranscript ?? ''));
    const shared = (s: Said) => wordsOf(s.text).filter((w) => written.has(w)).length;
    return state.lines.filter((l): l is Said => l.who === 'person' && !!l.voice)
      .reduce((best, s) => (shared(s) > shared(best) ? s : best), said).voice;
  };

  async function take(reply: WriterReply, said: Said) {
    let note: Key | undefined;
    await applyWriterReply(reply).catch(() => { note = 'writer.notStored'; });
    const voice = reply.added ? voiceThatTold(reply, said) : undefined;
    if (voice) await attachVoice(reply.added!, voice).catch(() => { note ??= 'writer.voiceNotKept'; });

    const touched = [...new Set([reply.added, ...reply.changed.map((c) => c.memory.id), ...reply.memoryIds])].filter((id) => id !== null);
    const about = reply.proposal?.memoryId ?? reply.openPhotosFor ?? (touched.length === 1 ? touched[0] : null);
    if (about || touched.length) focus = about;
    if (focus && reply.removedMemoryIds.includes(focus)) focus = null;

    if (!open) {
      if (reply.proposal) dropProposal(reply.proposal.id).catch(() => {});
      if (!reply.proposal || reply.changed.length) toast(reply.reply);
    }
    put({ busy: false, photosFor: open ? reply.openPhotosFor : null });
    tell({
      text: reply.reply, note, support: reply.needsSupport, leftOut: reply.leftOut, photosFor: reply.openPhotosFor ?? undefined, offersPhotos: reply.offersPhotos, reminder: reply.reminder ?? undefined,
      memoryIds: touched.filter((id) => id !== reply.proposal?.memoryId),
      removal: reply.proposal ? { proposal: reply.proposal, asked: said, state: open ? 'asking' : 'kept' } : undefined,
    });
    say(reply.reply);
    if (reply.needsSupport) put({ yourTurn: false });
  }

  async function send(said: Said) {
    put({ busy: true });
    let reply: WriterReply;
    try {
      if (!(await flushChanges())) throw new Error('the server does not have the latest diary');
      reply = await askWriter({
        text: said.text, history: historyBefore(said), lang: getState().settings.speechLang, now: localNow(), focusMemoryId: focus,
      });
    } catch (e) {
      recheckServer();
      return keepUnsent(said, reasonFor(e));
    }
    await take(reply, said);
  }

  async function askAgain(line: Told, because: Key) {
    put({ busy: false });
    if (!open) {
      settle(line, 'kept');
      return toast(t(because));
    }
    revise(line.id, { removal: undefined });
    tell({ text: t(because) });
    await send(line.removal!.asked);
  }

  async function seeWhatIsThere(line: Told) {
    const { proposal, asked } = line.removal!;
    const diary = await listMemories().catch(() => null);
    if (!diary) return settle(line, 'unsure');
    const now = diary.memories.find((m) => m.memory.id === proposal.memoryId);
    if (now?.version === proposal.version) return askAgain(line, 'writer.expired');
    revise(line.id, { removal: undefined });
    await take({
      ...NOTHING, reply: t(now ? 'writer.asItIsNow' : 'writer.gone'),
      changed: now ? [now] : [], removedMemoryIds: now ? [] : [proposal.memoryId],
    }, asked);
  }

  async function confirm() {
    const line = question();
    if (!line?.removal) return;
    const { proposal, asked, state: was } = line.removal;
    stopSpeaking();
    put({ busy: true });
    revise(line.id, { removal: { ...line.removal, state: 'working' } });
    if (was !== 'unsure' && !(await flushChanges().catch(() => false))) return settle(line, 'unreached');
    let reply: WriterReply;
    try {
      reply = await confirmProposal(proposal.id);
    } catch (e) {
      const status = e instanceof DiaryApiError ? e.status : 0;
      if (status === 409) return askAgain(line, 'writer.changed');
      if (status === 410) return seeWhatIsThere(line);
      return settle(line, status >= 400 && status < 500 ? 'unreached' : 'unsure');
    }
    settle(line, 'removed');
    await take(reply, asked);
  }

  function keep(saySo = false) {
    const line = question();
    if (!line?.removal || line.removal.state === 'unsure') return;
    stopSpeaking();
    settle(line, 'kept');
    dropProposal(line.removal.proposal.id).catch(() => {});
    if (saySo) say(t('writer.kept'));
  }

  async function answerReminder(yes: boolean, goOn = true) {
    const line = question();
    if (!line?.reminder) return;
    stopSpeaking();
    const isSet = yes && (await setReminder(line.reminder, '').catch(() => false));
    if (yes) toast(t(isSet ? 'remind.isSet' : 'remind.blocked'));
    if (isSet || !yes) revise(line.id, { reminder: { ...line.reminder, answered: yes ? 'yes' : 'no' } });
    if (goOn) put({ yourTurn: open && aloud });
  }

  async function route(said: Said) {
    const line = question();
    const answer = line && said.answering === line.id ? plainAnswer(said.text) : null;
    if (inCrisis(said.text)) {
      keep();
      tell({ text: t('safety.spoken'), support: true });
      if (aloud) void speak(t('safety.spoken'));
      return;
    }
    if (answer && line?.reminder) return answerReminder(answer === 'yes');
    if (answer === 'no' && line?.removal?.state !== 'unsure') return keep(true);
    if (answer === 'yes' && said.voice) return confirm();
    if (answer === 'yes' && line?.removal) {
      revise(line.id, { removal: undefined });
      return tell({ text: t('writer.tapYes'), removal: line.removal });
    }
    keep();
    if (line?.reminder) void answerReminder(false, false);
    await send(said);
  }

  async function retry() {
    const { unsent } = state;
    if (!unsent || state.busy) return;
    const { said } = unsent;
    put({ unsent: null });
    if (said.text) return send(said);
    put({ busy: true });
    const heard = await transcribeRecording(said.voice!.blob, CANDIDATES, getState().settings.speechLang).catch(() => null);
    if (!heard || heard.silent || !heard.text.trim()) return keepUnsent(said, 'writer.unheard');
    const understood = { ...said, text: heard.text.trim() };
    put({ busy: false, lines: state.lines.map((l) => (l.id === said.id ? understood : l)) });
    await route(understood);
  }

  const talk = {
    get: () => state,
    subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
    question: () => question()?.id ?? null,
    hear: (text: string, voice: Voice | undefined, answering: number | null, typed = !voice) => {
      aloud = !typed;
      return route(person(text, voice, answering));
    },
    keepUnheard: (voice: Voice, answering: number | null) => {
      aloud = true;
      keepUnsent(person('', voice, answering), 'writer.unheard');
    },
    retry,
    confirm,
    keep,
    answerReminder,
    takeTurn: () => put({ yourTurn: false }),
    giveTurn: () => put({ yourTurn: aloud }),
    showPhotos: (photosFor: string | null) => put({ photosFor }),
    enter: () => {
      open = true;
      left = null;
      aloud = true;
      put({ yourTurn: !state.busy && !state.unsent });
    },
    leave: (comingBack = false) => {
      open = false;
      put({ yourTurn: false });
      stopSpeaking();
      keep();
      left = comingBack || state.busy || state.unsent ? { talk, hadMemories: diaryHasMemories() } : null;
    },
  };
  return talk;
}
