import { useEffect, useRef, useState } from 'react';
import { AudioLines, Check, ChevronLeft, Info, Keyboard, Loader2, Mic, MicOff, Pause, Pencil, Play, RotateCcw, SkipForward, Sparkles, Square, UserRound, VolumeX, WifiOff, X } from 'lucide-react';
import { type Key, useT } from '../i18n';
import { AudioPlayer } from '../components/AudioPlayer';
import { Button, Card, Chip, ConfirmSheet, EmotionChip, IconButton, Label, ProblemSheet, RecordButton, Sheet, VoiceBar, Waveform, fmtDuration, toast } from '../components/ui';
import { understand } from '../lib/analyze';
import { intentOf } from '../lib/intents';
import { useListen } from '../lib/useListen';
import { deleteAudio, getAudio, putAudio } from '../lib/audioDb';
import { candidates } from '../lib/languages';
import { startLiveSpeech } from '../lib/liveSpeech';
import { CATEGORIES, EMOTIONS, memoryDateFrom, summarize } from '../lib/memoryAI';
import { useRecorder } from '../lib/recorder';
import { navigate, useRoute } from '../lib/router';
import { discardDraft, getState, newId, saveMemory, setDraft, useAppState } from '../lib/store';
import { TranscribeError, transcribeBlob } from '../lib/transcribe';
import { speak, stopSpeaking, voiceLangFor } from '../lib/tts';
import type { AIResult, Engine, FollowUp } from '../lib/types';
import { UNSURE_P, checkVoice } from '../lib/voiceChecks';

type Step = 'record' | 'processing' | 'confirm' | 'reflect' | 'review';
type Problem = 'silence' | 'noisy' | 'network' | 'audio' | 'denied' | 'unsupported' | null;
type EngineNote = Engine | 'fallback';

const DEMO_TEXT = 'Today office la romba nalla day. My team appreciated my presentation.';

export function RecordFlow() {
  const { t, lang: uiLang } = useT();
  const { settings } = useAppState();
  const { query } = useRoute();
  const rec = useRecorder();
  const fuRec = useRecorder();

  const [step, setStep] = useState<Step>('record');
  const [stage, setStage] = useState(0);
  const [problem, setProblem] = useState<Problem>(null);
  const [audio, setAudio] = useState<{ id: string; blob: Blob; durationSec: number } | null>(null);
  const [stats, setStats] = useState({ peak: 1, avgRms: 0 });
  const [live, setLive] = useState('');
  const [liveFinal, setLiveFinal] = useState('');
  const [text, setText] = useState('');
  const [words, setWords] = useState<{ w: string; p: number }[]>([]);
  const [engine, setEngine] = useState<EngineNote>('typed');
  const [detected, setDetected] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [fixIdx, setFixIdx] = useState<number | null>(null);
  const [fixValue, setFixValue] = useState('');
  const [ai, setAi] = useState<AIResult | null>(null);
  const [showAllEmotions, setShowAllEmotions] = useState(false);
  const [questions, setQuestions] = useState<string[]>([]);
  const [answers, setAnswers] = useState<FollowUp[]>([]);
  const [fuIdx, setFuIdx] = useState(0);
  const [fuText, setFuText] = useState('');
  const [fuAudioId, setFuAudioId] = useState<string | undefined>();
  const [fuBusy, setFuBusy] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const liveRef = useRef<{ stop: () => string } | null>(null);
  const started = useRef(false);
  const voice = useListen();
  const [voiceMsg, setVoiceMsg] = useState<string | null>(null);
  const lastAnswered = useRef(false);
  const onStopRef = useRef<() => void>(() => {});
  onStopRef.current = onStop;
  const hf = settings.handsFree;
  const listenLangs = candidates(settings.speechLang);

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
    } else if (query.get('mode') === 'type') {
      startTyped('', 'typed');
    } else if (query.get('auto')) {
      onStart();
    }
    return () => { liveRef.current?.stop(); stopSpeaking(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (rec.error) setProblem(rec.error === 'unsupported' ? 'unsupported' : 'denied');
  }, [rec.error]);

  const promptIdx = query.get('prompt');
  const recording = rec.state === 'recording' || rec.state === 'paused';

  async function onStart() {
    setLive('');
    const handsFree = getState().settings.handsFree;
    // Hands-free: stop by itself ~3 s after the person finishes speaking.
    if (await rec.start(handsFree ? { silenceMs: 3000, noSpeechMs: 12000, onAuto: () => onStopRef.current() } : undefined)) {
      liveRef.current = startLiveSpeech(getState().settings.speechLang, (f, i) => setLive(`${f} ${i}`.trim()));
    }
  }

  async function onStop() {
    const res = await rec.stop();
    const lf = liveRef.current?.stop() ?? '';
    liveRef.current = null;
    setLiveFinal(lf);
    if (!res) return;
    const id = newId();
    setStep('processing'); setStage(0);
    try {
      await putAudio(id, res.blob);
      setDraft({ audioId: id, durationSec: res.durationSec, createdAt: new Date().toISOString() });
    } catch { /* storage full: still try to transcribe */ }
    setAudio({ id, blob: res.blob, durationSec: res.durationSec });
    const s = { peak: res.peak, avgRms: res.avgRms };
    setStats(s);
    runTranscribe(res.blob, s);
  }

  async function runTranscribe(blob: Blob, s: { peak: number; avgRms: number }) {
    setStep('processing'); setStage(1); setProblem(null);
    try {
      const r = await transcribeBlob(blob, candidates(getState().settings.speechLang));
      setStage(2);
      setText(r.text); setWords(r.words); setDetected(r.detectedLanguage);
      setEngine(r.fallbackReason ? 'fallback' : r.engine);
      const p = checkVoice(r, s.peak, s.avgRms);
      if (p) setProblem(p);
      else { setEditing(false); setStep('confirm'); }
    } catch (e) {
      setProblem(e instanceof TranscribeError && e.kind === 'audio' ? 'audio' : 'network');
    }
  }

  function startTyped(initial: string, eng: EngineNote) {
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

  async function toReflect() {
    voice.cancel(); stopSpeaking();
    setStep('processing'); setStage(2);
    const { ai: result, questions: qs } = await understand(text, uiLang);
    setAi(result); setQuestions(qs); setAnswers([]); setFuIdx(0); setFuText(''); setFuAudioId(undefined);
    lastAnswered.current = false;
    setStep('reflect');
  }

  function nextQuestion(skip: boolean, spoken?: { text: string; audioId?: string }) {
    const q = questions[fuIdx];
    const ans = spoken ? spoken.text : fuText.trim();
    const audioId = spoken ? spoken.audioId : fuAudioId;
    const answered = !skip && !!ans;
    if (answered) setAnswers((a) => [...a, { question: q, answer: ans, audioId }]);
    else if (audioId) deleteAudio(audioId).catch(() => {});
    setFuText(''); setFuAudioId(undefined);
    lastAnswered.current = answered;
    setFuIdx(fuIdx + 1);
  }

  // ---------- hands-free conversation ----------
  async function askConfirm() {
    setVoiceMsg(null);
    const heard = await voice.listen(listenLangs);
    if (heard === undefined) return; // cancelled
    const intent = intentOf(heard?.text, ['yes', 'no', 'again', 'edit']);
    if (intent === 'yes') toReflect();
    else if (intent === 'no' || intent === 'again') recordAgain();
    else if (intent === 'edit') setEditing(true);
    else setVoiceMsg(t('voice.didntCatch'));
  }

  async function askFollowUp() {
    setVoiceMsg(null);
    const heard = await voice.listen(listenLangs, { silenceMs: 2200, noSpeechMs: 8000, maxMs: 60000 });
    if (heard === undefined) return;
    if (!heard || (heard.text.split(/\s+/).length <= 3 && intentOf(heard.text, ['skip', 'no']))) { nextQuestion(true); return; }
    const id = newId();
    await putAudio(id, heard.blob).catch(() => {});
    nextQuestion(false, { text: heard.text, audioId: id });
  }

  async function askSave() {
    setVoiceMsg(null);
    const heard = await voice.listen(listenLangs);
    if (heard === undefined) return;
    const intent = intentOf(heard?.text, ['yes', 'no', 'edit']);
    if (intent === 'yes') save();
    else if (intent === 'edit') { setEditing(true); setStep('confirm'); }
    else if (intent === 'no') { setVoiceMsg(t('review.notSaved')); if (settings.readAloud) speak(t('review.notSaved'), uiLang); }
    else setVoiceMsg(t('voice.didntCatch'));
  }

  // Each step speaks first, then (hands-free) listens. Leaving the step cancels both.
  useEffect(() => {
    let live = true;
    const say = async (s: string, l = uiLang) => { if (live && settings.readAloud) await speak(s, l); return live; };
    (async () => {
      if (step === 'confirm' && !editing && text.trim()) {
        if (!(await say(t('confirm.readBack'))) || !(await say(text, voiceLangFor(text)))) return;
        if (!(await say(`${t('confirm.title')} ${hf ? t('confirm.voiceHint') : ''}`))) return;
        if (live && hf) askConfirm();
      } else if (step === 'reflect' && ai) {
        const q = questions[fuIdx];
        if (!(await say(`${lastAnswered.current ? t('reflect.ack') + ' ' : ''}${q ?? t('reflect.done')}`))) return;
        if (!live || !hf) return;
        if (fuIdx >= questions.length) setStep('review');
        else askFollowUp();
      } else if (step === 'review' && ai) {
        if (!(await say(`${t('review.ready')} ${t('review.askSave')} ${hf ? t('review.voiceHint') : ''}`))) return;
        if (live && hf) askSave();
      }
    })();
    return () => { live = false; voice.cancel(); stopSpeaking(); };
  }, [step, editing, fuIdx]); // eslint-disable-line react-hooks/exhaustive-deps

  async function onFollowUpMic() {
    if (fuRec.state === 'recording' || fuRec.state === 'paused') {
      const res = await fuRec.stop();
      if (!res) return;
      setFuBusy(true);
      const id = newId();
      await putAudio(id, res.blob).catch(() => {});
      try {
        const r = await transcribeBlob(res.blob, candidates(settings.speechLang));
        if (checkVoice(r, res.peak, res.avgRms) === 'silence') { toast(t('p.silence')); deleteAudio(id).catch(() => {}); }
        else { setFuText(r.text); setFuAudioId(id); }
      } catch { toast(t('p.network')); }
      setFuBusy(false);
    } else {
      stopSpeaking();
      await fuRec.start();
    }
  }

  function save() {
    if (!ai) return;
    const now = new Date();
    const id = newId();
    saveMemory({
      id, createdAt: now.toISOString(), memoryDate: memoryDateFrom(text, now).toISOString(),
      language: detected ?? settings.speechLang, originalTranscript: text.trim(), transcriptStatus: 'confirmed',
      engine: engine === 'fallback' ? 'local' : engine, followUps: answers, ai: { ...ai, summary: summarize(text) },
      audioId: audio?.id, durationSec: audio?.durationSec, favourite: false, isSample: false,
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
    <div className="flex items-center justify-between gap-3">
      <IconButton label={t('c.back')} onClick={back}><ChevronLeft aria-hidden /></IconButton>
      <span className="text-[0.9375rem] font-semibold text-muted">{t('rec.step', { n })}</span>
      {extra ?? <span className="w-12" />}
    </div>
  );

  const engineLine = (
    <p className="m-0 flex items-center gap-2 text-sm text-muted">
      <Info size={16} aria-hidden />{t(`rec.engine.${engine}` as Key)}
    </p>
  );

  const unsure = words.filter((w) => w.p < UNSURE_P).length;

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[640px] flex-col gap-5 px-5 pt-10 pb-8 sm:px-8">
      {step === 'record' && (
        <div className="flex flex-1 flex-col items-center gap-5 text-center"
          style={{ background: 'linear-gradient(180deg, var(--color-lav-soft) 0%, transparent 60%)' }}>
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
            <h1 className="m-0 text-2xl font-bold">{promptIdx ? t(`prompt.${promptIdx}` as Key) : t('rec.tellMe')}</h1>
            <p className="m-0 text-lg text-muted">{t('rec.whatHappened')}</p>
          </div>
          <div className="my-3">
            <RecordButton size={148} active={rec.state === 'recording'} label={recording ? t('rec.stop') : t('rec.tapToStart')}
              onClick={recording ? onStop : onStart} />
          </div>
          {recording ? (
            <>
              <span className="text-[2.75rem] font-bold tabular-nums" aria-live="off">{fmtDuration(rec.elapsed)}</span>
              <Waveform levels={rec.levels} />
              {live && (
                <div className="w-full rounded-[18px] border border-line bg-surface px-4 py-3 text-left text-[1.0625rem] text-muted">
                  <Label>{t('rec.liveText')}</Label>{live}
                </div>
              )}
              <div className="flex-1" />
              <div className="grid w-full grid-cols-2 gap-3.5">
                {rec.state === 'paused'
                  ? <Button size="lg" onClick={rec.resume}><Play aria-hidden />{t('rec.resume')}</Button>
                  : <Button size="lg" onClick={rec.pause}><Pause aria-hidden />{t('rec.pause')}</Button>}
                <Button size="lg" variant="dark" onClick={onStop}><Square aria-hidden />{t('rec.stop')}</Button>
              </div>
              <span className="text-[0.9375rem] text-muted">{hf ? t('rec.autoStop') : t('rec.yourSpace')}</span>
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

      {step === 'processing' && (
        <div className="flex flex-1 flex-col items-center justify-center gap-6" aria-live="polite">
          <Loader2 size={48} className="animate-spin text-primary" aria-hidden />
          <ol className="m-0 flex list-none flex-col gap-3 p-0">
            {(['rec.saving', 'rec.transcribing', 'rec.understanding'] as Key[]).map((k, i) => (
              <li key={k} className={`flex items-center gap-3 text-lg ${i <= stage ? 'font-semibold text-ink' : 'text-muted'}`}>
                {i < stage ? <Check size={22} className="text-sage-ink" aria-hidden /> : <span className="size-[22px]" />}{t(k)}
              </li>
            ))}
          </ol>
        </div>
      )}

      {step === 'confirm' && (
        <>
          {header(2, () => (audio ? recordAgain() : navigate('/home')))}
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
                <p className="m-0 text-sm text-muted">{t('confirm.wisprTip')}</p>
              </>
            ) : (
              <p className="m-0 text-[1.375rem] leading-relaxed font-medium">
                {words.length ? words.map((w, i) => w.p < UNSURE_P ? (
                  <button key={i} onClick={() => { setFixIdx(i); setFixValue(w.w); }}
                    className="mx-0.5 rounded-md bg-mark px-1 font-semibold text-mark-ink underline decoration-wavy decoration-[#C99400] underline-offset-[5px] cursor-pointer">{w.w}</button>
                ) : <span key={i}>{w.w} </span>) : text}
              </p>
            )}
            {audio && <div className="border-t border-line pt-3.5"><AudioPlayer blob={audio.blob} compact /></div>}
          </Card>
          {!editing && unsure > 0 && (
            <div className="flex items-start gap-3 rounded-2xl bg-warn px-4 py-3.5 text-warn-ink">
              <Info className="mt-0.5 shrink-0" aria-hidden /><span>{t('confirm.unsure', { n: unsure })}</span>
            </div>
          )}
          {engineLine}
          {hf && !editing && <VoiceBar phase={voice.phase} levels={voice.levels} hint={t('confirm.voiceShort')} message={voiceMsg} onMic={askConfirm} onDone={voice.finish} />}
          <div className="flex-1" />
          <div className="flex flex-col gap-3">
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
          <Card className="flex flex-col gap-3 p-5">
            <Label>{t('reflect.understood')}</Label>
            <input value={ai.title} onChange={(e) => setAi({ ...ai, title: e.target.value })} aria-label={t('reflect.titleLabel')}
              className="rounded-xl border-[1.5px] border-transparent bg-transparent px-1 text-[1.375rem] font-bold text-ink outline-none hover:border-line focus:border-primary" />
            <p className="m-0 text-base text-body">{summarize(text)}</p>
            <div className="flex flex-wrap gap-2">
              {(showAllEmotions ? EMOTIONS : ai.emotions).map((e) => (
                <button key={e} aria-pressed={ai.emotions.includes(e)} onClick={() => setAi({ ...ai, emotions: ai.emotions.includes(e) ? ai.emotions.filter((x) => x !== e) : [...ai.emotions, e] })}
                  className={`cursor-pointer rounded-full ${ai.emotions.includes(e) ? '' : 'opacity-50'}`}><EmotionChip emotion={e} /></button>
              ))}
              <button onClick={() => setShowAllEmotions((s) => !s)} className="h-9 rounded-full border-[1.5px] border-dashed border-line-strong px-3.5 text-[0.9375rem] font-medium text-muted cursor-pointer">
                {showAllEmotions ? t('c.done') : ai.emotions.length ? `${t('c.edit')} ${t('reflect.emotions').toLowerCase()}` : `${t('reflect.emotions')}: ${t('c.notMentioned')}`}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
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

          <div className="flex flex-col gap-2.5">
            {questions.slice(0, Math.min(fuIdx + 1, questions.length)).map((q, i) => {
              const a = answers.find((x) => x.question === q);
              return (
                <div key={q} className="flex flex-col gap-2.5">
                  <Bubble>{q}</Bubble>
                  {a && <><div className="max-w-[85%] self-end rounded-[20px_20px_6px_20px] border border-line bg-surface px-4 py-3.5 text-[1.0625rem]">{a.answer}</div>
                    <Bubble soft>{t('reflect.ack')}</Bubble></>}
                  {i === fuIdx && <span className="text-center text-sm text-muted">{t('reflect.question', { n: i + 1, total: questions.length })}</span>}
                </div>
              );
            })}
            {fuIdx >= questions.length && <Bubble soft>{t('reflect.done')}</Bubble>}
          </div>

          {hf && fuIdx < questions.length && <VoiceBar phase={voice.phase} levels={voice.levels} hint={t('reflect.voiceShort')} message={voiceMsg} onMic={askFollowUp} onDone={voice.finish} />}
          {fuIdx < questions.length ? (
            <div className="flex flex-col gap-3">
              <textarea value={fuText} onChange={(e) => setFuText(e.target.value)} rows={2} placeholder={t('reflect.answerPlaceholder')} aria-label={t('reflect.answerPlaceholder')}
                className="w-full rounded-2xl border-[1.5px] border-line-strong bg-surface p-3.5 text-lg text-ink outline-none focus:border-primary" />
              <div className="flex items-center gap-3">
                <Button className="flex-1" size="lg" onClick={() => nextQuestion(true)}><SkipForward size={20} aria-hidden />{t('c.skip')}</Button>
                <RecordButton size={84} active={fuRec.state === 'recording' || voice.phase === 'listening'} label={t('reflect.answerVoice')}
                  onClick={hf ? () => (voice.phase === 'listening' ? voice.finish() : askFollowUp()) : onFollowUpMic}
                  icon={fuBusy ? <Loader2 className="animate-spin" size={30} /> : fuRec.state === 'recording' ? <Square size={28} fill="currentColor" /> : undefined} />
                <Button className="flex-1" size="lg" variant="dark" disabled={!fuText.trim()} onClick={() => nextQuestion(false)}>{t('c.next')}</Button>
              </div>
            </div>
          ) : (
            <Button variant="primary" size="lg" onClick={() => setStep('review')}>{t('c.next')}</Button>
          )}
        </>
      )}

      {step === 'review' && ai && (
        <>
          {header(4, () => setStep('reflect'))}
          <div>
            <h1 className="m-0 text-[1.75rem] leading-tight font-bold">{t('review.ready')}</h1>
            <p className="m-0 text-[1.0625rem] text-muted">{t('review.askSave')}</p>
          </div>
          <Card className="flex flex-col gap-3.5 p-5">
            <div>
              <h2 className="m-0 text-[1.375rem] font-bold">{ai.title}</h2>
              <span className="text-[0.9375rem] text-muted">{new Date().toLocaleString(uiLang === 'ta' ? 'ta-IN' : 'en-IN', { dateStyle: 'medium', timeStyle: 'short' })}{audio && ` · ${fmtDuration(audio.durationSec)}`}</span>
            </div>
            {audio && <AudioPlayer blob={audio.blob} compact />}
            <div className="flex flex-wrap gap-2">
              {ai.emotions.map((e) => <EmotionChip key={e} emotion={e} size="sm" />)}
              {ai.category && <Chip>{t(`cat.${ai.category}` as Key)}</Chip>}
              {ai.people.map((p) => <Chip key={p} tone="lav">{p}</Chip>)}
            </div>
            <div className="border-t border-line pt-3"><Label>{t('review.whatYouSaid')}</Label><p className="m-0 mt-1 text-[1.0625rem]">{text}</p></div>
            {answers.map((a) => (
              <div key={a.question}><Label>{t('review.followUp')}</Label><p className="m-0 mt-1 text-[0.9375rem] text-muted">{a.question}</p><p className="m-0 text-[1.0625rem]">{a.answer}</p></div>
            ))}
            <div className="rounded-2xl bg-soft px-3.5 py-3"><Label>{t('review.summary')}</Label><p className="m-0 mt-1 text-base text-body">{summarize(text)}</p></div>
          </Card>
          {hf && <VoiceBar phase={voice.phase} levels={voice.levels} hint={t('review.voiceShort')} message={voiceMsg} onMic={askSave} onDone={voice.finish} />}
          <div className="flex-1" />
          <div className="flex flex-col gap-3">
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
        actions={<><Button variant="primary" onClick={recordAgain}>{t('c.tryAgain')}</Button><Button onClick={() => startTyped(liveFinal, liveFinal ? 'browser' : 'typed')}>{t('c.typeInstead')}</Button></>} />
      <ProblemSheet open={problem === 'noisy'} icon={<AudioLines size={28} />} title={t('p.noisyTitle')} body={t('p.noisy')}
        actions={<><Button variant="primary" onClick={recordAgain}>{t('confirm.recordAgain')}</Button><Button onClick={() => { setProblem(null); setEditing(false); setStep('confirm'); }}>{t('p.keepEdit')}</Button></>} />
      <ProblemSheet open={problem === 'network'} icon={<WifiOff size={28} />} title={t('p.networkTitle')} body={t('p.network')}
        actions={<><Button variant="primary" onClick={() => audio && runTranscribe(audio.blob, stats)}>{t('c.retry')}</Button><Button onClick={() => startTyped(liveFinal, liveFinal ? 'browser' : 'typed')}>{t('c.typeInstead')}</Button></>} />
      <ProblemSheet open={problem === 'audio'} icon={<AudioLines size={28} />} title={t('p.audioTitle')} body={t('p.audio')}
        actions={<><Button variant="primary" onClick={recordAgain}>{t('confirm.recordAgain')}</Button><Button onClick={() => startTyped(liveFinal, liveFinal ? 'browser' : 'typed')}>{t('c.typeInstead')}</Button></>} />
      <ProblemSheet open={problem === 'denied'} icon={<MicOff size={28} />} title={t('p.deniedTitle')} body={t('p.denied')}
        onClose={() => { setProblem(null); rec.setError(null); }}
        actions={<Button variant="primary" onClick={() => { rec.setError(null); startTyped('', 'typed'); }}>{t('c.typeInstead')}</Button>} />
      <ProblemSheet open={problem === 'unsupported'} icon={<Mic size={28} />} title={t('p.unsupportedTitle')} body={t('p.unsupported')}
        onClose={() => { setProblem(null); rec.setError(null); }}
        actions={<><Button variant="primary" onClick={() => { rec.setError(null); startTyped('', 'typed'); }}>{t('c.typeInstead')}</Button>
          <Button onClick={() => { rec.setError(null); setText(DEMO_TEXT); setWords([]); setEngine('sample'); setEditing(false); setProblem(null); setStep('confirm'); }}>{t('p.demo')}</Button></>} />

      <Sheet open={fixIdx !== null} onClose={() => setFixIdx(null)} label={t('confirm.fixWord')}>
        <h2 className="m-0 mb-3 text-xl font-bold">{t('confirm.fixWord')}</h2>
        <input value={fixValue} onChange={(e) => setFixValue(e.target.value)} autoFocus aria-label={t('confirm.fixWord')}
          className="mb-4 w-full rounded-2xl border-[1.5px] border-line-strong bg-surface p-3.5 text-xl text-ink outline-none focus:border-primary" />
        <div className="grid grid-cols-2 gap-3">
          <Button variant="danger" onClick={() => { const w = words.filter((_, i) => i !== fixIdx); setWords(w); setText(w.map((x) => x.w).join(' ')); setFixIdx(null); }}>{t('confirm.removeWord')}</Button>
          <Button variant="primary" onClick={() => { const w = words.map((x, i) => (i === fixIdx ? { w: fixValue.trim(), p: 1 } : x)).filter((x) => x.w); setWords(w); setText(w.map((x) => x.w).join(' ')); setFixIdx(null); }}>{t('c.save')}</Button>
        </div>
      </Sheet>

      <ConfirmSheet open={confirmCancel} title={t('rec.cancelConfirm')} body={t('rec.cancelBody')} confirmLabel={t('c.discard')}
        onCancel={() => setConfirmCancel(false)} onConfirm={cancelRecording} />
      <ConfirmSheet open={confirmDiscard} title={t('review.discardTitle')} body={t('review.discardBody')} confirmLabel={t('c.discard')}
        onCancel={() => setConfirmDiscard(false)} onConfirm={discard} />
    </div>
  );
}

function Bubble({ children, soft }: { children: React.ReactNode; soft?: boolean }) {
  return (
    <div className="flex items-end gap-2.5">
      <span className={`flex size-9 shrink-0 items-center justify-center rounded-full ${soft ? '' : 'bg-primary text-on-primary'}`} aria-hidden>
        {!soft && <Sparkles size={16} />}
      </span>
      <div className={`rounded-[20px_20px_20px_6px] bg-lav-soft px-4 py-3.5 text-lg leading-snug ${soft ? 'text-[1.0625rem]' : 'font-medium'}`}>{children}</div>
    </div>
  );
}
