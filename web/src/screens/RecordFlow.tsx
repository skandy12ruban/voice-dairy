import { useEffect, useRef, useState } from 'react';
import { AudioLines, Bell, Check, ChevronLeft, Cloud, Info, Keyboard, Loader2, Mic, MicOff, Pause, Pencil, Play, RotateCcw, SkipForward, Sparkles, Square, UserRound, VolumeX, WifiOff, X } from 'lucide-react';
import { type Key, useT } from '../i18n';
import { AudioPlayer } from '../components/AudioPlayer';
import { Button, Card, Chip, ConfirmSheet, EmotionChip, IconButton, Label, ProblemSheet, RecordButton, Sheet, VoiceBar, Waveform, fmtDuration, toast } from '../components/ui';
import { understand } from '../lib/analyze';
import { applyEdit, editOf, intentOf } from '../lib/intents';
import { useListen } from '../lib/useListen';
import { deleteAudio, getAudio, putAudio } from '../lib/audioDb';
import { commandsIn, spokenIn } from '../lib/languages';
import { type Reminder, setReminder } from '../lib/reminders';
import type { Live } from '../lib/liveSpeech';
import { inCrisis } from '../lib/safety';
import { SupportCard } from '../components/SupportCard';
import { DiaryInk, DiaryPage } from '../components/DiaryPage';
import { ReadAloud } from '../components/ReadAloud';
import { CATEGORIES, EMOTIONS, memoryDateFrom, summarize } from '../lib/memoryAI';
import { useRecorder } from '../lib/recorder';
import { navigate, useRoute } from '../lib/router';
import { discardDraft, getState, newId, saveMemory, setDraft, useAppState } from '../lib/store';
import { createStreamTranscriber } from '../lib/streamTranscribe';
import { TranscribeError, fixScript, transcribeBlob } from '../lib/transcribe';
import { speak, stopSpeaking } from '../lib/tts';
import type { AIResult, Engine, FollowUp, Memory } from '../lib/types';
import { UNSURE_P, checkVoice } from '../lib/voiceChecks';

type Step = 'record' | 'processing' | 'confirm' | 'reflect' | 'review';
type Problem = 'silence' | 'noisy' | 'network' | 'audio' | 'denied' | 'unsupported' | null;

/** The golden demo memory: a person, a feeling and a reminder, so every part of the app shows. */
const DEMO: Record<string, string> = {
  en: 'Today my grandson Arjun came home and we made dosa together. I felt so happy. I must call Amma tomorrow evening about the wedding.',
  ta: 'இன்னைக்கு என் பேரன் அர்ஜுன் வீட்டுக்கு வந்தான், நாங்க சேர்ந்து தோசை சுட்டோம். ரொம்ப சந்தோஷமா இருந்துச்சு. நாளைக்கு சாயங்காலம் கல்யாணம் பத்தி அம்மாவுக்கு போன் பண்ணணும்.',
  hi: 'आज मेरा पोता अर्जुन घर आया और हमने साथ में डोसा बनाया। बहुत खुशी हुई। कल शाम शादी के बारे में अम्मा को फ़ोन करना है।',
};

export function RecordFlow() {
  const { t, lang: uiLang, locale } = useT();
  const { settings } = useAppState();
  const { query } = useRoute();
  const rec = useRecorder();
  const today = new Date().toLocaleDateString(locale, { dateStyle: 'full' });

  const [step, setStep] = useState<Step>('record');
  const [stage, setStage] = useState(0);
  const [problem, setProblem] = useState<Problem>(null);
  const [audio, setAudio] = useState<{ id: string; blob: Blob; durationSec: number } | null>(null);
  const [stats, setStats] = useState({ peak: 1, avgRms: 0 });
  const [live, setLive] = useState({ f: '', i: '' }); // recognizer's settled words, and the ones it may still change
  const [liveFinal, setLiveFinal] = useState('');
  const [partial, setPartial] = useState('');
  const liveBox = useRef<HTMLDivElement>(null);
  const sideBox = useRef<HTMLDivElement>(null); // transcript of the clips finished so far, shown while the last one is pending
  const tx = useRef<ReturnType<typeof createStreamTranscriber> | null>(null);
  const [text, setText] = useState('');
  const [words, setWords] = useState<{ w: string; p: number }[]>([]);
  const [engine, setEngine] = useState<Engine>('typed');
  const [detected, setDetected] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [fixIdx, setFixIdx] = useState<number | null>(null);
  const [fixValue, setFixValue] = useState('');
  const [ai, setAi] = useState<AIResult | null>(null);
  const [showAllEmotions, setShowAllEmotions] = useState(false);
  const [questions, setQuestions] = useState<string[]>([]);
  const [answers, setAnswers] = useState<FollowUp[]>([]);
  const [fuIdx, setFuIdx] = useState(0);
  const chatRef = useRef<HTMLDivElement>(null);
  const [fuText, setFuText] = useState('');
  const [fuAudioId, setFuAudioId] = useState<string | undefined>();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [fullText, setFullText] = useState(false);
  const [clipped, setClipped] = useState(false);
  const textBox = useRef<HTMLParagraphElement>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const liveRef = useRef<Live | null>(null);
  // What the phone/browser recognizer heard for the latest recording; used when the speech server can't be reached.
  const heardRef = useRef<Promise<string>>(Promise.resolve(''));
  const draftSaved = useRef<Promise<void>>(Promise.resolve());
  const locRef = useRef<Memory['location']>(undefined);
  const started = useRef(false);
  const voice = useListen();
  const [voiceMsg, setVoiceMsg] = useState<string | null>(null);
  const lastAnswered = useRef(false);
  const firstAi = useRef<AIResult | null>(null);
  const turnId = useRef(0);
  const misses = useRef(0);
  const entered = useRef('');
  const beforeEdit = useRef<string | null>(null);
  // Tasks with a time found in the memory; each is asked about before the follow-up questions.
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [remIdx, setRemIdx] = useState(0);
  const reminder = reminders[remIdx] as Reminder | undefined;
  const remWhen = (r: Reminder) => new Date(r.when).toLocaleString(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const onStopRef = useRef<() => void>(() => {});
  onStopRef.current = onStop;

  // Entry: auto-start, typed entry, or resume an unfinished draft.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const draft = getState().draft;
    if (query.get('resume') && draft) {
      getAudio(draft.audioId).then((blob) => {
        if (!blob) return discardDraft();
        setAudio({ id: draft.audioId, blob, durationSec: draft.durationSec });
        runTranscribe(blob, { peak: 1, avgRms: 0 });
      });
    } else if (query.get('demo')) {
      setText(DEMO[getState().settings.speechLang] ?? DEMO.en); setEngine('typed'); setEditing(false); setStep('confirm');
    } else if (query.get('auto')) {
      onStart();
    }
    return () => { liveRef.current?.stop(); stopSpeaking(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (rec.error) setProblem(rec.error === 'unsupported' ? 'unsupported' : 'denied');
  }, [rec.error]);

  const recording = rec.state === 'recording' || rec.state === 'paused';

  async function onStart() {
    setLive({ f: '', i: '' }); setPartial('');
    const stream = createStreamTranscriber(spokenIn(getState().settings.speechLang), setPartial, getState().settings.speechLang);
    tx.current = stream;
    // Hands-free (the default) stops ~4 s after the person finishes; with it off, a pause to think never ends the memory,
    // so only a full minute of silence stops it. maxMs only guards a mic left on.
    // Every ~5 s of speech is transcribed in the background, so only the last clip is left to wait for after "stop".
    // 5 s measured as accurate as 10 s (0.97 vs script); 4 s dropped to 0.87 and 3 s to 0.52, so don't go lower.
    // No browser live text: Chrome's recognizer streams the voice to Google, and the memory stays on our own server.
    // The text shown while talking is Whisper's, clip by clip.
    const quiet = getState().settings.handsFree ? { silenceMs: 4_000, noSpeechMs: 12_000 } : { silenceMs: 60_000, noSpeechMs: 60_000 };
    if (await rec.start({ ...quiet, maxMs: 600_000, onAuto: () => onStopRef.current() }, { ms: 5_000, onSegment: stream.add })) {
      // Asked only once the mic is granted: one prompt at a time, and on Android two overlapping prompts crash
      // Capacitor (its web view keeps a single pending permission callback). Fetched while the person talks;
      // denied or slow just means no pin.
      navigator.geolocation?.getCurrentPosition((p) => { locRef.current = { lat: p.coords.latitude, lon: p.coords.longitude }; },
        () => {}, { timeout: 20000, maximumAge: 300000 });
    }
  }

  async function onStop() {
    const res = await rec.stop();
    // Not awaited: the recognizer's last words arrive while the recording is being transcribed.
    heardRef.current = liveRef.current?.stop() ?? Promise.resolve('');
    liveRef.current = null;
    heardRef.current.then(setLiveFinal);
    if (!res) return;
    const id = newId();
    setStep('processing'); setStage(0);
    draftSaved.current = putAudio(id, res.blob)
      .then(() => setDraft({ audioId: id, durationSec: res.durationSec, createdAt: new Date().toISOString() }))
      .catch(() => { /* storage full: still transcribe */ });
    setAudio({ id, blob: res.blob, durationSec: res.durationSec });
    const s = { peak: res.peak, avgRms: res.avgRms };
    setStats(s);
    runTranscribe(res.blob, s);
  }

  async function runTranscribe(blob: Blob, s: { peak: number; avgRms: number }) {
    setStep('processing'); setStage(1); setProblem(null);
    try {
      // A fresh recording was transcribed clip by clip while talking; a resumed draft has no clips, so do it whole.
      const fresh = !!tx.current;
      const raw = tx.current ? await tx.current.finish() : await transcribeBlob(blob, spokenIn(getState().settings.speechLang), getState().settings.speechLang);
      // One Gemini call for the whole memory: combined with what the browser's recognizer heard, or English words fixed.
      const r = await fixScript(raw, fresh ? await heardRef.current.catch(() => '') : '');
      setStage(2);
      setText(r.text); setWords(r.words); setDetected(r.detectedLanguage);
      setEngine(r.engine);
      const p = checkVoice(r, s.peak, s.avgRms);
      // Nothing said: don't keep it as an "unfinished memory" to resume (awaited, so a late draft save can't bring it back).
      if (p === 'silence') draftSaved.current.then(discardDraft);
      if (p) setProblem(p);
      else { setEditing(false); setStep('confirm'); }
    } catch (e) {
      const audioProblem = e instanceof TranscribeError && (e.kind === 'audio' || e.kind === 'tooLong');
      // Offline: use what the device's recognizer heard rather than ask the person to type it all again.
      const heard = audioProblem ? '' : await heardRef.current;
      if (heard) {
        setText(heard); setWords([]); setEngine('browser'); setProblem(null); setEditing(false); setStep('confirm');
        return;
      }
      setProblem(audioProblem ? 'audio' : 'network');
    }
  }

  const typeLive = () => startTyped(liveFinal, liveFinal ? 'browser' : 'typed');
  const applyWords = (w: { w: string; p: number }[]) => { setWords(w); setText(w.map((x) => x.w).join(' ')); setFixIdx(null); };

  function startTyped(initial: string, eng: Engine) {
    rec.cancel(); liveRef.current?.stop(); liveRef.current = null; // a mic prompt still open must not start recording behind the typing
    setProblem(null); setText(initial); setWords([]); setEngine(eng); setEditing(true); setStep('confirm');
  }

  async function recordAgain() {
    setProblem(null);
    if (audio) { await deleteAudio(audio.id).catch(() => {}); setDraft(null); }
    setAudio(null); setText(''); setWords([]); setStep('record');
    onStart();
  }

  function cancelRecording() {
    rec.cancel(); liveRef.current?.stop(); liveRef.current = null;
    navigate('/home');
  }

  // Started as soon as the text is on the confirm screen, so it's ready (or nearly) by the time they say yes.
  const early = useRef<{ key: string; p: ReturnType<typeof understand> } | null>(null);
  const understandFor = (s: string) => {
    const key = `${uiLang}|${getState().settings.speechLang}|${s.trim()}`;
    if (early.current?.key !== key) early.current = { key, p: understand(s, uiLang, getState().settings.speechLang) };
    return early.current.p;
  };
  useEffect(() => {
    if (step === 'confirm' && !editing && text.trim()) understandFor(text);
  }, [step, editing]); // eslint-disable-line react-hooks/exhaustive-deps

  async function toReflect() {
    setStep('processing'); setStage(2);
    const { ai: result, questions: qs, reminders: rs } = await understandFor(text);
    firstAi.current = result;
    setReminders(rs); setRemIdx(0);
    setAi(result); setQuestions(qs); setAnswers([]); setFuIdx(0); setFuText(''); setFuAudioId(undefined);
    lastAnswered.current = false;
    setStep('reflect');
  }

  function nextQuestion(skip: boolean, spoken?: { text: string; audioId?: string }) {
    const q = questions[fuIdx];
    const ans = spoken ? spoken.text : fuText.trim();
    const audioId = spoken ? spoken.audioId : fuAudioId;
    const answered = !skip && !!ans;
    const all = answered ? [...answers, { question: q, answer: ans, audioId }] : answers;
    if (answered) setAnswers(all);
    else if (audioId) deleteAudio(audioId).catch(() => {});
    setFuText(''); setFuAudioId(undefined);
    lastAnswered.current = answered;
    setFuIdx(fuIdx + 1);
    if (fuIdx + 1 >= questions.length && all.length) reunderstand(all);
  }

  /** The answers can change what the memory was about, so read the mood again with them; fields the person edited stay. */
  async function reunderstand(all: FollowUp[]) {
    const first = firstAi.current;
    const { ai: next } = await understand([text, ...all.map((a) => a.answer)].join('\n'), uiLang, getState().settings.speechLang);
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    setAi((cur) => cur && first && {
      ...cur,
      emotions: same(cur.emotions, first.emotions) ? next.emotions : cur.emotions,
      category: cur.category === first.category ? next.category : cur.category,
      people: same(cur.people, first.people) ? next.people : cur.people,
      tags: next.tags?.length ? next.tags : cur.tags, // not editable: the answers' topics are searchable too
    });
  }

  // ---------- hands-free conversation ----------
  async function askConfirm() {
    setVoiceMsg(null);
    const heard = await voice.listen(commandsIn(settings.speechLang), undefined, { silenceMs: 1800, noSpeechMs: 7000, maxMs: 20000 }).catch(() => null);
    if (heard === undefined) return; // cancelled
    const edit = editOf(heard?.text);
    if (edit === 'undo' && beforeEdit.current !== null) {
      setText(beforeEdit.current); setWords([]); beforeEdit.current = null;
      return reply(t('voice.undone'), askConfirm);
    }
    if (edit && edit !== 'undo') {
      const next = applyEdit(edit, text);
      if (next === null) return reply(t('voice.notFound', { what: edit.find }), askConfirm);
      beforeEdit.current = text; setText(next); setWords([]);
      return reply(t('voice.edited'), askConfirm);
    }
    // "yes, but edit" means edit; "no" opens the text for changes and never throws the recording away.
    const intent = intentOf(heard?.text, ['edit', 'again', 'no', 'yes']);
    if (intent === 'yes') toReflect();
    else if (intent === 'again') recordAgain();
    else if (intent === 'no') reply(t('voice.whatToChange'), askConfirm);
    else if (intent === 'edit') setEditing(true);
    else missed(askConfirm);
  }

  /** Hands-free: say the prompt, then listen. Any newer turn, or leaving the step, makes an older one stop before it listens. */
  function voiceTurn(prompt: string, then: () => void) {
    const id = ++turnId.current;
    speak(prompt).then(() => { if (id === turnId.current && getState().settings.handsFree) then(); });
  }

  function reply(message: string, then: () => void) {
    setVoiceMsg(message);
    if (getState().settings.handsFree) voiceTurn(message, then);
  }

  function missed(again: () => void) {
    if (getState().settings.handsFree && misses.current < 2) { misses.current++; reply(t('voice.again'), again); }
    else setVoiceMsg(t('voice.didntCatch'));
  }

  /** Speak into the typed memory: the app's own speech model, added to the end of the text. */
  async function dictate() {
    setVoiceMsg(null);
    let heard;
    try {
      heard = await voice.listen(spokenIn(settings.speechLang), settings.speechLang, { silenceMs: 2500, noSpeechMs: 8000, maxMs: 120000 });
    } catch (e) {
      setVoiceMsg(t(e instanceof TranscribeError ? 'type.voiceOffline' : 'type.voiceNoMic'));
      return;
    }
    if (heard === undefined) return; // cancelled
    if (!heard) { setVoiceMsg(t('type.voiceNothing')); return; }
    const said = (await fixScript({ ...heard, words: [], detectedLanguage: settings.speechLang })).text;
    setText((x) => (x.trim() ? `${x.trimEnd()} ${said}` : said));
    setWords([]);
  }

  async function askFollowUp() {
    setVoiceMsg(null);
    const heard = await voice.listen(spokenIn(settings.speechLang), settings.speechLang, { silenceMs: 2200, noSpeechMs: 8000, maxMs: 60000 }).catch(() => null);
    if (heard === undefined) return;
    if (!heard || (heard.text.split(/\s+/).length <= 3 && intentOf(heard.text, ['skip', 'no']))) { nextQuestion(true); return; }
    const id = newId();
    await putAudio(id, heard.blob).catch(() => {});
    const said = (await fixScript({ ...heard, words: [], detectedLanguage: settings.speechLang })).text; // English words in English letters
    nextQuestion(false, { text: said, audioId: id });
  }

  async function answerReminder(yes: boolean) {
    if (!reminder) return;
    if (yes) toast(t((await setReminder(reminder, ai?.title ?? '').catch(() => false)) ? 'remind.isSet' : 'remind.blocked'));
    setRemIdx((i) => i + 1);
  }

  async function askReminder() {
    setVoiceMsg(null);
    const heard = await voice.listen(commandsIn(settings.speechLang), undefined).catch(() => null);
    if (heard === undefined) return;
    const intent = intentOf(heard?.text, ['no', 'skip', 'yes']);
    if (intent) answerReminder(intent === 'yes');
    else missed(askReminder);
  }

  async function askSave() {
    setVoiceMsg(null);
    const heard = await voice.listen(commandsIn(settings.speechLang), undefined).catch(() => null);
    if (heard === undefined) return;
    const intent = intentOf(heard?.text, ['edit', 'no', 'yes', 'dontSave']);
    if (intent === 'yes') save();
    else if (intent === 'edit') { setEditing(true); setStep('confirm'); }
    else if (intent === 'no' || intent === 'dontSave') setVoiceMsg(t('review.notSaved'));
    else missed(askSave);
  }

  // Hands-free: each step says its question and listens for the answer, so the whole memory can be made without touching
  // the screen. Typing (editing) stays quiet.
  useEffect(() => {
    if (!settings.handsFree || editing) { entered.current = ''; return; }
    const key = step === 'confirm' && text.trim() ? 'confirm'
      : step === 'reflect' && ai && reminder ? `rem${remIdx}`
      : step === 'reflect' && ai && fuIdx < questions.length ? `q${fuIdx}`
      : step === 'reflect' && ai ? 'done'
      : step === 'review' && ai ? 'review' : '';
    if (!key || entered.current === key) return;
    entered.current = key;
    misses.current = 0;
    const readBack = text.split(/\s+/).length <= 30 ? ` ${text}` : ''; // a short memory is read back; a long one is on screen
    if (key === 'confirm') voiceTurn(`${t('confirm.title')}${readBack} ${t('voice.confirmAsk')}`, askConfirm);
    else if (reminder && key.startsWith('rem')) voiceTurn(t('remind.ask', { what: reminder.what, when: remWhen(reminder) }), askReminder);
    else if (key.startsWith('q')) voiceTurn(questions[fuIdx], askFollowUp);
    else if (key === 'done') voiceTurn(t('reflect.done'), () => setStep('review'));
    else voiceTurn(`${t('review.ready')} ${t('review.askSave')}`, askSave);
  }, [step, editing, fuIdx, remIdx, reminders.length, questions.length, !!ai, !!text.trim(), settings.handsFree]); // eslint-disable-line react-hooks/exhaustive-deps

  // Step 3 is a chat: after each answer, bring the newest question up above the pinned answer box.
  useEffect(() => {
    const el = chatRef.current;
    if (step === 'reflect' && el && (fuIdx > 0 || answers.length)) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [step, fuIdx, answers.length]);

  // Leaving a step stops speech, the mic, and any hands-free turn still waiting to listen.
  useEffect(() => () => { turnId.current++; voice.cancel(); stopSpeaking(); }, [step, editing, fuIdx, remIdx, reminders.length]); // eslint-disable-line react-hooks/exhaustive-deps

  function save() {
    if (!ai) return;
    const now = new Date();
    const id = newId();
    saveMemory({
      id, createdAt: now.toISOString(), memoryDate: memoryDateFrom(text, now).toISOString(),
      language: detected ?? settings.speechLang, originalTranscript: text.trim(), transcriptStatus: 'confirmed',
      engine, followUps: answers, ai: { ...ai, summary: summarize(text) },
      audioId: audio?.id, durationSec: audio?.durationSec, location: locRef.current, favourite: false,
    });
    setDraft(null);
    toast(t('review.saved'));
    navigate(`/memories?new=${id}`);
  }

  async function discard() {
    await discardDraft();
    await Promise.all(answers.map((a) => a.audioId && deleteAudio(a.audioId).catch(() => {})));
    navigate('/home');
  }

  // ---------- views ----------
  const header = (n: number, back: () => void, extra?: React.ReactNode) => (
    <div className="flex shrink-0 items-center justify-between gap-3">
      <IconButton label={t('c.back')} onClick={back}><ChevronLeft aria-hidden /></IconButton>
      <span className="text-[0.9375rem] font-semibold text-muted">{t('rec.step', { n })}</span>
      {extra ?? <span className="w-12" />}
    </div>
  );

  // The screen stays put: header and actions are fixed rows, only this middle part scrolls (bleeds to the edges for the scrollbar).
  const scrollArea = 'flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto -mx-5 px-5 pt-1 pb-3 sm:-mx-8 sm:px-8';
  const actions = 'flex shrink-0 flex-col gap-3 -mx-5 border-t border-line px-5 pt-3 sm:-mx-8 sm:px-8';

  // Which speech model wrote this text: the server's (online) or the phone's own (offline). Typed text has neither.
  const modeChip = engine === 'device' ? <Chip tone="sand"><WifiOff size={14} aria-hidden />{t('rec.mode.offline')}</Chip>
    : engine === 'typed' || engine === 'browser' ? undefined
    : <Chip tone="sage"><Cloud size={14} aria-hidden />{t('rec.mode.online')}</Chip>;

  const engineLine = (
    <p className="m-0 flex items-center gap-2 text-sm text-muted">
      <Info size={16} aria-hidden />{t(`rec.engine.${engine}` as Key)}
    </p>
  );

  const unsure = words.filter((w) => w.p < UNSURE_P).length;

  // The record step's lavender wash starts at the very top, so the status bar strip takes its colour.
  useEffect(() => {
    if (step !== 'record') return;
    const root = document.documentElement.style;
    root.setProperty('--status-bg', 'var(--color-lav-soft)');
    return () => { root.removeProperty('--status-bg'); };
  }, [step]);

  useEffect(() => {
    const el = textBox.current;
    if (el && !fullText) setClipped(el.scrollHeight > el.clientHeight + 1);
  }, [text, words, step, editing, fullText]);

  const sideDiary = settings.diaryStyle && step === 'record';
  // Keep the newest words in view as they arrive (the live text sits in a fixed-height, scrolling area).
  useEffect(() => {
    for (const el of [liveBox.current, sideBox.current]) el?.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [live, partial]);
  const diaryPage = (
    <DiaryPage date={today} className="lg:flex-1">
      {/* Chrome's words once it has any (settled or not); the server's 5 s text only until then: never both at once */}
      <DiaryInk final={live.f || live.i ? live.f : partial} interim={live.i} writing={rec.state === 'recording'} />
    </DiaryPage>
  );

  return (
    <div key={step} className={`fade-in mx-auto flex h-(--app-h) w-full max-w-[640px] flex-col gap-4 overflow-hidden px-5 pt-8 pb-4 sm:px-8 ${sideDiary ? 'lg:max-w-[1180px] lg:flex-row lg:gap-10' : ''}`}>
      {step === 'record' && (
        <div className="flex min-h-0 flex-1 flex-col items-center gap-5 text-center lg:min-w-0">
          {/* full-bleed wash so the tint has no hard box edges */}
          <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 -z-10 h-[60dvh]"
            style={{ background: 'linear-gradient(180deg, var(--color-lav-soft) 0%, transparent 100%)' }} />
          <div className="flex w-full items-center justify-between">
            <Button size="sm" onClick={() => (recording && rec.elapsed > 5 ? setConfirmCancel(true) : cancelRecording())}><X size={20} aria-hidden />{t('c.cancel')}</Button>
            {recording && (
              <span className={`flex h-9 items-center gap-2 rounded-full px-3.5 text-[0.9375rem] font-bold ${rec.state === 'paused' ? 'bg-sand text-sand-ink' : 'bg-rec-soft text-rec'}`}>
                <span className={`size-2.5 rounded-full ${rec.state === 'paused' ? 'bg-sand-ink' : 'bg-rec'}`} />
                {rec.state === 'paused' ? t('rec.paused') : t('rec.recording')}
              </span>
            )}
          </div>
          <div className="mt-2 flex flex-col gap-2">
            <h1 className="m-0 text-2xl font-bold">{t('rec.tellMe')}</h1>
            <p className="m-0 text-lg text-muted">{t('rec.whatHappened')}</p>
          </div>
          <div className="my-3">
            <RecordButton size={148} active={rec.state === 'recording'} label={recording ? t('rec.stop') : t('rec.tapToStart')}
              onClick={recording ? onStop : onStart} />
          </div>
          {recording ? (
            <>
              <span className="text-[2.75rem] font-bold tabular-nums" aria-live="off">{fmtDuration(rec.elapsed)}</span>
              <Waveform meter={rec.meter} />
              <div ref={liveBox} className="min-h-0 w-full flex-1 overflow-y-auto">
                {settings.diaryStyle
                  // Shown from the first second, and fed by the server's 5 s transcript when the browser recognizer is silent
                  // (no Web Speech API, or it doesn't support the language).
                  ? <div className="lg:hidden">{diaryPage}</div>
                  : (live.f || live.i) && (
                    <div className="rounded-[18px] border border-line bg-surface px-4 py-3 text-left text-[1.0625rem] text-muted">
                      <Label>{t('rec.liveText')}</Label>{`${live.f} ${live.i}`.trim()}
                    </div>
                  )}
              </div>
              <div className="grid w-full grid-cols-2 gap-3.5">
                {rec.state === 'paused'
                  ? <Button size="lg" onClick={rec.resume}><Play aria-hidden />{t('rec.resume')}</Button>
                  : <Button size="lg" onClick={rec.pause}><Pause aria-hidden />{t('rec.pause')}</Button>}
                <Button size="lg" variant="dark" onClick={onStop}><Square aria-hidden />{t('rec.stop')}</Button>
              </div>
              <span className="text-[0.9375rem] text-muted">{settings.handsFree ? t('rec.autoStop') : t('rec.yourSpace')}</span>
            </>
          ) : (
            <>
              <span className="text-lg font-semibold text-primary" aria-live="polite">{rec.state === 'requesting' ? t('rec.requesting') : t('rec.tapToStart')}</span>
              <button onClick={() => startTyped('', 'typed')} className="flex min-h-11 items-center gap-2 text-base font-semibold text-primary underline cursor-pointer">
                <Keyboard size={18} aria-hidden />{t('home.typeInstead')}
              </button>
            </>
          )}
        </div>
      )}
      {/* Desktop: the page sits beside the controls, open and waiting before the first word. Phones keep it inline above. */}
      {sideDiary && <div ref={sideBox} className="hidden min-h-0 lg:flex lg:flex-[1.2] lg:flex-col lg:overflow-y-auto">{diaryPage}</div>}

      {step === 'processing' && (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-6 overflow-y-auto" aria-live="polite">
          <span className="relative inline-flex size-24" aria-hidden>
            <span className="pulse-ring absolute inset-0 rounded-full bg-primary/30" />
            <span className="breathe relative inline-flex size-full items-center justify-center rounded-full bg-primary text-on-primary shadow-[0_0_0_10px_var(--color-lav-soft)]"><Sparkles size={40} /></span>
          </span>
          <ol className="m-0 flex list-none flex-col gap-3 p-0">
            {(['rec.saving', 'rec.transcribing', 'rec.understanding'] as Key[]).map((k, i) => (
              <li key={k} className={`flex items-center gap-3 text-lg transition-colors duration-300 ${i <= stage ? 'font-semibold text-ink' : 'text-muted'}`}>
                {i < stage ? <Check size={22} className="pop text-sage-ink" aria-hidden />
                  : i === stage ? <Loader2 size={22} className="animate-spin text-primary" aria-hidden /> : <span className="size-[22px]" />}{t(k)}
              </li>
            ))}
          </ol>
          {partial && (settings.diaryStyle
            ? <DiaryPage date={today}><DiaryInk final={partial} /></DiaryPage>
            : <p className="m-0 w-full rounded-[18px] border border-line bg-surface px-4 py-3 text-left text-[1.0625rem] text-muted">{partial}</p>)}
        </div>
      )}

      {step === 'confirm' && (
        <>
          {header(2, () => (audio ? recordAgain() : navigate('/home')), modeChip)}
          <div className={scrollArea}>
          <div className="flex flex-col gap-1.5">
            <h1 className="m-0 text-[1.75rem] leading-tight font-bold">{editing && !audio ? t('confirm.typeTitle') : t('confirm.title')}</h1>
            {!editing && unsure > 0 && <p className="m-0 text-[1.0625rem] text-muted">{t('confirm.hint')}</p>}
          </div>
          <Card className="flex flex-col gap-4 p-5">
            {editing ? (
              <>
                <textarea value={text} onChange={(e) => { setText(e.target.value); setWords([]); }} rows={6} autoFocus
                  placeholder={t('confirm.typePlaceholder')} aria-label={t('confirm.typeTitle')}
                  className="w-full resize-y rounded-2xl border-[1.5px] border-line-strong bg-surface p-4 text-xl leading-relaxed text-ink outline-none focus:border-primary" />
                <VoiceBar phase={voice.phase} meter={voice.meter} hint={t('type.voiceHint')} message={voiceMsg} onMic={dictate} onDone={voice.finish} micLabel={t('type.voiceMic')} />
                <p className="m-0 text-sm text-muted">{t('confirm.wisprTip')}</p>
              </>
            ) : (
              <>
                <p ref={textBox} className={`m-0 text-[1.375rem] leading-relaxed font-medium ${fullText ? '' : 'line-clamp-6'}`}>
                  {words.length ? words.map((w, i) => w.p < UNSURE_P ? (
                    <button key={i} onClick={() => { setFixIdx(i); setFixValue(w.w); }}
                      className="mx-0.5 rounded-md bg-mark px-1 font-semibold text-mark-ink underline decoration-wavy decoration-[#C99400] underline-offset-[5px] cursor-pointer">{w.w}</button>
                  ) : <span key={i}>{w.w} </span>) : text}
                </p>
                {(clipped || fullText) && (
                  <button onClick={() => setFullText((f) => !f)} aria-expanded={fullText}
                    className="flex min-h-11 items-center self-start text-base font-semibold text-primary underline cursor-pointer">
                    {t(fullText ? 'c.showLess' : 'c.showMore')}
                  </button>
                )}
              </>
            )}
            {audio && <div className="border-t border-line pt-3.5"><AudioPlayer blob={audio.blob} compact /></div>}
          </Card>
          {!editing && unsure > 0 && (
            <div className="flex items-start gap-3 rounded-2xl bg-warn px-4 py-3.5 text-warn-ink">
              <Info className="mt-0.5 shrink-0" aria-hidden /><span>{t('confirm.unsure', { n: unsure })}</span>
            </div>
          )}
          {engineLine}
          </div>
          <div className={actions}>
            {!editing && <VoiceBar phase={voice.phase} meter={voice.meter} hint={t('confirm.voiceShort')} message={voiceMsg} onMic={askConfirm} onDone={voice.finish} />}
            <Button variant="primary" size="lg" disabled={!text.trim()} onClick={toReflect}><Check aria-hidden />{t('confirm.yes')}</Button>
            <div className="grid grid-cols-2 gap-3">
              <Button onClick={() => setEditing((e) => !e)}><Pencil size={20} aria-hidden />{editing ? t('c.done') : t('confirm.editText')}</Button>
              <Button onClick={recordAgain}><RotateCcw size={20} aria-hidden />{t('confirm.recordAgain')}</Button>
            </div>
          </div>
        </>
      )}

      {step === 'reflect' && ai && (
        <>
          {header(3, () => setStep('confirm'), <Chip tone="sand"><Sparkles size={14} aria-hidden />{ai.mode === 'gemini' ? t('reflect.gemini') : t('reflect.onDevice')}</Chip>)}
          <div ref={chatRef} className={scrollArea}>
          {inCrisis(text) && <SupportCard />}
          <Card className="ai-glow rise flex flex-col gap-3 p-5">
            <Label>{t('reflect.understood')}</Label>
            <input value={ai.title} onChange={(e) => setAi({ ...ai, title: e.target.value })} aria-label={t('reflect.titleLabel')}
              className="rise rounded-xl border-[1.5px] border-transparent bg-transparent px-1 text-[1.375rem] font-bold text-ink outline-none hover:border-line focus:border-primary [--d:120ms]" />
            {summarize(text) && <p className="rise m-0 text-base text-body [--d:200ms]">{summarize(text)}</p>}
            <div className="rise-kids flex flex-wrap gap-2 [--d:280ms]">
              {(showAllEmotions ? EMOTIONS : ai.emotions).map((e) => (
                <button key={e} aria-pressed={ai.emotions.includes(e)} onClick={() => setAi({ ...ai, emotions: ai.emotions.includes(e) ? ai.emotions.filter((x) => x !== e) : [...ai.emotions, e] })}
                  className={`cursor-pointer rounded-full ${ai.emotions.includes(e) ? '' : 'opacity-50'}`}><EmotionChip emotion={e} /></button>
              ))}
              <button onClick={() => setShowAllEmotions((s) => !s)} className="h-9 rounded-full border-[1.5px] border-dashed border-line-strong px-3.5 text-[0.9375rem] font-medium text-muted cursor-pointer">
                {showAllEmotions ? t('c.done') : ai.emotions.length ? `${t('c.edit')} ${t('reflect.emotions').toLowerCase()}` : `${t('reflect.emotions')}: ${t('c.notMentioned')}`}
              </button>
            </div>
            <div className="rise-kids flex flex-wrap items-center gap-2 [--d:420ms]">
              <select value={ai.category ?? ''} onChange={(e) => setAi({ ...ai, category: e.target.value || null })} aria-label={t('reflect.category')}
                className="h-9 rounded-full border-0 bg-blue px-3.5 text-[0.9375rem] font-semibold text-blue-ink cursor-pointer">
                <option value="">{t('reflect.category')}: {t('c.notMentioned')}</option>
                {CATEGORIES.map((c) => <option key={c} value={c}>{t(`cat.${c}` as Key)}</option>)}
              </select>
              {ai.people.map((p) => (
                <span key={p} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-lav px-3 text-[0.9375rem] font-semibold text-lav-ink">
                  <UserRound size={14} aria-hidden />{p}
                  <button aria-label={`${t('c.delete')} ${p}`} onClick={() => setAi({ ...ai, people: ai.people.filter((x) => x !== p) })} className="cursor-pointer"><X size={14} /></button>
                </span>
              ))}
              {ai.place ? <Chip tone="blue">{t('reflect.place')}: {ai.place}</Chip> : <Chip dashed>{t('reflect.place')}: {t('c.notMentioned')}</Chip>}
            </div>
          </Card>

          {reminder ? (
            <>
            <Bubble read={t('remind.ask', { what: reminder.what, when: remWhen(reminder) })}><Bell size={18} className="mr-1.5 inline align-[-3px]" aria-hidden />{t('remind.ask', { what: reminder.what, when: remWhen(reminder) })}</Bubble>
            <input type="datetime-local" value={reminder.when} aria-label={reminder.what}
              onChange={(e) => e.target.value && setReminders((rs) => rs.map((r, i) => (i === remIdx ? { ...r, when: e.target.value } : r)))}
              className="h-12 rounded-2xl border-[1.5px] border-line-strong bg-surface px-3.5 text-lg text-ink outline-none focus:border-primary" />
            </>
          ) : (
          <div className="flex flex-col gap-2.5">
            {questions.slice(0, Math.min(fuIdx + 1, questions.length)).map((q, i) => {
              const a = answers.find((x) => x.question === q);
              return (
                <div key={q} className="flex flex-col gap-2.5">
                  <Bubble read={q}>{q}</Bubble>
                  {a && <><div className="max-w-[85%] self-end rounded-[20px_20px_6px_20px] border border-line bg-surface px-4 py-3.5 text-[1.0625rem]">{a.answer}</div>
                    <Bubble soft>{t('reflect.ack')}</Bubble></>}
                  {i === fuIdx && <span className="text-center text-sm text-muted">{t('reflect.question', { n: i + 1, total: questions.length })}</span>}
                </div>
              );
            })}
            {fuIdx >= questions.length && <Bubble soft>{t('reflect.done')}</Bubble>}
          </div>
          )}
          </div>

          {reminder ? (
            <div className={actions}>
              <VoiceBar phase={voice.phase} meter={voice.meter} hint={t('remind.voiceShort')} message={voiceMsg} onMic={askReminder} onDone={voice.finish} />
              <div className="grid grid-cols-2 gap-3">
                <Button size="lg" onClick={() => answerReminder(false)}>{t('c.no')}</Button>
                <Button size="lg" variant="primary" onClick={() => answerReminder(true)}><Bell size={20} aria-hidden />{t('c.yes')}</Button>
              </div>
            </div>
          ) : fuIdx < questions.length ? (
            <div className={actions}>
              {/* pinned with the answer box so "listening…" and voice errors stay in view; idle, the big mic below is enough */}
              {(voice.phase !== 'idle' || voiceMsg) && <VoiceBar phase={voice.phase} meter={voice.meter} hint={t('reflect.voiceShort')} message={voiceMsg} onMic={askFollowUp} onDone={voice.finish} />}
              <textarea value={fuText} onChange={(e) => setFuText(e.target.value)} rows={2} placeholder={t('reflect.answerPlaceholder')} aria-label={t('reflect.answerPlaceholder')}
                className="w-full rounded-2xl border-[1.5px] border-line-strong bg-surface p-3.5 text-lg text-ink outline-none focus:border-primary" />
              <div className="flex items-center gap-3">
                <Button className="flex-1" size="lg" onClick={() => nextQuestion(true)}><SkipForward size={20} aria-hidden />{t('c.skip')}</Button>
                <RecordButton size={84} active={voice.phase === 'listening'} label={t('reflect.answerVoice')}
                  onClick={() => (voice.phase === 'listening' ? voice.finish() : askFollowUp())}
                  icon={voice.phase === 'thinking' ? <Loader2 className="animate-spin" size={30} /> : voice.phase === 'listening' ? <Square size={28} fill="currentColor" /> : undefined} />
                <Button className="flex-1" size="lg" variant="dark" disabled={!fuText.trim()} onClick={() => nextQuestion(false)}>{t('c.next')}</Button>
              </div>
            </div>
          ) : (
            <div className={actions}><Button variant="primary" size="lg" onClick={() => setStep('review')}>{t('c.next')}</Button></div>
          )}
        </>
      )}

      {step === 'review' && ai && (
        <>
          {header(4, () => setStep('reflect'))}
          <div className={scrollArea}>
          <div>
            <h1 className="m-0 text-[1.75rem] leading-tight font-bold">{t('review.ready')}</h1>
            <p className="m-0 text-[1.0625rem] text-muted">{t('review.askSave')}</p>
          </div>
          <Card className="flex flex-col gap-3.5 p-5">
            <div>
              <h2 className="m-0 text-[1.375rem] font-bold">{ai.title}</h2>
              <span className="text-[0.9375rem] text-muted">{new Date().toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}{audio && ` · ${fmtDuration(audio.durationSec)}`}</span>
            </div>
            {audio && <AudioPlayer blob={audio.blob} compact />}
            <div className="flex flex-wrap gap-2">
              {ai.emotions.map((e) => <EmotionChip key={e} emotion={e} size="sm" />)}
              {ai.category && <Chip>{t(`cat.${ai.category}` as Key)}</Chip>}
              {ai.people.map((p) => <Chip key={p} tone="lav">{p}</Chip>)}
            </div>
            <div className="border-t border-line pt-3">
              <Label>{t('review.whatYouSaid')}</Label>
              <p className="m-0 mt-1 text-[1.0625rem]">{text}</p>
            </div>
            {answers.map((a) => (
              <div key={a.question}><Label>{t('review.followUp')}</Label><p className="m-0 mt-1 text-[0.9375rem] text-muted">{a.question}</p><p className="m-0 text-[1.0625rem]">{a.answer}</p></div>
            ))}
            {summarize(text) && <div className="rounded-2xl bg-soft px-3.5 py-3"><Label>{t('review.summary')}</Label><p className="m-0 mt-1 text-base text-body">{summarize(text)}</p></div>}
          </Card>
          </div>
          <div className={actions}>
            <VoiceBar phase={voice.phase} meter={voice.meter} hint={t('review.voiceShort')} message={voiceMsg} onMic={askSave} onDone={voice.finish} />
            <Button variant="primary" size="lg" onClick={save}><Check aria-hidden />{t('review.saveMemory')}</Button>
            <div className="grid grid-cols-2 gap-3">
              <Button onClick={() => { setEditing(true); setStep('confirm'); }}>{t('c.edit')}</Button>
              <Button variant="danger" onClick={() => setConfirmDiscard(true)}>{t('c.discard')}</Button>
            </div>
          </div>
        </>
      )}

      {/* ---------- sheets ---------- */}
      <ProblemSheet open={problem === 'silence'} icon={<VolumeX size={28} />} title={t('p.silenceTitle')} body={t('p.silence')}
        actions={<><Button variant="primary" onClick={recordAgain}>{t('c.tryAgain')}</Button><Button onClick={typeLive}>{t('c.typeInstead')}</Button></>} />
      <ProblemSheet open={problem === 'noisy'} icon={<AudioLines size={28} />} title={t('p.noisyTitle')} body={t('p.noisy')}
        actions={<><Button variant="primary" onClick={recordAgain}>{t('confirm.recordAgain')}</Button><Button onClick={() => { setProblem(null); setEditing(false); setStep('confirm'); }}>{t('p.keepEdit')}</Button></>} />
      <ProblemSheet open={problem === 'network'} icon={<WifiOff size={28} />} title={t('p.networkTitle')} body={t('p.network')}
        actions={<><Button variant="primary" onClick={() => audio && runTranscribe(audio.blob, stats)}>{t('c.retry')}</Button><Button onClick={typeLive}>{t('c.typeInstead')}</Button></>} />
      <ProblemSheet open={problem === 'audio'} icon={<AudioLines size={28} />} title={t('p.audioTitle')} body={t('p.audio')}
        actions={<><Button variant="primary" onClick={recordAgain}>{t('confirm.recordAgain')}</Button><Button onClick={typeLive}>{t('c.typeInstead')}</Button></>} />
      <ProblemSheet open={problem === 'denied'} icon={<MicOff size={28} />} title={t('p.deniedTitle')} body={t('p.denied')}
        onClose={() => { setProblem(null); rec.setError(null); }}
        actions={<Button variant="primary" onClick={() => { rec.setError(null); startTyped('', 'typed'); }}>{t('c.typeInstead')}</Button>} />
      <ProblemSheet open={problem === 'unsupported'} icon={<Mic size={28} />} title={t('p.unsupportedTitle')} body={t('p.unsupported')}
        onClose={() => { setProblem(null); rec.setError(null); }}
        actions={<Button variant="primary" onClick={() => { rec.setError(null); startTyped('', 'typed'); }}>{t('c.typeInstead')}</Button>} />

      <Sheet open={fixIdx !== null} onClose={() => setFixIdx(null)} label={t('confirm.fixWord')}>
        <h2 className="m-0 mb-3 text-xl font-bold">{t('confirm.fixWord')}</h2>
        <input value={fixValue} onChange={(e) => setFixValue(e.target.value)} autoFocus aria-label={t('confirm.fixWord')}
          className="mb-4 w-full rounded-2xl border-[1.5px] border-line-strong bg-surface p-3.5 text-xl text-ink outline-none focus:border-primary" />
        <div className="grid grid-cols-2 gap-3">
          <Button variant="danger" onClick={() => applyWords(words.filter((_, i) => i !== fixIdx))}>{t('confirm.removeWord')}</Button>
          <Button variant="primary" onClick={() => applyWords(words.map((x, i) => (i === fixIdx ? { w: fixValue.trim(), p: 1 } : x)).filter((x) => x.w))}>{t('c.save')}</Button>
        </div>
      </Sheet>

      <ConfirmSheet open={confirmCancel} title={t('rec.cancelConfirm')} body={t('rec.cancelBody')} confirmLabel={t('c.discard')}
        onCancel={() => setConfirmCancel(false)} onConfirm={cancelRecording} />
      <ConfirmSheet open={confirmDiscard} title={t('review.discardTitle')} body={t('review.discardBody')} confirmLabel={t('c.discard')}
        onCancel={() => setConfirmDiscard(false)} onConfirm={discard} />
    </div>
  );
}

function Bubble({ children, soft, read }: { children: React.ReactNode; soft?: boolean; read?: string }) {
  return (
    <div className="flex items-end gap-2.5">
      <span className={`flex size-9 shrink-0 items-center justify-center rounded-full ${soft ? '' : 'bg-primary text-on-primary'}`} aria-hidden>
        {!soft && <Sparkles size={16} />}
      </span>
      <div className={`rounded-[20px_20px_20px_6px] bg-lav-soft px-4 py-3.5 text-lg leading-snug ${soft ? 'text-[1.0625rem]' : 'font-medium'}`}>{children}</div>
      {read && <ReadAloud text={read} />}
    </div>
  );
}
