import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Suspense, lazy, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { ChevronLeft, Download, FileText, Archive, EyeOff, Heart, MapPin, MoreHorizontal, Pencil, Plus, Trash2, UserRound, Volume2 } from 'lucide-react';
import { useT } from '../i18n';
import { AudioPlayer } from '../components/AudioPlayer';
import { Button, Card, Chip, ConfirmSheet, EmotionChip, IconButton, Label, Sheet, fmtDuration, toast } from '../components/ui';
import { getAudio } from '../lib/audioDb';
import { EMOTIONS, textOf } from '../lib/memoryAI';
import { navigate } from '../lib/router';
import { deleteMemory, deleteRecording, updateMemory, useAppState } from '../lib/store';
import { speak } from '../lib/tts';
import { hasPin, useUnlocked } from '../lib/pin';
import { PinSheet } from '../components/PinSheet';
import { Photos } from '../components/Photos';
import { SupportCard } from '../components/SupportCard';
import { inCrisis } from '../lib/safety';
import { toB64 } from '../lib/backup';
const LocationPicker = lazy(() => import('../components/LocationPicker')); // Leaflet loads only when opened
export function download(name, blob) {
    if (Capacitor.isNativePlatform())
        return void shareFile(name, blob).catch(() => { }); // rejects when the person closes the share sheet
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
/** Android and iOS web views ignore <a download>: save the file to the app's cache, then open the share sheet
 *  (Save to Files, Drive, WhatsApp...). */
async function shareFile(name, blob) {
    const { uri } = await Filesystem.writeFile({
        path: name.replace(/[\\/:*?"<>|]/g, '-'), // a memory title can contain /, which would be read as a folder
        data: toB64(new Uint8Array(await blob.arrayBuffer())),
        directory: Directory.Cache,
    });
    await Share.share({ files: [uri] });
}
export function memoryToText(m) {
    return [
        m.ai.title, new Date(m.memoryDate).toLocaleString(), '',
        textOf(m),
        ...m.followUps.flatMap((f) => ['', `Q: ${f.question}`, `A: ${f.answer}`]),
    ].join('\n');
}
export function MemoryDetail({ id }) {
    const { t, locale } = useT();
    const { memories } = useAppState();
    const m = memories.find((x) => x.id === id);
    const [editing, setEditing] = useState(false);
    const [title, setTitle] = useState('');
    const [body, setBody] = useState('');
    const [emotions, setEmotions] = useState([]);
    const [more, setMore] = useState('');
    const [addingMore, setAddingMore] = useState(false);
    const [audioMissing, setAudioMissing] = useState(false);
    const [confirm, setConfirm] = useState(null);
    const [pinFor, setPinFor] = useState(null);
    const [picking, setPicking] = useState(false);
    const [moreOpen, setMoreOpen] = useState(false);
    const unlocked = useUnlocked();
    if (!m) {
        return (_jsxs("div", { className: "mx-auto flex max-w-[640px] flex-col gap-4 px-5 pt-12", children: [_jsx("p", { className: "text-lg", children: t('detail.notFound') }), _jsx(Button, { onClick: () => navigate('/memories'), children: t('nav.memories') })] }));
    }
    if (m.status === 'hidden' && !unlocked) {
        return (_jsxs("div", { className: "mx-auto flex max-w-[640px] flex-col gap-4 px-5 pt-12", children: [_jsx("p", { className: "text-lg", children: t('pin.locked') }), _jsxs("div", { className: "grid grid-cols-2 gap-3", children: [_jsx(Button, { onClick: () => navigate('/memories'), children: t('nav.memories') }), _jsx(Button, { variant: "primary", onClick: () => setPinFor('view'), children: t('pin.unlock') })] }), _jsx(PinSheet, { open: pinFor === 'view', onClose: () => setPinFor(null), onUnlock: () => setPinFor(null) })] }));
    }
    const text = textOf(m);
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
        if (!more.trim())
            return;
        updateMemory(m.id, { followUps: [...m.followUps, { question: t('detail.addMorePrompt'), answer: more.trim() }] });
        setMore('');
        setAddingMore(false);
        toast(t('review.saved'));
    };
    const downloadAudio = async () => {
        const blob = m.audioId && (await getAudio(m.audioId));
        if (blob)
            download(`${m.ai.title}.${blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm'}`, blob);
    };
    const hasAudio = !!m.audioId && !audioMissing;
    const setStatus = (status) => {
        updateMemory(m.id, { status });
        toast(t(status === 'archived' ? 'detail.archivedToast' : status === 'hidden' ? 'detail.hiddenToast' : 'detail.restoredToast'));
    };
    return (_jsxs("div", { className: "fade-in mx-auto flex w-full max-w-[760px] flex-col gap-4 px-5 pt-10 pb-8 sm:px-8", children: [_jsxs("div", { className: "flex items-center justify-between", children: [_jsx(IconButton, { label: t('c.back'), onClick: () => history.length > 1 ? history.back() : navigate('/memories'), children: _jsx(ChevronLeft, { "aria-hidden": true }) }), _jsxs("div", { className: "flex gap-2", children: [_jsx(IconButton, { label: t('detail.favourite'), "aria-pressed": m.favourite, onClick: () => updateMemory(m.id, { favourite: !m.favourite }), className: m.favourite ? 'border-0 bg-peach text-peach-ink' : '', children: _jsx(Heart, { fill: m.favourite ? 'currentColor' : 'none', "aria-hidden": true }) }), editing ? _jsx(Button, { size: "sm", variant: "primary", onClick: saveEdit, children: t('c.save') })
                                : _jsxs(Button, { size: "sm", onClick: startEdit, children: [_jsx(Pencil, { size: 18, "aria-hidden": true }), t('c.edit')] })] })] }), _jsxs("div", { className: "flex flex-col gap-1.5", children: [editing ? (_jsx("input", { value: title, onChange: (e) => setTitle(e.target.value), "aria-label": t('reflect.titleLabel'), className: "rounded-xl border-[1.5px] border-line-strong bg-surface px-3 py-2 text-[1.75rem] font-bold text-ink outline-none focus:border-primary" })) : _jsx("h1", { className: "m-0 text-[1.75rem] leading-tight font-bold", children: m.ai.title }), _jsx("span", { className: "text-base text-muted", children: new Date(m.memoryDate).toLocaleString(locale, { dateStyle: 'full', timeStyle: 'short' }) }), editing && (_jsx("div", { className: "-mx-1 mt-1 flex gap-2 overflow-x-auto px-1 pb-1", children: EMOTIONS.map((e) => (_jsx("button", { "aria-pressed": emotions.includes(e), onClick: () => setEmotions((x) => x.includes(e) ? x.filter((y) => y !== e) : [...x, e]), className: `inline-flex min-h-11 shrink-0 cursor-pointer items-center rounded-full ${emotions.includes(e) ? '' : 'opacity-40'}`, children: _jsx(EmotionChip, { emotion: e }) }, e))) })), _jsxs("div", { className: "mt-1 flex flex-wrap gap-2", children: [!editing && m.ai.emotions.map((e) => _jsx(EmotionChip, { emotion: e }, e)), m.ai.category && _jsx(Chip, { children: t(`cat.${m.ai.category}`) }), m.ai.people.map((p) => _jsxs(Chip, { tone: "lav", children: [_jsx(UserRound, { size: 14, "aria-hidden": true }), p] }, p)), m.status && _jsxs(Chip, { tone: "sand", dashed: true, children: [m.status === 'hidden' ? _jsx(EyeOff, { size: 14, "aria-hidden": true }) : _jsx(Archive, { size: 14, "aria-hidden": true }), t(`detail.${m.status}Note`)] }), m.ai.place && _jsxs(Chip, { tone: "sage", children: [_jsx(MapPin, { size: 14, "aria-hidden": true }), m.ai.place] }), m.location && (_jsx("a", { href: `https://www.openstreetmap.org/?mlat=${m.location.lat}&mlon=${m.location.lon}#map=16/${m.location.lat}/${m.location.lon}`, target: "_blank", rel: "noopener noreferrer", className: "inline-flex min-h-11 items-center no-underline", children: _jsxs(Chip, { tone: "sand", children: [_jsx(MapPin, { size: 14, "aria-hidden": true }), t('detail.location')] }) })), editing && (_jsxs(Button, { size: "sm", onClick: () => setPicking(true), children: [_jsx(MapPin, { size: 16, "aria-hidden": true }), t(m.location ? 'loc.change' : 'loc.add')] }))] })] }), _jsxs(Card, { className: "flex flex-col gap-3 p-4", children: [hasAudio ? _jsx(AudioPlayer, { audioId: m.audioId, onMissing: () => setAudioMissing(true) })
                        : _jsxs("p", { className: "m-0 text-base text-muted", children: [t('detail.noRecording'), m.durationSec ? ` · ${fmtDuration(m.durationSec)}` : ''] }), _jsx("div", { className: "flex flex-wrap gap-2", children: _jsxs(Button, { size: "sm", onClick: () => speak(`${m.ai.title}. ${text}`), children: [_jsx(Volume2, { size: 18, "aria-hidden": true }), t('detail.readText')] }) })] }), _jsxs(Card, { className: "flex flex-col gap-3 p-4", children: [_jsxs("section", { className: "flex flex-col gap-1.5", children: [_jsx(Label, { children: m.editedTranscript && !editing ? t('detail.edited') : t('review.whatYouSaid') }), editing ? (_jsx("textarea", { value: body, onChange: (e) => setBody(e.target.value), rows: 5, "aria-label": t('review.whatYouSaid'), className: "w-full rounded-2xl border-[1.5px] border-line-strong bg-surface p-3.5 text-lg text-ink outline-none focus:border-primary" })) : _jsx("p", { className: "m-0 text-lg leading-relaxed", children: text }), m.editedTranscript && !editing && (_jsxs("details", { className: "text-[0.9375rem] text-muted", children: [_jsx("summary", { className: "cursor-pointer", children: t('detail.original') }), _jsx("p", { className: "m-0 mt-1", children: m.originalTranscript })] }))] }), _jsxs("section", { className: "flex flex-col gap-1.5 border-t border-line pt-3", children: [_jsx(Label, { children: t('review.summary') }), _jsx("p", { className: "m-0 text-base leading-relaxed text-body", children: m.ai.summary })] })] }), inCrisis(text) && _jsx(SupportCard, {}), _jsx(Photos, { memory: m }), m.followUps.map((f, i) => (_jsxs("section", { className: "flex flex-col gap-1", children: [_jsx(Label, { children: t('review.followUp') }), _jsx("span", { className: "text-[0.9375rem] text-muted", children: f.question }), _jsx("p", { className: "m-0 text-[1.0625rem]", children: f.answer }), f.audioId && _jsx(AudioPlayer, { audioId: f.audioId, compact: true })] }, i))), addingMore ? (_jsxs(Card, { className: "flex flex-col gap-3 p-4", children: [_jsx(Label, { children: t('detail.addMorePrompt') }), _jsx("textarea", { value: more, onChange: (e) => setMore(e.target.value), rows: 3, autoFocus: true, "aria-label": t('detail.addMorePrompt'), className: "w-full rounded-2xl border-[1.5px] border-line-strong bg-surface p-3.5 text-lg text-ink outline-none focus:border-primary" }), _jsxs("div", { className: "grid grid-cols-2 gap-3", children: [_jsx(Button, { onClick: () => setAddingMore(false), children: t('c.cancel') }), _jsx(Button, { variant: "primary", disabled: !more.trim(), onClick: addMore, children: t('c.save') })] })] })) : null, _jsxs("div", { className: "sticky bottom-0 -mx-5 mt-2 grid grid-cols-2 gap-2.5 bg-gradient-to-t from-ivory from-70% to-transparent px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:-mx-8 sm:px-8", children: [_jsxs(Button, { onClick: () => setMoreOpen(true), children: [_jsx(MoreHorizontal, { size: 20, "aria-hidden": true }), t('detail.moreActions')] }), _jsxs(Button, { variant: "primary", onClick: () => setAddingMore(true), children: [_jsx(Plus, { size: 20, "aria-hidden": true }), t('detail.addMore')] })] }), _jsx(Sheet, { open: moreOpen, onClose: () => setMoreOpen(false), label: t('detail.moreActions'), children: _jsxs("div", { className: "flex flex-col gap-2.5", onClick: () => setMoreOpen(false), children: [_jsxs(Button, { "aria-pressed": m.status === 'archived', onClick: () => setStatus(m.status === 'archived' ? undefined : 'archived'), children: [_jsx(Archive, { size: 18, "aria-hidden": true }), t(m.status === 'archived' ? 'detail.unarchive' : 'detail.archive')] }), _jsxs(Button, { "aria-pressed": m.status === 'hidden', onClick: () => (m.status === 'hidden' ? setStatus(undefined) : hasPin() ? setStatus('hidden') : setPinFor('hide')), children: [_jsx(EyeOff, { size: 18, "aria-hidden": true }), t(m.status === 'hidden' ? 'detail.unhide' : 'detail.hide')] }), _jsxs(Button, { onClick: () => download(`${m.ai.title}.txt`, new Blob([memoryToText(m)], { type: 'text/plain' })), children: [_jsx(FileText, { size: 18, "aria-hidden": true }), t('detail.export')] }), hasAudio && _jsxs(Button, { onClick: downloadAudio, children: [_jsx(Download, { size: 18, "aria-hidden": true }), t('detail.downloadAudio')] }), hasAudio && _jsx(Button, { variant: "danger", onClick: () => setConfirm('recording'), children: t('detail.deleteRecording') }), _jsxs(Button, { variant: "danger", onClick: () => setConfirm('memory'), children: [_jsx(Trash2, { size: 18, "aria-hidden": true }), t('detail.deleteMemory')] }), _jsx(Button, { variant: "ghost", onClick: () => setMoreOpen(false), children: t('c.cancel') })] }) }), _jsx(Sheet, { open: picking, onClose: () => setPicking(false), label: t('loc.title'), children: _jsx(Suspense, { fallback: _jsx("p", { className: "m-0 text-muted", children: "\u2026" }), children: _jsx(LocationPicker, { initial: m.location, onCancel: () => setPicking(false), onSave: (location) => { updateMemory(m.id, { location }); setPicking(false); toast(t(location ? 'loc.saved' : 'loc.removed')); } }) }) }), _jsx(PinSheet, { open: pinFor === 'hide', onClose: () => setPinFor(null), onUnlock: () => { setPinFor(null); setStatus('hidden'); } }), _jsx(ConfirmSheet, { open: confirm === 'memory', title: t('detail.deleteTitle'), body: t('detail.deleteBody'), confirmLabel: t('c.delete'), onCancel: () => setConfirm(null), onConfirm: async () => { await deleteMemory(m.id); navigate('/memories'); } }), _jsx(ConfirmSheet, { open: confirm === 'recording', title: t('detail.deleteRecTitle'), body: t('detail.deleteRecBody'), confirmLabel: t('c.delete'), onCancel: () => setConfirm(null), onConfirm: async () => { await deleteRecording(m.id); setConfirm(null); } })] }));
}
