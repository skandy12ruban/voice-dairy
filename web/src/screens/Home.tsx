import { useState } from 'react';
import { ChevronRight, Keyboard, Mic, Settings as Gear } from 'lucide-react';
import { type Key, useT } from '../i18n';
import { Page } from '../components/Layout';
import { Card, EmotionChip, RecordButton, fmtDuration } from '../components/ui';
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

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <Card className="flex flex-col items-center gap-4 p-6 text-center lg:col-span-2 lg:flex-row lg:gap-8 lg:p-8 lg:text-left">
          <RecordButton label={t('home.tapToRecord')} onClick={() => navigate('/record?auto=1')} />
          <div className="flex flex-col items-center gap-2 lg:items-start">
            <span className="text-xl font-semibold lg:text-2xl">{t('home.prompt')}</span>
            <span className="text-lg font-bold text-primary lg:hidden">{t('home.tapToRecord')}</span>
            {memories.length === 0 && <span className="text-base text-muted">{t('home.firstTime')}</span>}
            <a href="#/record?mode=type" className="flex min-h-11 items-center gap-1.5 text-base font-semibold text-primary">
              <Keyboard size={18} aria-hidden />{t('home.typeInstead')}
            </a>
          </div>
        </Card>

        <section className="flex flex-col gap-2.5 rounded-[22px] bg-sage p-5 lg:p-6">
          <span className="text-[0.8125rem] font-bold uppercase tracking-[0.06em] text-sage-ink">{t('home.todaysPrompt')}</span>
          <span className="text-lg font-semibold lg:text-xl">{promptText}</span>
          <div className="flex-1" />
          <div className="flex flex-wrap gap-2.5">
            <button onClick={() => navigate(`/record?auto=1&prompt=${prompt}`)} className="flex min-h-11 items-center gap-1.5 rounded-full bg-surface px-4 py-1.5 text-left text-[0.9375rem] font-semibold text-sage-ink cursor-pointer">
              <Mic size={16} aria-hidden />{t('home.answerByVoice')}
            </button>
            <button onClick={() => { const n = (prompt + 1) % PROMPTS; setPrompt(n); say(t(`prompt.${n}` as Key)); }}
              className="h-11 rounded-full border-[1.5px] border-sage-ink/40 px-4 text-[0.9375rem] font-semibold text-sage-ink cursor-pointer">{t('home.newPrompt')}</button>
          </div>
        </section>
      </div>

      <div className="flex flex-wrap gap-2.5">
        {streak > 0 && <span className="rounded-full bg-sage px-3.5 py-1.5 text-[0.9375rem] font-bold text-sage-ink">{t('home.streak', { n: streak })}</span>}
        <span className="rounded-full bg-lav-soft px-3.5 py-1.5 text-[0.9375rem] font-semibold text-lav-ink">{t('home.thisWeek', { n: thisWeek })}</span>
      </div>

      {recent.length > 0 && (
        <section className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between">
            <h2 className="m-0 text-lg font-bold lg:text-[1.375rem]">{t('home.recent')}</h2>
            <a href="#/memories" className="inline-flex min-h-11 items-center px-1 text-[0.9375rem] font-semibold text-primary">{t('home.seeAll')}</a>
          </div>
          <div className="stagger grid grid-cols-1 gap-3 lg:grid-cols-3 lg:gap-5">
            {recent.map((m) => <MemoryCard key={m.id} m={m} />)}
          </div>
        </section>
      )}
    </Page>
  );
}

export function MemoryCard({ m, highlight }: { m: Memory; highlight?: boolean }) {
  const { t, locale } = useT();
  return (
    <a href={`#/memory/${m.id}`}
      className={`flex flex-col gap-2 rounded-[20px] bg-surface p-4 text-ink no-underline hover:bg-soft press lg:p-5 ${highlight ? 'border-2 border-primary' : 'border border-line'}`}>
      <div className="flex items-start justify-between gap-2">
        <span className="text-lg font-bold">{m.ai.title}</span>
        {highlight ? <span className="shrink-0 rounded-full bg-lav px-2.5 py-1 text-xs font-bold text-lav-ink">{t('mem.new')}</span>
          : <ChevronRight className="shrink-0 text-muted" size={20} aria-hidden />}
      </div>
      <span className="line-clamp-2 text-base text-body">{textOf(m)}</span>
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
        {m.ai.emotions[0] && <EmotionChip emotion={m.ai.emotions[0]} size="sm" />}
        {m.ai.category && <span>{t(`cat.${m.ai.category}` as Key)}</span>}
        <span>· {new Date(m.memoryDate).toLocaleDateString(locale, { day: 'numeric', month: 'short' })}</span>
        {m.audioId && m.durationSec ? <span className="flex items-center gap-1"><Mic size={14} aria-hidden />{fmtDuration(m.durationSec)}</span> : null}
      </div>
    </a>
  );
}
