import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, Mic, MicOff, Square, Volume2 } from 'lucide-react';
import { translate, useT } from '../i18n';
import { Button, Label, ProblemSheet, VoiceBar, Waveform } from '../components/ui';
import { intentOf } from '../lib/intents';
import { useListen } from '../lib/useListen';
import { LANGUAGES, UI_LANGS, langInfo } from '../lib/languages';
import { useRecorder } from '../lib/recorder';
import { navigate } from '../lib/router';
import { updateSettings, useAppState } from '../lib/store';
import { transcribeBlob } from '../lib/transcribe';
import { say, speak, stopSpeaking } from '../lib/tts';
export function Welcome() {
    const { t } = useT();
    const { settings } = useAppState();
    const rec = useRecorder();
    const [phase, setPhase] = useState('idle');
    const [heard, setHeard] = useState(null);
    const [picking, setPicking] = useState(false);
    const [uiPick, setUiPick] = useState(null);
    const [byVoice, setByVoice] = useState(false);
    const stopping = useRef(false);
    const voice = useListen();
    const convo = useRef(0); // bumps on any manual action, which ends the spoken conversation
    const finishRef = useRef(() => { });
    finishRef.current = finishSample;
    async function finishSample() {
        if (stopping.current)
            return;
        stopping.current = true;
        const res = await rec.stop();
        stopping.current = false;
        if (!res)
            return;
        setPhase('detecting');
        try {
            const r = await transcribeBlob(res.blob, LANGUAGES.map((l) => l.code));
            if (r.silent || !r.detectedLanguage)
                throw new Error('nothing heard');
            const code = LANGUAGES.some((l) => l.code === r.detectedLanguage) ? r.detectedLanguage : 'en';
            setHeard(code);
            setByVoice(true);
            updateSettings({ speechLang: code, appLang: UI_LANGS.includes(code) ? code : 'en' });
            setPhase('detected');
            converse(code);
        }
        catch {
            setPhase('failed');
            setPicking(true);
        }
    }
    useEffect(() => () => { convo.current++; stopSpeaking(); }, []);
    /** Spoken setup: says "I heard Tamil. Continue in Tamil?" — the person taps the mic to answer, or taps a language. */
    async function converse(code) {
        const id = ++convo.current;
        const alive = () => convo.current === id;
        const talk = async (text) => { if (alive())
            await say(text); return alive(); };
        let ui = UI_LANGS.includes(code) ? code : 'en';
        if (code !== 'en' && UI_LANGS.includes(code)) {
            await talk(translate(ui, 'welcome.askContinue', { lang: langInfo(code).native }));
        }
        else if (code !== 'en') {
            await talk(translate('en', 'welcome.needsKey', { lang: langInfo(code).english }));
        }
    }
    /** After a tap: hear "yes" / "English" and set the app language. Recording still waits for Start Recording. */
    async function answerContinue() {
        if (!heard)
            return;
        const reply = await voice.listen([heard, 'en'], heard, { silenceMs: 1200, noSpeechMs: 6000, maxMs: 8000 }).catch(() => null);
        if (reply === undefined)
            return;
        const intent = intentOf(reply?.text, ['english', 'no', 'yes', 'native']);
        if (!intent)
            return;
        const ui = intent === 'english' || intent === 'no' ? 'en' : heard;
        setUiPick(ui);
        updateSettings({ appLang: ui });
        say(translate(ui, 'welcome.letsBegin'));
    }
    function stopConversation() { convo.current++; voice.cancel(); stopSpeaking(); }
    async function onMic() {
        if (phase === 'listening')
            return finishSample();
        stopConversation();
        // Stops by itself once you pause after saying a few words.
        if (await rec.start({ silenceMs: 1500, noSpeechMs: 7000, maxMs: 8000, onAuto: () => finishRef.current() }))
            setPhase('listening');
    }
    function choose(code) {
        stopConversation();
        setHeard(code);
        setByVoice(false);
        setUiPick(null);
        updateSettings({ speechLang: code, appLang: UI_LANGS.includes(code) ? code : 'en' });
        setPicking(false);
        setPhase('detected');
    }
    function begin(to) {
        stopConversation();
        updateSettings({ onboarded: true });
        navigate(to);
    }
    const native = heard ? langInfo(heard) : null;
    const appChoices = heard === 'en' || !heard ? ['en', 'ta'] : [heard, 'en'];
    return (_jsxs("div", { className: "mx-auto flex min-h-(--app-h) w-full max-w-[520px] flex-col gap-5 px-6 pt-12 pb-8", children: [_jsxs("div", { className: "flex items-center justify-between", children: [_jsxs("div", { className: "flex items-center gap-2.5", children: [_jsx("span", { className: "flex size-10 items-center justify-center rounded-xl bg-primary text-on-primary", children: _jsx(Mic, { size: 22, "aria-hidden": true }) }), _jsx("span", { className: "text-xl font-bold", children: t('app.name') })] }), _jsxs(Button, { size: "sm", onClick: () => speak(`${t('welcome.title')} ${t('welcome.body')}`), children: [_jsx(Volume2, { size: 20, "aria-hidden": true }), t('c.readAloud')] })] }), _jsxs("div", { className: "flex flex-col gap-3", children: [_jsx("h1", { className: "m-0 text-[2rem] leading-tight font-bold tracking-tight", children: t('welcome.title') }), _jsx("p", { className: "m-0 text-lg text-muted", children: t('welcome.body') })] }), _jsxs("section", { className: "flex flex-col gap-4 rounded-3xl border border-line bg-surface p-5", children: [_jsx(Label, { children: t('welcome.quickSetup') }), _jsxs("div", { className: "flex items-center gap-4", children: [_jsx("button", { onClick: onMic, disabled: phase === 'detecting', "aria-label": phase === 'listening' ? t('rec.stop') : t('welcome.tapSay'), className: "flex size-[72px] shrink-0 items-center justify-center rounded-full text-white shadow-[0_0_0_8px_var(--color-lav-soft)] cursor-pointer disabled:opacity-60", style: { background: phase === 'listening' ? 'var(--color-ink)' : 'var(--color-primary)' }, children: phase === 'detecting' ? _jsx(Loader2, { className: "animate-spin", size: 30 }) : phase === 'listening' ? _jsx(Square, { size: 26, fill: "currentColor" }) : _jsx(Mic, { size: 32 }) }), _jsx("span", { className: "text-lg leading-snug font-semibold", "aria-live": "polite", children: phase === 'listening' ? t('welcome.listening') : phase === 'detecting' ? t('welcome.detecting') : t('welcome.tapOnce') })] }), phase === 'listening' && _jsx(Waveform, { meter: rec.meter, bars: 24, height: 40 }), phase === 'failed' && _jsx("p", { className: "m-0 rounded-2xl bg-warn px-4 py-3 text-base text-warn-ink", children: t('welcome.detectFailed') }), native && phase === 'detected' && (_jsxs("div", { className: "flex items-center gap-3.5 rounded-[20px] border-2 border-primary bg-lav-soft px-4 py-3.5", children: [_jsx("span", { className: "flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary", children: _jsx(Check, { size: 18, strokeWidth: 3 }) }), _jsxs("span", { className: "flex flex-col", children: [_jsx(Label, { children: byVoice ? t('welcome.weHeard') : t('set.speechLang') }), _jsxs("span", { className: "text-2xl font-bold", children: [native.native, native.code !== 'en' && _jsxs("span", { className: "ml-2 text-[1.0625rem] font-semibold text-lav-ink", children: ["\u00B7 ", native.english] })] })] })] })), phase === 'detected' && heard && heard !== 'en' && UI_LANGS.includes(heard) && (_jsx(VoiceBar, { phase: voice.phase, meter: voice.meter, hint: t('welcome.askContinue', { lang: native?.native ?? '' }), message: null, onMic: answerContinue, onDone: voice.finish })), phase === 'detected' && (_jsxs("div", { className: "flex flex-col gap-2", children: [_jsx(Label, { children: t('welcome.appLanguage') }), _jsx("div", { className: "grid grid-cols-2 gap-2.5", children: appChoices.map((code) => {
                                    const selected = uiPick ? uiPick === code : settings.appLang === code;
                                    return (_jsx("button", { "aria-pressed": selected, onClick: () => { stopConversation(); setUiPick(code); updateSettings({ appLang: UI_LANGS.includes(code) ? code : 'en' }); }, className: `min-h-13 rounded-2xl text-lg font-bold cursor-pointer ${selected ? 'border-[2.5px] border-primary bg-lav-soft' : 'border-[1.5px] border-line-strong bg-surface'}`, children: langInfo(code).native }, code));
                                }) }), heard && uiPick === heard && !UI_LANGS.includes(heard) && _jsx("p", { className: "m-0 text-[0.9375rem] text-muted", children: t('welcome.needsKey', { lang: langInfo(heard).english }) })] }))] }), picking && (_jsxs("section", { className: "flex flex-col gap-2", "aria-label": t('welcome.chooseLanguage'), children: [_jsx(Label, { children: t('welcome.chooseLanguage') }), _jsx("div", { className: "grid grid-cols-2 gap-2.5", children: LANGUAGES.map((l) => (_jsxs("button", { onClick: () => choose(l.code), className: "flex min-h-[60px] flex-col items-start justify-center rounded-2xl border-[1.5px] border-line-strong bg-surface px-4 text-left cursor-pointer hover:bg-soft", children: [_jsx("span", { className: "text-lg font-bold", children: l.native }), l.native !== l.english && _jsx("span", { className: "text-sm text-muted", children: l.english })] }, l.code))) })] })), _jsx("div", { className: "flex-1" }), _jsxs("div", { className: "flex flex-col gap-2.5", children: [_jsxs(Button, { variant: "primary", size: "lg", onClick: () => begin('/record?auto=1'), children: [_jsx(Mic, { size: 26, "aria-hidden": true }), t('welcome.startRecording')] }), !picking && (_jsx("button", { onClick: () => setPicking(true), className: "min-h-11 text-base font-semibold text-primary underline cursor-pointer", children: phase === 'detected' ? t('welcome.notRight') : t('welcome.skipSetup') })), _jsxs("p", { className: "m-0 text-center text-[0.9375rem] text-muted", children: [t('welcome.micNote'), _jsx("br", {}), t('welcome.storageNote')] })] }), _jsx(ProblemSheet, { open: rec.error === 'denied' || rec.error === 'unsupported' || rec.error === 'failed', icon: _jsx(MicOff, { size: 28 }), title: t(rec.error === 'denied' ? 'p.deniedTitle' : 'p.unsupportedTitle'), body: t('welcome.detectFailed'), onClose: () => { rec.setError(null); setPicking(true); }, actions: _jsx(Button, { variant: "primary", onClick: () => { rec.setError(null); setPicking(true); }, children: t('welcome.chooseLanguage') }) })] }));
}
