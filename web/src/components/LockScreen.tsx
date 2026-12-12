import { useEffect, useState } from 'react';
import { Fingerprint, KeyRound, Lock, ScanFace } from 'lucide-react';
import { useT } from '../i18n';
import { type Biometry, biometry, unlockApp, verifyBiometric } from '../lib/appLock';
import { startOver } from '../lib/store';
import { PinSheet } from './PinSheet';
import { Button, ConfirmSheet } from './ui';

/** Covers the app while it is locked. Tries Face ID / fingerprint at once; the PIN is always there as the fallback. */
export function LockScreen() {
  const { t } = useT();
  const [bio, setBio] = useState<Biometry>('none');
  const [pinOpen, setPinOpen] = useState(false);
  const [erase, setErase] = useState(false);

  const tryBio = async () => { if (await verifyBiometric(t('lock.reason'), t('lock.usePin'))) unlockApp(); };

  useEffect(() => {
    biometry().then((type) => {
      setBio(type);
      if (type === 'none') setPinOpen(true);
      else void tryBio();
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const BioIcon = bio === 'face' ? ScanFace : Fingerprint;
  return (
    <div className="fade-in mx-auto flex min-h-(--app-h) w-full max-w-[520px] flex-col items-center justify-center gap-5 px-6 text-center">
      <span className="flex size-20 items-center justify-center rounded-full bg-lav-soft text-primary"><Lock size={36} aria-hidden /></span>
      <h1 className="m-0 text-2xl font-bold">{t('lock.title')}</h1>
      <p className="m-0 text-lg text-muted">{t('lock.body')}</p>
      <div className="mt-2 flex w-full flex-col gap-3">
        {bio !== 'none' && (
          <Button variant="primary" size="lg" onClick={tryBio}><BioIcon aria-hidden />{t(bio === 'face' ? 'lock.faceId' : bio === 'touch' ? 'lock.touchId' : 'lock.biometric')}</Button>
        )}
        <Button size="lg" variant={bio === 'none' ? 'primary' : 'secondary'} onClick={() => setPinOpen(true)}><KeyRound aria-hidden />{t('lock.usePin')}</Button>
      </div>
      <PinSheet open={pinOpen} onClose={() => setPinOpen(false)} onUnlock={() => { setPinOpen(false); unlockApp(); }}
        onForgot={() => { setPinOpen(false); setErase(true); }} />
      {/* No account to prove who you are: without the PIN the only way in is a fresh, empty diary (restore a backup after). */}
      <ConfirmSheet open={erase} title={t('lock.eraseTitle')} body={t('lock.eraseBody')} confirmLabel={t('lock.erase')}
        onCancel={() => setErase(false)} onConfirm={() => void startOver()} />
    </div>
  );
}
