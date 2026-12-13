import { Suspense, lazy, useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { BookOpen, ChevronLeft, Download, FileText, Archive, EyeOff, Heart, Loader2, MapPin, MoreHorizontal, Pencil, Plus, RotateCcw, Share2, Trash2, UserRound, WifiOff } from 'lucide-react';
import { type Key, useT } from '../i18n';
import { AudioPlayer } from '../components/AudioPlayer';
import { Button, Card, Chip, ConfirmSheet, EmotionChip, IconButton, Label, Sheet, fmtDuration, toast } from '../components/ui';
import { stickyFooter, stickyHeader } from '../components/Layout';
import { getAudio } from '../lib/audioDb';
import { EMOTIONS, summarize, textOf } from '../lib/memoryAI';
import { navigate } from '../lib/router';
import { deleteMemory, deleteRecording, updateMemory, useAppState } from '../lib/store';
import type { Memory, TranscribeResult } from '../lib/types';
import { spokenIn } from '../lib/languages';
import { TranscribeError, fixScript } from '../lib/transcribe';
import { transcribeRecording } from '../lib/longAudio';
import { hasPin, useUnlocked } from '../lib/pin';
import { PinSheet } from '../components/PinSheet';
import { Photos } from '../components/Photos';
import { SupportCard } from '../components/SupportCard';
import { DiaryPage } from '../components/DiaryPage';
import { inCrisis } from '../lib/safety';
import { toB64 } from '../lib/backup';
import { placeName } from '../lib/place';
import { memoryToMessage, memoryToText } from '../lib/shareText';

const LocationPicker = lazy(() => import('../components/LocationPicker')); // Leaflet loads only when opened

export function download(name: string, blob: Blob) {
  if (Capacitor.isNativePlatform()) return void shareFile(name, blob).catch(() => {}); // rejects when the person closes the share sheet
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Android and iOS web views ignore <a download>: save the file to the app's cache, then open the share sheet
 *  (Save to Files, Drive, WhatsApp...). */
async function shareFile(name: string, blob: Blob) {
  const { uri } = await Filesystem.writeFile({
    path: name.replace(/[\\/:*?"<>|]/g, '-'), // a memory title can contain /, which would be read as a folder
    data: toB64(new Uint8Array(await blob.arrayBuffer())),
    directory: Directory.Cache,
  });
  await Share.share({ files: [uri] });
}

export function MemoryDetail({ id }: { id: string }) {
  const { t, locale, lang } = useT();
  const { memories, settings } = useAppState();
  const m = memories.find((x) => x.id === id);
  const loc = m?.location;
  // City and state for the recorded spot: looked up once per memory (and again if the app language changes), then saved.
  useEffect(() => {
    if (!m || !loc || (loc.area && loc.areaLang === lang)) return;
    let live = true;
    placeName(loc.lat, loc.lon, lang).then((area) => { if (live && area) updateMemory(m.id, { location: { ...loc, area, areaLang: lang } }); });
    return () => { live = false; };
  }, [m?.id, loc?.lat, loc?.lon, loc?.area, loc?.areaLang, lang]); // eslint-disable-line react-hooks/exhaustive-deps
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [emotions, setEmotions] = useState<string[]>([]);
  const [more, setMore] = useState('');
  const [addingMore, setAddingMore] = useState(false);
  const [audioMissing, setAudioMissing] = useState(false);
  const [confirm, setConfirm] = useState<'memory' | 'recording' | null>(null);
  const [pinFor, setPinFor] = useState<'view' | 'hide' | null>(null);
  const [picking, setPicking] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [retxBusy, setRetxBusy] = useState(false);
  const [retx, setRetx] = useState<TranscribeResult | null>(null); // a new transcript, shown before it replaces the text
  const unlocked = useUnlocked();

  if (!m) {
    return (
      <div className="mx-auto flex max-w-[640px] flex-col gap-4 px-5 pt-12">
        <p className="text-lg">{t('detail.notFound')}</p>
        <Button onClick={() => navigate('/memories')}>{t('nav.memories')}</Button>
      </div>
    );
  }

  if (m.status === 'hidden' && !unlocked) {
    return (
      <div className="mx-auto flex max-w-[640px] flex-col gap-4 px-5 pt-12">
        <p className="text-lg">{t('pin.locked')}</p>
        <div className="grid grid-cols-2 gap-3">
          <Button onClick={() => navigate('/memories')}>{t('nav.memories')}</Button>
          <Button variant="primary" onClick={() => setPinFor('view')}>{t('pin.unlock')}</Button>
        </div>
        <PinSheet open={pinFor === 'view'} onClose={() => setPinFor(null)} onUnlock={() => setPinFor(null)} />
      </div>
    );
  }

  const text = textOf(m);
  const diary = settings.diaryStyle && !editing; // editing always uses the plain form
  const when = new Date(m.memoryDate).toLocaleString(locale, { dateStyle: 'full', timeStyle: 'short' });
  const short = summarize(text);
  const summary = short && (
    <section className="flex flex-col gap-1.5">
      <Label>{t('review.summary')}</Label>
      <p className="m-0 text-base leading-relaxed text-body">{short}</p>
    </section>
  );
  const original = m.editedTranscript && !editing && (
    <details className="text-[0.9375rem] text-muted"><summary className="cursor-pointer">{t('detail.original')}</summary><p className="m-0 mt-1">{m.originalTranscript}</p></details>
  );
  const startEdit = () => { setTitle(m.ai.title); setBody(text); setEmotions(m.ai.emotions); setEditing(true); };
  const saveEdit = () => {
    const changed = body.trim() !== text.trim();
    updateMemory(m.id, {
      // New words, new search tags: searchIndex.ts tags the memory again (tags from the old text would find the wrong things).
      ai: { ...m.ai, title: title.trim() || m.ai.title, emotions, ...(changed ? { tags: undefined } : {}) },
      editedTranscript: body.trim() && body.trim() !== m.originalTranscript ? body.trim() : undefined,
    });
    setEditing(false);
    toast(t('review.saved'));
  };
  const addMore = () => {
    if (!more.trim()) return;
    updateMemory(m.id, { followUps: [...m.followUps, { question: t('detail.addMorePrompt'), answer: more.trim() }] });
    setMore(''); setAddingMore(false); toast(t('review.saved'));
  };
  const downloadAudio = async () => {
    const blob = m.audioId && (await getAudio(m.audioId));
    if (blob) download(`${m.ai.title}.${blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm'}`, blob);
  };

  const hasAudio = !!m.audioId && !audioMissing;
  // Transcribe the saved recording again, e.g. a memory made offline, now that the server can be reached.
  const retranscribe = async () => {
    if (!navigator.onLine) return toast(t('detail.retxOffline'));
    const blob = m.audioId && (await getAudio(m.audioId));
    if (!blob) return setAudioMissing(true);
    setRetxBusy(true);
    try {
      const r = await fixScript(await transcribeRecording(blob, spokenIn(m.language), m.language));
      if (r.silent || !r.text.trim()) toast(t('detail.retxNothing')); else setRetx(r);
    } catch (e) {
      const kind = e instanceof TranscribeError ? e.kind : 'network';
      toast(t(kind === 'audio' ? 'p.audioTitle' : kind === 'tooLong' ? 'detail.retxTooLong' : 'p.networkTitle'));
    } finally {
      setRetxBusy(false);
    }
  };
  const applyRetx = (r: TranscribeResult) => {
    // Replaces what is shown (an earlier edit too): the person saw both texts and chose the new one.
    updateMemory(m.id, { originalTranscript: r.text, editedTranscript: undefined, engine: r.engine, language: r.detectedLanguage ?? m.language,
      ai: { ...m.ai, tags: undefined } });
    setRetx(null);
    toast(t('review.saved'));
  };
  const setStatus = (status: Memory['status']) => {
    updateMemory(m.id, { status });
    toast(t(status === 'archived' ? 'detail.archivedToast' : status === 'hidden' ? 'detail.hiddenToast' : 'detail.restoredToast'));
  };

  // The phone's share sheet (WhatsApp, Messages, Telegram...; the plugin uses navigator.share in browsers);
  // a browser without one gets the text copied.
  const share = async () => {
    const text = memoryToMessage(m, locale, t('detail.shareFooter'));
    if (!(await Share.canShare()).value) return navigator.clipboard.writeText(text).then(() => toast(t('detail.copied')));
    await Share.share({ text }).catch(() => {}); // rejects when the share sheet is closed
  };

  return (
    <div className="fade-in mx-auto flex w-full max-w-[760px] flex-col gap-4 px-5 pt-10 pb-8 sm:px-8">
      <div className={`${stickyHeader} flex items-center justify-between`}>
        <IconButton label={t('c.back')} onClick={() => history.length > 1 ? history.back() : navigate('/memories')}><ChevronLeft aria-hidden /></IconButton>
        <div className="flex gap-2">
          {!editing && <IconButton label={t('detail.share')} onClick={share}><Share2 aria-hidden /></IconButton>}
          <IconButton label={t('detail.favourite')} aria-pressed={m.favourite} onClick={() => updateMemory(m.id, { favourite: !m.favourite })}
            className={m.favourite ? 'border-0 bg-peach text-peach-ink' : ''}><Heart fill={m.favourite ? 'currentColor' : 'none'} aria-hidden /></IconButton>
          {editing ? <Button size="sm" variant="primary" onClick={saveEdit}>{t('c.save')}</Button>
            : <Button size="sm" onClick={startEdit}><Pencil size={18} aria-hidden />{t('c.edit')}</Button>}
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        {editing ? (
          <input value={title} onChange={(e) => setTitle(e.target.value)} aria-label={t('reflect.titleLabel')}
            className="rounded-xl border-[1.5px] border-line-strong bg-surface px-3 py-2 text-[1.75rem] font-bold text-ink outline-none focus:border-primary" />
        ) : <h1 className="m-0 text-[1.75rem] leading-tight font-bold">{m.ai.title}</h1>}
        {!diary && <span className="text-base text-muted">{when}</span>}
        {editing && (
          <div className="-mx-1 mt-1 flex gap-2 overflow-x-auto px-1 pb-1">
            {EMOTIONS.map((e) => (
              <button key={e} aria-pressed={emotions.includes(e)} onClick={() => setEmotions((x) => x.includes(e) ? x.filter((y) => y !== e) : [...x, e])}
                className={`inline-flex min-h-11 shrink-0 cursor-pointer items-center rounded-full ${emotions.includes(e) ? '' : 'opacity-40'}`}><EmotionChip emotion={e} /></button>
            ))}
          </div>
        )}
        <div className="mt-1 flex flex-wrap gap-2">
          {!editing && m.ai.emotions.map((e) => <EmotionChip key={e} emotion={e} />)}
          {m.ai.category && <Chip>{t(`cat.${m.ai.category}` as Key)}</Chip>}
          {m.ai.people.map((p) => <Chip key={p} tone="lav"><UserRound size={14} aria-hidden />{p}</Chip>)}
          {m.status && <Chip tone="sand" dashed>{m.status === 'hidden' ? <EyeOff size={14} aria-hidden /> : <Archive size={14} aria-hidden />}{t(`detail.${m.status}Note`)}</Chip>}
          {m.engine === 'device' && <Chip tone="sand"><WifiOff size={14} aria-hidden />{t('detail.offlineNote')}</Chip>}
          {m.ai.place && <Chip tone="sage"><MapPin size={14} aria-hidden />{m.ai.place}</Chip>}
          {m.location && (
            <a href={`https://www.openstreetmap.org/?mlat=${m.location.lat}&mlon=${m.location.lon}#map=16/${m.location.lat}/${m.location.lon}`}
              target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center no-underline">
              <Chip tone="sand"><MapPin size={14} aria-hidden />{m.location.area ?? t('detail.location')}</Chip>
            </a>
          )}
          {editing && (
            <Button size="sm" onClick={() => setPicking(true)}><MapPin size={16} aria-hidden />{t(m.location ? 'loc.change' : 'loc.add')}</Button>
          )}
        </div>
      </div>

      <Card className="flex flex-col gap-3 p-4">
        {hasAudio ? <AudioPlayer audioId={m.audioId} onMissing={() => setAudioMissing(true)} />
          : <p className="m-0 text-base text-muted">{t('detail.noRecording')}{m.durationSec ? ` · ${fmtDuration(m.durationSec)}` : ''}</p>}
        {hasAudio && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={retxBusy} onClick={retranscribe}>
              {retxBusy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <RotateCcw size={18} aria-hidden />}{t('detail.retx')}
            </Button>
          </div>
        )}
      </Card>

      {diary ? (
        <>
          <DiaryPage date={when} corner={m.ai.place} className="min-h-[75dvh]"><p className="m-0 whitespace-pre-line">{text}</p></DiaryPage>
          {original}
          {!m.status && <Button onClick={() => navigate(`/book/${m.id}`)}><BookOpen size={18} aria-hidden />{t('book.open')}</Button>}
          {summary && <Card className="p-4">{summary}</Card>}
        </>
      ) : (
      <Card className="flex flex-col gap-3 p-4">
      <section className="flex flex-col gap-1.5">
        <Label>{m.editedTranscript && !editing ? t('detail.edited') : t('review.whatYouSaid')}</Label>
        {editing ? (
          <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={5} aria-label={t('review.whatYouSaid')}
            className="w-full rounded-2xl border-[1.5px] border-line-strong bg-surface p-3.5 text-lg text-ink outline-none focus:border-primary" />
        ) : <p className="m-0 text-lg leading-relaxed">{text}</p>}
        {original}
      </section>
        {summary && <div className="border-t border-line pt-3">{summary}</div>}
      </Card>
      )}

      {inCrisis(text) && <SupportCard />}

      <Photos memory={m} />

      {m.followUps.map((f, i) => (
        <section key={i} className="flex flex-col gap-1">
          <Label>{t('review.followUp')}</Label>
          <span className="text-[0.9375rem] text-muted">{f.question}</span>
          <p className="m-0 text-[1.0625rem]">{f.answer}</p>
          {f.audioId && <AudioPlayer audioId={f.audioId} compact />}
        </section>
      ))}

      {addingMore ? (
        <Card className="flex flex-col gap-3 p-4">
          <Label>{t('detail.addMorePrompt')}</Label>
          <textarea value={more} onChange={(e) => setMore(e.target.value)} rows={3} autoFocus aria-label={t('detail.addMorePrompt')}
            className="w-full rounded-2xl border-[1.5px] border-line-strong bg-surface p-3.5 text-lg text-ink outline-none focus:border-primary" />
          <div className="grid grid-cols-2 gap-3"><Button onClick={() => setAddingMore(false)}>{t('c.cancel')}</Button><Button variant="primary" disabled={!more.trim()} onClick={addMore}>{t('c.save')}</Button></div>
        </Card>
      ) : null}

      {/* Main actions stay at the bottom of the screen; the rarer ones sit in the "More options" sheet. */}
      <div className={`${stickyFooter} grid grid-cols-2 gap-2.5`}>
        <Button onClick={() => setMoreOpen(true)}><MoreHorizontal size={20} aria-hidden />{t('detail.moreActions')}</Button>
        <Button variant="primary" onClick={() => setAddingMore(true)}><Plus size={20} aria-hidden />{t('detail.addMore')}</Button>
      </div>

      <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} label={t('detail.moreActions')}>
        {/* Each action closes this sheet first, so a confirm or PIN sheet it opens is not stacked on top of it. */}
        <div className="flex flex-col gap-2.5" onClick={() => setMoreOpen(false)}>
          <Button aria-pressed={m.status === 'archived'} onClick={() => setStatus(m.status === 'archived' ? undefined : 'archived')}>
            <Archive size={18} aria-hidden />{t(m.status === 'archived' ? 'detail.unarchive' : 'detail.archive')}</Button>
          <Button aria-pressed={m.status === 'hidden'} onClick={() => (m.status === 'hidden' ? setStatus(undefined) : hasPin() ? setStatus('hidden') : setPinFor('hide'))}>
            <EyeOff size={18} aria-hidden />{t(m.status === 'hidden' ? 'detail.unhide' : 'detail.hide')}</Button>
          <Button onClick={() => download(`${m.ai.title}.txt`, new Blob([memoryToText(m)], { type: 'text/plain' }))}><FileText size={18} aria-hidden />{t('detail.export')}</Button>
          {hasAudio && <Button onClick={downloadAudio}><Download size={18} aria-hidden />{t('detail.downloadAudio')}</Button>}
          {hasAudio && <Button variant="danger" onClick={() => setConfirm('recording')}>{t('detail.deleteRecording')}</Button>}
          <Button variant="danger" onClick={() => setConfirm('memory')}><Trash2 size={18} aria-hidden />{t('detail.deleteMemory')}</Button>
          <Button variant="ghost" onClick={() => setMoreOpen(false)}>{t('c.cancel')}</Button>
        </div>
      </Sheet>

      <Sheet open={!!retx} onClose={() => setRetx(null)} label={t('detail.retxTitle')}>
        {retx && (<>
          <h2 className="m-0 text-[1.375rem] font-bold">{t('detail.retxTitle')}</h2>
          <p className="mt-1 mb-3 text-base text-muted">{t('detail.retxBody')}</p>
          <p className="m-0 mb-5 max-h-[40dvh] overflow-y-auto rounded-2xl bg-soft p-3.5 text-lg leading-relaxed">{retx.text}</p>
          <div className="grid grid-cols-2 gap-3">
            <Button onClick={() => setRetx(null)}>{t('detail.retxKeep')}</Button>
            <Button variant="primary" onClick={() => applyRetx(retx)}>{t('detail.retxUse')}</Button>
          </div>
        </>)}
      </Sheet>

      <Sheet open={picking} onClose={() => setPicking(false)} label={t('loc.title')}>
        <Suspense fallback={<p className="m-0 text-muted">…</p>}>
          <LocationPicker initial={m.location} onCancel={() => setPicking(false)}
            onSave={(location) => { updateMemory(m.id, { location }); setPicking(false); toast(t(location ? 'loc.saved' : 'loc.removed')); }} />
        </Suspense>
      </Sheet>
      {/* The first hide asks the owner to choose the PIN, so no one else can set it later. */}
      <PinSheet open={pinFor === 'hide'} onClose={() => setPinFor(null)} onUnlock={() => { setPinFor(null); setStatus('hidden'); }} />
      <ConfirmSheet open={confirm === 'memory'} title={t('detail.deleteTitle')} body={t('detail.deleteBody')} confirmLabel={t('c.delete')}
        onCancel={() => setConfirm(null)} onConfirm={async () => { await deleteMemory(m.id); navigate('/memories'); }} />
      <ConfirmSheet open={confirm === 'recording'} title={t('detail.deleteRecTitle')} body={t('detail.deleteRecBody')} confirmLabel={t('c.delete')}
        onCancel={() => setConfirm(null)} onConfirm={async () => { await deleteRecording(m.id); setConfirm(null); }} />
    </div>
  );
}
