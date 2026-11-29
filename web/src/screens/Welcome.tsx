import { useEffect, useRef, useState } from 'react';
import { Check, Loader2, Mic, MicOff, Square, Volume2 } from 'lucide-react';
import { translate, useT } from '../i18n';
import { Button, Label, ProblemSheet, VoiceBar, Waveform } from '../components/ui';
import { intentOf } from '../lib/intents';
import { useListen } from '../lib/useListen';
import { LANGUAGES, UI_LANGS, langInfo } from '../lib/languages';
import { useRecorder } from '../lib/recorder';
import { navigate } from '../lib/router';
import { getState, updateSettings, useAppState } from '../lib/store';
import { transcribeBlob } from '../lib/transcribe';
import { speak, stopSpeaking } from '../lib/tts';

type Phase = 'idle' | 'listening' | 'detecting' | 'detected' | 'failed';

export function Welcome() {
  const { t, lang } = useT();
  const { settings } = useAppState();
  const rec = useRecorder();
  const [phase, setPhase] = useState<Phase>('idle');
  const [heard, setHeard] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [uiPick, setUiPick] = useState<string | null>(null);
  const [byVoice, setByVoice] = useState(false);
  const stopping = useRef(false);
  const voice = useListen();
  const convo = useRef(0); // bumps on any manual action, which ends the spoken conversation
  const finishRef = useRef<() => void>(() => {});
  finishRef.current = finishSample;

  async function finishSample() {
    if (stopping.current) return;
    stopping.current = true;
    const res = await rec.stop();
    stopping.current = false;
    if (!res) return;
    setPhase('detecting');
    try {
      const r = await transcribeBlob(res.blob, LANGUAGES.map((l) => l.code));
      if (r.silent || !r.detectedLanguage) throw new Error('nothing heard');
      const code = LANGUAGES.some((l) => l.code === r.detectedLanguage) ? r.detectedLanguage : 'en';
      setHeard(code);
      setByVoice(true);
      updateSettings({ speechLang: code, appLang: UI_LANGS.includes(code) ? code : 'en' });
      setPhase('detected');
      converse(code);
    } catch {
      setPhase('failed');
      setPicking(true);
    }
  }

  useEffect(() => () => { convo.current++; stopSpeaking(); }, []);

  /** Spoken setup: says "I heard Tamil. Continue in Tamil?" — the person taps the mic to answer, or taps a language. */
  async function converse(code: string) {
    const id = ++convo.current;
    const alive = () => convo.current === id;
    const talk = async (text: string, l: string) => { if (alive() && getState().settings.readAloud) await speak(text, l); return alive(); };
    let ui = UI_LANGS.includes(code) ? code : 'en';
    if (code !== 'en' && UI_LANGS.includes(code)) {
      await talk(translate(ui, 'welcome.askContinue', { lang: langInfo(code).native }), ui);
    } else if (code !== 'en') {
      await talk(translate('en', 'welcome.needsKey', { lang: langInfo(code).english }), 'en');
    }
  }

  /** After a tap: hear "yes" / "English" and set the app language. Recording still waits for Start Recording. */
  async function answerContinue() {
    if (!heard) return;
    stopSpeaking();
    const reply = await voice.listen([heard, 'en'], { silenceMs: 1200, noSpeechMs: 6000, maxMs: 8000 });
    if (reply === undefined) return;
    const intent = intentOf(reply?.text, ['english', 'no', 'yes', 'native']);
    if (!intent) return;
    const ui = intent === 'english' || intent === 'no' ? 'en' : heard;
    setUiPick(ui);
    updateSettings({ appLang: ui });
    if (getState().settings.readAloud) speak(translate(ui, 'welcome.letsBegin'), ui);
  }

  function stopConversation() { convo.current++; voice.cancel(); stopSpeaking(); }

  async function onMic() {
    if (phase === 'listening') return finishSample();
    stopConversation();
    // Stops by itself once you pause after saying a few words.
    if (await rec.start({ silenceMs: 1500, noSpeechMs: 7000, maxMs: 8000, onAuto: () => finishRef.current() })) setPhase('listening');
  }

  function choose(code: string) {
    stopConversation();
    setHeard(code);
    setByVoice(false);
    setUiPick(null);
    updateSettings({ speechLang: code, appLang: UI_LANGS.includes(code) ? code : 'en' });
    setPicking(false);
    setPhase('detected');
  }

  function begin(to: string) {
    stopConversation();
    updateSettings({ onboarded: true });
    navigate(to);
  }

  const native = heard ? langInfo(heard) : null;
  const appChoices = heard === 'en' || !heard ? ['en', 'ta'] : [heard, 'en'];

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[520px] flex-col gap-5 px-6 pt-12 pb-8">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span className="flex size-10 items-center justify-center rounded-xl bg-primary text-on-primary"><Mic size={22} aria-hidden /></span>
          <span className="text-xl font-bold">{t('app.name')}</span>
        </div>
        <Button size="sm" onClick={() => speak(`${t('welcome.title')} ${t('welcome.body')}`, lang)}><Volume2 size={20} aria-hidden />{t('c.readAloud')}</Button>
      </div>

      <div className="flex flex-col gap-3">
        <h1 className="m-0 text-[2rem] leading-tight font-bold tracking-tight">{t('welcome.title')}</h1>
        <p className="m-0 text-lg text-muted">{t('welcome.body')}</p>
      </div>

      <section className="flex flex-col gap-4 rounded-3xl border border-line bg-surface p-5">
        <Label>{t('welcome.quickSetup')}</Label>
        <div className="flex items-center gap-4">
          <button onClick={onMic} disabled={phase === 'detecting'} aria-label={phase === 'listening' ? t('rec.stop') : t('welcome.tapSay')}
            className="flex size-[72px] shrink-0 items-center justify-center rounded-full text-white shadow-[0_0_0_8px_var(--color-lav-soft)] cursor-pointer disabled:opacity-60"
            style={{ background: phase === 'listening' ? '#1F1F1F' : 'radial-gradient(circle at 35% 30%, #7A6FC4, #4B3F8F 70%)' }}>
            {phase === 'detecting' ? <Loader2 className="animate-spin" size={30} /> : phase === 'listening' ? <Square size={26} fill="currentColor" /> : <Mic size={32} />}
          </button>
          <span className="text-lg leading-snug font-semibold" aria-live="polite">
            {phase === 'listening' ? t('welcome.listening') : phase === 'detecting' ? t('welcome.detecting') : t('welcome.tapOnce')}
          </span>
        </div>
        {phase === 'listening' && <Waveform levels={rec.levels.slice(-24)} height={40} />}

        {phase === 'failed' && <p className="m-0 rounded-2xl bg-warn px-4 py-3 text-base text-warn-ink">{t('welcome.detectFailed')}</p>}

        {native && phase === 'detected' && (
          <div className="flex items-center gap-3.5 rounded-[20px] border-2 border-primary bg-lav-soft px-4 py-3.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary"><Check size={18} strokeWidth={3} /></span>
            <span className="flex flex-col">
              <Label>{byVoice ? t('welcome.weHeard') : t('set.speechLang')}</Label>
              <span className="text-2xl font-bold">{native.native}{native.code !== 'en' && <span className="ml-2 text-[1.0625rem] font-semibold text-lav-ink">· {native.english}</span>}</span>
            </span>
          </div>
        )}

        {phase === 'detected' && heard && heard !== 'en' && UI_LANGS.includes(heard) && (
          <VoiceBar phase={voice.phase} levels={voice.levels} hint={t('welcome.askContinue', { lang: native?.native ?? '' })} message={null} onMic={answerContinue} onDone={voice.finish} />
        )}
        {phase === 'detected' && (
          <div className="flex flex-col gap-2">
            <Label>{t('welcome.appLanguage')}</Label>
            <div className="grid grid-cols-2 gap-2.5">
              {appChoices.map((code) => {
                const selected = uiPick ? uiPick === code : settings.appLang === code;
                return (
                  <button key={code} aria-pressed={selected} onClick={() => { stopConversation(); setUiPick(code); updateSettings({ appLang: UI_LANGS.includes(code) ? code : 'en' }); }}
                    className={`min-h-13 rounded-2xl text-lg font-bold cursor-pointer ${selected ? 'border-[2.5px] border-primary bg-lav-soft' : 'border-[1.5px] border-line-strong bg-surface'}`}>
                    {langInfo(code).native}
                  </button>
                );
              })}
            </div>
            {heard && uiPick === heard && !UI_LANGS.includes(heard) && <p className="m-0 text-[0.9375rem] text-muted">{t('welcome.needsKey', { lang: langInfo(heard).english })}</p>}
          </div>
        )}
      </section>

      {picking && (
        <section className="flex flex-col gap-2" aria-label={t('welcome.chooseLanguage')}>
          <Label>{t('welcome.chooseLanguage')}</Label>
          <div className="grid grid-cols-2 gap-2.5">
            {LANGUAGES.map((l) => (
              <button key={l.code} onClick={() => choose(l.code)}
                className="flex min-h-[60px] flex-col items-start justify-center rounded-2xl border-[1.5px] border-line-strong bg-surface px-4 text-left cursor-pointer hover:bg-soft">
                <span className="text-lg font-bold">{l.native}</span>
                {l.native !== l.english && <span className="text-sm text-muted">{l.english}</span>}
              </button>
            ))}
          </div>
        </section>
      )}

      <div className="flex-1" />

      <div className="flex flex-col gap-2.5">
        <Button variant="primary" size="lg" onClick={() => begin('/record?auto=1')}><Mic size={26} aria-hidden />{t('welcome.startRecording')}</Button>
        {!picking && (
          <button onClick={() => setPicking(true)} className="min-h-11 text-base font-semibold text-primary underline cursor-pointer">
            {phase === 'detected' ? t('welcome.notRight') : t('welcome.skipSetup')}
          </button>
        )}
        <p className="m-0 text-center text-[0.9375rem] text-muted">{t('welcome.micNote')}<br />{t('welcome.storageNote')}</p>
      </div>

      <ProblemSheet open={rec.error === 'denied' || rec.error === 'unsupported' || rec.error === 'failed'}
        icon={<MicOff size={28} />} title={t(rec.error === 'denied' ? 'p.deniedTitle' : 'p.unsupportedTitle')}
        body={t('welcome.detectFailed')} onClose={() => { rec.setError(null); setPicking(true); }}
        actions={<Button variant="primary" onClick={() => { rec.setError(null); setPicking(true); }}>{t('welcome.chooseLanguage')}</Button>} />
    </div>
  );
}
