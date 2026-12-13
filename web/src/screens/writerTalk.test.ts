import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DiaryApiError, type Proposal, type WriterReply, askWriter, confirmProposal, dropProposal, listMemories } from '../lib/diaryApi';
import { transcribeRecording } from '../lib/longAudio';
import { setReminder } from '../lib/reminders';
import { applyWriterReply, attachVoice, flushChanges } from '../lib/sync';
import { speak } from '../lib/tts';
import type { Memory } from '../lib/types';
import { type Told, createWriterTalk } from './writerTalk';

vi.mock('../lib/sync', () => ({ flushChanges: vi.fn(), applyWriterReply: vi.fn(), attachVoice: vi.fn(), recheckServer: vi.fn() }));
vi.mock('../lib/tts', () => ({ speak: vi.fn(async () => {}), stopSpeaking: vi.fn() }));
vi.mock('../lib/reminders', () => ({ localNow: () => '2026-12-13T10:00 Sunday', setReminder: vi.fn() }));
vi.mock('../lib/longAudio', () => ({ transcribeRecording: vi.fn() }));
vi.mock('../lib/diaryApi', async (real) => ({
  ...(await real<typeof import('../lib/diaryApi')>()),
  askWriter: vi.fn(), confirmProposal: vi.fn(), dropProposal: vi.fn(), listMemories: vi.fn(),
}));

const reply = (over: Partial<WriterReply> = {}): WriterReply => ({
  reply: 'Here it is.', memoryIds: [], added: null, changed: [], removedMemoryIds: [], removedFileIds: [],
  proposal: null, openPhotosFor: null, reminder: null, needsSupport: false, ...over,
});
const proposal: Proposal = { id: 'p1', memoryId: 'm1', title: 'Temple', memoryDate: '2026-12-01', version: 3, kind: 'memory' };
const proposing = reply({ reply: 'Shall I remove it?', proposal });
const memory = (id: string, originalTranscript: string) => ({ id, originalTranscript }) as Memory;
const voice = (name: string) => ({ blob: new Blob([name]), durationSec: 2 });

const open = () => { const talk = createWriterTalk('en'); talk.enter(); return talk; };
const newest = (talk: ReturnType<typeof open>) => talk.get().lines.filter((l): l is Told => l.who === 'writer').at(-1)!;
async function openQuestion() {
  const talk = open();
  vi.mocked(askWriter).mockResolvedValueOnce(proposing);
  await talk.hear('remove the temple memory', undefined, null);
  return { talk, question: talk.question() };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(flushChanges).mockResolvedValue(true);
  vi.mocked(applyWriterReply).mockResolvedValue();
  vi.mocked(attachVoice).mockResolvedValue(memory('m9', ''));
  vi.mocked(dropProposal).mockResolvedValue(new Response());
  vi.mocked(speak).mockResolvedValue();
  vi.mocked(confirmProposal).mockResolvedValue(reply({ reply: 'It is removed.', removedMemoryIds: ['m1'] }));
});

describe('asking the Writer', () => {
  it('sends the latest diary before the question', async () => {
    vi.mocked(askWriter).mockResolvedValue(reply());
    await open().hear('temple', undefined, null);
    expect(vi.mocked(flushChanges).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(askWriter).mock.invocationCallOrder[0]);
  });

  it('speaks to someone who spoke and is silent to someone who typed', async () => {
    vi.mocked(askWriter).mockResolvedValue(reply());
    const talk = open();
    await talk.hear('temple', undefined, null);
    expect(speak).not.toHaveBeenCalled();
    await talk.hear('temple', voice('temple'), null);
    expect(speak).toHaveBeenCalledWith('Here it is.');
  });

  it('begins by listening', () => {
    expect(open().get().yourTurn).toBe(true);
  });

  it('hands the turn back after answering someone who spoke, and after they tap an answer', async () => {
    vi.mocked(askWriter).mockResolvedValue(proposing);
    const talk = open();
    const asking = talk.hear('remove the temple memory', voice('x'), null);
    expect(talk.get().yourTurn).toBe(false);
    await asking;
    expect(talk.get().yourTurn).toBe(true);
    talk.takeTurn();
    talk.keep(true);
    expect(speak).toHaveBeenLastCalledWith('Kept. Nothing was removed.');
    expect(talk.get().yourTurn).toBe(true);
  });

  it.each([
    ['they typed', undefined, reply(), false], ['they need support', voice('x'), reply({ needsSupport: true }), false], ['they closed', voice('x'), reply(), true],
  ])('does not listen by itself when %s', async (_, spoken, answer, closes) => {
    const talk = open();
    vi.mocked(askWriter).mockImplementation(async () => { if (closes) talk.leave(); return answer; });
    await talk.hear('temple', spoken, null);
    expect(talk.get().yourTurn).toBe(false);
  });

  it('sends nothing when the words sound like self-harm, and shows the helplines', async () => {
    const talk = open();
    await talk.hear('I want to die', voice('x'), null);
    expect(askWriter).not.toHaveBeenCalled();
    expect(flushChanges).not.toHaveBeenCalled();
    expect(newest(talk).support).toBe(true);
    vi.mocked(askWriter).mockResolvedValue(reply());
    await talk.hear('temple', undefined, null);
    expect(JSON.stringify(vi.mocked(askWriter).mock.calls)).not.toContain('want to die');
  });

  it.each([[0, 'writer.unreached'], [502, 'writer.unreached'], [503, 'writer.resting'], [429, 'writer.tooFast'], [413, 'writer.tooLong'], [401, 'writer.noDiary'], [409, 'writer.meanwhile'], [422, 'writer.refused']])(
    'keeps the words when the answer is %s, and sends them again on request', async (status, why) => {
      vi.mocked(askWriter).mockRejectedValueOnce(status ? new DiaryApiError(status, null) : new TypeError('offline')).mockResolvedValueOnce(reply());
      const talk = open();
      await talk.hear('the temple day', undefined, null);
      expect(talk.get().unsent).toMatchObject({ said: { text: 'the temple day' }, why });
      await talk.retry();
      expect(vi.mocked(askWriter).mock.calls[1][0].text).toBe('the temple day');
      expect(talk.get().unsent).toBeNull();
    });

  it('keeps a voice that could not be turned into words, and asks once it can', async () => {
    const talk = open();
    talk.keepUnheard(voice('temple'), null);
    vi.mocked(transcribeRecording).mockResolvedValue({ text: 'the temple day', silent: false } as never);
    vi.mocked(askWriter).mockResolvedValue(reply());
    await talk.retry();
    expect(vi.mocked(askWriter).mock.calls[0][0].text).toBe('the temple day');
  });

  it('still has the unsent words after closing and opening again', async () => {
    vi.mocked(askWriter).mockRejectedValue(new TypeError('offline'));
    const talk = open();
    await talk.hear('the temple day', undefined, null);
    talk.leave();
    expect(open().get().unsent?.said.text).toBe('the temple day');
  });

  it('has the answer waiting for someone who left while it was working', async () => {
    const talk = open();
    vi.mocked(askWriter).mockImplementationOnce(async () => { talk.leave(); return reply(); });
    await talk.hear('temple', voice('temple'), null);
    expect(speak).not.toHaveBeenCalled();
    expect(newest(open()).text).toBe('Here it is.');
  });

  it('starts afresh after an ordinary close', async () => {
    vi.mocked(askWriter).mockResolvedValue(reply());
    const talk = open();
    await talk.hear('temple', undefined, null);
    talk.leave();
    expect(open().get().lines).toEqual([]);
  });
});

describe('keeping the voice of a new memory', () => {
  const added = reply({ added: 'm9', changed: [{ memory: memory('m9', 'We went to Madurai by train'), version: 1 }] });

  it('attaches the voice that told it, not the later yes', async () => {
    const talk = open();
    const told = voice('told');
    vi.mocked(askWriter).mockResolvedValueOnce(reply({ reply: 'Shall I write it down?' })).mockResolvedValueOnce(added);
    await talk.hear('We went to Madurai by train', told, null);
    await talk.hear('yes', voice('yes'), null);
    expect(attachVoice).toHaveBeenCalledWith('m9', told);
  });

  it('attaches nothing to a typed memory', async () => {
    vi.mocked(askWriter).mockResolvedValue(added);
    await open().hear('We went to Madurai by train', undefined, null);
    expect(attachVoice).not.toHaveBeenCalled();
  });

  it('says so when the voice could not be kept', async () => {
    vi.mocked(askWriter).mockResolvedValue(added);
    vi.mocked(attachVoice).mockRejectedValue(new Error('full'));
    const talk = open();
    await talk.hear('We went to Madurai by train', voice('told'), null);
    expect(newest(talk).note).toBe('writer.voiceNotKept');
  });
});

describe('a proposed removal', () => {
  it('is carried out by a tapped yes', async () => {
    const { talk } = await openQuestion();
    await talk.confirm();
    expect(confirmProposal).toHaveBeenCalledWith('p1');
    expect(applyWriterReply).toHaveBeenCalledWith(expect.objectContaining({ removedMemoryIds: ['m1'] }));
  });

  it('is carried out by a clear spoken yes to that question', async () => {
    const { talk, question } = await openQuestion();
    await talk.hear('ஆமா', voice('yes'), question);
    expect(confirmProposal).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a typed yes', 'yes', undefined, true], ['an unclear reply', 'hmm maybe', voice('x'), true],
    ['a spoken no', 'no', voice('x'), true], ['a yes said before the question was there', 'yes', voice('x'), false],
  ])('is not carried out by %s', async (_, words, spoken, toThisQuestion) => {
    vi.mocked(askWriter).mockResolvedValue(reply());
    const { talk, question } = await openQuestion();
    vi.mocked(askWriter).mockResolvedValue(reply());
    await talk.hear(words, spoken, toThisQuestion ? question : null);
    expect(confirmProposal).not.toHaveBeenCalled();
  });

  it('tells the Writer afterwards that the answer was no', async () => {
    const { talk } = await openQuestion();
    talk.keep();
    vi.mocked(askWriter).mockResolvedValue(reply());
    await talk.hear('show me the roses', undefined, null);
    const asked = vi.mocked(askWriter).mock.calls.at(-1)![0];
    expect(asked.text).toBe('show me the roses');
    expect(asked.history.at(-1)).toEqual({ who: 'writer', said: 'Shall I remove it?', answered: 'no' });
  });

  it('is dropped by closing', async () => {
    const { talk } = await openQuestion();
    talk.leave();
    expect(confirmProposal).not.toHaveBeenCalled();
    expect(dropProposal).toHaveBeenCalledWith('p1');
  });

  it('is dropped when it arrives after closing', async () => {
    const talk = open();
    vi.mocked(askWriter).mockImplementationOnce(async () => { talk.leave(); return proposing; });
    await talk.hear('remove it', undefined, null);
    expect(dropProposal).toHaveBeenCalledWith('p1');
    expect(confirmProposal).not.toHaveBeenCalled();
  });

  it('never says removed before the server has answered', async () => {
    const { talk } = await openQuestion();
    let answer = (_: WriterReply) => {};
    vi.mocked(confirmProposal).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const done = talk.confirm();
    await vi.waitFor(() => expect(confirmProposal).toHaveBeenCalled());
    expect(newest(talk).removal?.state).toBe('working');
    answer(reply());
    await done;
    expect(talk.get().lines.some((l) => l.who === 'writer' && l.removal?.state === 'removed')).toBe(true);
  });

  it('is asked again when the memory changed', async () => {
    const { talk } = await openQuestion();
    vi.mocked(confirmProposal).mockRejectedValueOnce(new DiaryApiError(409, null));
    vi.mocked(askWriter).mockResolvedValueOnce(reply({ proposal: { ...proposal, id: 'p2', version: 4 } }));
    await talk.confirm();
    expect(applyWriterReply).not.toHaveBeenCalledWith(expect.objectContaining({ removedMemoryIds: ['m1'] }));
    expect(newest(talk).removal).toMatchObject({ proposal: { id: 'p2' }, state: 'asking' });
  });

  it('is asked again when it expired and the memory is as it was', async () => {
    const { talk } = await openQuestion();
    vi.mocked(confirmProposal).mockRejectedValueOnce(new DiaryApiError(410, null));
    vi.mocked(listMemories).mockResolvedValue({ memories: [{ memory: memory('m1', 'temple'), version: 3 }] });
    vi.mocked(askWriter).mockResolvedValueOnce(reply({ proposal: { ...proposal, id: 'p2' } }));
    await talk.confirm();
    expect(newest(talk).removal?.proposal.id).toBe('p2');
  });

  it('admits it does not know when the connection breaks, then finds out it was removed', async () => {
    const { talk } = await openQuestion();
    vi.mocked(confirmProposal).mockRejectedValueOnce(new TypeError('offline')).mockRejectedValueOnce(new DiaryApiError(410, null));
    vi.mocked(listMemories).mockResolvedValue({ memories: [] });
    await talk.confirm();
    expect(newest(talk).removal?.state).toBe('unsure');
    await talk.confirm();
    expect(applyWriterReply).toHaveBeenLastCalledWith(expect.objectContaining({ removedMemoryIds: ['m1'] }));
    expect(newest(talk).text).toBe('This memory is no longer in your diary.');
  });

  it('stays a question when the diary cannot be sent first', async () => {
    const { talk } = await openQuestion();
    vi.mocked(flushChanges).mockResolvedValueOnce(false);
    await talk.confirm();
    expect(confirmProposal).not.toHaveBeenCalled();
    expect(newest(talk).removal?.state).toBe('unreached');
  });
});

describe('a reminder', () => {
  it('counts as answered yes only once the phone has set it', async () => {
    const talk = open();
    vi.mocked(askWriter).mockResolvedValue(reply({ reminder: { what: 'Call Amma', when: '2026-12-14T18:00' } }));
    await talk.hear('remind me to call Amma', undefined, null);
    vi.mocked(setReminder).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await talk.answerReminder(true);
    expect(newest(talk).reminder?.answered).toBeUndefined();
    await talk.answerReminder(true);
    expect(newest(talk).reminder?.answered).toBe('yes');
  });
});
