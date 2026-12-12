import { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { useT } from '../i18n';
import { checkPin, hasPin, isPin, resetPin, setPin, unlockByBiometric, waitSeconds } from '../lib/pin';
import { biometry, verifyBiometric } from '../lib/appLock';
import { getState } from '../lib/store';
import { Button, Sheet, toast } from './ui';

/** Asks for the 4-digit PIN, or has the user choose one (typed twice) when none is set yet or `create` is set. */
/** `biometric`: try Face ID / fingerprint first when the sheet opens; the PIN stays as the fallback.
 *  `onForgot` replaces the default forgot-PIN reset (which deletes hidden memories): the app lock must not be skippable that way. */
export function PinSheet({ open, onClose, onUnlock, create = false, onForgot, biometric = false }: { open: boolean; onClose: () => void; onUnlock: () => void; create?: boolean; onForgot?: () => void; biometric?: boolean }) {
  const { t } = useT();
  const creating = create || !hasPin();
  const [forgot, setForgot] = useState(false);
  const [pin, setPinText] = useState('');
  const [first, setFirst] = useState<string | null>(null); // create mode: the PIN typed the first time
  const [error, setError] = useState('');

  useEffect(() => { if (open) { setPinText(''); setFirst(null); setError(''); setForgot(false); } }, [open]);
  useEffect(() => {
    if (!open || !biometric || creating) return;
    void (async () => {
      if ((await biometry()) !== 'none' && (await verifyBiometric(t('pin.bioReason'), t('lock.usePin')))) { unlockByBiometric(); onUnlock(); }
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

  // Resetting the PIN also switches the app lock off, so while the app is locked it takes Face ID / fingerprint:
  // someone holding an unlocked phone can't turn the lock off that way.
  async function startForgot() {
    if (onForgot) return onForgot();
    if (!getState().settings.appLock || (await verifyBiometric(t('lock.reasonReset'), t('c.cancel')))) return setForgot(true);
    onClose();
    toast(t('lock.resetNeedsUnlock'));
  }

  const title = creating ? (first === null ? t('pin.create') : t('pin.confirm')) : t('pin.enter');
  if (forgot) {
    return (
      <Sheet open={open} onClose={onClose} label={t('pin.resetTitle')}>
        <h2 className="m-0 text-[1.375rem] font-bold">{t('pin.resetTitle')}</h2>
        <p className="mt-2 mb-6 text-lg text-body">{t('pin.resetBody')}</p>
        <div className="grid grid-cols-2 gap-3">
          <Button onClick={() => setForgot(false)}>{t('c.cancel')}</Button>
          <Button variant="danger" onClick={async () => { toast(t('pin.resetDone', { n: await resetPin() })); onClose(); }}>{t('pin.reset')}</Button>
        </div>
      </Sheet>
    );
  }
  return (
    <Sheet open={open} onClose={onClose} label={title}>
      <form className="flex flex-col items-center gap-4 text-center" onSubmit={(e) => { e.preventDefault(); submit(pin); }}>
        <span className="flex size-14 items-center justify-center rounded-full bg-lav-soft text-primary"><Lock aria-hidden /></span>
        <h2 className="m-0 text-[1.375rem] font-bold">{title}</h2>
        {creating && first === null && <p className="m-0 text-base text-muted">{t('pin.createHint')}</p>}
        <input value={pin} autoFocus type="password" inputMode="numeric" autoComplete="off" maxLength={4} aria-label={title}
          aria-invalid={!!error} aria-describedby={error ? 'pin-error' : undefined}
          onChange={(e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 4); setPinText(v); if (v.length === 4) submit(v); }}
          className="h-16 w-48 rounded-2xl border-[1.5px] border-line-strong bg-surface text-center text-[2rem] tracking-[0.6em] text-ink outline-none focus:border-primary" />
        <p id="pin-error" role="alert" className="m-0 min-h-6 text-base font-semibold text-danger">{error}</p>
        <div className="grid w-full grid-cols-2 gap-3">
          <Button type="button" onClick={onClose}>{t('c.cancel')}</Button>
          <Button variant="primary" disabled={!isPin(pin)}>{t('pin.ok')}</Button>
        </div>
        {!creating && <button type="button" onClick={startForgot} className="min-h-12 cursor-pointer bg-transparent text-base font-semibold text-primary underline">{t('pin.forgot')}</button>}
      </form>
    </Sheet>
  );
}
