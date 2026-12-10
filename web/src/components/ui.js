import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Loader2, Mic } from 'lucide-react';
import { useT } from '../i18n';
const VARIANTS = {
    primary: 'bg-primary text-on-primary hover:bg-primary-hover border-0',
    secondary: 'bg-surface text-ink border-[1.5px] border-line-strong hover:bg-soft',
    danger: 'bg-surface text-danger border-[1.5px] border-danger-line hover:bg-soft',
    dark: 'bg-ink text-ivory border-0 hover:opacity-90',
    ghost: 'bg-transparent text-primary border-0 hover:bg-lav-soft',
};
const SIZES = { lg: 'min-h-16 px-7 text-xl rounded-full', md: 'min-h-14 px-6 text-[1.0625rem] rounded-full', sm: 'min-h-11 px-4 text-[0.9375rem] rounded-full' };
export function Button({ variant = 'secondary', size = 'md', className = '', ...p }) {
    return (_jsx("button", { ...p, className: `inline-flex items-center justify-center gap-2.5 font-bold press disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${VARIANTS[variant]} ${SIZES[size]} ${className}` }));
}
export function IconButton({ label, children, className = '', ...p }) {
    return (_jsx("button", { ...p, "aria-label": label, title: label, className: `inline-flex size-12 shrink-0 items-center justify-center rounded-full border-[1.5px] border-line-strong bg-surface text-ink hover:bg-soft press cursor-pointer ${className}`, children: children }));
}
// Full class names written out so Tailwind finds them; colours live in index.css (--color-emo-*).
const EMO_STYLE = {
    happy: 'bg-emo-happy text-emo-happy-ink', excited: 'bg-emo-excited text-emo-excited-ink',
    proud: 'bg-emo-proud text-emo-proud-ink', grateful: 'bg-emo-grateful text-emo-grateful-ink',
    calm: 'bg-emo-calm text-emo-calm-ink', nostalgic: 'bg-emo-nostalgic text-emo-nostalgic-ink',
    sad: 'bg-emo-sad text-emo-sad-ink', anxious: 'bg-emo-anxious text-emo-anxious-ink',
    tired: 'bg-emo-tired text-emo-tired-ink', frustrated: 'bg-emo-frustrated text-emo-frustrated-ink',
};
// One emoji per feeling, shown before its name on every badge. Decorative: the name is still read out.
const EMO_EMOJI = {
    happy: '😊', excited: '🤩', proud: '💪', grateful: '🙏', calm: '😌',
    nostalgic: '🥹', sad: '😢', anxious: '😟', tired: '😴', frustrated: '😤',
};
/** Background + text colour of a feeling, also used to tint a memory's thumbnail. */
export const emotionTone = (e) => (e && EMO_STYLE[e]) || 'bg-sand text-sand-ink';
export function EmotionChip({ emotion, size = 'md' }) {
    const { t } = useT();
    return (_jsxs("span", { className: `inline-flex items-center gap-1 rounded-full font-semibold ${size === 'sm' ? 'h-7 px-2.5 text-sm' : 'h-9 px-3.5 text-[0.9375rem]'} ${emotionTone(emotion)}`, children: [EMO_EMOJI[emotion] && _jsx("span", { "aria-hidden": true, className: "leading-none", children: EMO_EMOJI[emotion] }), t(`emo.${emotion}`)] }));
}
export function Chip({ children, tone = 'blue', dashed }) {
    const tones = { blue: 'bg-blue text-blue-ink', sand: 'bg-sand text-sand-ink', lav: 'bg-lav text-lav-ink', sage: 'bg-sage text-sage-ink' };
    return (_jsx("span", { className: `inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[0.9375rem] font-semibold ${dashed ? 'border-[1.5px] border-dashed border-line-strong text-muted font-medium' : tones[tone]}`, children: children }));
}
export const Label = ({ children }) => (_jsx("span", { className: "block text-[0.8125rem] font-bold uppercase tracking-[0.06em] text-muted", children: children }));
export const Card = ({ children, className = '' }) => (_jsx("div", { className: `rounded-[24px] border border-line bg-surface ${className}`, children: children }));
/** The big lavender record button used on Home, Recording and Ask. */
export function RecordButton({ size = 112, label, onClick, active, icon }) {
    return (_jsxs("span", { className: "relative inline-flex", style: { width: size, height: size }, children: [active && _jsx("span", { className: "pulse-ring absolute inset-0 rounded-full bg-primary/40", "aria-hidden": true }), _jsx("button", { onClick: onClick, "aria-label": label, title: label, className: "press relative inline-flex size-full items-center justify-center rounded-full text-white bg-primary shadow-[0_0_0_14px_var(--color-lav-soft),0_18px_40px_rgba(91,46,229,0.28)] cursor-pointer", children: icon ?? _jsx(Mic, { size: size * 0.38, strokeWidth: 2, "aria-hidden": true }) })] }));
}
export function Waveform({ meter, bars, height = 56 }) {
    const all = useSyncExternalStore(meter.subscribe, meter.get);
    const levels = bars ? all.slice(-bars) : all;
    return (_jsx("div", { "aria-hidden": true, className: "flex items-center justify-center gap-1", style: { height }, children: levels.map((l, i) => (_jsx("span", { className: "w-[5px] rounded-full transition-[height] duration-100", style: { height: Math.max(6, l * height), background: 'var(--color-primary)' } }, i))) }));
}
// ---------- Toast ----------
let pushToast = () => { };
export const toast = (msg) => pushToast(msg);
export function Toaster() {
    const [msg, setMsg] = useState(null);
    useEffect(() => {
        let timer;
        pushToast = (m) => { setMsg(m); clearTimeout(timer); timer = window.setTimeout(() => setMsg(null), 3000); };
        return () => clearTimeout(timer);
    }, []);
    return (_jsx("div", { role: "status", "aria-live": "polite", className: "pointer-events-none fixed inset-x-0 bottom-28 z-50 flex justify-center px-4 lg:bottom-8", children: msg && _jsx("div", { className: "fade-up rounded-2xl bg-ink px-5 py-3 text-base font-semibold text-ivory shadow-lg", children: msg }) }));
}
// ---------- Sheet (bottom sheet on mobile, dialog on desktop) ----------
export function Sheet({ open, onClose, children, label }) {
    useEffect(() => {
        if (!open || !onClose)
            return;
        const onKey = (e) => e.key === 'Escape' && onClose();
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open, onClose]);
    if (!open)
        return null;
    return (_jsx("div", { className: "fade-in fixed inset-0 z-40 flex items-end justify-center bg-black/40 sm:items-center sm:p-6", onClick: onClose, children: _jsx("div", { role: "dialog", "aria-modal": "true", "aria-label": label, onClick: (e) => e.stopPropagation(), className: "sheet-up w-full max-w-md rounded-t-[28px] bg-surface p-6 pb-[max(2rem,env(safe-area-inset-bottom))] sm:rounded-[28px] max-h-[90vh] overflow-y-auto", children: children }) }));
}
export function ProblemSheet({ open, icon, title, body, actions, onClose }) {
    return (_jsx(Sheet, { open: open, onClose: onClose, label: title, children: _jsxs("div", { className: "flex flex-col gap-3.5", children: [_jsx("div", { className: "flex size-14 items-center justify-center rounded-[18px] bg-sand text-sand-ink", children: icon }), _jsx("h2", { className: "m-0 text-[1.375rem] font-bold", children: title }), _jsx("p", { className: "m-0 text-lg leading-relaxed", children: body }), _jsx("div", { className: "mt-2 flex flex-col gap-3", children: actions })] }) }));
}
export function ConfirmSheet({ open, title, body, confirmLabel, onConfirm, onCancel }) {
    const { t } = useT();
    return (_jsxs(Sheet, { open: open, onClose: onCancel, label: title, children: [_jsx("h2", { className: "m-0 text-[1.375rem] font-bold", children: title }), _jsx("p", { className: "mt-2 mb-6 text-lg text-body", children: body }), _jsxs("div", { className: "grid grid-cols-2 gap-3", children: [_jsx(Button, { onClick: onCancel, children: t('c.cancel') }), _jsx(Button, { variant: "danger", onClick: onConfirm, children: confirmLabel })] })] }));
}
export const fmtDuration = (s) => {
    if (s == null)
        return '';
    const n = Math.round(s);
    return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
};
/** Shows what the hands-free conversation is doing: listening (with level bars), understanding, or waiting for a tap. */
export function VoiceBar({ phase, meter, hint, message, onMic, onDone, micLabel }) {
    const { t } = useT();
    return (_jsx("div", { className: "flex min-h-[68px] items-center gap-3 rounded-[20px] bg-lav-soft px-4 py-3", "aria-live": "polite", children: phase === 'listening' ? (_jsxs(_Fragment, { children: [_jsxs("span", { className: "relative flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary", children: [_jsx("span", { className: "pulse-ring absolute inset-0 rounded-full bg-primary/40", "aria-hidden": true }), _jsx(Mic, { size: 20, "aria-hidden": true })] }), _jsxs("span", { className: "flex min-w-0 flex-1 flex-col", children: [_jsx("span", { className: "font-semibold text-lav-ink", children: t('voice.listening') }), _jsx("span", { className: "text-sm text-lav-ink", children: hint })] }), _jsx("span", { className: "hidden sm:block", children: _jsx(Waveform, { meter: meter, bars: 12, height: 28 }) }), _jsx("button", { onClick: onDone, className: "h-11 shrink-0 rounded-full bg-surface px-4 text-[0.9375rem] font-semibold text-ink cursor-pointer", children: t('voice.done') })] })) : phase === 'thinking' ? (_jsxs(_Fragment, { children: [_jsx(Loader2, { className: "animate-spin text-primary", "aria-hidden": true }), _jsx("span", { className: "font-semibold text-lav-ink", children: t('voice.thinking') })] })) : (_jsxs(_Fragment, { children: [_jsx("button", { onClick: onMic, "aria-label": micLabel ?? t('voice.speakNow'), title: micLabel ?? t('voice.speakNow'), className: "flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary cursor-pointer", children: _jsx(Mic, { size: 20, "aria-hidden": true }) }), _jsx("span", { className: "text-[0.9375rem] text-lav-ink", children: message ?? hint })] })) }));
}
