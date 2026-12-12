import { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';
import { useT } from '../i18n';
import { forgetOfflineChoice, setOfflineAsk } from '../lib/offlineAsr';
import { Button, ProblemSheet } from './ui';

/** Asks before the phone's own speech model is used offline; the answer lasts until the phone is back online. */
export function OfflineAsk() {
  const { t } = useT();
  const [answer, setAnswer] = useState<((yes: boolean) => void) | null>(null);

  useEffect(() => {
    setOfflineAsk(() => new Promise<boolean>((resolve) => setAnswer(() => resolve)));
    window.addEventListener('online', forgetOfflineChoice);
    return () => { setOfflineAsk(null); window.removeEventListener('online', forgetOfflineChoice); };
  }, []);

  const reply = (yes: boolean) => { answer?.(yes); setAnswer(null); };
  return (
    <ProblemSheet open={!!answer} icon={<WifiOff size={28} />} title={t('offline.askTitle')} body={t('offline.askBody')} onClose={() => reply(false)}
      actions={<>
        <Button variant="primary" onClick={() => reply(true)}>{t('offline.use')}</Button>
        <Button onClick={() => reply(false)}>{t('offline.notNow')}</Button>
      </>} />
  );
}
