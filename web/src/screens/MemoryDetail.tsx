import { useState } from 'react';
import { ChevronLeft, Download, FileText, Heart, Pencil, Trash2, UserRound, Volume2 } from 'lucide-react';
import { type Key, useT } from '../i18n';
import { AudioPlayer } from '../components/AudioPlayer';
import { Button, Card, Chip, ConfirmSheet, EmotionChip, IconButton, Label, SampleBadge, fmtDuration, toast } from '../components/ui';
import { getAudio } from '../lib/audioDb';
import { EMOTIONS } from '../lib/memoryAI';
import { navigate } from '../lib/router';
import { deleteMemory, deleteRecording, updateMemory, useAppState } from '../lib/store';
import { speak } from '../lib/tts';
import type { Memory } from '../lib/types';

export function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function memoryToText(m: Memory) {
  return [
    m.ai.title, new Date(m.memoryDate).toLocaleString(), '',
    m.editedTranscript ?? m.originalTranscript,
    ...m.followUps.flatMap((f) => ['', `Q: ${f.question}`, `A: ${f.answer}`]),
  ].join('\n');
}

export function MemoryDetail({ id }: { id: string }) {
  const { t, lang } = useT();
  const { memories } = useAppState();
  const m = memories.find((x) => x.id === id);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [emotions, setEmotions] = useState<string[]>([]);
  const [more, setMore] = useState('');
  const [addingMore, setAddingMore] = useState(false);
  const [audioMissing, setAudioMissing] = useState(false);
  const [confirm, setConfirm] = useState<'memory' | 'recording' | null>(null);

  if (!m) {
    return (
      <div className="mx-auto flex max-w-[640px] flex-col gap-4 px-5 pt-12">
        <p className="text-lg">{t('detail.notFound')}</p>
        <Button onClick={() => navigate('/memories')}>{t('nav.memories')}</Button>
      </div>
    );
  }

  const text = m.editedTranscript ?? m.originalTranscript;
  const startEdit = () => { setTitle(m.ai.title); setBody(text); setEmotions(m.ai.emotions); setEditing(true); };
  const saveEdit = () => {
    updateMemory(m.id, {
      ai: { ...m.ai, title: title.trim() || m.ai.title, emotions },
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

  return (
    <div className="mx-auto flex w-full max-w-[760px] flex-col gap-4 px-5 pt-10 pb-8 sm:px-8">
      <div className="flex items-center justify-between">
        <IconButton label={t('c.back')} onClick={() => history.length > 1 ? history.back() : navigate('/memories')}><ChevronLeft aria-hidden /></IconButton>
        <div className="flex gap-2">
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
        <span className="text-base text-muted">{new Date(m.memoryDate).toLocaleString(lang === 'ta' ? 'ta-IN' : 'en-IN', { dateStyle: 'full', timeStyle: 'short' })}</span>
        <div className="mt-1 flex flex-wrap gap-2">
          {(editing ? EMOTIONS : m.ai.emotions).map((e) => editing ? (
            <button key={e} aria-pressed={emotions.includes(e)} onClick={() => setEmotions((x) => x.includes(e) ? x.filter((y) => y !== e) : [...x, e])}
              className={`cursor-pointer rounded-full ${emotions.includes(e) ? '' : 'opacity-40'}`}><EmotionChip emotion={e} size="sm" /></button>
          ) : <EmotionChip key={e} emotion={e} size="sm" />)}
          {m.ai.category && <Chip>{t(`cat.${m.ai.category}` as Key)}</Chip>}
          {m.ai.people.map((p) => <Chip key={p} tone="lav"><UserRound size={14} aria-hidden />{p}</Chip>)}
          {m.ai.place && <Chip>{m.ai.place}</Chip>}
          {m.isSample && <SampleBadge />}
        </div>
      </div>

      <Card className="flex flex-col gap-3 p-4">
        {hasAudio ? <AudioPlayer audioId={m.audioId} onMissing={() => setAudioMissing(true)} />
          : <p className="m-0 text-base text-muted">{m.isSample ? t('detail.sampleNote') : t('detail.noRecording')}{m.durationSec ? ` · ${fmtDuration(m.durationSec)}` : ''}</p>}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => speak(`${m.ai.title}. ${text}`, m.language)}><Volume2 size={18} aria-hidden />{t('detail.readText')}</Button>
        </div>
      </Card>

      <section className="flex flex-col gap-1.5">
        <Label>{m.editedTranscript && !editing ? t('detail.edited') : t('review.whatYouSaid')}</Label>
        {editing ? (
          <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={5} aria-label={t('review.whatYouSaid')}
            className="w-full rounded-2xl border-[1.5px] border-line-strong bg-surface p-3.5 text-lg text-ink outline-none focus:border-primary" />
        ) : <p className="m-0 text-lg leading-relaxed">{text}</p>}
        {m.editedTranscript && !editing && (
          <details className="text-[0.9375rem] text-muted"><summary className="cursor-pointer">{t('detail.original')}</summary><p className="m-0 mt-1">{m.originalTranscript}</p></details>
        )}
      </section>

      {m.followUps.map((f, i) => (
        <section key={i} className="flex flex-col gap-1">
          <Label>{t('review.followUp')}</Label>
          <span className="text-[0.9375rem] text-muted">{f.question}</span>
          <p className="m-0 text-[1.0625rem]">{f.answer}</p>
          {f.audioId && <AudioPlayer audioId={f.audioId} compact />}
        </section>
      ))}

      <section className="rounded-2xl bg-soft px-4 py-3">
        <Label>{t('review.summary')}</Label>
        <p className="m-0 mt-1 text-base text-body">{m.ai.summary}</p>
      </section>

      {addingMore ? (
        <Card className="flex flex-col gap-3 p-4">
          <Label>{t('detail.addMorePrompt')}</Label>
          <textarea value={more} onChange={(e) => setMore(e.target.value)} rows={3} autoFocus aria-label={t('detail.addMorePrompt')}
            className="w-full rounded-2xl border-[1.5px] border-line-strong bg-surface p-3.5 text-lg text-ink outline-none focus:border-primary" />
          <div className="grid grid-cols-2 gap-3"><Button onClick={() => setAddingMore(false)}>{t('c.cancel')}</Button><Button variant="primary" disabled={!more.trim()} onClick={addMore}>{t('c.save')}</Button></div>
        </Card>
      ) : null}

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <Button onClick={() => setAddingMore(true)}>{t('detail.addMore')}</Button>
        <Button onClick={() => download(`${m.ai.title}.txt`, new Blob([memoryToText(m)], { type: 'text/plain' }))}><FileText size={18} aria-hidden />{t('detail.export')}</Button>
        {hasAudio && <Button onClick={downloadAudio}><Download size={18} aria-hidden />{t('detail.downloadAudio')}</Button>}
        {hasAudio && <Button variant="danger" onClick={() => setConfirm('recording')}>{t('detail.deleteRecording')}</Button>}
        <Button variant="danger" onClick={() => setConfirm('memory')}><Trash2 size={18} aria-hidden />{t('detail.deleteMemory')}</Button>
      </div>

      <ConfirmSheet open={confirm === 'memory'} title={t('detail.deleteTitle')} body={t('detail.deleteBody')} confirmLabel={t('c.delete')}
        onCancel={() => setConfirm(null)} onConfirm={async () => { await deleteMemory(m.id); navigate('/memories'); }} />
      <ConfirmSheet open={confirm === 'recording'} title={t('detail.deleteRecTitle')} body={t('detail.deleteRecBody')} confirmLabel={t('c.delete')}
        onCancel={() => setConfirm(null)} onConfirm={async () => { await deleteRecording(m.id); setConfirm(null); }} />
    </div>
  );
}
