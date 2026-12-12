import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, X } from 'lucide-react';
import { useT } from '../i18n';
import { Button, IconButton } from '../components/ui';
import { DiaryPage } from '../components/DiaryPage';
import { usePhotoUrls } from '../components/Photos';
import { sentences, textOf } from '../lib/memoryAI';
import { audio } from '../lib/tts';
import { navigate } from '../lib/router';
import { useAppState } from '../lib/store';
import type { Memory } from '../lib/types';

let noise: AudioBuffer | undefined;
/** A soft paper rustle made from filtered noise, so no sound file has to ship. */
function flipSound() {
  try {
    const ac = audio(); // shared with read-aloud: sets the iOS loudspeaker session and resumes a suspended context
    if (!noise) {
      const len = Math.floor(ac.sampleRate * 0.35);
      noise = ac.createBuffer(1, len, ac.sampleRate);
      const d = noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.sin((Math.PI * i) / len) ** 2;
    }
    const src = ac.createBufferSource();
    const filter = Object.assign(ac.createBiquadFilter(), { type: 'bandpass' });
    filter.frequency.setValueAtTime(1800, ac.currentTime);
    filter.frequency.linearRampToValueAtTime(4500, ac.currentTime + 0.3);
    const gain = ac.createGain();
    gain.gain.value = 0.25;
    src.buffer = noise;
    src.connect(filter).connect(gain).connect(ac.destination);
    src.start();
  } catch { /* no audio: the page still turns */ }
}

/** Sentences, with the photos spread between them, alternating sides. */
export function pieces(text: string, photos: number) {
  const parts = sentences(text);
  const at = Array.from({ length: photos }, (_, k) => Math.floor(((k + 1) * parts.length) / (photos + 1)));
  return parts.flatMap((s, i) => [...at.flatMap((p, k) => (p === i ? [{ photo: k }] : [])), { text: s }]);
}

function Page({ m, locale }: { m: Memory; locale: string }) {
  const photos = usePhotoUrls(m.photos ?? []);
  const when = new Date(m.memoryDate).toLocaleString(locale, { dateStyle: 'full', timeStyle: 'short' });
  const body = [textOf(m), ...m.followUps.map((f) => f.answer)].join(' ');
  return (
    <DiaryPage date={when} corner={m.ai.place} className="flex-1">
      <h2 className="m-0 text-[1.25rem] leading-[2em] font-bold">{m.ai.title}</h2>
      {/* normal wrap: a word that won't fit in the gap beside a photo moves below it instead of being split */}
      <div className="whitespace-pre-line [overflow-wrap:normal]">
        {pieces(body, photos.length).map((p, i) => ('photo' in p
          ? <img key={i} src={photos[p.photo].url} alt="" className={`diary-photo ${p.photo % 2 ? 'float-left' : 'float-right'}`} />
          : <span key={i}>{p.text} </span>))}
      </div>
      <div className="clear-both" />
    </DiaryPage>
  );
}

export function DiaryBook({ id }: { id?: string }) {
  const { t, locale } = useT();
  const { memories, settings } = useAppState();
  // The timeline's memories (not archived or hidden), oldest first like a real diary.
  const pages = useMemo(() => memories.filter((m) => !m.status).sort((a, b) => a.memoryDate.localeCompare(b.memoryDate)), [memories]);
  // idx 0 is the cover; memory i is at idx i + 1. Opened without a memory, the book starts at the cover.
  const [idx, setIdx] = useState(() => pages.findIndex((m) => m.id === id) + 1);
  const [dir, setDir] = useState<'next' | 'prev'>('next');
  const startX = useRef<number | null>(null);
  const m = idx > 0 ? pages[Math.min(idx, pages.length) - 1] : undefined;

  const go = (d: 1 | -1) => {
    const to = idx + d;
    if (to < 0 || to > pages.length) return;
    flipSound();
    setDir(d > 0 ? 'next' : 'prev');
    setIdx(to);
    history.replaceState(null, '', to ? `#/book/${pages[to - 1].id}` : '#/book'); // Back still leaves the book in one step
    window.scrollTo({ top: 0 });
  };
  const goRef = useRef(go);
  goRef.current = go;
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'ArrowRight') goRef.current(1); if (e.key === 'ArrowLeft') goRef.current(-1); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);

  if (!pages.length) return (
    <div className="mx-auto flex max-w-[640px] flex-col gap-4 px-5 pt-12">
      <p className="text-lg">{t('book.empty')}</p>
      <Button onClick={() => navigate('/memories')}>{t('nav.memories')}</Button>
    </div>
  );

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[760px] flex-col gap-4 px-5 pt-10 pb-6 sm:px-8">
      <div className="flex items-center justify-between gap-2">
        <IconButton label={t('c.back')} onClick={() => history.length > 1 ? history.back() : navigate('/memories')}><X aria-hidden /></IconButton>
        <span className="text-base text-muted tabular-nums" aria-live="polite">{m ? `${idx} / ${pages.length}` : t('book.cover')}</span>
        {m ? <Button size="sm" onClick={() => navigate(`/memory/${m.id}`)}><ExternalLink size={18} aria-hidden />{t('book.openMemory')}</Button>
          : <span className="w-12" />}
      </div>

      {/* Swipe, or tap the left or right edge of the page, to turn it. */}
      <div className="book-stage flex flex-1 flex-col touch-pan-y select-none"
        onPointerDown={(e) => { startX.current = e.clientX; }}
        onPointerUp={(e) => {
          if (startX.current === null) return;
          const dx = e.clientX - startX.current;
          startX.current = null;
          if (Math.abs(dx) > 50) return go(dx < 0 ? 1 : -1);
          const r = e.currentTarget.getBoundingClientRect();
          if (e.clientX > r.right - r.width / 4) go(1);
          else if (e.clientX < r.left + r.width / 4) go(-1);
        }}>
        <div key={m?.id ?? 'cover'} className={`turn-${dir} flex flex-1 flex-col`}>
          {m ? <Page m={m} locale={locale} /> : (
            <div className="diary-cover">
              <span className="diary-cover-label">
                <span className="text-[1.75rem] leading-tight font-bold">{settings.userName ? t('book.coverTitle', { name: settings.userName }) : t('book.coverTitleNoName')}</span>
                <span className="text-base opacity-80">{[...new Set([pages[0], pages[pages.length - 1]].map((p) => new Date(p.memoryDate).toLocaleDateString(locale, { month: 'short', year: 'numeric' })))].join(' – ')}</span>
              </span>
              <span className="text-base opacity-80">{t('book.coverHint')}</span>
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Button disabled={idx === 0} onClick={() => go(-1)}><ChevronLeft aria-hidden />{t('book.prev')}</Button>
        <Button disabled={idx === pages.length} onClick={() => go(1)}>{t('book.next')}<ChevronRight aria-hidden /></Button>
      </div>
    </div>
  );
}
