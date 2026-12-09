import { useState } from 'react';
import { ChevronRight, Keyboard, Mic, Settings as Gear, Sparkles } from 'lucide-react';
import { type Key, useT } from '../i18n';
import { Page } from '../components/Layout';
import { MemoryThumb } from '../components/Photos';
import { EmotionChip, RecordButton, emotionTone, fmtDuration } from '../components/ui';
import { textOf } from '../lib/memoryAI';
import { navigate } from '../lib/router';
import { useAppState } from '../lib/store';
import { say } from '../lib/tts';
import type { Memory } from '../lib/types';

const PROMPTS = 8;

export function streakDays(memories: Memory[], now = new Date()): number {
  const days = new Set(memories.map((m) => new Date(m.memoryDate).toDateString()));
  let n = 0;
  const d = new Date(now);
  if (!days.has(d.toDateString())) d.setDate(d.getDate() - 1); // today not recorded yet doesn't break the streak
  while (days.has(d.toDateString())) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

export function Home() {
  const { t, locale } = useT();
  const { memories, settings } = useAppState();
  const [prompt, setPrompt] = useState(() => new Date().getDate() % PROMPTS);
  const hour = new Date().getHours();
  const greet = t(hour < 12 ? 'home.morning' : hour < 17 ? 'home.afternoon' : 'home.evening');
  const weekAgo = Date.now() - 7 * 864e5;
  const shown = memories.filter((m) => !m.status);
  const thisWeek = shown.filter((m) => +new Date(m.memoryDate) > weekAgo).length;
  const streak = streakDays(memories); // archived/hidden days were still recorded
  const recent = shown.slice(0, 3);
  const promptText = t(`prompt.${prompt}` as Key);

  return (
    <Page wide>
      <header className="flex items-center justify-between gap-4">
        <div>
          <span className="text-[0.9375rem] text-muted">{new Date().toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
          <h1 className="m-0 text-[1.625rem] font-bold tracking-tight lg:text-4xl">{greet}{settings.userName && `, ${settings.userName}`}</h1>
        </div>
        <a href="#/settings" aria-label={t('nav.settings')} className="flex size-12 shrink-0 items-center justify-center rounded-full bg-lav text-lg font-bold text-lav-ink no-underline lg:hidden">
          {settings.userName ? settings.userName.slice(0, 1).toUpperCase() : <Gear size={22} aria-hidden />}
        </a>
      </header>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <div className="flex min-w-0 flex-col gap-5">
          <section className="flex flex-col gap-2 rounded-[24px] border border-line bg-surface p-5 lg:p-6">
            <span className="flex items-center gap-1.5 text-[0.8125rem] font-bold uppercase tracking-[0.06em] text-primary"><Sparkles size={14} aria-hidden />{t('home.todaysPrompt')}</span>
            <span className="text-xl leading-snug font-bold">{promptText}</span>
            <div className="mt-2 flex flex-wrap gap-2.5">
              <button onClick={() => navigate(`/record?auto=1&prompt=${prompt}`)} className="press flex min-h-11 items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-left text-[0.9375rem] font-bold text-on-primary cursor-pointer">
                <Mic size={16} aria-hidden />{t('home.answerByVoice')}
              </button>
              <button onClick={() => { const n = (prompt + 1) % PROMPTS; setPrompt(n); say(t(`prompt.${n}` as Key)); }}
                className="press h-11 rounded-full border-[1.5px] border-line-strong bg-surface px-4 text-[0.9375rem] font-bold text-ink cursor-pointer">{t('home.newPrompt')}</button>
            </div>
          </section>

          {/* Phones: the mic stands on its own under the prompt. Wide screens: a card beside its text. */}
          <section className="flex flex-col items-center gap-3 pt-2 text-center lg:flex-row lg:gap-8 lg:rounded-[24px] lg:border lg:border-line lg:bg-surface lg:p-8 lg:text-left">
            <RecordButton size={128} label={t('home.tapToRecord')} onClick={() => navigate('/record?auto=1')} />
            <div className="flex flex-col items-center gap-1.5 pt-3 lg:items-start lg:pt-0">
              <span className="hidden text-2xl font-bold lg:block">{t('home.prompt')}</span>
              <span className="text-lg font-bold lg:text-primary">{t('home.tapToRecord')}</span>
              {memories.length === 0 && <span className="text-base text-muted">{t('home.firstTime')}</span>}
              <a href="#/record?mode=type" className="flex min-h-11 items-center gap-1.5 text-base font-semibold text-primary">
                <Keyboard size={18} aria-hidden />{t('home.typeInstead')}
              </a>
            </div>
          </section>

          <div className="flex flex-wrap gap-2.5">
            {streak > 0 && <span className="rounded-full bg-sage px-3.5 py-1.5 text-[0.9375rem] font-bold text-sage-ink">{t('home.streak', { n: streak })}</span>}
            <span className="rounded-full bg-lav px-3.5 py-1.5 text-[0.9375rem] font-semibold text-lav-ink">{t('home.thisWeek', { n: thisWeek })}</span>
          </div>

          {recent.length > 0 && (
            <section className="flex flex-col gap-3">
              <div className="flex items-baseline justify-between">
                <h2 className="m-0 text-lg font-bold lg:text-[1.375rem]">{t('home.recent')}</h2>
                <a href="#/memories" className="inline-flex min-h-11 items-center px-1 text-[0.9375rem] font-semibold text-primary">{t('home.seeAll')}</a>
              </div>
              <div className="stagger grid grid-cols-1 gap-3 xl:grid-cols-2">
                {recent.map((m) => <MemoryCard key={m.id} m={m} />)}
              </div>
            </section>
          )}
        </div>

        <aside className="hidden flex-col gap-5 lg:flex">
          <MoodWeek memories={shown} />
          <section className="flex flex-col gap-3 rounded-[24px] border border-line bg-surface p-5">
            <h2 className="m-0 text-lg font-bold">{t('nav.askLong')}</h2>
            {(['ask.s2', 'ask.s0'] as Key[]).map((k) => (
              <a key={k} href={`#/ask?q=${encodeURIComponent(t(k))}`} className="press rounded-2xl bg-soft px-4 py-3 text-[0.9375rem] font-semibold text-ink no-underline hover:bg-lav">“{t(k)}”</a>
            ))}
          </section>
        </aside>
      </div>
    </Page>
  );
}

export function MemoryCard({ m, highlight }: { m: Memory; highlight?: boolean }) {
  const { t, locale } = useT();
  const d = new Date(m.memoryDate);
  return (
    <a href={`#/memory/${m.id}`}
      className={`flex items-start gap-3.5 rounded-[20px] bg-surface p-3 text-ink no-underline hover:bg-soft press lg:p-4 ${highlight ? 'border-2 border-primary' : 'border border-line'}`}>
      <MemoryThumb m={m} />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="flex items-start justify-between gap-2">
          <MemoryWhen m={m} date={d.toLocaleDateString(locale, { day: 'numeric', month: 'short' })} />
          {highlight ? <span className="shrink-0 rounded-full bg-lav px-2.5 py-1 text-xs font-bold text-lav-ink">{t('mem.new')}</span>
            : <ChevronRight className="shrink-0 text-muted" size={20} aria-hidden />}
        </span>
        <span className="text-lg font-bold">{m.ai.title}</span>
        <span className="line-clamp-2 text-base text-body">{textOf(m)}</span>
        <span className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
          {m.ai.emotions[0] && <EmotionChip emotion={m.ai.emotions[0]} size="sm" />}
          {m.ai.category && <span>{t(`cat.${m.ai.category}` as Key)}</span>}
        </span>
      </span>
    </a>
  );
}

/** "8 Dec · 7:30 PM · 🎤 1:12": when it happened and, if there is a recording, how long it is. */
export function MemoryWhen({ m, date }: { m: Memory; date?: string }) {
  const { locale } = useT();
  const time = new Date(m.memoryDate).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-sm text-muted">
      {date && <>{date} ·</>} {time}
      {m.audioId && m.durationSec ? <> · <Mic size={14} aria-hidden />{fmtDuration(m.durationSec)}</> : null}
    </span>
  );
}

/** The last 7 days as squares in each day's main feeling (from its latest memory), with a legend. */
function MoodWeek({ memories }: { memories: Memory[] }) {
  const { t, locale } = useT();
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - 6 + i); return d; });
  const moods = days.map((d) => memories.find((m) => new Date(m.memoryDate).toDateString() === d.toDateString())?.ai.emotions[0]); // newest first
  const legend = [...new Set(moods.filter((e): e is string => !!e))];
  return (
    <section className="flex flex-col gap-3 rounded-[24px] border border-line bg-surface p-5">
      <h2 className="m-0 text-lg font-bold">{t('home.moodsWeek')}</h2>
      <div className="grid grid-cols-7 gap-1.5">
        {days.map((d, i) => (
          <span key={i} className="flex flex-col items-center gap-1.5">
            <span className={`h-12 w-full rounded-xl ${moods[i] ? emotionTone(moods[i]) : 'bg-soft'}`}
              title={moods[i] ? t(`emo.${moods[i]}` as Key) : t('home.noEntry')} />
            <span className="text-xs text-muted">{d.toLocaleDateString(locale, { weekday: 'short' })}</span>
          </span>
        ))}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-body">
        {legend.map((e) => <span key={e} className="flex items-center gap-1.5"><span className={`size-2.5 rounded-sm ${emotionTone(e)}`} />{t(`emo.${e}` as Key)}</span>)}
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm border border-line-strong bg-soft" />{t('home.noEntry')}</span>
      </div>
    </section>
  );
}
