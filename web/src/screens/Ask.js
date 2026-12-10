import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from 'react';
import { Loader2, Mic, Sparkles, Square, Volume2 } from 'lucide-react';
import { useT } from '../i18n';
import { Page } from '../components/Layout';
import { Card, Label, toast } from '../components/ui';
import { CANDIDATES } from '../lib/languages';
import { answer, textOf } from '../lib/memoryAI';
import { navigate, useRoute } from '../lib/router';
import { getState, updateSettings, useAppState } from '../lib/store';
import { TranscribeError } from '../lib/transcribe';
import { useListen } from '../lib/useListen';
import { say, speak, stopSpeaking } from '../lib/tts';
import { inCrisis } from '../lib/safety';
import { SupportCard } from '../components/SupportCard';
import { apiUrl } from '../lib/api';
export function Ask() {
    const { t, locale } = useT();
    const { memories: all, settings } = useAppState();
    const memories = all.filter((m) => m.status !== 'hidden'); // hidden memories never reach Ask or the AI
    const voice = useListen();
    const [turns, setTurns] = useState([]);
    const [input, setInput] = useState('');
    const [busy, setBusy] = useState(false);
    const endRef = useRef(null);
    useEffect(() => () => stopSpeaking(), []);
    useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [turns]);
    useEffect(() => { if (voice.error)
        toast(t('p.denied')); }, [voice.error, t]);
    // A question handed over from another screen (#/ask?q=...) is asked once, then cleared from the address.
    const handed = useRoute().query.get('q');
    useEffect(() => { if (handed) {
        navigate('/ask');
        ask(handed);
    } }, [handed]); // eslint-disable-line react-hooks/exhaustive-deps
    async function ask(question) {
        const q = question.trim();
        if (!q)
            return;
        setInput('');
        setBusy(true);
        updateSettings({ asked: getState().settings.asked + 1 });
        if (inCrisis(q)) { // stays on the phone: no Gemini, no memory search, just care and helplines
            setBusy(false);
            setTurns((ts) => [...ts, { id: Date.now(), question: q, text: t('safety.spoken'), matches: [], support: true }]);
            say(t('safety.spoken'));
            return;
        }
        const local = answer(q, memories);
        let text;
        let matches;
        try {
            // AI answer grounded only in saved memories: local matches first, then the most recent ones.
            const pool = [...local.matches, ...memories.filter((m) => !local.matches.includes(m))].slice(0, 80);
            const res = await fetch(apiUrl('/api/answer'), {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    question: q, replyLang: settings.speechLang, today: new Date().toDateString(),
                    memories: pool.map((m) => ({
                        id: m.id, date: new Date(m.memoryDate).toDateString(), title: m.ai.title,
                        text: textOf(m).slice(0, 600), emotions: m.ai.emotions, place: m.ai.place,
                    })),
                }),
                signal: AbortSignal.timeout(9000),
            });
            if (!res.ok)
                throw new Error(String(res.status));
            const ai = await res.json();
            text = ai.answer;
            matches = ai.memoryIds.map((id) => memories.find((m) => m.id === id)).filter(Boolean);
        }
        catch {
            // No Gemini key or Gemini unavailable: a templated answer from the same saved memories.
            const n = local.matches.length;
            const what = [local.emotion && t(`emo.${local.emotion}`).toLowerCase(), n === 1 ? t('ask.memory') : t('ask.memories')].filter(Boolean).join(' ');
            const when = local.range ? t(`range.${local.range.key}`) : '';
            text = n ? `${t('ask.found', { n, what, when }).replace(/\s+\./, '.').replace(/\s+/g, ' ')} ${t('ask.which')}` : t('ask.none');
            matches = local.matches;
        }
        setBusy(false);
        setTurns((ts) => [...ts, { id: Date.now(), question: q, text, matches: matches.slice(0, 6) }]);
        say(text);
    }
    async function onMic() {
        if (voice.phase === 'listening')
            return voice.finish();
        if (voice.phase !== 'idle')
            return;
        try {
            const heard = await voice.listen(CANDIDATES, settings.speechLang, { silenceMs: 1500, noSpeechMs: 7000, maxMs: 20000 });
            if (heard)
                ask(heard.text);
            else if (heard === null)
                toast(t('p.silence'));
        }
        catch (e) {
            if (e instanceof TranscribeError)
                toast(t('p.network')); // mic problems are shown by the voice.error effect
        }
    }
    function rate(id, yes) {
        const s = getState().settings;
        updateSettings(yes ? { helpfulYes: s.helpfulYes + 1 } : { helpfulNo: s.helpfulNo + 1 });
        setTurns((ts) => ts.map((x) => (x.id === id ? { ...x, rated: true } : x)));
    }
    const recording = voice.phase === 'listening';
    const thinking = busy || voice.phase === 'thinking';
    return (_jsxs(Page, { className: "min-h-[calc(var(--app-h)-112px)] lg:min-h-[calc(100dvh-40px)]", children: [_jsxs("div", { children: [_jsx("h1", { className: "m-0 text-[1.75rem] font-bold lg:text-[2.125rem]", children: t('nav.askLong') }), _jsx("p", { className: "m-0 text-base text-muted lg:text-lg", children: t('ask.subtitle') })] }), _jsxs("div", { className: "flex flex-col gap-4", "aria-live": "polite", children: [turns.map((turn) => (_jsxs("div", { className: "fade-up flex flex-col gap-3", children: [_jsx("div", { className: "max-w-[85%] self-end rounded-[20px_20px_6px_20px] bg-primary px-4 py-3.5 text-lg text-on-primary", children: turn.question }), _jsxs(Card, { className: "flex flex-col gap-3 p-4", children: [_jsxs("span", { className: "flex items-center gap-1.5 text-sm font-bold text-primary", children: [_jsx(Sparkles, { size: 14, "aria-hidden": true }), t('app.name')] }), _jsx("span", { className: "text-lg leading-snug", children: turn.text }), turn.support && _jsx(SupportCard, {}), turn.matches.length > 0 && (_jsx("div", { className: "grid grid-cols-1 gap-2 sm:grid-cols-2", children: turn.matches.map((m) => (_jsxs("a", { href: `#/memory/${m.id}`, className: "flex min-h-13 items-center justify-between gap-3 rounded-[14px] bg-soft px-4 py-2.5 text-ink no-underline hover:bg-lav", children: [_jsx("span", { className: "min-w-0 text-base font-bold", children: m.ai.title }), _jsx("span", { className: "shrink-0 text-sm text-muted", children: new Date(m.memoryDate).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' }) })] }, m.id))) })), _jsxs("div", { className: "flex flex-wrap items-center gap-2 pt-1", children: [_jsxs("button", { onClick: () => speak(turn.text), className: "flex h-10 items-center gap-1.5 rounded-full border-[1.5px] border-line-strong px-3 text-sm font-semibold cursor-pointer", children: [_jsx(Volume2, { size: 16, "aria-hidden": true }), t('c.readAloud')] }), _jsx("span", { className: "flex-1" }), turn.rated ? _jsx("span", { className: "text-sm text-muted", children: t('ask.thanks') }) : (_jsxs(_Fragment, { children: [_jsx("span", { className: "text-sm text-muted", children: t('ask.helpful') }), _jsx("button", { onClick: () => rate(turn.id, true), className: "h-10 rounded-full border-[1.5px] border-line-strong px-3.5 text-sm font-semibold cursor-pointer", children: t('c.yes') }), _jsx("button", { onClick: () => rate(turn.id, false), className: "h-10 rounded-full border-[1.5px] border-line-strong px-3.5 text-sm font-semibold cursor-pointer", children: t('c.no') })] }))] })] })] }, turn.id))), thinking && _jsxs("p", { className: "m-0 flex items-center gap-2 text-muted", children: [_jsx(Loader2, { className: "animate-spin", size: 18 }), t('ask.thinking')] }), _jsx("div", { ref: endRef })] }), turns.length === 0 && (_jsxs("div", { className: "flex flex-col items-start gap-2", children: [_jsx(Label, { children: t('ask.tryAsking') }), ['ask.s0', 'ask.s1', 'ask.s2'].map((k) => (_jsx("button", { onClick: () => ask(t(k)), className: "press min-h-11 rounded-full border-[1.5px] border-line-strong bg-surface px-4 py-2 text-left text-[0.9375rem] font-semibold text-ink cursor-pointer hover:bg-soft", children: t(k) }, k)))] })), _jsx("form", { onSubmit: (e) => { e.preventDefault(); ask(input); }, className: "sticky bottom-[100px] mt-auto bg-ivory py-2 lg:bottom-4", children: _jsxs("div", { className: "flex items-center gap-2 rounded-full border-[1.5px] border-line-strong bg-surface py-1.5 pr-1.5 pl-5 focus-within:border-primary", children: [_jsx("input", { value: input, onChange: (e) => setInput(e.target.value), placeholder: recording ? t('ask.listening') : t('ask.placeholder'), "aria-label": t('ask.placeholder'), className: "min-h-12 min-w-0 flex-1 border-0 bg-transparent text-[1.0625rem] text-ink outline-none" }), _jsxs("span", { className: "relative inline-flex", children: [recording && _jsx("span", { className: "pulse-ring absolute inset-0 rounded-full bg-primary/40", "aria-hidden": true }), _jsx("button", { type: "button", onClick: onMic, "aria-label": recording ? t('rec.stop') : t('ask.placeholder'), title: recording ? t('rec.stop') : t('ask.placeholder'), className: `press relative flex size-12 items-center justify-center rounded-full text-on-primary cursor-pointer ${recording ? 'bg-ink' : 'bg-primary'}`, children: thinking ? _jsx(Loader2, { className: "animate-spin", size: 22, "aria-hidden": true }) : recording ? _jsx(Square, { size: 18, fill: "currentColor", "aria-hidden": true }) : _jsx(Mic, { size: 22, "aria-hidden": true }) })] })] }) })] }));
}
