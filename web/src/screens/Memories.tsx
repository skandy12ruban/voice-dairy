import { Suspense, lazy, useMemo, useState } from 'react';
import { BookOpen, ChevronLeft, ChevronRight, Mic, Search } from 'lucide-react';
import { type Key, useT } from '../i18n';
import { Page, stickyHeader } from '../components/Layout';
import { EmotionChip, Label } from '../components/ui';
import { MemoryThumb } from '../components/Photos';
import { EMOTIONS, searchText, textOf } from '../lib/memoryAI';
import { useRoute } from '../lib/router';
import { useAppState } from '../lib/store';
import { useUnlocked } from '../lib/pin';
import { PinSheet } from '../components/PinSheet';
import type { Memory } from '../lib/types';
import { MemoryWhen, streakDays } from './Home';

const TABS = ['timeline', 'calendar', 'map'] as const;
const MemoryMap = lazy(() => import('../components/MemoryMap')); // Leaflet loads only when the map is opened

type Filter = 'all' | 'favourites' | 'audio' | 'archived' | 'hidden' | string; // or an emotion

export function Memories() {
  const { t, locale } = useT();
  const { memories: all, settings } = useAppState();
  const memories = useMemo(() => all.filter((m) => !m.status), [all]);
  const streak = streakDays(memories);
  const { query } = useRoute();
  const newId = query.get('new');
  const [tab, setTab] = useState<(typeof TABS)[number]>('timeline');
  const [q, setQ] = useState('');
  const [chosen, setFilter] = useState<Filter>('all');
  const [askPin, setAskPin] = useState(false);
  const unlocked = useUnlocked();
  const filter = chosen === 'hidden' && !unlocked ? 'all' : chosen; // relocks when the app goes to the background
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const shelved = filter === 'archived' || filter === 'hidden';
    return all.filter((m) => {
      if (shelved ? m.status !== filter : m.status) return false;
      if (filter === 'favourites' && !m.favourite) return false;
      if (filter === 'audio' && !m.audioId) return false;
      if ((EMOTIONS as readonly string[]).includes(filter) && !m.ai.emotions.includes(filter)) return false;
      if (!needle) return true;
      return searchText(m).includes(needle);
    });
  }, [all, q, filter]);

  const groups = useMemo(() => {
    const out: { label: string; items: Memory[] }[] = [];
    const today = new Date().toDateString();
    const yest = new Date(Date.now() - 864e5).toDateString();
    for (const m of filtered) {
      const d = new Date(m.memoryDate);
      const key = d.toDateString();
      const label = key === today ? t('mem.today') : key === yest ? t('mem.yesterday') : d.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
      const last = out[out.length - 1];
      if (last?.label === label) last.items.push(m); else out.push({ label, items: [m] });
    }
    return out;
  }, [filtered, t, locale]);

  const dayItems = selectedDay ? memories.filter((m) => new Date(m.memoryDate).toDateString() === selectedDay) : [];
  const monthCount = memories.filter((m) => { const d = new Date(m.memoryDate); return d.getMonth() === month.getMonth() && d.getFullYear() === month.getFullYear(); }).length;

  const filters: { id: Filter; label: string }[] = [
    { id: 'all', label: t('mem.all') }, { id: 'favourites', label: t('mem.favourites') }, { id: 'audio', label: t('mem.withAudio') },
    ...['happy', 'proud', 'calm', 'nostalgic', 'tired', 'sad'].map((e) => ({ id: e, label: t(`emo.${e}` as Key) })),
    ...(['archived', 'hidden'] as const).filter((s) => all.some((x) => x.status === s)).map((s) => ({ id: s, label: t(`mem.${s}`) })),
  ];

  const timeline = (
    <section className="flex min-w-0 flex-col gap-4" aria-label={t('mem.timeline')}>
      {settings.diaryStyle && memories.length > 0 && (
        <a href="#/book" className="press flex min-h-14 items-center justify-center gap-2 rounded-[18px] bg-primary px-5 text-[1.0625rem] font-bold text-on-primary no-underline">
          <BookOpen size={20} aria-hidden />{t('book.open')}
        </a>
      )}
      <WeekStrip memories={memories} locale={locale} label={t('mem.thisWeek')}
        onPick={(d) => { const day = new Date(d); setMonth(new Date(day.getFullYear(), day.getMonth(), 1)); setSelectedDay(d); setTab('calendar'); }} />
      <label className="flex min-h-13 items-center gap-2.5 rounded-2xl border-[1.5px] border-line-strong bg-surface px-4 text-muted focus-within:border-primary">
        <Search size={20} aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('mem.search')} aria-label={t('mem.search')}
          className="min-w-0 flex-1 border-0 bg-transparent text-[1.0625rem] text-ink outline-none" />
      </label>
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Filters">
        {filters.map((f) => (
          <button key={f.id} aria-pressed={filter === f.id} onClick={() => (f.id === 'hidden' && !unlocked ? setAskPin(true) : setFilter(f.id))}
            className={`h-11 shrink-0 rounded-full px-4 text-[0.9375rem] font-semibold cursor-pointer ${filter === f.id ? 'bg-ink text-ivory' : 'border-[1.5px] border-line-strong bg-surface text-ink'}`}>{f.label}</button>
        ))}
      </div>
      {all.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-3xl border border-line bg-surface p-8 text-center">
          <h2 className="m-0 text-xl font-bold">{t('mem.emptyTitle')}</h2>
          <p className="m-0 text-muted">{t('mem.emptyBody')}</p>
          <a href="#/record?auto=1" className="mt-2 inline-flex min-h-14 items-center gap-2 rounded-[18px] bg-primary px-6 font-bold text-on-primary no-underline"><Mic aria-hidden />{t('nav.record')}</a>
        </div>
      ) : filtered.length === 0 ? (
        <p className="m-0 rounded-2xl border border-dashed border-line-strong p-5 text-center text-muted">{t('mem.noResults')}</p>
      ) : groups.map((g) => (
        <div key={g.label} className="stagger flex flex-col gap-3">
          <Label>{g.label}</Label>
          {g.items.map((m) => <Row key={m.id} m={m} highlight={m.id === newId} needle={q} />)}
        </div>
      ))}
    </section>
  );

  const calendar = (
    <section className="flex flex-col gap-4" aria-label={t('mem.calendar')}>
      <div className="flex flex-col gap-2.5 rounded-[22px] border border-line bg-surface p-4">
        <div className="flex items-center justify-between">
          <button aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} className="flex size-11 items-center justify-center rounded-full bg-soft cursor-pointer"><ChevronLeft /></button>
          <span className="text-lg font-bold">{month.toLocaleDateString(locale, { month: 'long', year: 'numeric' })}</span>
          <button aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} className="flex size-11 items-center justify-center rounded-full bg-soft cursor-pointer"><ChevronRight /></button>
        </div>
        <MonthGrid month={month} memories={memories} selected={selectedDay} onSelect={setSelectedDay} locale={locale} />
      </div>
      <div className="flex flex-wrap items-center gap-2.5 text-[0.9375rem]">
        {streak > 0 && <span className="rounded-full bg-sage px-3 py-1.5 font-bold text-sage-ink">{t('home.streak', { n: streak })}</span>}
        <span className="text-body">{t('mem.monthCount', { n: monthCount })}</span>
      </div>
      {selectedDay && (
        <div className="flex flex-col gap-3">
          <Label>{new Date(selectedDay).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}</Label>
          {dayItems.length ? dayItems.map((m) => <Row key={m.id} m={m} />) : <p className="m-0 text-muted">{t('mem.noneOnDay')}</p>}
        </div>
      )}
      <EmotionTrend memories={memories} />
    </section>
  );

  return (
    <Page wide>
      <header className={stickyHeader}><h1 className="m-0 text-[1.75rem] font-bold lg:text-[2.125rem]">{t('mem.title')}</h1></header>
      {/* Wide screens show timeline and calendar side by side, so only Timeline and Map tabs there. */}
      <div className="relative grid grid-cols-3 rounded-2xl bg-sand p-1 lg:max-w-sm lg:grid-cols-2" role="tablist">
        <span aria-hidden className="pointer-events-none absolute inset-y-1 left-1 w-[calc((100%-0.5rem)/3)] rounded-xl bg-surface shadow-sm transition-transform duration-300 ease-(--ease) lg:hidden"
          style={{ transform: `translateX(${TABS.indexOf(tab) * 100}%)` }} />
        {TABS.map((id) => (
          <button key={id} role="tab" aria-selected={tab === id || (id === 'timeline' && tab === 'calendar')} onClick={() => setTab(id)}
            className={`relative min-h-12 rounded-xl text-base cursor-pointer transition-colors ${id === 'calendar' ? 'lg:hidden' : ''} ${tab === id ? 'font-bold text-ink lg:bg-surface lg:shadow-sm' : 'font-semibold text-muted'} ${id === 'timeline' && tab === 'calendar' ? 'lg:bg-surface lg:font-bold lg:text-ink lg:shadow-sm' : ''}`}>{t(`mem.${id}` as Key)}</button>
        ))}
      </div>
      {tab === 'map' ? (
        <Suspense fallback={<p className="m-0 text-muted">…</p>}><MemoryMap memories={memories} /></Suspense>
      ) : (
        <>
          <div className="lg:hidden">{tab === 'timeline' ? timeline : calendar}</div>
          <div className="hidden gap-8 lg:grid lg:grid-cols-[minmax(0,1fr)_340px]">{timeline}{calendar}</div>
        </>
      )}
      <PinSheet open={askPin} onClose={() => setAskPin(false)} onUnlock={() => { setAskPin(false); setFilter('hidden'); }} />
    </Page>
  );
}

/** Monday to Sunday of this week; a dot under days with a memory. Picking a day opens it in the calendar. */
function WeekStrip({ memories, locale, label, onPick }: { memories: Memory[]; locale: string; label: string; onPick: (day: string) => void }) {
  const today = new Date();
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7));
  const days = Array.from({ length: 7 }, (_, i) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i));
  const marked = new Set(memories.map((m) => new Date(m.memoryDate).toDateString()));
  return (
    <div role="group" aria-label={label} className="grid grid-cols-7 gap-1 rounded-[20px] border border-line bg-surface p-1.5">
      {days.map((d) => {
        const key = d.toDateString();
        const isToday = key === today.toDateString();
        return (
          <button key={key} onClick={() => onPick(key)} aria-current={isToday ? 'date' : undefined}
            aria-label={d.toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}
            className={`press flex min-h-16 flex-col items-center justify-center gap-0.5 rounded-2xl cursor-pointer ${isToday ? 'bg-primary text-on-primary' : 'text-ink hover:bg-soft'}`}>
            <span className={`text-xs font-semibold ${isToday ? '' : 'text-muted'}`}>{d.toLocaleDateString(locale, { weekday: 'short' })}</span>
            <span className="text-lg leading-none font-bold">{d.getDate()}</span>
            <span aria-hidden className={`mt-0.5 size-1.5 rounded-full ${marked.has(key) ? (isToday ? 'bg-on-primary' : 'bg-primary') : ''}`} />
          </button>
        );
      })}
    </div>
  );
}

function highlightText(text: string, needle: string) {
  if (!needle.trim()) return text;
  const i = text.toLowerCase().indexOf(needle.trim().toLowerCase());
  if (i < 0) return text;
  const start = Math.max(0, i - 40);
  return <>{start > 0 && '…'}{text.slice(start, i)}<mark className="rounded bg-mark px-0.5 text-mark-ink">{text.slice(i, i + needle.trim().length)}</mark>{text.slice(i + needle.trim().length)}</>;
}

function Row({ m, highlight, needle = '' }: { m: Memory; highlight?: boolean; needle?: string }) {
  const { t, locale } = useT();
  const d = new Date(m.memoryDate);
  return (
    <a href={`#/memory/${m.id}`}
      className={`flex gap-4 rounded-[20px] bg-surface p-4 text-ink no-underline hover:bg-soft press lift ${highlight ? 'border-2 border-primary' : 'border border-line'}`}>
      <span className="hidden w-14 shrink-0 flex-col items-center pt-0.5 sm:flex">
        <span className="text-[0.8125rem] font-bold uppercase text-muted">{d.toLocaleDateString(locale, { weekday: 'short' })}</span>
        <span className="text-2xl font-bold">{d.getDate()}</span>
      </span>
      <MemoryThumb m={m} />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-start justify-between gap-2">
          <MemoryWhen m={m} />
          {highlight && <span className="shrink-0 rounded-full bg-lav px-2.5 py-1 text-xs font-bold text-lav-ink">{t('mem.new')}</span>}
        </span>
        <span className="text-lg font-bold">{m.ai.title}</span>
        <span className="line-clamp-2 text-base text-body">{highlightText(textOf(m), needle)}</span>
        <span className="flex flex-wrap items-center gap-2 text-sm text-muted">
          {m.ai.emotions[0] && <EmotionChip emotion={m.ai.emotions[0]} size="sm" />}
          {m.ai.category && <span>{t(`cat.${m.ai.category}` as Key)}</span>}
        </span>
      </span>
    </a>
  );
}

function MonthGrid({ month, memories, selected, onSelect, locale }: { month: Date; memories: Memory[]; selected: string | null; onSelect: (d: string) => void; locale: string }) {
  const marked = new Set(memories.map((m) => new Date(m.memoryDate).toDateString()));
  const today = new Date().toDateString();
  const first = month.getDay();
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => new Date(month.getFullYear(), month.getMonth(), i + 1))];
  const weekdays = Array.from({ length: 7 }, (_, i) => new Date(2026, 10, 1 + i).toLocaleDateString(locale, { weekday: 'narrow' }));
  return (
    <div>
      <div className="mb-1 grid grid-cols-7 text-center text-[0.8125rem] font-bold text-muted">{weekdays.map((w, i) => <span key={i}>{w}</span>)}</div>
      <div className="grid grid-cols-7 gap-1">
        {cells.map((d, i) => {
          if (!d) return <span key={i} />;
          const key = d.toDateString();
          const isToday = key === today, has = marked.has(key), isSel = key === selected;
          return (
            <button key={i} onClick={() => onSelect(key)} aria-label={`${d.toLocaleDateString(locale, { day: 'numeric', month: 'long' })}${has ? ' ●' : ''}`} aria-pressed={isSel}
              className={`flex h-11 flex-col items-center justify-center gap-0.5 rounded-xl text-base cursor-pointer ${isToday ? 'bg-primary font-bold text-on-primary' : has ? 'bg-lav-soft font-semibold' : 'text-body'} ${isSel ? 'ring-2 ring-ink' : ''}`}>
              {d.getDate()}
              <span className={`size-1.5 rounded-full ${has ? (isToday ? 'bg-on-primary' : 'bg-primary') : 'bg-transparent'}`} />
            </button>
          );
        })}
      </div>
    </div>
  );
}

function EmotionTrend({ memories }: { memories: Memory[] }) {
  const { t } = useT();
  const since = Date.now() - 30 * 864e5;
  const counts = new Map<string, number>();
  for (const m of memories) if (+new Date(m.memoryDate) > since) for (const e of m.ai.emotions) counts.set(e, (counts.get(e) ?? 0) + 1);
  const rows = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  if (!rows.length) return null;
  const max = rows[0][1];
  return (
    <div className="flex flex-col gap-3 rounded-[22px] bg-lav-soft p-5">
      <Label>{t('mem.trend')}</Label>
      {rows.map(([e, n]) => (
        <div key={e} className="flex items-center gap-3">
          <span className="w-28 shrink-0"><EmotionChip emotion={e} size="sm" /></span>
          <span className="h-2.5 flex-1 rounded-full bg-surface"><span className="block h-2.5 rounded-full bg-primary" style={{ width: `${(n / max) * 100}%` }} /></span>
          <span className="w-6 text-right text-sm font-semibold tabular-nums">{n}</span>
        </div>
      ))}
      <p className="m-0 text-sm text-lav-ink">{t('mem.reflectionNote')}</p>
    </div>
  );
}

