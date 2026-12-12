import { useEffect, useState } from 'react';
import { useT } from '../i18n';
import { type Biometry, biometry, verifyBiometric } from '../lib/appLock';
import { hasPin } from '../lib/pin';
import { setDailyReminder } from '../lib/reminders';
import { updateSettings, useAppState } from '../lib/store';
import { PinSheet } from './PinSheet';
import { ToggleRow, toast } from './ui';


/** App lock and the daily reminder: on the onboarding setup step and in Settings. Changes apply at once. */
export function LockAndReminder() {
  const { t } = useT();
  const { settings } = useAppState();
  const [bio, setBio] = useState<Biometry>('none');
  const [makingPin, setMakingPin] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false); // turning the lock off needs the owner: Face ID, or the PIN
  const [time, setTime] = useState(settings.dailyReminder ?? '20:00');
  useEffect(() => { biometry().then(setBio); }, []);

  const setLock = async (on: boolean) => {
    if (on) return hasPin() ? updateSettings({ appLock: true }) : setMakingPin(true); // the PIN is the fallback, so it comes first
    if (bio !== 'none' && (await verifyBiometric(t('lock.reasonOff'), t('lock.usePin')))) return updateSettings({ appLock: false });
    setConfirmOff(true);
  };
  const remind = async (at: string | null) => {
    if (await setDailyReminder(at, t('remind.dailyTitle'), t('remind.dailyBody'))) updateSettings({ dailyReminder: at ?? undefined });
    else toast(t('remind.blocked'));
  };

  return (
    <>
      <ToggleRow label={t('set.lock')} note={t(bio === 'face' ? 'set.lockNoteFace' : bio === 'none' ? 'set.lockNotePin' : 'set.lockNoteBio')}
        checked={!!settings.appLock} onChange={setLock} />
      <ToggleRow label={t('set.daily')} note={t('set.dailyNote')} checked={!!settings.dailyReminder} onChange={(on) => remind(on ? time : null)} />
      <label className="flex min-h-12 items-center justify-between gap-3">
        <span className="text-[1.0625rem] font-medium">{t('set.dailyTime')}</span>
        <input type="time" value={time} required aria-label={t('set.dailyTime')}
          onChange={(e) => { if (!e.target.value) return; setTime(e.target.value); if (settings.dailyReminder) void remind(e.target.value); }}
          className="h-12 rounded-2xl border-[1.5px] border-line-strong bg-surface px-3 text-lg text-ink" />
      </label>
      {/* Its "Forgot PIN?" must not reset the PIN either: that would switch the lock off too. */}
      <PinSheet open={confirmOff} onClose={() => setConfirmOff(false)}
        onUnlock={() => { setConfirmOff(false); updateSettings({ appLock: false }); }}
        onForgot={() => { setConfirmOff(false); toast(t('lock.resetNeedsUnlock')); }} />
      <PinSheet open={makingPin} create onClose={() => setMakingPin(false)}
        onUnlock={() => { setMakingPin(false); updateSettings({ appLock: true }); }} />
    </>
  );
}
