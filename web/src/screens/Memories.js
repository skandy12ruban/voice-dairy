import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { Suspense, lazy, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Mic, Search } from 'lucide-react';
import { useT } from '../i18n';
import { Page, stickyHeader } from '../components/Layout';
import { EmotionChip, Label } from '../components/ui';
import { MemoryThumb } from '../components/Photos';
import { EMOTIONS, searchText, textOf } from '../lib/memoryAI';
import { useRoute } from '../lib/router';
import { useAppState } from '../lib/store';
import { useUnlocked } from '../lib/pin';
import { PinSheet } from '../components/PinSheet';
import { MemoryWhen, streakDays } from './Home';
const MemoryMap = lazy(() => import('../components/MemoryMap')); // Leaflet loads only when the map is opened
export function Memories() {
    const { t, locale } = useT();
    const { memories: all } = useAppState();
    const memories = useMemo(() => all.filter((m) => !m.status), [all]);
    const streak = streakDays(memories);
    const { query } = useRoute();
    const newId = query.get('new');
    const [tab, setTab] = useState('timeline');
    const [q, setQ] = useState('');
    const [chosen, setFilter] = useState('all');
    const [askPin, setAskPin] = useState(false);
    const unlocked = useUnlocked();
    const filter = chosen === 'hidden' && !unlocked ? 'all' : chosen; // relocks when the app goes to the background
    const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
    const [selectedDay, setSelectedDay] = useState(null);
    const filtered = useMemo(() => {
        const needle = q.trim().toLowerCase();
        const shelved = filter === 'archived' || filter === 'hidden';
        return all.filter((m) => {
            if (shelved ? m.status !== filter : m.status)
                return false;
            if (filter === 'favourites' && !m.favourite)
                return false;
            if (filter === 'audio' && !m.audioId)
                return false;
            if (EMOTIONS.includes(filter) && !m.ai.emotions.includes(filter))
                return false;
            if (!needle)
                return true;
            return searchText(m).includes(needle);
        });
    }, [all, q, filter]);
    const groups = useMemo(() => {
        const out = [];
        const today = new Date().toDateString();
        const yest = new Date(Date.now() - 864e5).toDateString();
        for (const m of filtered) {
            const d = new Date(m.memoryDate);
            const key = d.toDateString();
            const label = key === today ? t('mem.today') : key === yest ? t('mem.yesterday') : d.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
            const last = out[out.length - 1];
            if (last?.label === label)
                last.items.push(m);
            else
                out.push({ label, items: [m] });
        }
        return out;
    }, [filtered, t, locale]);
    const dayItems = selectedDay ? memories.filter((m) => new Date(m.memoryDate).toDateString() === selectedDay) : [];
    const monthCount = memories.filter((m) => { const d = new Date(m.memoryDate); return d.getMonth() === month.getMonth() && d.getFullYear() === month.getFullYear(); }).length;
    const filters = [
        { id: 'all', label: t('mem.all') }, { id: 'favourites', label: t('mem.favourites') }, { id: 'audio', label: t('mem.withAudio') },
        ...['happy', 'proud', 'calm', 'nostalgic', 'tired', 'sad'].map((e) => ({ id: e, label: t(`emo.${e}`) })),
        ...['archived', 'hidden'].filter((s) => all.some((x) => x.status === s)).map((s) => ({ id: s, label: t(`mem.${s}`) })),
    ];
    const timeline = (_jsxs("section", { className: "flex min-w-0 flex-col gap-4", "aria-label": t('mem.timeline'), children: [_jsx(WeekStrip, { memories: memories, locale: locale, label: t('mem.thisWeek'), onPick: (d) => { const day = new Date(d); setMonth(new Date(day.getFullYear(), day.getMonth(), 1)); setSelectedDay(d); setTab('calendar'); } }), _jsxs("label", { className: "flex min-h-13 items-center gap-2.5 rounded-2xl border-[1.5px] border-line-strong bg-surface px-4 text-muted focus-within:border-primary", children: [_jsx(Search, { size: 20, "aria-hidden": true }), _jsx("input", { value: q, onChange: (e) => setQ(e.target.value), placeholder: t('mem.search'), "aria-label": t('mem.search'), className: "min-w-0 flex-1 border-0 bg-transparent text-[1.0625rem] text-ink outline-none" })] }), _jsx("div", { className: "-mx-1 flex gap-2 overflow-x-auto px-1 pb-1", role: "group", "aria-label": "Filters", children: filters.map((f) => (_jsx("button", { "aria-pressed": filter === f.id, onClick: () => (f.id === 'hidden' && !unlocked ? setAskPin(true) : setFilter(f.id)), className: `h-11 shrink-0 rounded-full px-4 text-[0.9375rem] font-semibold cursor-pointer ${filter === f.id ? 'bg-ink text-ivory' : 'border-[1.5px] border-line-strong bg-surface text-ink'}`, children: f.label }, f.id))) }), all.length === 0 ? (_jsxs("div", { className: "flex flex-col items-center gap-3 rounded-3xl border border-line bg-surface p-8 text-center", children: [_jsx("h2", { className: "m-0 text-xl font-bold", children: t('mem.emptyTitle') }), _jsx("p", { className: "m-0 text-muted", children: t('mem.emptyBody') }), _jsxs("a", { href: "#/record?auto=1", className: "mt-2 inline-flex min-h-14 items-center gap-2 rounded-[18px] bg-primary px-6 font-bold text-on-primary no-underline", children: [_jsx(Mic, { "aria-hidden": true }), t('nav.record')] })] })) : filtered.length === 0 ? (_jsx("p", { className: "m-0 rounded-2xl border border-dashed border-line-strong p-5 text-center text-muted", children: t('mem.noResults') })) : groups.map((g) => (_jsxs("div", { className: "stagger flex flex-col gap-3", children: [_jsx(Label, { children: g.label }), g.items.map((m) => _jsx(Row, { m: m, highlight: m.id === newId, needle: q }, m.id))] }, g.label)))] }));
    const calendar = (_jsxs("section", { className: "flex flex-col gap-4", "aria-label": t('mem.calendar'), children: [_jsxs("div", { className: "flex flex-col gap-2.5 rounded-[22px] border border-line bg-surface p-4", children: [_jsxs("div", { className: "flex items-center justify-between", children: [_jsx("button", { "aria-label": "Previous month", onClick: () => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1)), className: "flex size-11 items-center justify-center rounded-full bg-soft cursor-pointer", children: _jsx(ChevronLeft, {}) }), _jsx("span", { className: "text-lg font-bold", children: month.toLocaleDateString(locale, { month: 'long', year: 'numeric' }) }), _jsx("button", { "aria-label": "Next month", onClick: () => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1)), className: "flex size-11 items-center justify-center rounded-full bg-soft cursor-pointer", children: _jsx(ChevronRight, {}) })] }), _jsx(MonthGrid, { month: month, memories: memories, selected: selectedDay, onSelect: setSelectedDay, locale: locale })] }), _jsxs("div", { className: "flex flex-wrap items-center gap-2.5 text-[0.9375rem]", children: [streak > 0 && _jsx("span", { className: "rounded-full bg-sage px-3 py-1.5 font-bold text-sage-ink", children: t('home.streak', { n: streak }) }), _jsx("span", { className: "text-body", children: t('mem.monthCount', { n: monthCount }) })] }), selectedDay && (_jsxs("div", { className: "flex flex-col gap-3", children: [_jsx(Label, { children: new Date(selectedDay).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' }) }), dayItems.length ? dayItems.map((m) => _jsx(Row, { m: m }, m.id)) : _jsx("p", { className: "m-0 text-muted", children: t('mem.noneOnDay') })] })), _jsx(EmotionTrend, { memories: memories })] }));
    return (_jsxs(Page, { wide: true, children: [_jsx("header", { className: stickyHeader, children: _jsx("h1", { className: "m-0 text-[1.75rem] font-bold lg:text-[2.125rem]", children: t('mem.title') }) }), _jsxs("div", { className: "relative grid grid-cols-3 rounded-2xl bg-sand p-1 lg:max-w-sm lg:grid-cols-2", role: "tablist", children: [_jsx("span", { "aria-hidden": true, className: "pointer-events-none absolute inset-y-1 left-1 w-[calc((100%-0.5rem)/3)] rounded-xl bg-surface shadow-sm transition-transform duration-300 ease-(--ease) lg:hidden", style: { transform: `translateX(${['timeline', 'calendar', 'map'].indexOf(tab) * 100}%)` } }), ['timeline', 'calendar', 'map'].map((id) => (_jsx("button", { role: "tab", "aria-selected": tab === id || (id === 'timeline' && tab === 'calendar'), onClick: () => setTab(id), className: `relative min-h-12 rounded-xl text-base cursor-pointer transition-colors ${id === 'calendar' ? 'lg:hidden' : ''} ${tab === id ? 'font-bold text-ink lg:bg-surface lg:shadow-sm' : 'font-semibold text-muted'} ${id === 'timeline' && tab === 'calendar' ? 'lg:bg-surface lg:font-bold lg:text-ink lg:shadow-sm' : ''}`, children: t(`mem.${id}`) }, id)))] }), tab === 'map' ? (_jsx(Suspense, { fallback: _jsx("p", { className: "m-0 text-muted", children: "\u2026" }), children: _jsx(MemoryMap, { memories: memories }) })) : (_jsxs(_Fragment, { children: [_jsx("div", { className: "lg:hidden", children: tab === 'timeline' ? timeline : calendar }), _jsxs("div", { className: "hidden gap-8 lg:grid lg:grid-cols-[minmax(0,1fr)_340px]", children: [timeline, calendar] })] })), _jsx(PinSheet, { open: askPin, onClose: () => setAskPin(false), onUnlock: () => { setAskPin(false); setFilter('hidden'); } })] }));
}
/** Monday to Sunday of this week; a dot under days with a memory. Picking a day opens it in the calendar. */
function WeekStrip({ memories, locale, label, onPick }) {
    const today = new Date();
    const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7));
    const days = Array.from({ length: 7 }, (_, i) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i));
    const marked = new Set(memories.map((m) => new Date(m.memoryDate).toDateString()));
    return (_jsx("div", { role: "group", "aria-label": label, className: "grid grid-cols-7 gap-1 rounded-[20px] border border-line bg-surface p-1.5", children: days.map((d) => {
            const key = d.toDateString();
            const isToday = key === today.toDateString();
            return (_jsxs("button", { onClick: () => onPick(key), "aria-current": isToday ? 'date' : undefined, "aria-label": d.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' }), className: `press flex min-h-16 flex-col items-center justify-center gap-0.5 rounded-2xl cursor-pointer ${isToday ? 'bg-primary text-on-primary' : 'text-ink hover:bg-soft'}`, children: [_jsx("span", { className: `text-xs font-semibold ${isToday ? '' : 'text-muted'}`, children: d.toLocaleDateString(locale, { weekday: 'short' }) }), _jsx("span", { className: "text-lg leading-none font-bold", children: d.getDate() }), _jsx("span", { "aria-hidden": true, className: `mt-0.5 size-1.5 rounded-full ${marked.has(key) ? (isToday ? 'bg-on-primary' : 'bg-primary') : ''}` })] }, key));
        }) }));
}
function highlightText(text, needle) {
    if (!needle.trim())
        return text;
    const i = text.toLowerCase().indexOf(needle.trim().toLowerCase());
    if (i < 0)
        return text;
    const start = Math.max(0, i - 40);
    return _jsxs(_Fragment, { children: [start > 0 && '…', text.slice(start, i), _jsx("mark", { className: "rounded bg-mark px-0.5 text-mark-ink", children: text.slice(i, i + needle.trim().length) }), text.slice(i + needle.trim().length)] });
}
function Row({ m, highlight, needle = '' }) {
    const { t, locale } = useT();
    const d = new Date(m.memoryDate);
    return (_jsxs("a", { href: `#/memory/${m.id}`, className: `flex gap-4 rounded-[20px] bg-surface p-4 text-ink no-underline hover:bg-soft press lift ${highlight ? 'border-2 border-primary' : 'border border-line'}`, children: [_jsxs("span", { className: "hidden w-14 shrink-0 flex-col items-center pt-0.5 sm:flex", children: [_jsx("span", { className: "text-[0.8125rem] font-bold uppercase text-muted", children: d.toLocaleDateString(locale, { weekday: 'short' }) }), _jsx("span", { className: "text-2xl font-bold", children: d.getDate() })] }), _jsx(MemoryThumb, { m: m }), _jsxs("span", { className: "flex min-w-0 flex-1 flex-col gap-1", children: [_jsxs("span", { className: "flex items-start justify-between gap-2", children: [_jsx(MemoryWhen, { m: m }), highlight && _jsx("span", { className: "shrink-0 rounded-full bg-lav px-2.5 py-1 text-xs font-bold text-lav-ink", children: t('mem.new') })] }), _jsx("span", { className: "text-lg font-bold", children: m.ai.title }), _jsx("span", { className: "line-clamp-2 text-base text-body", children: highlightText(textOf(m), needle) }), _jsxs("span", { className: "flex flex-wrap items-center gap-2 text-sm text-muted", children: [m.ai.emotions[0] && _jsx(EmotionChip, { emotion: m.ai.emotions[0], size: "sm" }), m.ai.category && _jsx("span", { children: t(`cat.${m.ai.category}`) })] })] })] }));
}
function MonthGrid({ month, memories, selected, onSelect, locale }) {
    const marked = new Set(memories.map((m) => new Date(m.memoryDate).toDateString()));
    const today = new Date().toDateString();
    const first = month.getDay();
    const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    const cells = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1))];
    const weekdays = Array.from({ length: 7 }, (_, i) => new Date(2026, 10, 1 + i).toLocaleDateString(locale, { weekday: 'narrow' }));
    return (_jsxs("div", { children: [_jsx("div", { className: "mb-1 grid grid-cols-7 text-center text-[0.8125rem] font-bold text-muted", children: weekdays.map((w, i) => _jsx("span", { children: w }, i)) }), _jsx("div", { className: "grid grid-cols-7 gap-1", children: cells.map((d, i) => {
                    if (!d)
                        return _jsx("span", {}, i);
                    const key = d.toDateString();
                    const isToday = key === today, has = marked.has(key), isSel = key === selected;
                    return (_jsxs("button", { onClick: () => onSelect(key), "aria-label": `${d.toLocaleDateString(locale, { day: 'numeric', month: 'long' })}${has ? ' ●' : ''}`, "aria-pressed": isSel, className: `flex h-11 flex-col items-center justify-center gap-0.5 rounded-xl text-base cursor-pointer ${isToday ? 'bg-primary font-bold text-on-primary' : has ? 'bg-lav-soft font-semibold' : 'text-body'} ${isSel ? 'ring-2 ring-ink' : ''}`, children: [d.getDate(), _jsx("span", { className: `size-1.5 rounded-full ${has ? (isToday ? 'bg-on-primary' : 'bg-primary') : 'bg-transparent'}` })] }, i));
                }) })] }));
}
function EmotionTrend({ memories }) {
    const { t } = useT();
    const since = Date.now() - 30 * 864e5;
    const counts = new Map();
    for (const m of memories)
        if (+new Date(m.memoryDate) > since)
            for (const e of m.ai.emotions)
                counts.set(e, (counts.get(e) ?? 0) + 1);
    const rows = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    if (!rows.length)
        return null;
    const max = rows[0][1];
    return (_jsxs("div", { className: "flex flex-col gap-3 rounded-[22px] bg-lav-soft p-5", children: [_jsx(Label, { children: t('mem.trend') }), rows.map(([e, n]) => (_jsxs("div", { className: "flex items-center gap-3", children: [_jsx("span", { className: "w-28 shrink-0", children: _jsx(EmotionChip, { emotion: e, size: "sm" }) }), _jsx("span", { className: "h-2.5 flex-1 rounded-full bg-surface", children: _jsx("span", { className: "block h-2.5 rounded-full bg-primary", style: { width: `${(n / max) * 100}%` } }) }), _jsx("span", { className: "w-6 text-right text-sm font-semibold tabular-nums", children: n })] }, e))), _jsx("p", { className: "m-0 text-sm text-lav-ink", children: t('mem.reflectionNote') })] }));
}
