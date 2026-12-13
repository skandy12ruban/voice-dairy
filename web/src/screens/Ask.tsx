import { useEffect, useRef, useState } from 'react';
import { Loader2, Mic, Sparkles, Square, Volume2 } from 'lucide-react';
import { type Key, useT } from '../i18n';
import { Page, stickyHeader } from '../components/Layout';
import { Card, Label, toast } from '../components/ui';
import { spokenIn } from '../lib/languages';
import { answer, textOf } from '../lib/memoryAI';
import { navigate, useRoute } from '../lib/router';
import { getState, updateSettings, useAppState } from '../lib/store';
import { TranscribeError } from '../lib/transcribe';
import { useListen } from '../lib/useListen';
import { speak, stopSpeaking } from '../lib/tts';
import type { Memory } from '../lib/types';
import { inCrisis } from '../lib/safety';
import { SupportCard } from '../components/SupportCard';
import { apiUrl } from '../lib/api';

/** Where the memory was recorded, for Gemini: town and city in English. Not the other alternates: GeoNames lists
 *  misspellings among them ("bangalor", "cenaj"), and Gemini already knows Bengaluru is Bangalore. */
const recordedAt = (m: Memory) =>
  m.placeNames?.names.filter((n) => /^[a-z]/.test(n)).slice(0, 2).join(', ').slice(0, 120) || undefined;

type Turn = { id: number; question: string; text: string; matches: Memory[]; rated?: boolean; support?: boolean };

export function Ask() {
  const { t, locale } = useT();
  const { memories: all, settings } = useAppState();
  const memories = all.filter((m) => m.status !== 'hidden'); // hidden memories never reach Ask or the AI
  const voice = useListen();
  const [turns, setTurns] = useState<Turn[]>([]);
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; stopSpeaking(); }, []);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [turns]);
  useEffect(() => { if (voice.error) toast(t('p.denied')); }, [voice.error, t]);
  // A question handed over from another screen (#/ask?q=...) is asked once, then cleared from the address.
  const handed = useRoute().query.get('q');
  useEffect(() => { if (handed) { navigate('/ask'); ask(handed); } }, [handed]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Hands-free: the answer is read aloud, and a question asked by voice is followed by listening for the next one, so it
   *  goes on like a conversation until the person stops talking. */
  async function reply(text: string, spoken: boolean) {
    if (!getState().settings.handsFree) return;
    await speak(text);
    if (spoken && mounted.current && getState().settings.handsFree) onMic(true);
  }

  async function ask(question: string, spoken = false) {
    const q = question.trim();
    if (!q) return;
    setInput('');
    setBusy(true);
    updateSettings({ asked: getState().settings.asked + 1 });
    if (inCrisis(q)) { // stays on the phone: no Gemini, no memory search, just care and helplines
      setBusy(false);
      setTurns((ts) => [...ts, { id: Date.now(), question: q, text: t('safety.spoken'), matches: [], support: true }]);
      reply(t('safety.spoken'), false);
      return;
    }
    const local = answer(q, memories);
    const recent = turnsRef.current.filter((x) => !x.support).slice(-2);
    let text: string;
    let matches: Memory[];
    try {
      // AI answer grounded only in saved memories: local matches first, then the most recent ones.
      // The memories just talked about come first too, so a follow-up ("who was with me?") can find them.
      const first = [...new Set([...local.matches, ...recent.flatMap((x) => x.matches)])];
      const pool = [...first, ...memories.filter((m) => !first.includes(m))].slice(0, 80);
      const res = await fetch(apiUrl('/api/answer'), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: q, replyLang: settings.speechLang, today: new Date().toDateString(),
          earlier: recent.map((x) => ({ question: x.question.slice(0, 500), answer: x.text.slice(0, 800) })),
          memories: pool.map((m) => ({
            id: m.id, date: new Date(m.memoryDate).toDateString(), told: new Date(m.createdAt).toDateString(), title: m.ai.title,
            text: textOf(m).slice(0, 600), emotions: m.ai.emotions, place: m.ai.place, recordedAt: recordedAt(m), tags: m.ai.tags?.slice(0, 16),
          })),
        }),
        signal: AbortSignal.timeout(14000), // server: 9 s across models + 3 s wrong-script retry
      });
      if (!res.ok) throw new Error(String(res.status));
      const ai = await res.json();
      text = ai.answer;
      matches = (ai.memoryIds as string[]).map((id) => memories.find((m) => m.id === id)).filter(Boolean) as Memory[];
    } catch {
      // No Gemini key or Gemini unavailable: a templated answer from the same saved memories.
      const n = local.matches.length;
      const what = [local.emotion && t(`emo.${local.emotion}` as Key).toLowerCase(), n === 1 ? t('ask.memory') : t('ask.memories')].filter(Boolean).join(' ');
      const when = local.range ? t(`range.${local.range.key}` as Key) : '';
      text = n ? `${t('ask.found', { n, what, when }).replace(/\s+\./, '.').replace(/\s+/g, ' ')} ${t('ask.which')}` : t('ask.none');
      matches = local.matches;
    }
    setBusy(false);
    setTurns((ts) => [...ts, { id: Date.now(), question: q, text, matches: matches.slice(0, 6) }]);
    reply(text, spoken);
  }

  /** auto: listening for the next question after an answer was read; quiet means the conversation is over, not an error. */
  async function onMic(auto = false) {
    if (!auto && voice.phase === 'listening') return voice.finish();
    if (!auto && voice.phase !== 'idle') return;
    try {
      const heard = await voice.listen(spokenIn(settings.speechLang), settings.speechLang, { silenceMs: 1500, noSpeechMs: auto ? 6000 : 7000, maxMs: 20000, talkMs: 5000 });
      if (heard) ask(heard.text, true);
      else if (heard === null && !auto) toast(t('p.silence'));
    } catch (e) {
      if (e instanceof TranscribeError) toast(t('p.network')); // mic problems are shown by the voice.error effect
    }
  }

  function rate(id: number, yes: boolean) {
    const s = getState().settings;
    updateSettings(yes ? { helpfulYes: s.helpfulYes + 1 } : { helpfulNo: s.helpfulNo + 1 });
    setTurns((ts) => ts.map((x) => (x.id === id ? { ...x, rated: true } : x)));
  }

  const recording = voice.phase === 'listening';
  const thinking = busy || voice.phase === 'thinking';

  return (
    <Page className="min-h-[calc(var(--app-h)-112px)] lg:min-h-[calc(100dvh-40px)]">
      <header className={stickyHeader}>
        <h1 className="m-0 text-[1.75rem] font-bold lg:text-[2.125rem]">{t('nav.askLong')}</h1>
        <p className="m-0 text-base text-muted lg:text-lg">{t('ask.subtitle')}</p>
      </header>

      <div className="flex flex-col gap-4" aria-live="polite">
        {turns.map((turn) => (
          <div key={turn.id} className="fade-up flex flex-col gap-3">
            <div className="max-w-[85%] self-end rounded-[20px_20px_6px_20px] bg-primary px-4 py-3.5 text-lg text-on-primary">{turn.question}</div>
            <Card className="flex flex-col gap-3 p-4">
              <span className="flex items-center gap-1.5 text-sm font-bold text-primary"><Sparkles size={14} aria-hidden />{t('app.name')}</span>
              <span className="text-lg leading-snug">{turn.text}</span>
              {turn.support && <SupportCard />}
              {turn.matches.length > 0 && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {turn.matches.map((m) => (
                    <a key={m.id} href={`#/memory/${m.id}`} className="flex min-h-13 items-center justify-between gap-3 rounded-[14px] bg-soft px-4 py-2.5 text-ink no-underline hover:bg-lav">
                      <span className="min-w-0 text-base font-bold">{m.ai.title}</span>
                      <span className="shrink-0 text-sm text-muted">{new Date(m.memoryDate).toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' })}</span>
                    </a>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button onClick={() => speak(turn.text)} className="flex h-10 items-center gap-1.5 rounded-full border-[1.5px] border-line-strong px-3 text-sm font-semibold cursor-pointer">
                  <Volume2 size={16} aria-hidden />{t('c.readAloud')}</button>
                <span className="flex-1" />
                {turn.rated ? <span className="text-sm text-muted">{t('ask.thanks')}</span> : (
                  <>
                    <span className="text-sm text-muted">{t('ask.helpful')}</span>
                    <button onClick={() => rate(turn.id, true)} className="h-10 rounded-full border-[1.5px] border-line-strong px-3.5 text-sm font-semibold cursor-pointer">{t('c.yes')}</button>
                    <button onClick={() => rate(turn.id, false)} className="h-10 rounded-full border-[1.5px] border-line-strong px-3.5 text-sm font-semibold cursor-pointer">{t('c.no')}</button>
                  </>
                )}
              </div>
            </Card>
          </div>
        ))}
        {thinking && <p className="m-0 flex items-center gap-2 text-muted"><Loader2 className="animate-spin" size={18} />{t('ask.thinking')}</p>}
        <div ref={endRef} />
      </div>

      {turns.length === 0 && (
        <div className="flex flex-col items-start gap-2">
          <Label>{t('ask.tryAsking')}</Label>
          {(['ask.s0', 'ask.s1', 'ask.s2'] as Key[]).map((k) => (
            <button key={k} onClick={() => ask(t(k))}
              className="press min-h-11 rounded-full border-[1.5px] border-line-strong bg-surface px-4 py-2 text-left text-[0.9375rem] font-semibold text-ink cursor-pointer hover:bg-soft">{t(k)}</button>
          ))}
        </div>
      )}

      {/* One pill: typed question on the left, the mic inside it on the right (as in the design). */}
      <form onSubmit={(e) => { e.preventDefault(); ask(input); }}
        className="sticky bottom-[100px] mt-auto bg-ivory py-2 lg:bottom-4">
        <div className="flex items-center gap-2 rounded-full border-[1.5px] border-line-strong bg-surface py-1.5 pr-1.5 pl-5 focus-within:border-primary">
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={recording ? t('ask.listening') : t('ask.placeholder')} aria-label={t('ask.placeholder')}
            className="min-h-12 min-w-0 flex-1 border-0 bg-transparent text-[1.0625rem] text-ink outline-none" />
          <span className="relative inline-flex">
            {recording && <span className="pulse-ring absolute inset-0 rounded-full bg-primary/40" aria-hidden />}
            <button type="button" onClick={() => onMic()} aria-label={recording ? t('rec.stop') : t('ask.placeholder')} title={recording ? t('rec.stop') : t('ask.placeholder')}
              className={`press relative flex size-12 items-center justify-center rounded-full text-on-primary cursor-pointer ${recording ? 'bg-ink' : 'bg-primary'}`}>
              {thinking ? <Loader2 className="animate-spin" size={22} aria-hidden /> : recording ? <Square size={18} fill="currentColor" aria-hidden /> : <Mic size={22} aria-hidden />}
            </button>
          </span>
        </div>
      </form>
    </Page>
  );
}
