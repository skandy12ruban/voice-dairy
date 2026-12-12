import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, Languages, Loader2, Lock, MicOff, Square, Volume2, WifiOff } from 'lucide-react';
import { useT } from '../i18n';
import { Button, Card, IconButton, ProblemSheet, RecordButton, Waveform } from '../components/ui';
import { LockAndReminder } from '../components/LockAndReminder';
import { LANGUAGES, UI_LANGS, langInfo } from '../lib/languages';
import { useRecorder } from '../lib/recorder';
import { navigate } from '../lib/router';
import { updateSettings, useAppState } from '../lib/store';
import { transcribeBlob } from '../lib/transcribe';
import { speak, stopSpeaking } from '../lib/tts';

type Phase = 'idle' | 'listening' | 'detecting' | 'detected' | 'failed' | 'picking' | 'setup';

/** First screen. The person just says hello: the app works out their language, switches to it, and asks them to
 *  confirm. They can try again as often as they like, or pick from the list instead. */
export function Welcome() {
  const { t } = useT();
  const { settings } = useAppState();
  const rec = useRecorder();
  const [phase, setPhase] = useState<Phase>('idle');
  const [offline, setOffline] = useState(false);
  const stopping = useRef(false);
  const finishRef = useRef<() => void>(() => {});
  finishRef.current = finishSample;

  useEffect(() => () => stopSpeaking(), []);

  /** Speak and show the app in `code` from here on. */
  function setLanguage(code: string) {
    updateSettings({ speechLang: code, appLang: UI_LANGS.includes(code) ? code : 'en' });
  }

  async function finishSample() {
    if (stopping.current) return;
    stopping.current = true;
    const res = await rec.stop();
    stopping.current = false;
    if (!res) return;
    setPhase('detecting');
    let r;
    try {
      r = await transcribeBlob(res.blob, LANGUAGES.map((l) => l.code));
    } catch {
      // Detection needs the speech server. Trying again can't help without it, so go straight to the list.
      setOffline(true);
      setPhase('picking');
      return;
    }
    if (r.silent || !r.detectedLanguage) return setPhase('failed'); // heard nothing: worth another try
    setLanguage(LANGUAGES.some((l) => l.code === r.detectedLanguage) ? r.detectedLanguage : 'en');
    setPhase('detected');
  }

  // Ask out loud too, in the language just detected (t() has already switched to it).
  useEffect(() => {
    if (phase === 'detected') speak(`${langInfo(settings.speechLang).native}. ${t('welcome.isThisRight')}`);
  }, [phase]); // eslint-disable-line react-hooks/exhaustive-deps

  async function onMic() {
    if (phase === 'listening') return finishSample();
    stopSpeaking();
    // Stops by itself once you pause after saying a few words.
    if (await rec.start({ silenceMs: 1500, noSpeechMs: 7000, maxMs: 8000, onAuto: () => finishRef.current() })) setPhase('listening');
  }

  /** Language chosen: one more step for the app lock and a daily reminder, both optional. */
  function done() {
    stopSpeaking();
    setPhase('setup');
  }

  function finish() {
    updateSettings({ onboarded: true });
    navigate('/');
  }

  const heard = langInfo(settings.speechLang);

  if (phase === 'setup') {
    return (
      <div className="fade-in mx-auto flex min-h-(--app-h) w-full max-w-[520px] flex-col gap-5 px-6 pt-12 pb-8">
        <h1 className="m-0 text-[2rem] leading-tight font-bold tracking-tight">{t('welcome.setupTitle')}</h1>
        <p className="m-0 text-lg text-muted">{t('welcome.setupBody')}</p>
        <Card className="flex flex-col gap-2 p-4"><LockAndReminder /></Card>
        <div className="mt-auto"><Button variant="primary" size="lg" className="w-full" onClick={finish}>{t('c.continue')}</Button></div>
      </div>
    );
  }

  if (phase === 'picking') {
    return (
      <div className="mx-auto flex min-h-(--app-h) w-full max-w-[520px] flex-col gap-5 px-6 pt-12 pb-8">
        <div className="flex items-center gap-3">
          <IconButton label={t('c.back')} onClick={() => setPhase('idle')}><ChevronLeft size={24} /></IconButton>
          <h1 className="m-0 text-2xl font-bold">{t('welcome.chooseLanguage')}</h1>
        </div>
        {offline && <p className="m-0 flex items-center gap-2 rounded-2xl bg-warn px-4 py-3 text-base font-semibold text-warn-ink"><WifiOff size={18} aria-hidden />{t('p.networkTitle')}</p>}
        <div className="grid grid-cols-2 gap-2.5">
          {LANGUAGES.map((l) => (
            <button key={l.code} lang={l.code} onClick={() => { setLanguage(l.code); done(); }}
              className="press flex min-h-16 items-center rounded-2xl border-[1.5px] border-line-strong bg-surface px-4 text-left text-xl font-bold cursor-pointer hover:bg-soft">
              {l.native}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex min-h-(--app-h) w-full max-w-[520px] flex-col items-center gap-6 px-6 pt-12 pb-8 text-center">
      <div className="flex w-full justify-end">
        <IconButton label={t('c.readAloud')} onClick={() => speak(phase === 'detected' ? t('welcome.isThisRight') : `${t('welcome.title')} ${t('welcome.tapOnce')}`)}><Volume2 size={22} /></IconButton>
      </div>

      <h1 className="m-0 text-[2rem] leading-tight font-bold tracking-tight">{t('welcome.title')}</h1>

      <div className="flex flex-1 flex-col items-center justify-center gap-6">
        {phase === 'detected' ? (
          <div className="rise flex flex-col items-center gap-2">
            <span className="text-base font-semibold text-muted">{t('welcome.weHeard')}</span>
            <span lang={heard.code} className="text-5xl font-bold text-primary">{heard.native}</span>
            <span className="pt-2 text-xl font-semibold">{t('welcome.isThisRight')}</span>
            {!UI_LANGS.includes(heard.code) && <p className="m-0 max-w-[340px] text-[0.9375rem] text-muted">{t('welcome.needsKey', { lang: heard.native })}</p>}
          </div>
        ) : (
          <>
            <RecordButton size={140} active={phase === 'listening'} onClick={phase === 'detecting' ? undefined : onMic}
              label={phase === 'listening' ? t('rec.stop') : t('welcome.tapOnce')}
              icon={phase === 'detecting' ? <Loader2 className="animate-spin" size={52} aria-hidden /> : phase === 'listening' ? <Square size={44} fill="currentColor" aria-hidden /> : undefined} />
            <div className="flex min-h-[88px] w-full flex-col items-center gap-3">
              <span className="max-w-[340px] text-xl leading-snug font-semibold" aria-live="polite">
                {phase === 'listening' ? t('welcome.listening') : phase === 'detecting' ? t('welcome.detecting') : phase === 'failed' ? t('welcome.detectFailed') : t('welcome.tapOnce')}
              </span>
              {phase === 'listening' && <div className="w-full max-w-[320px]"><Waveform meter={rec.meter} bars={24} height={40} /></div>}
            </div>
          </>
        )}
      </div>

      <div className="flex w-full flex-col gap-3">
        {phase === 'detected' && (
          <>
            <Button variant="primary" size="lg" onClick={done}>{t('c.yes')}</Button>
            <Button onClick={() => { stopSpeaking(); setPhase('picking'); }}>{t('welcome.notRight')}</Button>
          </>
        )}
        {(phase === 'idle' || phase === 'failed') && (
          <button onClick={() => setPhase('picking')} className="flex min-h-12 items-center justify-center gap-2 text-base font-semibold text-primary underline cursor-pointer">
            <Languages size={20} aria-hidden />{t('welcome.chooseLanguage')}
          </button>
        )}
        <p className="m-0 text-center text-[0.9375rem] text-balance text-muted"><Lock size={15} className="mr-1.5 inline align-[-2px]" aria-hidden />{t('welcome.storageNote')}</p>
      </div>

      <ProblemSheet open={rec.error === 'denied' || rec.error === 'unsupported' || rec.error === 'failed'}
        icon={<MicOff size={28} />} title={t(rec.error === 'denied' ? 'p.deniedTitle' : 'p.unsupportedTitle')}
        body={t('welcome.chooseLanguage')} onClose={() => rec.setError(null)}
        actions={<Button variant="primary" onClick={() => { rec.setError(null); setPhase('picking'); }}>{t('welcome.chooseLanguage')}</Button>} />
    </div>
  );
}
