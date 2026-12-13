import { type ButtonHTMLAttributes, type ReactNode, type RefObject, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Loader2, Mic } from 'lucide-react';
import { useT } from '../i18n';
import type { Meter } from '../lib/recorder';

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' | 'dark' | 'ghost'; size?: 'lg' | 'md' | 'sm' };

const VARIANTS = {
  primary: 'bg-primary text-on-primary hover:bg-primary-hover border-0',
  secondary: 'bg-surface text-ink border-[1.5px] border-line-strong hover:bg-soft',
  danger: 'bg-surface text-danger border-[1.5px] border-danger-line hover:bg-soft',
  dark: 'bg-ink text-ivory border-0 hover:opacity-90',
  ghost: 'bg-transparent text-primary border-0 hover:bg-lav-soft',
};
const SIZES = { lg: 'min-h-16 px-7 text-xl rounded-full', md: 'min-h-14 px-6 text-[1.0625rem] rounded-full', sm: 'min-h-11 px-4 text-[0.9375rem] rounded-full' };

export function Button({ variant = 'secondary', size = 'md', className = '', ...p }: BtnProps) {
  return (
    <button
      {...p}
      className={`inline-flex items-center justify-center gap-2.5 font-bold press disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
    />
  );
}

export function IconButton({ label, children, className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button {...p} aria-label={label} title={label}
      className={`inline-flex size-12 shrink-0 items-center justify-center rounded-full border-[1.5px] border-line-strong bg-surface text-ink hover:bg-soft press cursor-pointer ${className}`}>
      {children}
    </button>
  );
}

// Full class names written out so Tailwind finds them; colours live in index.css (--color-emo-*).
const EMO_STYLE: Record<string, string> = {
  happy: 'bg-emo-happy text-emo-happy-ink', excited: 'bg-emo-excited text-emo-excited-ink',
  proud: 'bg-emo-proud text-emo-proud-ink', grateful: 'bg-emo-grateful text-emo-grateful-ink',
  calm: 'bg-emo-calm text-emo-calm-ink', nostalgic: 'bg-emo-nostalgic text-emo-nostalgic-ink',
  sad: 'bg-emo-sad text-emo-sad-ink', anxious: 'bg-emo-anxious text-emo-anxious-ink',
  tired: 'bg-emo-tired text-emo-tired-ink', frustrated: 'bg-emo-frustrated text-emo-frustrated-ink',
};

// One emoji per feeling, shown before its name on every badge. Decorative: the name is still read out.
const EMO_EMOJI: Record<string, string> = {
  happy: '😊', excited: '🤩', proud: '💪', grateful: '🙏', calm: '😌',
  nostalgic: '🥹', sad: '😢', anxious: '😟', tired: '😴', frustrated: '😤',
};

/** Background + text colour of a feeling, also used to tint a memory's thumbnail. */
export const emotionTone = (e?: string) => (e && EMO_STYLE[e]) || 'bg-sand text-sand-ink';

export function EmotionChip({ emotion, size = 'md' }: { emotion: string; size?: 'sm' | 'md' }) {
  const { t } = useT();
  return (
    <span className={`inline-flex items-center gap-1 rounded-full font-semibold ${size === 'sm' ? 'h-7 px-2.5 text-sm' : 'h-9 px-3.5 text-[0.9375rem]'} ${emotionTone(emotion)}`}>
      {EMO_EMOJI[emotion] && <span aria-hidden className="leading-none">{EMO_EMOJI[emotion]}</span>}
      {t(`emo.${emotion}` as never)}
    </span>
  );
}

export function Chip({ children, tone = 'blue', dashed }: { children: ReactNode; tone?: 'blue' | 'sand' | 'lav' | 'sage'; dashed?: boolean }) {
  const tones = { blue: 'bg-blue text-blue-ink', sand: 'bg-sand text-sand-ink', lav: 'bg-lav text-lav-ink', sage: 'bg-sage text-sage-ink' };
  return (
    <span className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[0.9375rem] font-semibold ${dashed ? 'border-[1.5px] border-dashed border-line-strong text-muted font-medium' : tones[tone]}`}>
      {children}
    </span>
  );
}


/** A setting that is on or off: its name, an optional note, and a checkbox. */
export function ToggleRow({ label, note, checked, onChange }: { label: string; note?: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex min-h-12 items-center justify-between gap-3">
      <span className="flex flex-col text-left"><span className="text-[1.0625rem] font-medium">{label}</span>{note && <span className="text-sm text-muted">{note}</span>}</span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-6 shrink-0 accent-[var(--color-primary)]" />
    </label>
  );
}

export const Label = ({ children }: { children: ReactNode }) => (
  <span className="block text-[0.8125rem] font-bold uppercase tracking-[0.06em] text-muted">{children}</span>
);

export const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <div className={`rounded-[24px] border border-line bg-surface ${className}`}>{children}</div>
);

/** The big lavender record button used on Home, Recording and Ask. */
export function RecordButton({ size = 112, label, onClick, active, icon }: { size?: number; label: string; onClick?: () => void; active?: boolean; icon?: ReactNode }) {
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      {active && <span className="pulse-ring absolute inset-0 rounded-full bg-primary/40" aria-hidden />}
      <button onClick={onClick} aria-label={label} title={label}
        className="press relative inline-flex size-full items-center justify-center rounded-full text-white bg-primary shadow-[0_0_0_14px_var(--color-lav-soft),0_18px_40px_rgba(91,46,229,0.28)] cursor-pointer">
        {icon ?? <Mic size={size * 0.38} strokeWidth={2} aria-hidden />}
      </button>
    </span>
  );
}

export function Waveform({ meter, bars, height = 56 }: { meter: Meter; bars?: number; height?: number }) {
  const all = useSyncExternalStore(meter.subscribe, meter.get);
  const levels = bars ? all.slice(-bars) : all;
  return (
    <div aria-hidden className="flex items-center justify-center gap-1" style={{ height }}>
      {levels.map((l, i) => (
        <span key={i} className="w-[5px] rounded-full transition-[height] duration-100" style={{ height: Math.max(6, l * height), background: 'var(--color-primary)' }} />
      ))}
    </div>
  );
}

// ---------- Toast ----------
let pushToast: (msg: string) => void = () => {};
export const toast = (msg: string) => pushToast(msg);

export function Toaster() {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    let timer: number;
    pushToast = (m) => { setMsg(m); clearTimeout(timer); timer = window.setTimeout(() => setMsg(null), 3000); };
    return () => clearTimeout(timer);
  }, []);
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-28 z-50 flex justify-center px-4 lg:bottom-8">
      {msg && <div className="fade-up rounded-2xl bg-ink px-5 py-3 text-base font-semibold text-ivory shadow-lg">{msg}</div>}
    </div>
  );
}

// ---------- Sheet (bottom sheet on mobile, dialog on desktop) ----------
export function useEscape(dialog: RefObject<HTMLElement | null>, open: boolean, onClose?: () => void) {
  useEffect(() => {
    if (!open || !onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || [...document.querySelectorAll('[role=dialog]')].at(-1) !== dialog.current) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialog, open, onClose]);
}

export function Sheet({ open, onClose, children, label }: { open: boolean; onClose?: () => void; children: ReactNode; label: string }) {
  const dialog = useRef<HTMLDivElement>(null);
  useEscape(dialog, open, onClose);
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    if (!dialog.current?.contains(before)) dialog.current?.focus();
    return () => before?.focus?.();
  }, [open]);
  if (!open) return null;
  return (
    <div className="fade-in fixed inset-0 z-40 flex items-end justify-center bg-black/40 sm:items-center sm:p-6" onClick={onClose}>
      <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label={label} onClick={(e) => e.stopPropagation()}
        className="sheet-up w-full max-w-md outline-none! rounded-t-[28px] bg-surface p-6 pb-[max(2rem,env(safe-area-inset-bottom))] sm:rounded-[28px] max-h-[90vh] overflow-y-auto">
        {children}
      </div>
    </div>
  );
}

export function ProblemSheet({ open, icon, title, body, actions, onClose }: { open: boolean; icon: ReactNode; title: string; body: string; actions: ReactNode; onClose?: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} label={title}>
      <div className="flex flex-col gap-3.5">
        <div className="flex size-14 items-center justify-center rounded-[18px] bg-sand text-sand-ink">{icon}</div>
        <h2 className="m-0 text-[1.375rem] font-bold">{title}</h2>
        <p className="m-0 text-lg leading-relaxed">{body}</p>
        <div className="mt-2 flex flex-col gap-3">{actions}</div>
      </div>
    </Sheet>
  );
}

export function ConfirmSheet({ open, title, body, confirmLabel, onConfirm, onCancel }: { open: boolean; title: string; body: string; confirmLabel: string; onConfirm: () => void; onCancel: () => void }) {
  const { t } = useT();
  return (
    <Sheet open={open} onClose={onCancel} label={title}>
      <h2 className="m-0 text-[1.375rem] font-bold">{title}</h2>
      <p className="mt-2 mb-6 text-lg text-body">{body}</p>
      <div className="grid grid-cols-2 gap-3">
        <Button onClick={onCancel}>{t('c.cancel')}</Button>
        <Button variant="danger" onClick={onConfirm}>{confirmLabel}</Button>
      </div>
    </Sheet>
  );
}

export const fmtDuration = (s?: number) => {
  if (s == null) return '';
  const n = Math.round(s);
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
};

/** Shows what the hands-free conversation is doing: listening (with level bars), understanding, or waiting for a tap. */
export function VoiceBar({ phase, meter, hint, message, onMic, onDone, micLabel, busyLabel }: {
  phase: 'idle' | 'listening' | 'thinking'; meter: Meter; hint: string; message: string | null; onMic: () => void; onDone: () => void; micLabel?: string; busyLabel?: string;
}) {
  const { t } = useT();
  return (
    <div className="flex min-h-[68px] items-center gap-3 rounded-[20px] bg-lav-soft px-4 py-3" aria-live="polite">
      {phase === 'listening' ? (
        <>
          <span className="relative flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary">
            <span className="pulse-ring absolute inset-0 rounded-full bg-primary/40" aria-hidden /><Mic size={20} aria-hidden />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-semibold text-lav-ink">{t('voice.listening')}</span>
            <span className="text-sm text-lav-ink">{hint}</span>
          </span>
          <span className="hidden sm:block"><Waveform meter={meter} bars={12} height={28} /></span>
          <button onClick={onDone} className="h-11 shrink-0 rounded-full bg-surface px-4 text-[0.9375rem] font-semibold text-ink cursor-pointer">{t('voice.done')}</button>
        </>
      ) : phase === 'thinking' ? (
        <><Loader2 className="animate-spin text-primary" aria-hidden /><span className="font-semibold text-lav-ink">{busyLabel ?? t('voice.thinking')}</span></>
      ) : (
        <>
          <button onClick={onMic} aria-label={micLabel ?? t('voice.speakNow')} title={micLabel ?? t('voice.speakNow')}
            className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary cursor-pointer"><Mic size={20} aria-hidden /></button>
          <span className="text-[0.9375rem] text-lav-ink">{message ?? hint}</span>
        </>
      )}
    </div>
  );
}
