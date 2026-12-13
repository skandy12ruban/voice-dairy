import { useEffect, useRef, useState } from 'react';
import { Check, ChevronLeft, Languages, Loader2, Lock, MicOff, Square, Volume2, WifiOff } from 'lucide-react';
import { type Key, translate, useT } from '../i18n';
import { Button, Card, IconButton, ProblemSheet, RecordButton, Waveform } from '../components/ui';
import { LockAndReminder } from '../components/LockAndReminder';
import { intentOf } from '../lib/intents';
import { LANGUAGES, UI_LANGS, langInfo, pickDetected } from '../lib/languages';
import { useRecorder } from '../lib/recorder';
import { navigate } from '../lib/router';
import { updateSettings, useAppState } from '../lib/store';
import { transcribeBlob } from '../lib/transcribe';
import { PrivacyChoice } from './PrivacyChoice';
import { speak, stopSpeaking } from '../lib/tts';

type Phase = 'idle' | 'listening' | 'detecting' | 'detected' | 'failed' | 'picking' | 'privacy' | 'setup';

/** First screen. The person just says hello: the app works out their language, switches to it, and asks them to
 *  confirm. They can try again as often as they like, or pick from the list instead. */
export function Welcome() {
  const { t, lang } = useT();
  const { settings } = useAppState();
  const rec = useRecorder();
  const [phase, setPhase] = useState<Phase>('idle');
  const [offline, setOffline] = useState(false);
  const stopping = useRef(false);
  const finishRef = useRef<() => void>(() => {});
  finishRef.current = finishSample;
  const replyRef = useRef<() => void>(() => {});
  replyRef.current = onReply;
  const [replying, setReplying] = useState(false);
  const [asked, setAsked] = useState(0); // bumped to ask "is this your language?" again
  const [relisten, setRelisten] = useState(0); // bumped to listen for hello again once the first screen is back
  // Languages the person said were wrong: never detected again, so a Kannada speaker first heard as Telugu gets Kannada next.
  const rejected = useRef<string[]>([]);
  const startLang = useRef({ speechLang: settings.speechLang, appLang: settings.appLang });
  const candidates = () => LANGUAGES.map((l) => l.code).filter((c) => !rejected.current.includes(c));
  /** A label in the detected language, with English under it: if the guess was wrong, the screen is still readable. */
  const both = (key: Key) => (lang === 'en' ? t(key) : <>{t(key)}<span className="block text-sm font-medium opacity-75">{translate('en', key)}</span></>);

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
    if (!candidates().length) return setPhase('picking'); // every language turned down: let them pick
    setPhase('detecting');
    let r;
    try {
      r = await transcribeBlob(res.blob, candidates());
    } catch {
      // Detection needs the speech server. Trying again can't help without it, so go straight to the list.
      setOffline(true);
      setPhase('picking');
      return;
    }
    if (r.silent || !r.detectedLanguage) return setPhase('failed'); // heard nothing: worth another try
    const code = pickDetected(r.detectedLanguage, rejected.current);
    if (!code) return setPhase('picking');
    setLanguage(code);
    setPhase('detected');
  }

  // Ask out loud, in the language just detected (t() has already switched to it), then listen: "yes" carries on, "no" tries
  // again, and hello said again in another language is detected afresh.
  useEffect(() => {
    if (phase !== 'detected') return;
    let alive = true;
    speak(`${t('welcome.isThisRight')} ${t('welcome.sayYesOrAgain')}`).then(async () => {
      if (alive && await rec.start({ silenceMs: 1500, noSpeechMs: 6000, maxMs: 8000, onAuto: () => replyRef.current() })) setReplying(true);
    });
    return () => { alive = false; rec.cancel(); setReplying(false); };
  }, [phase, asked]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!relisten || phase !== 'idle') return;
    rec.start({ silenceMs: 1500, noSpeechMs: 7000, maxMs: 8000, onAuto: () => finishRef.current() }).then((ok) => ok && setPhase('listening'));
  }, [relisten]); // eslint-disable-line react-hooks/exhaustive-deps

  async function onReply() {
    const res = await rec.stop();
    setReplying(false);
    if (!res) return;
    const r = await transcribeBlob(res.blob, LANGUAGES.map((l) => l.code)).catch(() => null);
    if (!r || r.silent || !r.text.trim()) return; // quiet: the buttons and the mic are on screen
    const said = intentOf(r.text, ['no', 'yes']);
    if (said === 'yes') return done();
    if (said === 'no') return tryAgain();
    const next = r.detectedLanguage;
    if (next && pickDetected(next, [...rejected.current, settings.speechLang]) === next) {
      rejected.current.push(settings.speechLang);
      setLanguage(next);
      setAsked((n) => n + 1); // still 'detected': the question is asked again in the new language
    }
  }

  /** Wrong language: back to the screen they started on, and listen for hello again. */
  function tryAgain() {
    stopSpeaking();
    rec.cancel();
    rejected.current.push(settings.speechLang);
    setPhase('idle');
    updateSettings(startLang.current);
    setRelisten((n) => n + 1);
  }

  async function onMic() {
    if (phase === 'listening') return finishSample();
    stopSpeaking();
    // Stops by itself once you pause after saying a few words.
    if (await rec.start({ silenceMs: 1500, noSpeechMs: 7000, maxMs: 8000, onAuto: () => finishRef.current() })) setPhase('listening');
  }

  /** Language chosen: where the diary is kept, then the app lock and a daily reminder, both optional. */
  function done() {
    stopSpeaking();
    rec.cancel();
    setPhase('privacy');
  }

  function finish() {
    updateSettings({ onboarded: true });
    navigate('/');
  }

  const heard = langInfo(settings.speechLang);

  if (phase === 'privacy') return <PrivacyChoice onBack={() => setPhase('detected')} onChosen={() => setPhase('setup')} />;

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
            <div className="flex min-h-[72px] flex-col items-center justify-center gap-2 pt-4" aria-live="polite">
              {replying && <><span className="text-base font-semibold text-muted">{both('welcome.sayYesOrAgain')}</span><Waveform meter={rec.meter} bars={20} height={32} /></>}
            </div>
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
            <Button variant="primary" size="lg" onClick={done}><Check aria-hidden />{both('c.yes')}</Button>
            <div className="mt-6 flex flex-col items-center gap-4">
              <RecordButton size={72} onClick={tryAgain} label={translate('en', 'welcome.tryAgain')} />
              <button onClick={tryAgain} className="flex flex-col items-center text-center text-lg font-semibold text-ink cursor-pointer">{both('welcome.tryAgain')}</button>
            </div>
            <button onClick={() => { stopSpeaking(); rec.cancel(); setPhase('picking'); }} className="mt-2 flex min-h-12 items-center justify-center gap-2 text-base font-semibold text-primary underline cursor-pointer">
              <Languages size={20} aria-hidden /><span>{both('welcome.chooseLanguage')}</span>
            </button>
          </>
        )}
        {(phase === 'idle' || phase === 'failed') && (
          <button onClick={() => setPhase('picking')} className="flex min-h-12 items-center justify-center gap-2 text-base font-semibold text-primary underline cursor-pointer">
            <Languages size={20} aria-hidden />{t('welcome.chooseLanguage')}
          </button>
        )}
        <p className="m-0 text-center text-[0.9375rem] text-balance text-muted"><Lock size={15} className="mr-1.5 inline align-[-2px]" aria-hidden />{t(settings.privacy === 'standard' ? 'privacy.note.standard' : 'privacy.note.private')}</p>
      </div>

      <ProblemSheet open={rec.error === 'denied' || rec.error === 'unsupported' || rec.error === 'failed'}
        icon={<MicOff size={28} />} title={t(rec.error === 'denied' ? 'p.deniedTitle' : 'p.unsupportedTitle')}
        body={t('welcome.chooseLanguage')} onClose={() => rec.setError(null)}
        actions={<Button variant="primary" onClick={() => { rec.setError(null); setPhase('picking'); }}>{t('welcome.chooseLanguage')}</Button>} />
    </div>
  );
}
