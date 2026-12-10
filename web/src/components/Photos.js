import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from 'react';
import { Camera, FileText, ImagePlus, Mic, X } from 'lucide-react';
import { useT } from '../i18n';
import { getAudio } from '../lib/audioDb';
import { MAX_PHOTOS, addPhotos, removePhoto } from '../lib/photos';
import { ConfirmSheet, IconButton, Label, Sheet, emotionTone, toast } from './ui';
/** Object URLs for the photo blobs, revoked when the list changes or the screen closes. Missing blobs are skipped. */
function usePhotoUrls(ids) {
    const [urls, setUrls] = useState([]);
    const key = ids.join(',');
    useEffect(() => {
        let live = true;
        const made = [];
        Promise.all(ids.map(async (id) => {
            const blob = await getAudio(id).catch(() => undefined);
            if (!blob)
                return null;
            const url = URL.createObjectURL(blob);
            made.push(url);
            return { id, url };
        })).then((list) => live && setUrls(list.filter((x) => !!x)));
        return () => { live = false; made.forEach((u) => URL.revokeObjectURL(u)); };
    }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
    return urls;
}
/** A memory's first photo as a list thumbnail; without one, a square tinted in its main feeling's colour. */
export function MemoryThumb({ m }) {
    const [photo] = usePhotoUrls(m.photos?.slice(0, 1) ?? []);
    return (_jsx("span", { "aria-hidden": true, className: `flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-[14px] ${emotionTone(m.ai.emotions[0])}`, children: photo ? _jsx("img", { src: photo.url, alt: "", className: "size-full object-cover" }) : m.audioId ? _jsx(Mic, { size: 22 }) : _jsx(FileText, { size: 22 }) }));
}
const PICK = 'press min-h-14 cursor-pointer items-center justify-center gap-2 rounded-full px-5 text-[1.0625rem] font-bold focus-within:outline-2 focus-within:outline-primary';
export function Photos({ memory }) {
    const { t } = useT();
    const ids = memory.photos ?? [];
    const urls = usePhotoUrls(ids);
    const [viewing, setViewing] = useState(null);
    const [removing, setRemoving] = useState(null);
    const [busy, setBusy] = useState(false);
    const shown = urls.find((u) => u.id === viewing);
    async function onPick(e) {
        const files = [...(e.target.files ?? [])];
        e.target.value = '';
        if (!files.length)
            return;
        setBusy(true);
        try {
            const n = await addPhotos(memory.id, files);
            toast(n < files.length ? t('photos.someSkipped', { n, max: MAX_PHOTOS }) : t('photos.added', { n }));
        }
        catch {
            toast(t('photos.failed'));
        }
        setBusy(false);
    }
    return (_jsxs("section", { className: "flex flex-col gap-2", children: [_jsx(Label, { children: t('photos.title') }), urls.length > 0 && (_jsx("div", { className: "grid grid-cols-3 gap-2 sm:grid-cols-4", children: urls.map((p, i) => (_jsxs("div", { className: "relative", children: [_jsx("button", { onClick: () => setViewing(p.id), "aria-label": t('photos.open', { n: i + 1 }), className: "block aspect-square w-full cursor-pointer overflow-hidden rounded-2xl border-0 bg-soft p-0", children: _jsx("img", { src: p.url, alt: "", className: "size-full object-cover" }) }), _jsx("button", { onClick: () => setRemoving(p.id), "aria-label": t('photos.remove', { n: i + 1 }), className: "absolute top-1 right-1 flex size-10 cursor-pointer items-center justify-center rounded-full border-0 bg-black/60 text-white", children: _jsx(X, { size: 18, "aria-hidden": true }) })] }, p.id))) })), ids.length < MAX_PHOTOS && (
            // Touch screens get two choices: the camera straight away, or the gallery. A mouse-and-keyboard computer has
            // no camera flow worth offering, so it keeps the single file picker (its label still reads "Add photos").
            _jsxs("div", { className: "grid gap-2.5 pointer-coarse:grid-cols-2", children: [_jsxs("label", { className: `${PICK} hidden border-0 bg-primary text-on-primary hover:bg-primary-hover pointer-coarse:inline-flex ${busy ? 'opacity-60' : ''}`, children: [_jsx(Camera, { size: 20, "aria-hidden": true }), busy ? t('photos.adding') : t('photos.camera'), _jsx("input", { type: "file", accept: "image/*", capture: "environment", disabled: busy, className: "sr-only", onChange: onPick })] }), _jsxs("label", { className: `${PICK} inline-flex border-[1.5px] border-line-strong bg-surface text-ink hover:bg-soft ${busy ? 'opacity-60' : ''}`, children: [_jsx(ImagePlus, { size: 20, "aria-hidden": true }), _jsx("span", { className: "pointer-coarse:hidden", children: busy ? t('photos.adding') : t('photos.add') }), _jsx("span", { className: "hidden pointer-coarse:inline", children: t('photos.gallery') }), _jsx("input", { type: "file", accept: "image/*", multiple: true, disabled: busy, className: "sr-only", onChange: onPick })] })] })), _jsxs(Sheet, { open: !!shown, onClose: () => setViewing(null), label: t('photos.title'), children: [shown && _jsx("img", { src: shown.url, alt: "", className: "max-h-[70vh] w-full rounded-2xl object-contain" }), _jsx("div", { className: "mt-4 flex justify-end", children: _jsx(IconButton, { label: t('c.close'), onClick: () => setViewing(null), children: _jsx(X, { "aria-hidden": true }) }) })] }), _jsx(ConfirmSheet, { open: !!removing, title: t('photos.removeTitle'), body: t('photos.removeBody'), confirmLabel: t('c.delete'), onCancel: () => setRemoving(null), onConfirm: async () => { await removePhoto(memory.id, removing); setRemoving(null); } })] }));
}
