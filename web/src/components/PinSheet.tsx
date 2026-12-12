import { useEffect, useRef, useState } from 'react';
import { Delete, Lock } from 'lucide-react';
import { useT } from '../i18n';
import { checkPin, forgotPinChoice, hasPin, isPin, resetPin, setPin, unlockByBiometric, waitSeconds } from '../lib/pin';
import { verifyBiometric } from '../lib/appLock';
import { startOver } from '../lib/store';
import { Button, Sheet, toast } from './ui';

/** The one way the owner is checked (app lock, hidden memories, settings): Face ID / fingerprint first, the 4-digit PIN as
 *  the fallback. Has the user choose a PIN (typed twice) when none is set yet or `create` is set. */
const key = 'press flex h-16 cursor-pointer items-center justify-center rounded-full bg-soft text-[1.75rem] font-semibold text-ink';

export function PinSheet({ open, onClose, onUnlock, create = false }: { open: boolean; onClose: () => void; onUnlock: () => void; create?: boolean }) {
  const { t } = useT();
  const creating = create || !hasPin();
  const [forgot, setForgot] = useState<'reset' | 'erase' | null>(null);
  const [pin, setPinState] = useState('');
  const pinRef = useRef(''); // taps faster than a re-render still add up
  const setPinText = (v: string) => { pinRef.current = v; setPinState(v); };
  const [first, setFirst] = useState<string | null>(null); // create mode: the PIN typed the first time
  const [error, setError] = useState('');

  useEffect(() => { if (open) { setPinText(''); setFirst(null); setError(''); setForgot(null); } }, [open]);
  useEffect(() => {
    if (!open || creating) return;
    void (async () => {
      if (await verifyBiometric(t('pin.bioReason'), t('lock.usePin'))) { unlockByBiometric(); onUnlock(); } // false without Face ID / fingerprint
    })();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(value: string) {
    if (!isPin(value)) return;
    setPinText('');
    if (creating) {
      if (first === null) { setFirst(value); setError(''); return; }
      if (value !== first) { setFirst(null); setError(t('pin.mismatch')); return; }
      await setPin(value);
      return onUnlock();
    }
    const wait = waitSeconds();
    if (wait) return setError(t('pin.wait', { n: wait }));
    if (await checkPin(value)) return onUnlock();
    setError(waitSeconds() ? t('pin.wait', { n: waitSeconds() }) : t('pin.wrong'));
  }


  // A number pad, not the phone keyboard: big keys, and the PIN never shows. Typing digits works on a computer.
  const press = (d: string) => {
    if (pinRef.current.length >= 4) return;
    const v = pinRef.current + d;
    setPinText(v);
    if (v.length === 4) void submit(v);
  };
  const back = () => setPinText(pinRef.current.slice(0, -1));
  useEffect(() => {
    if (!open || forgot) return;
    const onKey = (e: KeyboardEvent) => { if (/^\d$/.test(e.key)) press(e.key); else if (e.key === 'Backspace') back(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const title = creating ? (first === null ? t('pin.create') : t('pin.confirm')) : t('pin.enter');
  if (forgot === 'erase') {
    // No account to prove who you are: without the PIN or Face ID the only way in is a fresh diary (restore a backup after).
    return (
      <Sheet open={open} onClose={onClose} label={t('lock.eraseTitle')}>
        <h2 className="m-0 text-[1.375rem] font-bold">{t('lock.eraseTitle')}</h2>
        <p className="mt-2 mb-6 text-lg text-body">{t('lock.eraseBody')}</p>
        <div className="grid grid-cols-2 gap-3">
          <Button onClick={() => setForgot(null)}>{t('c.cancel')}</Button>
          <Button variant="danger" onClick={() => void startOver()}>{t('lock.erase')}</Button>
        </div>
      </Sheet>
    );
  }
  if (forgot) {
    return (
      <Sheet open={open} onClose={onClose} label={t('pin.resetTitle')}>
        <h2 className="m-0 text-[1.375rem] font-bold">{t('pin.resetTitle')}</h2>
        <p className="mt-2 mb-6 text-lg text-body">{t('pin.resetBody')}</p>
        <div className="grid grid-cols-2 gap-3">
          <Button onClick={() => setForgot(null)}>{t('c.cancel')}</Button>
          <Button variant="danger" onClick={async () => { toast(t('pin.resetDone', { n: await resetPin() })); onClose(); }}>{t('pin.reset')}</Button>
        </div>
      </Sheet>
    );
  }
  return (
    <Sheet open={open} onClose={onClose} label={title}>
      <div className="flex flex-col items-center gap-4 text-center">
        <span className="flex size-14 items-center justify-center rounded-full bg-lav-soft text-primary"><Lock aria-hidden /></span>
        <h2 className="m-0 text-[1.375rem] font-bold">{title}</h2>
        {creating && first === null && <p className="m-0 text-base text-muted">{t('pin.createHint')}</p>}
        <div className="flex gap-4 py-1" role="status" aria-label={t('pin.entered', { n: pin.length })}>
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className={`size-4 rounded-full border-2 ${error && !pin ? 'border-danger' : 'border-primary'} ${i < pin.length ? 'bg-primary' : ''}`} />
          ))}
        </div>
        <p id="pin-error" role="alert" className="m-0 min-h-6 text-base font-semibold text-danger">{error}</p>
        <div className="grid w-full max-w-[300px] grid-cols-3 gap-3">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
            <button key={d} type="button" onClick={() => press(d)} className={key}>{d}</button>
          ))}
          <span />
          <button type="button" onClick={() => press('0')} className={key}>0</button>
          <button type="button" onClick={back} disabled={!pin} aria-label={t('pin.delete')} className={`${key} bg-transparent disabled:opacity-30`}><Delete size={26} aria-hidden /></button>
        </div>
        <Button type="button" className="w-full" onClick={onClose}>{t('c.cancel')}</Button>
        {!creating && <button type="button" onClick={async () => setForgot(await forgotPinChoice(t('pin.bioReason'), t('c.cancel')))} className="min-h-12 cursor-pointer bg-transparent text-base font-semibold text-primary underline">{t('pin.forgot')}</button>}
      </div>
    </Sheet>
  );
}
