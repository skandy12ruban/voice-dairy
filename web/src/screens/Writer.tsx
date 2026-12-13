import { type ReactNode, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { Bell, Check, ChevronRight, Image, Info, PenLine, RotateCcw, Square, Trash2, X } from 'lucide-react';
import { type Key, useT } from '../i18n';
import { AudioPlayer } from '../components/AudioPlayer';
import { Photos, usePhotoUrls } from '../components/Photos';
import { ReadAloud } from '../components/ReadAloud';
import { SupportCard } from '../components/SupportCard';
import { TalkPill } from '../components/TalkPill';
import { Button, Card, Label, Sheet, VoiceBar, useEscape } from '../components/ui';
import { textOf } from '../lib/memoryAI';
import { navigate, useRoute } from '../lib/router';
import { useAppState } from '../lib/store';
import { stopSpeaking, useSpeaking } from '../lib/tts';
import type { Memory } from '../lib/types';
import { useVoiceNote } from './useVoiceNote';
import { type Removal, type Said, type Told, createWriterTalk } from './writerTalk';

let openedInApp = false;
const openWriter = () => { openedInApp = true; navigate('/ask?writer=1'); };
const closeWriter = () => {
  if (openedInApp) history.back();
  else window.location.replace('#/ask');
  openedInApp = false;
};

export function useWriterOpen() {
  const { settings } = useAppState();
  const { path, query } = useRoute();
  return settings.privacy === 'standard' && path[0] === 'ask' && query.has('writer');
}

export function WriterDoor({ onOpen }: { onOpen?: () => void }) {
  const { t } = useT();
  const off = useAppState().settings.privacy !== 'standard';
  const inside = useWriterOpen();
  const door = useRef<HTMLButtonElement>(null);
  const wasInside = useRef(inside);
  useEffect(() => {
    if (wasInside.current && !inside) door.current?.focus({ preventScroll: true });
    wasInside.current = inside;
  }, [inside]);

  return (
    <div className="@container flex flex-col gap-2">
      <button ref={door} onClick={off ? undefined : () => { onOpen?.(); openWriter(); }} aria-disabled={off} aria-describedby="writer-door-note"
        className={`flex min-h-16 w-full items-center gap-3.5 rounded-[20px] border bg-surface p-3 text-left text-ink ${off ? 'cursor-not-allowed border-dashed border-line-strong' : 'press lift cursor-pointer border-line hover:bg-soft'}`}>
        <span className={`hidden size-12 shrink-0 items-center justify-center rounded-full @min-[17rem]:flex ${off ? 'bg-sand text-sand-ink' : 'bg-primary text-on-primary'}`}><PenLine size={22} aria-hidden /></span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={`text-lg font-bold ${off ? 'text-muted' : ''}`}>{t('writer.open')}</span>
          {!off && <span id="writer-door-note" className="text-base text-muted">{t('writer.openHint')}</span>}
        </span>
        {!off && <ChevronRight className="nudge hidden shrink-0 text-muted @min-[18rem]:block" size={20} aria-hidden />}
      </button>
      {off && (
        <p className="m-0 flex flex-col items-start px-1 text-base text-body">
          <span id="writer-door-note">{t('writer.off')}</span>
          <a href="#/settings" className="inline-flex min-h-11 items-center font-semibold text-primary">{t('nav.settings')}</a>
        </p>
      )}
    </div>
  );
}

export function Writer() {
  const { t, lang } = useT();
  const { settings, memories } = useAppState();
  const [talk] = useState(() => createWriterTalk(lang));
  const { lines, busy, unsent, photosFor, yourTurn } = useSyncExternalStore(talk.subscribe, talk.get);
  const mic = useVoiceNote();
  const speaking = useSpeaking();
  const [typed, setTyped] = useState('');
  const [notice, setNotice] = useState<Key | null>(null);
  const away = useAway();
  const screen = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const newest = useRef<HTMLDivElement>(null);
  const writing = useRef<HTMLFormElement>(null);
  const closing = useRef(false);
  const comingBack = useRef(false);
  const slow = useSlow(busy);

  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    closeWriter();
  }, []);
  useEscape(screen, true, close);

  const { cancel, leave } = mic;
  useEffect(() => {
    stopSpeaking();
    talk.enter();
    title.current?.focus();
    comingBack.current = false;
    return () => talk.leave(leave() || comingBack.current);
  }, [talk, leave]);
  useEffect(() => { newest.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [lines.length, unsent]);

  const byHand = (act: () => void) => () => { cancel(); talk.takeTurn(); setNotice(null); act(); };

  function send(text: string, typed = true) {
    if (!text.trim() || busy) return;
    setTyped('');
    setNotice(null);
    stopSpeaking();
    void talk.hear(text.trim(), undefined, talk.question(), typed);
  }

  async function speakUp(invited = false) {
    talk.takeTurn();
    setNotice(null);
    const answering = talk.question();
    const until = Date.now() + PATIENCE_MS;
    let heard = await mic.listen(settings.speechLang);
    while (invited && heard === 'silence' && Date.now() < until) heard = await mic.listen(settings.speechLang);
    if (heard === 'cancelled') return;
    if (heard === 'no-microphone') return setNotice('p.denied');
    if (heard === 'silence') return invited ? undefined : setNotice('p.silence');
    if (heard.text === null) return talk.keepUnheard(heard.voice, answering);
    void talk.hear(heard.text, heard.voice, answering);
  }

  const photoMemory = memories.find((m) => m.id === photosFor);
  const waiting = !!speaking || away || !!photoMemory;
  const listening = mic.phase === 'listening';
  useEffect(() => {
    if (!waiting || !listening) return;
    cancel();
    talk.giveTurn();
  }, [waiting, listening, cancel, talk]);
  const listenNow = yourTurn && !waiting && !busy && mic.phase === 'idle';
  useEffect(() => { if (listenNow) void speakUp(true); }, [listenNow]); // eslint-disable-line react-hooks/exhaustive-deps

  const closePhotos = () => { talk.showPhotos(null); talk.giveTurn(); };

  return (
    <div ref={screen} role="dialog" aria-modal="true" aria-labelledby="writer-title"
      className="fade-in fixed inset-0 z-[36] flex flex-col bg-ivory pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex min-h-0 w-full max-w-[760px] flex-1 flex-col px-5 sm:px-8">
        <header className="@container flex shrink-0 items-center justify-between gap-2 py-4">
          <h1 id="writer-title" ref={title} tabIndex={-1} className="m-0 flex min-w-0 items-center gap-3 text-xl font-bold outline-none! @min-[18rem]:text-[1.75rem] lg:text-[2.125rem]">
            <span className="hidden size-11 shrink-0 items-center justify-center rounded-full bg-primary @min-[20rem]:flex text-on-primary"><PenLine size={20} aria-hidden /></span>
            <span className="min-w-0">{t('writer.name')}</span>
          </h1>
          <Button size="sm" className="shrink-0" onClick={close}><X size={20} aria-hidden />{t('c.close')}</Button>
        </header>

        <div className="-mx-5 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-5 pt-1 pb-4 sm:-mx-8 sm:px-8" aria-live="polite">
          <WriterSays><span className="text-lg leading-snug">{t('writer.greeting')}</span></WriterSays>
          {lines.length === 0 && (
            <div className="flex flex-col items-start gap-2">
              <Label>{t('ask.tryAsking')}</Label>
              {(['writer.s0', 'writer.s1', 'writer.s2'] as Key[]).map((k) => (
                <button key={k} onClick={byHand(() => send(t(k), false))} disabled={busy}
                  className="press min-h-12 rounded-full border-[1.5px] border-line-strong bg-surface px-4 py-2 text-left text-base font-semibold text-ink cursor-pointer hover:bg-soft">{t(k)}</button>
              ))}
            </div>
          )}
          {lines.map((line, i) => (
            <div key={line.id} ref={i === lines.length - 1 ? newest : undefined} className="fade-up flex scroll-mt-1 flex-col gap-3">
              {line.who === 'person' ? <PersonSaid said={line} /> : (
                <WriterSays read={line.text}>
                  <span className="text-lg leading-snug">{line.text}</span>
                  {line.note && <Notice>{t(line.note)}</Notice>}
                  {line.support && <SupportCard />}
                  {line.memoryIds.map((id) => memories.find((m) => m.id === id && m.status !== 'hidden')).filter((m): m is Memory => !!m)
                    .map((m) => <FoundMemory key={m.id} memory={m} onOpen={() => { comingBack.current = true; navigate(`/memory/${m.id}`); }}
                      onAddPhotos={line.offersPhotos ? byHand(() => talk.showPhotos(m.id)) : undefined} />)}
                  {!!line.leftOut?.length && <span className="text-base text-muted">{t('writer.leftOut')} “{line.leftOut.join(' … ')}”</span>}
                  {line.photosFor && memories.some((m) => m.id === line.photosFor) && (
                    <Button onClick={byHand(() => talk.showPhotos(line.photosFor!))}><Image size={20} aria-hidden />{t('photos.add')}</Button>
                  )}
                  {line.removal && <RemovalQuestion removal={line.removal} onYes={byHand(() => void talk.confirm())} onNo={byHand(() => talk.keep(true))} />}
                  {line.reminder && <ReminderQuestion told={line} onAnswer={(yes) => byHand(() => void talk.answerReminder(yes))()} />}
                </WriterSays>
              )}
            </div>
          ))}
          {unsent && (
            <div className="fade-up flex flex-col gap-3">
              <Notice>{t(unsent.why)}</Notice>
              <Button variant="primary" onClick={byHand(() => void talk.retry())}><RotateCcw size={20} aria-hidden />{t('c.tryAgain')}</Button>
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-col gap-3 border-t border-line pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {notice && <Notice>{t(notice)}</Notice>}
          {speaking && mic.phase === 'idle' && (
            <Button onClick={stopSpeaking}><Square size={18} fill="currentColor" aria-hidden />{t('writer.speaking')}</Button>
          )}
          {listening && (
            <button onClick={() => { flushSync(byHand(() => {})); writing.current?.querySelector('input')?.focus(); }}
              className="min-h-11 cursor-pointer self-center border-0 bg-transparent px-4 text-base font-semibold text-primary">{t('c.typeInstead')}</button>
          )}
          {mic.phase !== 'idle' || busy ? (
            <VoiceBar phase={listening ? 'listening' : 'thinking'} meter={mic.meter} hint={t('rec.autoStop')} message={null}
              onMic={() => void speakUp()} onDone={mic.finish} busyLabel={busy ? t(slow ? 'writer.slow' : 'writer.thinking') : undefined} />
          ) : (
            <form ref={writing} onSubmit={(e) => { e.preventDefault(); send(typed); }}>
              <TalkPill value={typed} onChange={setTyped} placeholder={t('writer.placeholder')} label={t('writer.placeholder')}
                stopLabel={t('rec.stop')} sendLabel={t('writer.send')} listening={false} thinking={false} onMic={() => void speakUp()} />
            </form>
          )}
        </div>
      </div>

      <Sheet open={!!photoMemory} onClose={closePhotos} label={t('photos.title')}>
        {photoMemory && (
          <div className="flex flex-col gap-4">
            <h2 className="m-0 text-[1.375rem] font-bold">{photoMemory.ai.title}</h2>
            <Photos memory={photoMemory} />
            <Button onClick={closePhotos}>{t('c.close')}</Button>
          </div>
        )}
      </Sheet>
    </div>
  );
}

const WriterSays = ({ children, read }: { children: ReactNode; read?: string }) => {
  const { t } = useT();
  return (
    <Card className="flex flex-col gap-3 p-4">
      <span className="flex min-h-6 items-center justify-between gap-3">
        <span className="flex items-center gap-1.5 text-sm font-bold text-primary"><PenLine size={14} aria-hidden />{t('writer.name')}</span>
        {read && <ReadAloud text={read} />}
      </span>
      {children}
    </Card>
  );
};

const Notice = ({ children }: { children: ReactNode }) => (
  <div role="alert" className="flex items-start gap-3 rounded-2xl bg-warn px-4 py-3.5 text-warn-ink">
    <Info className="mt-0.5 shrink-0" aria-hidden /><span>{children}</span>
  </div>
);

const PersonSaid = ({ said }: { said: Said }) =>
  said.text
    ? <div className="max-w-[85%] self-end rounded-[20px_20px_6px_20px] bg-primary px-4 py-3.5 text-lg text-on-primary">{said.text}</div>
    : <Card className="w-[85%] self-end p-3"><YourVoice blob={said.voice!.blob} /></Card>;

function YourVoice({ audioId, blob }: { audioId?: string; blob?: Blob }) {
  const { t } = useT();
  const [missing, setMissing] = useState(false);
  if (missing) return null;
  return (
    <div className="flex flex-col gap-2">
      <Label>{t('voice.yours')}</Label>
      <AudioPlayer audioId={audioId} blob={blob} compact onMissing={() => setMissing(true)} />
    </div>
  );
}

function MemoryPhotos({ ids }: { ids: string[] }) {
  const photos = usePhotoUrls(ids);
  if (!photos.length) return null;
  return (
    <div className={`grid gap-2 ${photos.length > 1 ? 'grid-cols-2' : ''}`}>
      {photos.map((p) => <img key={p.id} src={p.url} alt="" className="aspect-[4/3] w-full rounded-2xl object-cover" />)}
    </div>
  );
}

function MemoryName({ title, date }: { title: string; date: string }) {
  const { locale } = useT();
  return (
    <span className="flex flex-col">
      <span className="text-lg font-bold">{title}</span>
      <span className="text-sm text-muted">{new Date(date).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span>
    </span>
  );
}

function useAway() {
  const [away, setAway] = useState(false);
  useEffect(() => {
    const look = () => setAway(document.hidden || [...document.querySelectorAll('audio')].some((a) => !a.paused && !a.ended));
    const happenings = ['play', 'pause', 'ended', 'visibilitychange'];
    happenings.forEach((name) => document.addEventListener(name, look, true));
    return () => happenings.forEach((name) => document.removeEventListener(name, look, true));
  }, []);
  return away;
}

const PATIENCE_MS = 30_000;
const SLOW_MS = 8_000;

function useSlow(busy: boolean) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => { clearTimeout(timer); setSlow(false); };
  }, [busy]);
  return slow;
}

const LONG = 180;

function FoundMemory({ memory: m, onOpen, onAddPhotos }: { memory: Memory; onOpen: () => void; onAddPhotos?: () => void }) {
  const { t } = useT();
  const [whole, setWhole] = useState(false);
  const text = textOf(m);
  return (
    <article className="flex flex-col gap-3 rounded-[20px] bg-soft p-4">
      <MemoryName title={m.ai.title} date={m.memoryDate} />
      <p className={`m-0 text-[1.0625rem] leading-relaxed ${whole ? '' : 'line-clamp-4'}`}>{text}</p>
      {text.length > LONG && <Button size="sm" className="self-start" aria-expanded={whole} onClick={() => setWhole(!whole)}>{t(whole ? 'c.showLess' : 'c.showMore')}</Button>}
      <MemoryPhotos ids={m.photos ?? []} />
      {m.audioId && <YourVoice audioId={m.audioId} />}
      {onAddPhotos && <Button onClick={onAddPhotos}><Image size={20} aria-hidden />{t('photos.add')}</Button>}
      <Button size="sm" className="self-start" onClick={onOpen}>{t('writer.openMemory')}<ChevronRight size={18} aria-hidden /></Button>
    </article>
  );
}

const SIDE_BY_SIDE = 'grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-3';

function RemovalQuestion({ removal: { proposal: p, state }, onYes, onNo }: { removal: Removal; onYes: () => void; onNo: () => void }) {
  const { t } = useT();
  const memory = useAppState().memories.find((m) => m.id === p.memoryId);
  if (state === 'removed' || state === 'kept') {
    return (
      <div className={`flex flex-col gap-1 rounded-[20px] p-4 ${state === 'removed' ? 'bg-sand text-sand-ink' : 'bg-sage text-sage-ink'}`}>
        <span className="flex items-center gap-2 text-lg font-bold"><Check size={20} className="shrink-0" aria-hidden />{t(`writer.${state}`)}</span>
        <span className="text-base">{p.title}</span>
      </div>
    );
  }
  const asks = t(p.kind === 'photo' && p.fileIds.length > 1 ? 'writer.remove.photos' : `writer.remove.${p.kind}`);
  return (
    <section aria-label={asks} className="flex flex-col gap-3 rounded-[20px] border-[1.5px] border-danger-line p-4">
      <h2 className="m-0 flex items-start gap-2 text-lg font-bold text-danger"><Trash2 size={20} className="mt-1 shrink-0" aria-hidden />{asks}</h2>
      <MemoryName title={p.title} date={p.memoryDate} />
      {p.kind === 'words' && <blockquote className="m-0 rounded-2xl bg-soft p-3.5 text-lg leading-relaxed">“{p.words}”</blockquote>}
      {p.kind === 'photo' && <MemoryPhotos ids={p.fileIds} />}
      {p.kind === 'recording' && p.fileIds.map((id) => <YourVoice key={id} audioId={id} />)}
      {p.kind === 'memory' && memory && (
        <>
          <p className="m-0 max-h-[40dvh] overflow-y-auto text-[1.0625rem] leading-relaxed" tabIndex={0}>{textOf(memory)}</p>
          <MemoryPhotos ids={memory.photos ?? []} />
          {memory.audioId && <YourVoice audioId={memory.audioId} />}
          <span className="text-base font-semibold">{t('writer.allGoes')}</span>
        </>
      )}
      {state === 'unreached' && <Notice>{t('writer.notRemoved')}</Notice>}
      {state === 'unsure' ? (
        <>
          <Notice>{t('writer.unsure')}</Notice>
          <Button variant="primary" onClick={onYes}><RotateCcw size={20} aria-hidden />{t('c.tryAgain')}</Button>
        </>
      ) : state === 'working' ? <span role="status" className="font-semibold">{t('writer.removing')}</span> : (
        <div className={SIDE_BY_SIDE}>
          <Button onClick={onNo}>{t('writer.noKeep')}</Button>
          <Button variant="danger" onClick={onYes}>{t('writer.yesRemove')}</Button>
        </div>
      )}
    </section>
  );
}

function ReminderQuestion({ told: { reminder }, onAnswer }: { told: Told; onAnswer: (yes: boolean) => void }) {
  const { t, locale } = useT();
  const { what, when, answered } = reminder!;
  const at = new Date(when).toLocaleString(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  return (
    <section className="flex flex-col gap-3 rounded-[20px] bg-lav-soft p-4">
      <span className="text-[1.0625rem] font-medium"><Bell size={18} className="mr-1.5 inline align-[-3px]" aria-hidden />{t('remind.ask', { what, when: at })}</span>
      {answered ? <span className="font-bold">{t(answered === 'yes' ? 'c.yes' : 'c.no')}</span> : (
        <div className={SIDE_BY_SIDE}>
          <Button onClick={() => onAnswer(false)}>{t('c.no')}</Button>
          <Button variant="primary" onClick={() => onAnswer(true)}>{t('c.yes')}</Button>
        </div>
      )}
    </section>
  );
}
