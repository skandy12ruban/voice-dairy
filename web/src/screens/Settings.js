import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { useT } from '../i18n';
import { Button, Card, ConfirmSheet, Label, toast } from '../components/ui';
import { LANGUAGES, UI_LANGS } from '../lib/languages';
import { deleteAll, startOver, updateSettings, useAppState } from '../lib/store';
import { decrypt, encrypt, isEncrypted, restore, snapshot } from '../lib/backup';
import { hasPin, useUnlocked } from '../lib/pin';
import { PasswordSheet } from '../components/PasswordSheet';
import { PinSheet } from '../components/PinSheet';
import { engineStatus } from '../lib/transcribe';
import { voiceStatus } from '../lib/tts';
import { download, memoryToText } from './MemoryDetail';
function Seg({ value, options, onChange, label }) {
    return (_jsx("div", { role: "radiogroup", "aria-label": label, className: "grid gap-2", style: { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }, children: options.map((o) => (_jsx("button", { role: "radio", "aria-checked": value === o.v, onClick: () => onChange(o.v), className: `min-h-13 rounded-[14px] font-semibold cursor-pointer ${o.style ?? 'text-base'} ${value === o.v ? 'border-[2.5px] border-primary bg-lav-soft font-bold' : 'border-[1.5px] border-line-strong bg-surface'}`, children: o.label }, o.v))) }));
}
export function Settings() {
    const { t } = useT();
    const { settings, memories } = useAppState();
    const [status, setStatus] = useState(null);
    const [storage, setStorage] = useState(null);
    const [voice, setVoice] = useState(null);
    const [confirmAll, setConfirmAll] = useState(false);
    const [confirmStartOver, setConfirmStartOver] = useState(false);
    const [password, setPassword] = useState(null);
    const [pinStep, setPinStep] = useState(null);
    const unlocked = useUnlocked();
    // Exports hold the hidden memories, so they need the PIN first; otherwise anyone holding the phone could read them out.
    const guarded = (action) => () => (memories.some((m) => m.status === 'hidden') && hasPin() && !unlocked ? setPinStep({ then: action }) : action());
    const pinOpen = pinStep !== null;
    useEffect(() => {
        engineStatus().then(setStatus);
        voiceStatus().then(setVoice);
        navigator.storage?.estimate?.().then((e) => e.usage != null && setStorage(`${(e.usage / 1024 / 1024).toFixed(1)} MB`)).catch(() => { });
    }, []);
    const weekAgo = Date.now() - 7 * 864e5;
    const savedThisWeek = memories.filter((m) => +new Date(m.createdAt) > weekAgo).length;
    const rated = settings.helpfulYes + settings.helpfulNo;
    return (_jsxs("div", { className: "fade-in mx-auto flex w-full max-w-[640px] flex-col gap-4 px-5 pt-12 pb-10 sm:px-8 lg:pt-10", children: [_jsx("h1", { className: "m-0 min-w-0 text-[1.75rem] font-bold sm:text-[2rem]", children: t('set.title') }), _jsx(Card, { className: "flex flex-col gap-3 p-4", children: _jsxs("label", { className: "flex flex-col gap-2", children: [_jsx(Label, { children: t('set.name') }), _jsx("input", { value: settings.userName, onChange: (e) => updateSettings({ userName: e.target.value.slice(0, 40) }), className: "min-h-13 rounded-[14px] border-[1.5px] border-line-strong bg-surface px-4 text-lg text-ink outline-none focus:border-primary" })] }) }), _jsxs(Card, { className: "flex flex-col gap-4 p-4", children: [_jsxs("label", { className: "flex flex-col gap-2", children: [_jsx(Label, { children: t('set.speechLang') }), _jsx("select", { value: settings.speechLang, onChange: (e) => updateSettings({ speechLang: e.target.value }), className: "min-h-13 rounded-[14px] border-[1.5px] border-line-strong bg-surface px-3 text-lg text-ink", children: LANGUAGES.map((l) => _jsxs("option", { value: l.code, children: [l.native, l.native !== l.english ? ` · ${l.english}` : ''] }, l.code)) })] }), _jsxs("div", { className: "flex flex-col gap-2", children: [_jsx(Label, { children: t('set.appLang') }), _jsx(Seg, { label: t('set.appLang'), value: settings.appLang, onChange: (v) => updateSettings({ appLang: v }), options: UI_LANGS.map((c) => ({ v: c, label: LANGUAGES.find((l) => l.code === c).native })) }), _jsx("p", { className: "m-0 text-sm text-muted", children: t('set.uiLangNote') })] }), _jsxs("div", { className: "flex flex-col gap-2", children: [_jsx(Label, { children: t('set.textSize') }), _jsx(Seg, { label: t('set.textSize'), value: settings.textSize, onChange: (v) => updateSettings({ textSize: v }), options: [{ v: 'md', label: 'Aa', style: 'text-base' }, { v: 'lg', label: 'Aa', style: 'text-xl' }, { v: 'xl', label: 'Aa', style: 'text-2xl' }] })] }), _jsxs("div", { className: "flex flex-col gap-2", children: [_jsx(Label, { children: t('set.theme') }), _jsx(Seg, { label: t('set.theme'), value: settings.theme, onChange: (v) => updateSettings({ theme: v }), options: [{ v: 'light', label: t('set.light') }, { v: 'dark', label: t('set.dark') }] })] }), _jsxs("label", { className: "flex min-h-12 items-center justify-between gap-3", children: [_jsxs("span", { className: "flex flex-col", children: [_jsx("span", { className: "text-[1.0625rem] font-medium", children: t('set.handsFree') }), _jsx("span", { className: "text-sm text-muted", children: t('set.handsFreeNote') })] }), _jsx("input", { type: "checkbox", checked: settings.handsFree, onChange: (e) => updateSettings({ handsFree: e.target.checked }), className: "size-6 shrink-0 accent-[var(--color-primary)]" })] }), _jsxs("label", { className: "flex min-h-12 items-center justify-between gap-3", children: [_jsx("span", { className: "text-[1.0625rem] font-medium", children: t('set.readAloud') }), _jsx("input", { type: "checkbox", checked: settings.readAloud, onChange: (e) => updateSettings({ readAloud: e.target.checked }), className: "size-6 accent-[var(--color-primary)]" })] })] }), _jsxs(Card, { className: "flex flex-col gap-1.5 p-4", children: [_jsx(Label, { children: t('set.engine') }), _jsx("span", { className: "text-base font-semibold", children: status ? t(`set.engine.${status.engine}`) : '…' }), _jsx("span", { className: "text-[0.9375rem] text-muted", children: t('set.wisprNote') }), _jsx("span", { className: "mt-2", children: _jsx(Label, { children: t('set.voice') }) }), _jsx("span", { className: "text-base font-semibold", children: voice ? t(`set.voice.${voice}`) : '…' }), _jsx("span", { className: "mt-2", children: _jsx(Label, { children: t('set.understanding') }) }), _jsx("span", { className: "text-base font-semibold", children: status ? t(`set.understanding.${status.understanding}`) : '…' })] }), _jsxs("section", { className: "flex flex-col gap-2 rounded-[20px] bg-sage p-4 text-sage-ink", children: [_jsxs("span", { className: "flex items-center gap-2 text-[1.0625rem] font-bold", children: [_jsx(ShieldCheck, { size: 20, "aria-hidden": true }), t('set.privacyTitle')] }), _jsx("p", { className: "m-0 text-[0.9375rem]", children: t('set.privacy1') }), _jsx("p", { className: "m-0 text-[0.9375rem]", children: t('set.privacy2') }), _jsx("p", { className: "m-0 text-[0.9375rem]", children: t('set.privacy3') }), _jsx("p", { className: "m-0 text-[0.9375rem]", children: t('set.privacy4') }), _jsx("p", { className: "m-0 text-[0.9375rem]", children: t('set.privacy5') }), _jsx("p", { className: "m-0 text-[0.9375rem]", children: t('set.privacy6') })] }), _jsxs(Card, { className: "flex flex-col gap-2 p-4", children: [_jsx(Label, { children: t('set.usage') }), _jsx(Row, { k: t('set.usageMemories'), v: savedThisWeek }), _jsx(Row, { k: t('set.usageAsked'), v: settings.asked }), _jsx(Row, { k: t('set.usageHelpful'), v: rated ? `${Math.round((settings.helpfulYes / rated) * 100)}%` : '–' }), storage && _jsx(Row, { k: t('set.storage'), v: storage })] }), _jsxs(Card, { className: "flex flex-col gap-2.5 p-4", children: [_jsx(Label, { children: t('set.data') }), _jsxs("div", { className: "grid grid-cols-1 gap-2.5 sm:grid-cols-2", children: [_jsxs(Button, { onClick: guarded(() => setPassword('make')), children: [_jsx(KeyRound, { size: 18, "aria-hidden": true }), t('set.exportJson')] }), _jsx(Button, { onClick: guarded(() => download('voice-diary.txt', new Blob([memories.map(memoryToText).join('\n\n----------\n\n')], { type: 'text/plain' }))), children: t('set.exportTxt') })] }), _jsxs("label", { className: "press inline-flex min-h-14 cursor-pointer items-center justify-center rounded-[18px] border-[1.5px] border-line-strong bg-surface px-5 text-[1.0625rem] font-semibold text-ink hover:bg-soft focus-within:outline-2 focus-within:outline-primary", children: [t('set.importJson'), _jsx("input", { type: "file", accept: "application/json,.json", className: "sr-only", onChange: async (e) => {
                                    const file = e.target.files?.[0];
                                    e.target.value = '';
                                    if (!file)
                                        return;
                                    try {
                                        const data = JSON.parse(await file.text());
                                        if (isEncrypted(data))
                                            setPassword({ file: data });
                                        else
                                            toast(t('set.imported', { n: await restore(data) })); // older, unencrypted backups
                                    }
                                    catch {
                                        toast(t('set.importFailed'));
                                    }
                                } })] }), _jsx("p", { className: "m-0 text-sm text-muted", children: t('set.importNote') }), hasPin() && _jsx(Button, { onClick: () => setPinStep('change'), children: t('pin.change') }), _jsx(Button, { variant: "danger", onClick: () => setConfirmAll(true), children: t('set.deleteAll') }), _jsx(Button, { variant: "danger", onClick: () => setConfirmStartOver(true), children: t('set.startOver') })] }), _jsx(PasswordSheet, { open: password !== null, choose: password === 'make', onClose: () => setPassword(null), onSubmit: async (pw) => {
                    if (password === 'make') {
                        const file = await encrypt(await snapshot(), pw);
                        download(`voice-diary-backup-${new Date().toISOString().slice(0, 10)}.json`, new Blob([JSON.stringify(file)], { type: 'application/json' }));
                        toast(t('backup.made'));
                    }
                    else if (password) {
                        const data = await decrypt(password.file, pw); // throws on a wrong password: the sheet says so
                        try {
                            toast(t('set.imported', { n: await restore(data) }));
                        }
                        catch {
                            toast(t('set.importFailed'));
                        }
                    }
                    setPassword(null);
                } }), _jsx(PinSheet, { open: pinOpen && pinStep !== 'new', onClose: () => setPinStep(null), onUnlock: () => { if (pinStep === 'change')
                    setPinStep('new');
                else {
                    const s = pinStep;
                    setPinStep(null);
                    if (s && typeof s === 'object')
                        s.then();
                } } }), _jsx(PinSheet, { open: pinStep === 'new', create: true, onClose: () => setPinStep(null), onUnlock: () => { setPinStep(null); toast(t('pin.changed')); } }), _jsx(ConfirmSheet, { open: confirmStartOver, title: t('set.startOverTitle'), body: t('set.startOverBody'), confirmLabel: t('set.startOver'), onCancel: () => setConfirmStartOver(false), onConfirm: startOver }), _jsx(ConfirmSheet, { open: confirmAll, title: t('set.deleteAllTitle'), body: t('set.deleteAllBody'), confirmLabel: t('c.delete'), onCancel: () => setConfirmAll(false), onConfirm: async () => { await deleteAll(); setConfirmAll(false); toast(t('c.done')); } })] }));
}
const Row = ({ k, v }) => (_jsxs("div", { className: "flex items-center justify-between gap-3 border-b border-line py-2 last:border-0", children: [_jsx("span", { className: "text-base", children: k }), _jsx("span", { className: "font-bold tabular-nums", children: v })] }));
