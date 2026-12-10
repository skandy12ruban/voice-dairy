import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useState } from 'react';
import { ChevronRight, Mic, Sparkles } from 'lucide-react';
import { useT } from '../i18n';
import { Page, stickyHeader } from '../components/Layout';
import { MemoryThumb } from '../components/Photos';
import { Card, EmotionChip, RecordButton, emotionTone, fmtDuration } from '../components/ui';
import { textOf } from '../lib/memoryAI';
import { navigate } from '../lib/router';
import { useAppState } from '../lib/store';
const PROMPTS = 8;
export function streakDays(memories, now = new Date()) {
    const days = new Set(memories.map((m) => new Date(m.memoryDate).toDateString()));
    let n = 0;
    const d = new Date(now);
    if (!days.has(d.toDateString()))
        d.setDate(d.getDate() - 1); // today not recorded yet doesn't break the streak
    while (days.has(d.toDateString())) {
        n++;
        d.setDate(d.getDate() - 1);
    }
    return n;
}
export function Home() {
    const { t, locale } = useT();
    const { memories, settings } = useAppState();
    const [prompt, setPrompt] = useState(() => new Date().getDate() % PROMPTS);
    useEffect(() => {
        const id = setInterval(() => setPrompt((n) => (n + 1) % PROMPTS), 6000);
        return () => clearInterval(id);
    }, []);
    const hour = new Date().getHours();
    const greet = t(hour < 12 ? 'home.morning' : hour < 17 ? 'home.afternoon' : 'home.evening');
    const weekAgo = Date.now() - 7 * 864e5;
    const shown = memories.filter((m) => !m.status);
    const thisWeek = shown.filter((m) => +new Date(m.memoryDate) > weekAgo).length;
    const streak = streakDays(memories); // archived/hidden days were still recorded
    const recent = shown.slice(0, 3);
    const promptText = t(`prompt.${prompt}`);
    return (_jsxs(Page, { wide: true, children: [_jsx("header", { className: stickyHeader, children: _jsxs("div", { children: [_jsx("span", { className: "text-[0.9375rem] text-muted", children: new Date().toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' }) }), _jsxs("h1", { className: "m-0 text-[1.625rem] font-bold tracking-tight lg:text-4xl", children: [greet, settings.userName && `, ${settings.userName}`] })] }) }), _jsxs("div", { className: "grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start", children: [_jsxs("div", { className: "flex min-w-0 flex-col gap-5", children: [_jsxs(Card, { className: "flex flex-col items-center gap-3 p-6 text-center lg:p-8", children: [_jsxs("div", { className: "flex w-full flex-col items-center gap-1.5 pb-2", children: [_jsxs("span", { className: "flex items-center gap-1.5 text-base font-semibold text-primary", children: [_jsx(Sparkles, { size: 16, "aria-hidden": true }), t('home.needIdea')] }), _jsx("span", { className: "fade-in flex min-h-[2.75em] items-center text-lg leading-snug text-body", children: promptText }, prompt)] }), _jsx("div", { className: "pt-3", children: _jsx(RecordButton, { size: 128, label: t('home.tapToRecord'), onClick: () => navigate('/record?auto=1') }) }), _jsx("span", { className: "pt-3 text-lg font-bold", children: t('home.tapToRecord') }), memories.length === 0 && _jsx("span", { className: "text-base text-muted", children: t('home.firstTime') })] }), _jsxs("div", { className: "flex flex-wrap gap-2.5", children: [streak > 0 && _jsx("span", { className: "rounded-full bg-sage px-3.5 py-1.5 text-[0.9375rem] font-bold text-sage-ink", children: t('home.streak', { n: streak }) }), _jsx("span", { className: "rounded-full bg-lav px-3.5 py-1.5 text-[0.9375rem] font-semibold text-lav-ink", children: t('home.thisWeek', { n: thisWeek }) })] }), recent.length > 0 && (_jsxs("section", { className: "flex flex-col gap-3", children: [_jsxs("div", { className: "flex items-baseline justify-between", children: [_jsx("h2", { className: "m-0 text-lg font-bold lg:text-[1.375rem]", children: t('home.recent') }), _jsx("a", { href: "#/memories", className: "inline-flex min-h-11 items-center px-1 text-[0.9375rem] font-semibold text-primary", children: t('home.seeAll') })] }), _jsx("div", { className: "stagger grid grid-cols-1 gap-3 xl:grid-cols-2", children: recent.map((m) => _jsx(MemoryCard, { m: m }, m.id)) })] }))] }), _jsxs("aside", { className: "hidden flex-col gap-5 lg:flex", children: [_jsx(MoodWeek, { memories: shown }), _jsxs(Card, { className: "flex flex-col gap-3 p-5", children: [_jsx("h2", { className: "m-0 text-lg font-bold", children: t('nav.askLong') }), ['ask.s2', 'ask.s0'].map((k) => (_jsxs("a", { href: `#/ask?q=${encodeURIComponent(t(k))}`, className: "press rounded-2xl bg-soft px-4 py-3 text-[0.9375rem] font-semibold text-ink no-underline hover:bg-lav", children: ["\u201C", t(k), "\u201D"] }, k)))] })] })] })] }));
}
export function MemoryCard({ m, highlight }) {
    const { t, locale } = useT();
    const d = new Date(m.memoryDate);
    return (_jsxs("a", { href: `#/memory/${m.id}`, className: `flex items-start gap-3.5 rounded-[20px] bg-surface p-3 text-ink no-underline hover:bg-soft press lift lg:p-4 ${highlight ? 'border-2 border-primary' : 'border border-line'}`, children: [_jsx(MemoryThumb, { m: m }), _jsxs("span", { className: "flex min-w-0 flex-1 flex-col gap-1", children: [_jsxs("span", { className: "flex items-start justify-between gap-2", children: [_jsx(MemoryWhen, { m: m, date: d.toLocaleDateString(locale, { day: 'numeric', month: 'short' }) }), highlight ? _jsx("span", { className: "shrink-0 rounded-full bg-lav px-2.5 py-1 text-xs font-bold text-lav-ink", children: t('mem.new') })
                                : _jsx(ChevronRight, { className: "shrink-0 text-muted", size: 20, "aria-hidden": true })] }), _jsx("span", { className: "text-lg font-bold", children: m.ai.title }), _jsx("span", { className: "line-clamp-2 text-base text-body", children: textOf(m) }), _jsxs("span", { className: "mt-1 flex flex-wrap items-center gap-2 text-sm text-muted", children: [m.ai.emotions[0] && _jsx(EmotionChip, { emotion: m.ai.emotions[0], size: "sm" }), m.ai.category && _jsx("span", { children: t(`cat.${m.ai.category}`) })] })] })] }));
}
/** "8 Dec · 7:30 PM · 🎤 1:12": when it happened and, if there is a recording, how long it is. */
export function MemoryWhen({ m, date }) {
    const { locale } = useT();
    const time = new Date(m.memoryDate).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
    return (_jsxs("span", { className: "flex flex-wrap items-center gap-1.5 text-sm text-muted", children: [date && _jsxs(_Fragment, { children: [date, " \u00B7"] }), " ", time, m.audioId && m.durationSec ? _jsxs(_Fragment, { children: [" \u00B7 ", _jsx(Mic, { size: 14, "aria-hidden": true }), fmtDuration(m.durationSec)] }) : null] }));
}
/** The last 7 days as squares in each day's main feeling (from its latest memory), with a legend. */
function MoodWeek({ memories }) {
    const { t, locale } = useT();
    const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - 6 + i); return d; });
    const moods = days.map((d) => memories.find((m) => new Date(m.memoryDate).toDateString() === d.toDateString())?.ai.emotions[0]); // newest first
    const legend = [...new Set(moods.filter((e) => !!e))];
    return (_jsxs(Card, { className: "flex flex-col gap-3 p-5", children: [_jsx("h2", { className: "m-0 text-lg font-bold", children: t('home.moodsWeek') }), _jsx("div", { className: "grid grid-cols-7 gap-1.5", children: days.map((d, i) => (_jsxs("span", { className: "flex flex-col items-center gap-1.5", children: [_jsx("span", { className: `h-12 w-full rounded-xl ${moods[i] ? emotionTone(moods[i]) : 'bg-soft'}`, title: moods[i] ? t(`emo.${moods[i]}`) : t('home.noEntry') }), _jsx("span", { className: "text-xs text-muted", children: d.toLocaleDateString(locale, { weekday: 'short' }) })] }, i))) }), _jsxs("div", { className: "flex flex-wrap gap-x-3 gap-y-1 text-sm text-body", children: [legend.map((e) => _jsxs("span", { className: "flex items-center gap-1.5", children: [_jsx("span", { className: `size-2.5 rounded-sm ${emotionTone(e)}` }), t(`emo.${e}`)] }, e)), _jsxs("span", { className: "flex items-center gap-1.5", children: [_jsx("span", { className: "size-2.5 rounded-sm border border-line-strong bg-soft" }), t('home.noEntry')] })] })] }));
}
