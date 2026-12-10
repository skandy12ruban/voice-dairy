import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from 'react';
import { AudioLines, Check, ChevronLeft, Info, Keyboard, Loader2, Mic, MicOff, Pause, Pencil, Play, RotateCcw, SkipForward, Sparkles, Square, UserRound, VolumeX, WifiOff, X } from 'lucide-react';
import { useT } from '../i18n';
import { AudioPlayer } from '../components/AudioPlayer';
import { Button, Card, Chip, ConfirmSheet, EmotionChip, IconButton, Label, ProblemSheet, RecordButton, Sheet, VoiceBar, Waveform, fmtDuration, toast } from '../components/ui';
import { understand } from '../lib/analyze';
import { intentOf } from '../lib/intents';
import { useListen } from '../lib/useListen';
import { deleteAudio, getAudio, putAudio } from '../lib/audioDb';
import { CANDIDATES } from '../lib/languages';
import { startLiveSpeech } from '../lib/liveSpeech';
import { inCrisis } from '../lib/safety';
import { SupportCard } from '../components/SupportCard';
import { CATEGORIES, EMOTIONS, memoryDateFrom, summarize } from '../lib/memoryAI';
import { useRecorder } from '../lib/recorder';
import { navigate, useRoute } from '../lib/router';
import { discardDraft, getState, newId, saveMemory, setDraft, useAppState } from '../lib/store';
import { createStreamTranscriber } from '../lib/streamTranscribe';
import { TranscribeError, fixScript, transcribeBlob } from '../lib/transcribe';
import { say, stopSpeaking } from '../lib/tts';
import { UNSURE_P, checkVoice } from '../lib/voiceChecks';
export function RecordFlow() {
    const { t, lang: uiLang, locale } = useT();
    const { settings } = useAppState();
    const { query } = useRoute();
    const rec = useRecorder();
    const [step, setStep] = useState('record');
    const [stage, setStage] = useState(0);
    const [problem, setProblem] = useState(null);
    const [audio, setAudio] = useState(null);
    const [stats, setStats] = useState({ peak: 1, avgRms: 0 });
    const [live, setLive] = useState('');
    const [liveFinal, setLiveFinal] = useState('');
    const [partial, setPartial] = useState(''); // transcript of the clips finished so far, shown while the last one is pending
    const tx = useRef(null);
    const [text, setText] = useState('');
    const [words, setWords] = useState([]);
    const [engine, setEngine] = useState('typed');
    const [detected, setDetected] = useState(null);
    const [editing, setEditing] = useState(false);
    const [fixIdx, setFixIdx] = useState(null);
    const [fixValue, setFixValue] = useState('');
    const [ai, setAi] = useState(null);
    const [showAllEmotions, setShowAllEmotions] = useState(false);
    const [questions, setQuestions] = useState([]);
    const [answers, setAnswers] = useState([]);
    const [fuIdx, setFuIdx] = useState(0);
    const [fuText, setFuText] = useState('');
    const [fuAudioId, setFuAudioId] = useState();
    const [confirmCancel, setConfirmCancel] = useState(false);
    const [confirmDiscard, setConfirmDiscard] = useState(false);
    const liveRef = useRef(null);
    // What the phone/browser recognizer heard for the latest recording; used when the speech server can't be reached.
    const heardRef = useRef(Promise.resolve(''));
    const locRef = useRef(undefined);
    const started = useRef(false);
    const voice = useListen();
    const [voiceMsg, setVoiceMsg] = useState(null);
    const lastAnswered = useRef(false);
    const onStopRef = useRef(() => { });
    onStopRef.current = onStop;
    // Entry: auto-start, typed entry, or resume an unfinished draft.
    useEffect(() => {
        if (started.current)
            return;
        started.current = true;
        const draft = getState().draft;
        if (query.get('resume') && draft) {
            getAudio(draft.audioId).then((blob) => {
                if (!blob)
                    return discardDraft();
                setAudio({ id: draft.audioId, blob, durationSec: draft.durationSec });
                runTranscribe(blob, { peak: 1, avgRms: 0 });
            });
        }
        else if (query.get('mode') === 'type') {
            startTyped('', 'typed');
        }
        else if (query.get('auto')) {
            onStart();
        }
        return () => { liveRef.current?.stop(); stopSpeaking(); };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
        if (rec.error)
            setProblem(rec.error === 'unsupported' ? 'unsupported' : 'denied');
    }, [rec.error]);
    const promptIdx = query.get('prompt');
    const recording = rec.state === 'recording' || rec.state === 'paused';
    async function onStart() {
        setLive('');
        setPartial('');
        const stream = createStreamTranscriber(CANDIDATES, setPartial, getState().settings.speechLang);
        tx.current = stream;
        // Default: a pause to think must not end the memory, so only a full minute of silence stops it. Hands-free (opt-in)
        // stops ~3 s after the person finishes. maxMs only guards a mic left on.
        // Every ~5 s of speech is transcribed in the background, so only the last clip is left to wait for after "stop".
        // 5 s measured as accurate as 10 s (0.97 vs script); 4 s dropped to 0.87 and 3 s to 0.52, so don't go lower.
        const quiet = getState().settings.handsFree ? { silenceMs: 3_000, noSpeechMs: 12_000 } : { silenceMs: 60_000, noSpeechMs: 60_000 };
        if (await rec.start({ ...quiet, maxMs: 600_000, onAuto: () => onStopRef.current() }, { ms: 5_000, onSegment: stream.add })) {
            liveRef.current = startLiveSpeech(getState().settings.speechLang, (f, i) => setLive(`${f} ${i}`.trim()));
            // Asked only once the mic is granted: one prompt at a time, and on Android two overlapping prompts crash
            // Capacitor (its web view keeps a single pending permission callback). Fetched while the person talks;
            // denied or slow just means no pin.
            navigator.geolocation?.getCurrentPosition((p) => { locRef.current = { lat: p.coords.latitude, lon: p.coords.longitude }; }, () => { }, { timeout: 20000, maximumAge: 300000 });
        }
    }
    async function onStop() {
        const res = await rec.stop();
        // Not awaited: the recognizer's last words arrive while the recording is being transcribed.
        heardRef.current = liveRef.current?.stop() ?? Promise.resolve('');
        liveRef.current = null;
        heardRef.current.then(setLiveFinal);
        if (!res)
            return;
        const id = newId();
        setStep('processing');
        setStage(0);
        putAudio(id, res.blob)
            .then(() => setDraft({ audioId: id, durationSec: res.durationSec, createdAt: new Date().toISOString() }))
            .catch(() => { });
        setAudio({ id, blob: res.blob, durationSec: res.durationSec });
        const s = { peak: res.peak, avgRms: res.avgRms };
        setStats(s);
        runTranscribe(res.blob, s);
    }
    async function runTranscribe(blob, s) {
        setStep('processing');
        setStage(1);
        setProblem(null);
        try {
            // A fresh recording was transcribed clip by clip while talking; a resumed draft has no clips, so do it whole.
            const raw = tx.current ? await tx.current.finish() : await transcribeBlob(blob, CANDIDATES, getState().settings.speechLang);
            const r = await fixScript(raw); // one Gemini call for the whole memory, only if English words came out in an Indian script
            setStage(2);
            setText(r.text);
            setWords(r.words);
            setDetected(r.detectedLanguage);
            setEngine(r.fallbackReason ? 'fallback' : r.engine);
            const p = checkVoice(r, s.peak, s.avgRms);
            if (p)
                setProblem(p);
            else {
                setEditing(false);
                setStep('confirm');
            }
        }
        catch (e) {
            const audioProblem = e instanceof TranscribeError && e.kind === 'audio';
            // Offline: use what the device's recognizer heard rather than ask the person to type it all again.
            const heard = audioProblem ? '' : await heardRef.current;
            if (heard) {
                setText(heard);
                setWords([]);
                setEngine('browser');
                setProblem(null);
                setEditing(false);
                setStep('confirm');
                return;
            }
            setProblem(audioProblem ? 'audio' : 'network');
        }
    }
    const typeLive = () => startTyped(liveFinal, liveFinal ? 'browser' : 'typed');
    const applyWords = (w) => { setWords(w); setText(w.map((x) => x.w).join(' ')); setFixIdx(null); };
    function startTyped(initial, eng) {
        rec.cancel();
        liveRef.current?.stop();
        liveRef.current = null; // a mic prompt still open must not start recording behind the typing
        setProblem(null);
        setText(initial);
        setWords([]);
        setEngine(eng);
        setEditing(true);
        setStep('confirm');
    }
    async function recordAgain() {
        setProblem(null);
        if (audio) {
            await deleteAudio(audio.id).catch(() => { });
            setDraft(null);
        }
        setAudio(null);
        setText('');
        setWords([]);
        setStep('record');
        onStart();
    }
    function cancelRecording() {
        rec.cancel();
        liveRef.current?.stop();
        liveRef.current = null;
        navigate('/home');
    }
    // Started as soon as the text is on the confirm screen, so it's ready (or nearly) by the time they say yes.
    const early = useRef(null);
    const understandFor = (s) => {
        const key = `${uiLang}|${getState().settings.speechLang}|${s.trim()}`;
        if (early.current?.key !== key)
            early.current = { key, p: understand(s, uiLang, getState().settings.speechLang) };
        return early.current.p;
    };
    useEffect(() => {
        if (step === 'confirm' && !editing && text.trim())
            understandFor(text);
    }, [step, editing]); // eslint-disable-line react-hooks/exhaustive-deps
    async function toReflect() {
        setStep('processing');
        setStage(2);
        const { ai: result, questions: qs } = await understandFor(text);
        setAi(result);
        setQuestions(qs);
        setAnswers([]);
        setFuIdx(0);
        setFuText('');
        setFuAudioId(undefined);
        lastAnswered.current = false;
        setStep('reflect');
    }
    function nextQuestion(skip, spoken) {
        const q = questions[fuIdx];
        const ans = spoken ? spoken.text : fuText.trim();
        const audioId = spoken ? spoken.audioId : fuAudioId;
        const answered = !skip && !!ans;
        if (answered)
            setAnswers((a) => [...a, { question: q, answer: ans, audioId }]);
        else if (audioId)
            deleteAudio(audioId).catch(() => { });
        setFuText('');
        setFuAudioId(undefined);
        lastAnswered.current = answered;
        setFuIdx(fuIdx + 1);
    }
    // ---------- hands-free conversation ----------
    async function askConfirm() {
        setVoiceMsg(null);
        const heard = await voice.listen(CANDIDATES, settings.speechLang).catch(() => null);
        if (heard === undefined)
            return; // cancelled
        const intent = intentOf(heard?.text, ['yes', 'no', 'again', 'edit']);
        if (intent === 'yes')
            toReflect();
        else if (intent === 'no' || intent === 'again')
            recordAgain();
        else if (intent === 'edit')
            setEditing(true);
        else
            setVoiceMsg(t('voice.didntCatch'));
    }
    /** Speak into the typed memory: the app's own speech model, added to the end of the text. */
    async function dictate() {
        setVoiceMsg(null);
        let heard;
        try {
            heard = await voice.listen(CANDIDATES, settings.speechLang, { silenceMs: 2500, noSpeechMs: 8000, maxMs: 120000 });
        }
        catch (e) {
            setVoiceMsg(t(e instanceof TranscribeError ? 'type.voiceOffline' : 'type.voiceNoMic'));
            return;
        }
        if (heard === undefined)
            return; // cancelled
        if (!heard) {
            setVoiceMsg(t('type.voiceNothing'));
            return;
        }
        const said = (await fixScript({ text: heard.text, words: [], detectedLanguage: settings.speechLang })).text;
        setText((x) => (x.trim() ? `${x.trimEnd()} ${said}` : said));
        setWords([]);
    }
    async function askFollowUp() {
        setVoiceMsg(null);
        const heard = await voice.listen(CANDIDATES, settings.speechLang, { silenceMs: 2200, noSpeechMs: 8000, maxMs: 60000 }).catch(() => null);
        if (heard === undefined)
            return;
        if (!heard || (heard.text.split(/\s+/).length <= 3 && intentOf(heard.text, ['skip', 'no']))) {
            nextQuestion(true);
            return;
        }
        const id = newId();
        await putAudio(id, heard.blob).catch(() => { });
        nextQuestion(false, { text: heard.text, audioId: id });
    }
    async function askSave() {
        setVoiceMsg(null);
        const heard = await voice.listen(CANDIDATES, settings.speechLang).catch(() => null);
        if (heard === undefined)
            return;
        const intent = intentOf(heard?.text, ['yes', 'no', 'edit']);
        if (intent === 'yes')
            save();
        else if (intent === 'edit') {
            setEditing(true);
            setStep('confirm');
        }
        else if (intent === 'no') {
            setVoiceMsg(t('review.notSaved'));
            say(t('review.notSaved'));
        }
        else
            setVoiceMsg(t('voice.didntCatch'));
    }
    // Each step is read aloud. The mic only opens when the person taps it (tap to talk). Leaving the step stops speech.
    useEffect(() => {
        let live = true;
        const talk = async (s) => { if (live)
            await say(s); return live; };
        (async () => {
            if (step === 'confirm' && !editing && text.trim()) {
                if (!(await talk(t('confirm.readBack'))) || !(await talk(text)))
                    return;
                await talk(`${t('confirm.title')} ${t('confirm.voiceHint')}`);
            }
            else if (step === 'reflect' && ai && inCrisis(text)) {
                await talk(t('safety.spoken'));
            }
            else if (step === 'reflect' && ai) {
                const q = questions[fuIdx];
                await talk(`${lastAnswered.current ? t('reflect.ack') + ' ' : ''}${q ?? t('reflect.done')}`);
            }
            else if (step === 'review' && ai) {
                await talk(`${t('review.ready')} ${t('review.askSave')} ${t('review.voiceHint')}`);
            }
        })();
        return () => { live = false; voice.cancel(); stopSpeaking(); };
    }, [step, editing, fuIdx]); // eslint-disable-line react-hooks/exhaustive-deps
    function save() {
        if (!ai)
            return;
        const now = new Date();
        const id = newId();
        saveMemory({
            id, createdAt: now.toISOString(), memoryDate: memoryDateFrom(text, now).toISOString(),
            language: detected ?? settings.speechLang, originalTranscript: text.trim(), transcriptStatus: 'confirmed',
            engine: engine === 'fallback' ? 'local' : engine, followUps: answers, ai: { ...ai, summary: summarize(text) },
            audioId: audio?.id, durationSec: audio?.durationSec, location: locRef.current, favourite: false,
        });
        setDraft(null);
        toast(t('review.saved'));
        navigate(`/memories?new=${id}`);
    }
    async function discard() {
        await discardDraft();
        await Promise.all(answers.map((a) => a.audioId && deleteAudio(a.audioId).catch(() => { })));
        navigate('/home');
    }
    // ---------- views ----------
    const header = (n, back, extra) => (_jsxs("div", { className: "flex items-center justify-between gap-3", children: [_jsx(IconButton, { label: t('c.back'), onClick: back, children: _jsx(ChevronLeft, { "aria-hidden": true }) }), _jsx("span", { className: "text-[0.9375rem] font-semibold text-muted", children: t('rec.step', { n }) }), extra ?? _jsx("span", { className: "w-12" })] }));
    const engineLine = (_jsxs("p", { className: "m-0 flex items-center gap-2 text-sm text-muted", children: [_jsx(Info, { size: 16, "aria-hidden": true }), t(`rec.engine.${engine}`)] }));
    const unsure = words.filter((w) => w.p < UNSURE_P).length;
    // The record step's lavender wash starts at the very top, so the status bar strip takes its colour.
    useEffect(() => {
        if (step !== 'record')
            return;
        const root = document.documentElement.style;
        root.setProperty('--status-bg', 'var(--color-lav-soft)');
        return () => { root.removeProperty('--status-bg'); };
    }, [step]);
    return (_jsxs("div", { className: "fade-in mx-auto flex min-h-(--app-h) w-full max-w-[640px] flex-col gap-5 px-5 pt-10 pb-8 sm:px-8", children: [step === 'record' && (_jsxs("div", { className: "flex flex-1 flex-col items-center gap-5 text-center", children: [_jsx("div", { "aria-hidden": true, className: "pointer-events-none fixed inset-x-0 top-0 -z-10 h-[60dvh]", style: { background: 'linear-gradient(180deg, var(--color-lav-soft) 0%, transparent 100%)' } }), _jsxs("div", { className: "flex w-full items-center justify-between", children: [_jsxs(Button, { size: "sm", onClick: () => (recording && rec.elapsed > 5 ? setConfirmCancel(true) : cancelRecording()), children: [_jsx(X, { size: 20, "aria-hidden": true }), t('c.cancel')] }), recording && (_jsxs("span", { className: `flex h-9 items-center gap-2 rounded-full px-3.5 text-[0.9375rem] font-bold ${rec.state === 'paused' ? 'bg-sand text-sand-ink' : 'bg-rec-soft text-rec'}`, children: [_jsx("span", { className: `size-2.5 rounded-full ${rec.state === 'paused' ? 'bg-sand-ink' : 'bg-rec'}` }), rec.state === 'paused' ? t('rec.paused') : t('rec.recording')] }))] }), _jsxs("div", { className: "mt-2 flex flex-col gap-2", children: [_jsx("h1", { className: "m-0 text-2xl font-bold", children: promptIdx ? t(`prompt.${promptIdx}`) : t('rec.tellMe') }), _jsx("p", { className: "m-0 text-lg text-muted", children: t('rec.whatHappened') })] }), _jsx("div", { className: "my-3", children: _jsx(RecordButton, { size: 148, active: rec.state === 'recording', label: recording ? t('rec.stop') : t('rec.tapToStart'), onClick: recording ? onStop : onStart }) }), recording ? (_jsxs(_Fragment, { children: [_jsx("span", { className: "text-[2.75rem] font-bold tabular-nums", "aria-live": "off", children: fmtDuration(rec.elapsed) }), _jsx(Waveform, { meter: rec.meter }), live && (_jsxs("div", { className: "w-full rounded-[18px] border border-line bg-surface px-4 py-3 text-left text-[1.0625rem] text-muted", children: [_jsx(Label, { children: t('rec.liveText') }), live] })), _jsx("div", { className: "flex-1" }), _jsxs("div", { className: "grid w-full grid-cols-2 gap-3.5", children: [rec.state === 'paused'
                                        ? _jsxs(Button, { size: "lg", onClick: rec.resume, children: [_jsx(Play, { "aria-hidden": true }), t('rec.resume')] })
                                        : _jsxs(Button, { size: "lg", onClick: rec.pause, children: [_jsx(Pause, { "aria-hidden": true }), t('rec.pause')] }), _jsxs(Button, { size: "lg", variant: "dark", onClick: onStop, children: [_jsx(Square, { "aria-hidden": true }), t('rec.stop')] })] }), _jsx("span", { className: "text-[0.9375rem] text-muted", children: settings.handsFree ? t('rec.autoStop') : t('rec.yourSpace') })] })) : (_jsxs(_Fragment, { children: [_jsx("span", { className: "text-lg font-semibold text-primary", "aria-live": "polite", children: rec.state === 'requesting' ? t('rec.requesting') : t('rec.tapToStart') }), _jsxs("button", { onClick: () => startTyped('', 'typed'), className: "flex min-h-11 items-center gap-2 text-base font-semibold text-primary underline cursor-pointer", children: [_jsx(Keyboard, { size: 18, "aria-hidden": true }), t('home.typeInstead')] })] }))] })), step === 'processing' && (_jsxs("div", { className: "flex flex-1 flex-col items-center justify-center gap-6", "aria-live": "polite", children: [_jsxs("span", { className: "relative inline-flex size-24", "aria-hidden": true, children: [_jsx("span", { className: "pulse-ring absolute inset-0 rounded-full bg-primary/30" }), _jsx("span", { className: "breathe relative inline-flex size-full items-center justify-center rounded-full bg-primary text-on-primary shadow-[0_0_0_10px_var(--color-lav-soft)]", children: _jsx(Sparkles, { size: 40 }) })] }), _jsx("ol", { className: "m-0 flex list-none flex-col gap-3 p-0", children: ['rec.saving', 'rec.transcribing', 'rec.understanding'].map((k, i) => (_jsxs("li", { className: `flex items-center gap-3 text-lg transition-colors duration-300 ${i <= stage ? 'font-semibold text-ink' : 'text-muted'}`, children: [i < stage ? _jsx(Check, { size: 22, className: "pop text-sage-ink", "aria-hidden": true })
                                    : i === stage ? _jsx(Loader2, { size: 22, className: "animate-spin text-primary", "aria-hidden": true }) : _jsx("span", { className: "size-[22px]" }), t(k)] }, k))) }), partial && _jsx("p", { className: "m-0 w-full rounded-[18px] border border-line bg-surface px-4 py-3 text-left text-[1.0625rem] text-muted", children: partial })] })), step === 'confirm' && (_jsxs(_Fragment, { children: [header(2, () => (audio ? recordAgain() : navigate('/home'))), _jsxs("div", { className: "flex flex-col gap-1.5", children: [_jsx("h1", { className: "m-0 text-[1.75rem] leading-tight font-bold", children: editing && !audio ? t('confirm.typeTitle') : t('confirm.title') }), !editing && unsure > 0 && _jsx("p", { className: "m-0 text-[1.0625rem] text-muted", children: t('confirm.hint') })] }), _jsxs(Card, { className: "flex flex-col gap-4 p-5", children: [editing ? (_jsxs(_Fragment, { children: [_jsx("textarea", { value: text, onChange: (e) => { setText(e.target.value); setWords([]); }, rows: 6, autoFocus: true, placeholder: t('confirm.typePlaceholder'), "aria-label": t('confirm.typeTitle'), className: "w-full resize-y rounded-2xl border-[1.5px] border-line-strong bg-surface p-4 text-xl leading-relaxed text-ink outline-none focus:border-primary" }), _jsx(VoiceBar, { phase: voice.phase, meter: voice.meter, hint: t('type.voiceHint'), message: voiceMsg, onMic: dictate, onDone: voice.finish, micLabel: t('type.voiceMic') }), _jsx("p", { className: "m-0 text-sm text-muted", children: t('confirm.wisprTip') })] })) : (_jsx("p", { className: "m-0 text-[1.375rem] leading-relaxed font-medium", children: words.length ? words.map((w, i) => w.p < UNSURE_P ? (_jsx("button", { onClick: () => { setFixIdx(i); setFixValue(w.w); }, className: "mx-0.5 rounded-md bg-mark px-1 font-semibold text-mark-ink underline decoration-wavy decoration-[#C99400] underline-offset-[5px] cursor-pointer", children: w.w }, i)) : _jsxs("span", { children: [w.w, " "] }, i)) : text })), audio && _jsx("div", { className: "border-t border-line pt-3.5", children: _jsx(AudioPlayer, { blob: audio.blob, compact: true }) })] }), !editing && unsure > 0 && (_jsxs("div", { className: "flex items-start gap-3 rounded-2xl bg-warn px-4 py-3.5 text-warn-ink", children: [_jsx(Info, { className: "mt-0.5 shrink-0", "aria-hidden": true }), _jsx("span", { children: t('confirm.unsure', { n: unsure }) })] })), engineLine, !editing && _jsx(VoiceBar, { phase: voice.phase, meter: voice.meter, hint: t('confirm.voiceShort'), message: voiceMsg, onMic: askConfirm, onDone: voice.finish }), _jsx("div", { className: "flex-1" }), _jsxs("div", { className: "flex flex-col gap-3", children: [_jsxs(Button, { variant: "primary", size: "lg", disabled: !text.trim(), onClick: toReflect, children: [_jsx(Check, { "aria-hidden": true }), t('confirm.yes')] }), _jsxs("div", { className: "grid grid-cols-2 gap-3", children: [_jsxs(Button, { onClick: () => setEditing((e) => !e), children: [_jsx(Pencil, { size: 20, "aria-hidden": true }), editing ? t('c.done') : t('confirm.editText')] }), _jsxs(Button, { onClick: recordAgain, children: [_jsx(RotateCcw, { size: 20, "aria-hidden": true }), t('confirm.recordAgain')] })] })] })] })), step === 'reflect' && ai && (_jsxs(_Fragment, { children: [header(3, () => setStep('confirm'), _jsxs(Chip, { tone: "sand", children: [_jsx(Sparkles, { size: 14, "aria-hidden": true }), ai.mode === 'gemini' ? t('reflect.gemini') : t('reflect.onDevice')] })), inCrisis(text) && _jsx(SupportCard, {}), _jsxs(Card, { className: "ai-glow rise flex flex-col gap-3 p-5", children: [_jsx(Label, { children: t('reflect.understood') }), _jsx("input", { value: ai.title, onChange: (e) => setAi({ ...ai, title: e.target.value }), "aria-label": t('reflect.titleLabel'), className: "rise rounded-xl border-[1.5px] border-transparent bg-transparent px-1 text-[1.375rem] font-bold text-ink outline-none hover:border-line focus:border-primary", style: { '--d': '120ms' } }), _jsx("p", { className: "rise m-0 text-base text-body", style: { '--d': '200ms' }, children: summarize(text) }), _jsxs("div", { className: "rise-kids flex flex-wrap gap-2", style: { '--d': '280ms' }, children: [(showAllEmotions ? EMOTIONS : ai.emotions).map((e) => (_jsx("button", { "aria-pressed": ai.emotions.includes(e), onClick: () => setAi({ ...ai, emotions: ai.emotions.includes(e) ? ai.emotions.filter((x) => x !== e) : [...ai.emotions, e] }), className: `cursor-pointer rounded-full ${ai.emotions.includes(e) ? '' : 'opacity-50'}`, children: _jsx(EmotionChip, { emotion: e }) }, e))), _jsx("button", { onClick: () => setShowAllEmotions((s) => !s), className: "h-9 rounded-full border-[1.5px] border-dashed border-line-strong px-3.5 text-[0.9375rem] font-medium text-muted cursor-pointer", children: showAllEmotions ? t('c.done') : ai.emotions.length ? `${t('c.edit')} ${t('reflect.emotions').toLowerCase()}` : `${t('reflect.emotions')}: ${t('c.notMentioned')}` })] }), _jsxs("div", { className: "rise-kids flex flex-wrap items-center gap-2", style: { '--d': '420ms' }, children: [_jsxs("select", { value: ai.category ?? '', onChange: (e) => setAi({ ...ai, category: e.target.value || null }), "aria-label": t('reflect.category'), className: "h-9 rounded-full border-0 bg-blue px-3.5 text-[0.9375rem] font-semibold text-blue-ink cursor-pointer", children: [_jsxs("option", { value: "", children: [t('reflect.category'), ": ", t('c.notMentioned')] }), CATEGORIES.map((c) => _jsx("option", { value: c, children: t(`cat.${c}`) }, c))] }), ai.people.map((p) => (_jsxs("span", { className: "inline-flex h-9 items-center gap-1.5 rounded-full bg-lav px-3 text-[0.9375rem] font-semibold text-lav-ink", children: [_jsx(UserRound, { size: 14, "aria-hidden": true }), p, _jsx("button", { "aria-label": `${t('c.delete')} ${p}`, onClick: () => setAi({ ...ai, people: ai.people.filter((x) => x !== p) }), className: "cursor-pointer", children: _jsx(X, { size: 14 }) })] }, p))), ai.place ? _jsxs(Chip, { tone: "blue", children: [t('reflect.place'), ": ", ai.place] }) : _jsxs(Chip, { dashed: true, children: [t('reflect.place'), ": ", t('c.notMentioned')] })] })] }), _jsxs("div", { className: "flex flex-col gap-2.5", children: [questions.slice(0, Math.min(fuIdx + 1, questions.length)).map((q, i) => {
                                const a = answers.find((x) => x.question === q);
                                return (_jsxs("div", { className: "flex flex-col gap-2.5", children: [_jsx(Bubble, { children: q }), a && _jsxs(_Fragment, { children: [_jsx("div", { className: "max-w-[85%] self-end rounded-[20px_20px_6px_20px] border border-line bg-surface px-4 py-3.5 text-[1.0625rem]", children: a.answer }), _jsx(Bubble, { soft: true, children: t('reflect.ack') })] }), i === fuIdx && _jsx("span", { className: "text-center text-sm text-muted", children: t('reflect.question', { n: i + 1, total: questions.length }) })] }, q));
                            }), fuIdx >= questions.length && _jsx(Bubble, { soft: true, children: t('reflect.done') })] }), fuIdx < questions.length && _jsx(VoiceBar, { phase: voice.phase, meter: voice.meter, hint: t('reflect.voiceShort'), message: voiceMsg, onMic: askFollowUp, onDone: voice.finish }), fuIdx < questions.length ? (_jsxs("div", { className: "flex flex-col gap-3", children: [_jsx("textarea", { value: fuText, onChange: (e) => setFuText(e.target.value), rows: 2, placeholder: t('reflect.answerPlaceholder'), "aria-label": t('reflect.answerPlaceholder'), className: "w-full rounded-2xl border-[1.5px] border-line-strong bg-surface p-3.5 text-lg text-ink outline-none focus:border-primary" }), _jsxs("div", { className: "flex items-center gap-3", children: [_jsxs(Button, { className: "flex-1", size: "lg", onClick: () => nextQuestion(true), children: [_jsx(SkipForward, { size: 20, "aria-hidden": true }), t('c.skip')] }), _jsx(RecordButton, { size: 84, active: voice.phase === 'listening', label: t('reflect.answerVoice'), onClick: () => (voice.phase === 'listening' ? voice.finish() : askFollowUp()), icon: voice.phase === 'thinking' ? _jsx(Loader2, { className: "animate-spin", size: 30 }) : voice.phase === 'listening' ? _jsx(Square, { size: 28, fill: "currentColor" }) : undefined }), _jsx(Button, { className: "flex-1", size: "lg", variant: "dark", disabled: !fuText.trim(), onClick: () => nextQuestion(false), children: t('c.next') })] })] })) : (_jsx(Button, { variant: "primary", size: "lg", onClick: () => setStep('review'), children: t('c.next') }))] })), step === 'review' && ai && (_jsxs(_Fragment, { children: [header(4, () => setStep('reflect')), _jsxs("div", { children: [_jsx("h1", { className: "m-0 text-[1.75rem] leading-tight font-bold", children: t('review.ready') }), _jsx("p", { className: "m-0 text-[1.0625rem] text-muted", children: t('review.askSave') })] }), _jsxs(Card, { className: "flex flex-col gap-3.5 p-5", children: [_jsxs("div", { children: [_jsx("h2", { className: "m-0 text-[1.375rem] font-bold", children: ai.title }), _jsxs("span", { className: "text-[0.9375rem] text-muted", children: [new Date().toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }), audio && ` · ${fmtDuration(audio.durationSec)}`] })] }), audio && _jsx(AudioPlayer, { blob: audio.blob, compact: true }), _jsxs("div", { className: "flex flex-wrap gap-2", children: [ai.emotions.map((e) => _jsx(EmotionChip, { emotion: e, size: "sm" }, e)), ai.category && _jsx(Chip, { children: t(`cat.${ai.category}`) }), ai.people.map((p) => _jsx(Chip, { tone: "lav", children: p }, p))] }), _jsxs("div", { className: "border-t border-line pt-3", children: [_jsx(Label, { children: t('review.whatYouSaid') }), _jsx("p", { className: "m-0 mt-1 text-[1.0625rem]", children: text })] }), answers.map((a) => (_jsxs("div", { children: [_jsx(Label, { children: t('review.followUp') }), _jsx("p", { className: "m-0 mt-1 text-[0.9375rem] text-muted", children: a.question }), _jsx("p", { className: "m-0 text-[1.0625rem]", children: a.answer })] }, a.question))), _jsxs("div", { className: "rounded-2xl bg-soft px-3.5 py-3", children: [_jsx(Label, { children: t('review.summary') }), _jsx("p", { className: "m-0 mt-1 text-base text-body", children: summarize(text) })] })] }), _jsx(VoiceBar, { phase: voice.phase, meter: voice.meter, hint: t('review.voiceShort'), message: voiceMsg, onMic: askSave, onDone: voice.finish }), _jsx("div", { className: "flex-1" }), _jsxs("div", { className: "flex flex-col gap-3", children: [_jsxs(Button, { variant: "primary", size: "lg", onClick: save, children: [_jsx(Check, { "aria-hidden": true }), t('review.saveMemory')] }), _jsxs("div", { className: "grid grid-cols-2 gap-3", children: [_jsx(Button, { onClick: () => { setEditing(true); setStep('confirm'); }, children: t('c.edit') }), _jsx(Button, { variant: "danger", onClick: () => setConfirmDiscard(true), children: t('c.discard') })] })] })] })), _jsx(ProblemSheet, { open: problem === 'silence', icon: _jsx(VolumeX, { size: 28 }), title: t('p.silenceTitle'), body: t('p.silence'), actions: _jsxs(_Fragment, { children: [_jsx(Button, { variant: "primary", onClick: recordAgain, children: t('c.tryAgain') }), _jsx(Button, { onClick: typeLive, children: t('c.typeInstead') })] }) }), _jsx(ProblemSheet, { open: problem === 'noisy', icon: _jsx(AudioLines, { size: 28 }), title: t('p.noisyTitle'), body: t('p.noisy'), actions: _jsxs(_Fragment, { children: [_jsx(Button, { variant: "primary", onClick: recordAgain, children: t('confirm.recordAgain') }), _jsx(Button, { onClick: () => { setProblem(null); setEditing(false); setStep('confirm'); }, children: t('p.keepEdit') })] }) }), _jsx(ProblemSheet, { open: problem === 'network', icon: _jsx(WifiOff, { size: 28 }), title: t('p.networkTitle'), body: t('p.network'), actions: _jsxs(_Fragment, { children: [_jsx(Button, { variant: "primary", onClick: () => audio && runTranscribe(audio.blob, stats), children: t('c.retry') }), _jsx(Button, { onClick: typeLive, children: t('c.typeInstead') })] }) }), _jsx(ProblemSheet, { open: problem === 'audio', icon: _jsx(AudioLines, { size: 28 }), title: t('p.audioTitle'), body: t('p.audio'), actions: _jsxs(_Fragment, { children: [_jsx(Button, { variant: "primary", onClick: recordAgain, children: t('confirm.recordAgain') }), _jsx(Button, { onClick: typeLive, children: t('c.typeInstead') })] }) }), _jsx(ProblemSheet, { open: problem === 'denied', icon: _jsx(MicOff, { size: 28 }), title: t('p.deniedTitle'), body: t('p.denied'), onClose: () => { setProblem(null); rec.setError(null); }, actions: _jsx(Button, { variant: "primary", onClick: () => { rec.setError(null); startTyped('', 'typed'); }, children: t('c.typeInstead') }) }), _jsx(ProblemSheet, { open: problem === 'unsupported', icon: _jsx(Mic, { size: 28 }), title: t('p.unsupportedTitle'), body: t('p.unsupported'), onClose: () => { setProblem(null); rec.setError(null); }, actions: _jsx(Button, { variant: "primary", onClick: () => { rec.setError(null); startTyped('', 'typed'); }, children: t('c.typeInstead') }) }), _jsxs(Sheet, { open: fixIdx !== null, onClose: () => setFixIdx(null), label: t('confirm.fixWord'), children: [_jsx("h2", { className: "m-0 mb-3 text-xl font-bold", children: t('confirm.fixWord') }), _jsx("input", { value: fixValue, onChange: (e) => setFixValue(e.target.value), autoFocus: true, "aria-label": t('confirm.fixWord'), className: "mb-4 w-full rounded-2xl border-[1.5px] border-line-strong bg-surface p-3.5 text-xl text-ink outline-none focus:border-primary" }), _jsxs("div", { className: "grid grid-cols-2 gap-3", children: [_jsx(Button, { variant: "danger", onClick: () => applyWords(words.filter((_, i) => i !== fixIdx)), children: t('confirm.removeWord') }), _jsx(Button, { variant: "primary", onClick: () => applyWords(words.map((x, i) => (i === fixIdx ? { w: fixValue.trim(), p: 1 } : x)).filter((x) => x.w)), children: t('c.save') })] })] }), _jsx(ConfirmSheet, { open: confirmCancel, title: t('rec.cancelConfirm'), body: t('rec.cancelBody'), confirmLabel: t('c.discard'), onCancel: () => setConfirmCancel(false), onConfirm: cancelRecording }), _jsx(ConfirmSheet, { open: confirmDiscard, title: t('review.discardTitle'), body: t('review.discardBody'), confirmLabel: t('c.discard'), onCancel: () => setConfirmDiscard(false), onConfirm: discard })] }, step));
}
function Bubble({ children, soft }) {
    return (_jsxs("div", { className: "flex items-end gap-2.5", children: [_jsx("span", { className: `flex size-9 shrink-0 items-center justify-center rounded-full ${soft ? '' : 'bg-primary text-on-primary'}`, "aria-hidden": true, children: !soft && _jsx(Sparkles, { size: 16 }) }), _jsx("div", { className: `rounded-[20px_20px_20px_6px] bg-lav-soft px-4 py-3.5 text-lg leading-snug ${soft ? 'text-[1.0625rem]' : 'font-medium'}`, children: children })] }));
}
