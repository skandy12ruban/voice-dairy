import { useState } from 'react';
import { Lock } from 'lucide-react';
import { useT } from '../i18n';
import { unlockApp } from '../lib/appLock';
import { PinSheet } from './PinSheet';
import { Button } from './ui';

/** Covers the app while it is locked. The PIN sheet opens at once and asks for Face ID / fingerprint first. */
export function LockScreen() {
  const { t } = useT();
  const [pinOpen, setPinOpen] = useState(true);
  return (
    <div className="fade-in mx-auto flex min-h-(--app-h) w-full max-w-[520px] flex-col items-center justify-center gap-5 px-6 text-center">
      <span className="flex size-20 items-center justify-center rounded-full bg-lav-soft text-primary"><Lock size={36} aria-hidden /></span>
      <h1 className="m-0 text-2xl font-bold">{t('lock.title')}</h1>
      <p className="m-0 text-lg text-muted">{t('lock.body')}</p>
      <Button variant="primary" size="lg" className="mt-2 w-full" onClick={() => setPinOpen(true)}>{t('lock.unlock')}</Button>
      <PinSheet open={pinOpen} onClose={() => setPinOpen(false)} onUnlock={() => { setPinOpen(false); unlockApp(); }} />
    </div>
  );
}
