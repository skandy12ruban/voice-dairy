import { Loader2, Mic, SendHorizontal, Square } from 'lucide-react';

export function TalkPill({ value, onChange, placeholder, label, stopLabel, sendLabel, listening, thinking, onMic }: {
  value: string; onChange: (text: string) => void; placeholder: string; label: string; stopLabel: string; sendLabel?: string;
  listening: boolean; thinking: boolean; onMic: () => void;
}) {
  const sends = !!sendLabel && !!value.trim();
  const name = sends ? sendLabel : listening ? stopLabel : label;
  return (
    <div className="flex items-center gap-2 rounded-full border-[1.5px] border-line-strong bg-surface py-1.5 pr-1.5 pl-5 focus-within:border-primary">
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={label}
        className="min-h-12 min-w-0 flex-1 border-0 bg-transparent text-[1.0625rem] text-ink outline-none" />
      <span className="relative inline-flex">
        {listening && <span className="pulse-ring absolute inset-0 rounded-full bg-primary/40" aria-hidden />}
        <button type={sends ? 'submit' : 'button'} onClick={sends ? undefined : onMic} aria-label={name} title={name}
          className={`press relative flex size-12 items-center justify-center rounded-full text-on-primary cursor-pointer ${listening ? 'bg-ink' : 'bg-primary'}`}>
          {thinking ? <Loader2 className="animate-spin" size={22} aria-hidden /> : listening ? <Square size={18} fill="currentColor" aria-hidden />
            : sends ? <SendHorizontal size={22} aria-hidden /> : <Mic size={22} aria-hidden />}
        </button>
      </span>
    </div>
  );
}
