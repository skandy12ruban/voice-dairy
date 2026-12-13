import { type ChangeEvent, useEffect, useState } from 'react';
import { Camera, FileText, ImagePlus, Mic, X } from 'lucide-react';
import { useT } from '../i18n';
import { getAudio } from '../lib/audioDb';
import { MAX_PHOTOS, addPhotos, removePhoto } from '../lib/photos';
import type { Memory } from '../lib/types';
import { ConfirmSheet, IconButton, Label, Sheet, emotionTone, toast } from './ui';

/** Object URLs for the photo blobs, revoked when the list changes or the screen closes. Missing blobs are skipped. */
export function usePhotoUrls(ids: string[]) {
  const [urls, setUrls] = useState<{ id: string; url: string }[]>([]);
  const key = ids.join(',');
  useEffect(() => {
    let live = true;
    const made: string[] = [];
    Promise.all(ids.map(async (id) => {
      const blob = await getAudio(id).catch(() => undefined);
      if (!blob) return null;
      const url = URL.createObjectURL(blob);
      made.push(url);
      return { id, url };
    })).then((list) => live && setUrls(list.filter((x): x is { id: string; url: string } => !!x)));
    return () => { live = false; made.forEach((u) => URL.revokeObjectURL(u)); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return urls;
}

/** A memory's first photo as a list thumbnail; without one, a square tinted in its main feeling's colour. */
export function MemoryThumb({ m }: { m: Memory }) {
  const [photo] = usePhotoUrls(m.photos?.slice(0, 1) ?? []);
  return (
    <span aria-hidden className={`flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-[14px] ${emotionTone(m.ai.emotions[0])}`}>
      {photo ? <img src={photo.url} alt="" className="size-full object-cover" /> : m.audioId ? <Mic size={22} /> : <FileText size={22} />}
    </span>
  );
}

const PICK = 'press min-h-14 cursor-pointer items-center justify-center gap-2 rounded-full px-5 text-[1.0625rem] font-bold focus-within:outline-2 focus-within:outline-primary';

export function Photos({ memory }: { memory: Memory }) {
  const { t } = useT();
  const ids = memory.photos ?? [];
  const urls = usePhotoUrls(ids);
  const [viewing, setViewing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = urls.find((u) => u.id === viewing);

  async function onPick(e: ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    if (!files.length) return;
    setBusy(true);
    try {
      const n = await addPhotos(memory.id, files);
      toast(n < files.length ? t('photos.someSkipped', { n, max: MAX_PHOTOS }) : t('photos.added', { n }));
    } catch { toast(t('photos.failed')); }
    setBusy(false);
  }

  return (
    <section className="flex flex-col gap-2">
      <Label>{t('photos.title')}</Label>
      {urls.length > 0 && (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {urls.map((p, i) => (
            <div key={p.id} className="relative">
              <button onClick={() => setViewing(p.id)} aria-label={t('photos.open', { n: i + 1 })}
                className="block aspect-square w-full cursor-pointer overflow-hidden rounded-2xl border-0 bg-soft p-0">
                <img src={p.url} alt="" className="size-full object-cover" />
              </button>
              <button onClick={() => setRemoving(p.id)} aria-label={t('photos.remove', { n: i + 1 })}
                className="absolute top-1 right-1 flex size-10 cursor-pointer items-center justify-center rounded-full border-0 bg-black/60 text-white"><X size={18} aria-hidden /></button>
            </div>
          ))}
        </div>
      )}
      {ids.length < MAX_PHOTOS && (
        // Touch screens get two choices: the camera straight away, or the gallery. A mouse-and-keyboard computer has
        // no camera flow worth offering, so it keeps the single file picker (its label still reads "Add photos").
        <div className="grid gap-2.5 pointer-coarse:grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))]">
          <label className={`${PICK} hidden border-0 bg-primary text-on-primary hover:bg-primary-hover pointer-coarse:inline-flex ${busy ? 'opacity-60' : ''}`}>
            <Camera size={20} aria-hidden />{busy ? t('photos.adding') : t('photos.camera')}
            <input type="file" accept="image/*" capture="environment" disabled={busy} className="sr-only" onChange={onPick} />
          </label>
          <label className={`${PICK} inline-flex border-[1.5px] border-line-strong bg-surface text-ink hover:bg-soft ${busy ? 'opacity-60' : ''}`}>
            <ImagePlus size={20} aria-hidden />
            <span className="pointer-coarse:hidden">{busy ? t('photos.adding') : t('photos.add')}</span>
            <span className="hidden pointer-coarse:inline">{t('photos.gallery')}</span>
            <input type="file" accept="image/*" multiple disabled={busy} className="sr-only" onChange={onPick} />
          </label>
        </div>
      )}

      <Sheet open={!!shown} onClose={() => setViewing(null)} label={t('photos.title')}>
        {shown && <img src={shown.url} alt="" className="max-h-[70vh] w-full rounded-2xl object-contain" />}
        <div className="mt-4 flex justify-end"><IconButton label={t('c.close')} onClick={() => setViewing(null)}><X aria-hidden /></IconButton></div>
      </Sheet>
      <ConfirmSheet open={!!removing} title={t('photos.removeTitle')} body={t('photos.removeBody')} confirmLabel={t('c.delete')}
        onCancel={() => setRemoving(null)} onConfirm={async () => { await removePhoto(memory.id, removing!); setRemoving(null); }} />
    </section>
  );
}
