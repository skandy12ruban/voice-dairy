import { useEffect, useState } from 'react';
import { ChevronDown, KeyRound, ShieldCheck } from 'lucide-react';
import { type Key, useT } from '../i18n';
import { Button, Card, ConfirmSheet, Label, ToggleRow, toast } from '../components/ui';
import { stickyHeader } from '../components/Layout';
import { LANGUAGES, UI_LANGS } from '../lib/languages';
import { deleteAll, startOver, updateSettings, useAppState } from '../lib/store';
import { decrypt, encrypt, isEncrypted, restore, snapshot } from '../lib/backup';
import { hasPin, useUnlocked } from '../lib/pin';
import { PasswordSheet } from '../components/PasswordSheet';
import { PinSheet } from '../components/PinSheet';
import { LockAndReminder } from '../components/LockAndReminder';
import { engineStatus } from '../lib/transcribe';
import { type ModelState, OfflineWhisper, modelState } from '../lib/offlineAsr';
import { type VoiceStatus, voiceStatus } from '../lib/tts';
import { download } from './MemoryDetail';
import { memoryToText } from '../lib/shareText';
import { type Privacy, useSyncStatus } from '../lib/sync';
import { PrivacyOptions, PrivacySwitch } from './PrivacyChoice';

const ABOUT: Record<Privacy, Key[]> = {
  standard: ['privacy.about.standard1', 'privacy.about.standard2', 'privacy.about.standard3', 'privacy.about.standard4', 'privacy.about.standard5', 'privacy.about.standard6'],
  private: ['privacy.about.private1', 'privacy.about.private2', 'privacy.about.private3', 'privacy.about.private4', 'privacy.about.private5'],
};

function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: { v: T; label: string; style?: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="grid gap-2" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button key={o.v} role="radio" aria-checked={value === o.v} onClick={() => onChange(o.v)}
          className={`min-h-13 rounded-[14px] font-semibold cursor-pointer ${o.style ?? 'text-base'} ${value === o.v ? 'border-[2.5px] border-primary bg-lav-soft font-bold' : 'border-[1.5px] border-line-strong bg-surface'}`}>{o.label}</button>
      ))}
    </div>
  );
}

export function Settings() {
  const { t } = useT();
  const { settings, memories } = useAppState();
  const [status, setStatus] = useState<Awaited<ReturnType<typeof engineStatus>> | null>(null);
  // The saved choice when the server still offers it (Sarvam without its key falls back to Whisper).
  const chosenEngine = settings.speechEngine && status?.engines.includes(settings.speechEngine) ? settings.speechEngine : 'whisper';
  const online = status?.engine === 'google' ? 'google' : 'sarvam'; // the service that answers first when there is no Sarvam key
  const [storage, setStorage] = useState<string | null>(null);
  const [voice, setVoice] = useState<VoiceStatus | null>(null);
  const [model, setModel] = useState<ModelState | null>(null); // null: this build has no on-device speech (browsers)
  const [pct, setPct] = useState(0);
  const [confirmAll, setConfirmAll] = useState(false);
  const [confirmStartOver, setConfirmStartOver] = useState(false);
  const [password, setPassword] = useState<'make' | { file: Parameters<typeof decrypt>[0] } | null>(null);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [switchTo, setSwitchTo] = useState<Privacy | null>(null);
  const copy = useSyncStatus();
  const mode: Privacy = settings.privacy === 'standard' ? 'standard' : 'private';
  const about = [...ABOUT[mode], 'privacy.lostPhone' as const];
  const [pinStep, setPinStep] = useState<{ then: () => void } | 'change' | 'new' | null>(null);
  const unlocked = useUnlocked();
  // Exports hold the hidden memories, so they need the PIN first; otherwise anyone holding the phone could read them out.
  const guarded = (action: () => void) => () => (memories.some((m) => m.status === 'hidden') && hasPin() && !unlocked ? setPinStep({ then: action }) : action());
  const pinOpen = pinStep !== null;

  useEffect(() => {
    engineStatus().then(setStatus);
    voiceStatus().then(setVoice);
  }, [mode]);
  useEffect(() => {
    modelState().then(setModel);
    navigator.storage?.estimate?.().then((e) => e.usage != null && setStorage(`${(e.usage / 1024 / 1024).toFixed(1)} MB`)).catch(() => {});
  }, []);

  const weekAgo = Date.now() - 7 * 864e5;
  const savedThisWeek = memories.filter((m) => +new Date(m.createdAt) > weekAgo).length;
  const rated = settings.helpfulYes + settings.helpfulNo;

  async function getModel() {
    setModel('downloading'); setPct(0);
    const h = await OfflineWhisper.addListener('progress', (e) => setPct(Math.round(e.fraction * 100)));
    try {
      await OfflineWhisper.download();
      setModel('ready');
    } catch {
      toast(t('set.offline.failed'));
      setModel('missing');
    } finally {
      h.remove();
    }
  }

  return (
    <div className="fade-in mx-auto flex w-full max-w-[640px] flex-col gap-4 px-5 pt-12 pb-10 sm:px-8 lg:pt-10">
      <header className={stickyHeader}><h1 className="m-0 min-w-0 text-[1.75rem] font-bold sm:text-[2rem]">{t('set.title')}</h1></header>

      <Card className="flex flex-col gap-3 p-4">
        <label className="flex flex-col gap-2"><Label>{t('set.name')}</Label>
          <input value={settings.userName} onChange={(e) => updateSettings({ userName: e.target.value.slice(0, 40) })}
            className="min-h-13 rounded-[14px] border-[1.5px] border-line-strong bg-surface px-4 text-lg text-ink outline-none focus:border-primary" />
        </label>
      </Card>

      <Card className="flex flex-col gap-4 p-4">
        <label className="flex flex-col gap-2"><Label>{t('set.speechLang')}</Label>
          <select value={settings.speechLang} onChange={(e) => updateSettings({ speechLang: e.target.value })}
            className="min-h-13 rounded-[14px] border-[1.5px] border-line-strong bg-surface px-3 text-lg text-ink">
            {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.native}{l.native !== l.english ? ` · ${l.english}` : ''}</option>)}
          </select>
        </label>
        <div className="flex flex-col gap-2"><Label>{t('set.appLang')}</Label>
          <Seg label={t('set.appLang')} value={settings.appLang} onChange={(v) => updateSettings({ appLang: v })}
            options={UI_LANGS.map((c) => ({ v: c, label: LANGUAGES.find((l) => l.code === c)!.native }))} />
          <p className="m-0 text-sm text-muted">{t('set.uiLangNote')}</p>
        </div>
        <div className="flex flex-col gap-2"><Label>{t('set.textSize')}</Label>
          <Seg label={t('set.textSize')} value={settings.textSize} onChange={(v) => updateSettings({ textSize: v })}
            options={[{ v: 'md', label: 'Aa', style: 'text-base' }, { v: 'lg', label: 'Aa', style: 'text-xl' }, { v: 'xl', label: 'Aa', style: 'text-2xl' }]} />
        </div>
        <div className="flex flex-col gap-2"><Label>{t('set.theme')}</Label>
          <Seg label={t('set.theme')} value={settings.theme} onChange={(v) => updateSettings({ theme: v })}
            options={[{ v: 'light', label: t('set.light') }, { v: 'dark', label: t('set.dark') }]} />
        </div>
        <ToggleRow label={t('set.handsFree')} note={t('set.handsFreeNote')} checked={settings.handsFree} onChange={(on) => updateSettings({ handsFree: on })} />
        <ToggleRow label={t('set.diaryStyle')} note={t('set.diaryStyleNote')} checked={settings.diaryStyle} onChange={(on) => updateSettings({ diaryStyle: on })} />
      </Card>

      <Card className="flex flex-col gap-2 p-4">
        <Label>{t('set.lockAndRemind')}</Label>
        <LockAndReminder />
      </Card>

      <Card className="flex flex-col gap-1.5 p-4">
        <Label>{t('set.engine')}</Label>
        {status && status.engines.length > 1 && (
          <label className="flex flex-col gap-1.5">
            <span className="text-[0.9375rem] text-muted">{t('set.engine.pick')}</span>
            <select value={chosenEngine} onChange={(e) => updateSettings({ speechEngine: e.target.value as 'sarvam' | 'whisper' })}
              className="min-h-13 rounded-[14px] border-[1.5px] border-line-strong bg-surface px-3 text-lg text-ink">
              {status.engines.map((e) => <option key={e} value={e}>{t(`set.engine.opt.${e === 'whisper' ? e : online}` as Key)}</option>)}
            </select>
            <span className="text-[0.9375rem] text-muted">{t(`set.engine.note.${chosenEngine === 'whisper' ? 'whisper' : online}` as Key)}</span>
          </label>
        )}
        <span className="text-base font-semibold">{status ? t(`set.engine.${status.engine === 'offline' && model === 'ready' && !navigator.onLine ? 'device' : chosenEngine === 'whisper' && status.engine !== 'offline' ? 'local' : status.engine}` as Key) : '…'}</span>
        <span className="text-[0.9375rem] text-muted">{t(mode === 'private' ? 'privacy.speech' : 'set.wisprNote')}</span>
        <span className="mt-2"><Label>{t('set.voice')}</Label></span>
        <span className="text-base font-semibold">{voice ? t(`set.voice.${voice}` as Key) : '…'}</span>
        <Seg label={t('set.readWith')} value={settings.voice ?? 'dhvani'} onChange={(v) => updateSettings({ voice: v })}
          options={[{ v: 'dhvani', label: t('set.readWith.dhvani') }, { v: 'device', label: t('set.readWith.device') }]} />
        <span className="mt-2"><Label>{t('set.understanding')}</Label></span>
        <span className="text-base font-semibold">{mode === 'private' ? t('privacy.understanding') : status ? t(`set.understanding.${status.understanding}` as Key) : '…'}</span>
      </Card>

      {model && (
        <Card className="flex flex-col gap-2 p-4">
          <Label>{t('set.offline')}</Label>
          <span className="text-base" aria-live="polite">
            {model === 'downloading' ? t('set.offline.downloading', { pct }) : t(`set.offline.${model}`, { mb: 190 })}
          </span>
          {model === 'missing' && <Button variant="primary" onClick={getModel}>{t('set.offline.download')}</Button>}
          {model === 'ready' && <Button onClick={() => OfflineWhisper.remove().then(() => setModel('missing'))}>{t('set.offline.remove')}</Button>}
        </Card>
      )}

      <Card className="flex flex-col gap-3 p-4">
        <Label>{t('privacy.title')}</Label>
        <PrivacyOptions value={mode} onChange={(v) => v !== mode && setSwitchTo(v)} />
        {copy !== 'phone' && <span className="text-[0.9375rem] text-muted" aria-live="polite">{t(`privacy.copy.${copy}`)}</span>}
      </Card>
      <PrivacySwitch to={switchTo} onClose={() => setSwitchTo(null)} />

      <section className="flex flex-col gap-2 rounded-[20px] bg-sage p-4 text-sage-ink">
        <span className="flex items-center gap-2 text-[1.0625rem] font-bold"><ShieldCheck size={20} aria-hidden />{t('set.privacyTitle')}</span>
        {/* The headline point; the rest on request, so the page isn't a wall of text. */}
        {(privacyOpen ? about : about.slice(0, 1)).map((k) => <p key={k} className="m-0 text-[0.9375rem]">{t(k)}</p>)}
        <button type="button" aria-expanded={privacyOpen} onClick={() => setPrivacyOpen(!privacyOpen)}
          className="flex min-h-11 cursor-pointer items-center gap-1 self-start bg-transparent text-[0.9375rem] font-semibold text-sage-ink underline">
          {t(privacyOpen ? 'c.showLess' : 'c.showMore')}<ChevronDown size={18} className={privacyOpen ? 'rotate-180' : ''} aria-hidden />
        </button>
      </section>

      <Card className="flex flex-col gap-2 p-4">
        <Label>{t('set.usage')}</Label>
        <Row k={t('set.usageMemories')} v={savedThisWeek} />
        <Row k={t('set.usageAsked')} v={settings.asked} />
        <Row k={t('set.usageHelpful')} v={rated ? `${Math.round((settings.helpfulYes / rated) * 100)}%` : '–'} />
        {storage && <Row k={t('set.storage')} v={storage} />}
      </Card>

      <Card className="flex flex-col gap-2.5 p-4">
        <Label>{t('set.data')}</Label>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <Button onClick={guarded(() => setPassword('make'))}><KeyRound size={18} aria-hidden />{t('set.exportJson')}</Button>
          <Button onClick={guarded(() => download('voice-diary.txt', new Blob([memories.map(memoryToText).join('\n\n----------\n\n')], { type: 'text/plain' })))}>{t('set.exportTxt')}</Button>
        </div>
        <label className="press inline-flex min-h-14 cursor-pointer items-center justify-center rounded-[18px] border-[1.5px] border-line-strong bg-surface px-5 text-[1.0625rem] font-semibold text-ink hover:bg-soft focus-within:outline-2 focus-within:outline-primary">
          {t('set.importJson')}
          <input type="file" accept="application/json,.json" className="sr-only" onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            try {
              const data = JSON.parse(await file.text());
              if (isEncrypted(data)) setPassword({ file: data });
              else toast(t('set.imported', { n: await restore(data) })); // older, unencrypted backups
            } catch {
              toast(t('set.importFailed'));
            }
          }} />
        </label>
        <p className="m-0 text-sm text-muted">{t('set.importNote')}</p>
        {hasPin() && <Button onClick={() => setPinStep('change')}>{t('pin.change')}</Button>}
        <Button variant="danger" onClick={() => setConfirmAll(true)}>{t('set.deleteAll')}</Button>
        <Button variant="danger" onClick={() => setConfirmStartOver(true)}>{t('set.startOver')}</Button>
      </Card>

      <PasswordSheet open={password !== null} choose={password === 'make'} onClose={() => setPassword(null)} onSubmit={async (pw) => {
        if (password === 'make') {
          const file = await encrypt(await snapshot(), pw);
          download(`voice-diary-backup-${new Date().toISOString().slice(0, 10)}.json`, new Blob([JSON.stringify(file)], { type: 'application/json' }));
          toast(t('backup.made'));
        } else if (password) {
          const data = await decrypt(password.file, pw); // throws on a wrong password: the sheet says so
          try { toast(t('set.imported', { n: await restore(data) })); } catch { toast(t('set.importFailed')); }
        }
        setPassword(null);
      }} />

      {/* Change PIN: the current one first, then the new one twice. */}
      <PinSheet open={pinOpen && pinStep !== 'new'} onClose={() => setPinStep(null)}
        onUnlock={() => { if (pinStep === 'change') setPinStep('new'); else { const s = pinStep; setPinStep(null); if (s && typeof s === 'object') s.then(); } }} />
      <PinSheet open={pinStep === 'new'} create onClose={() => setPinStep(null)} onUnlock={() => { setPinStep(null); toast(t('pin.changed')); }} />

      <ConfirmSheet open={confirmStartOver} title={t('set.startOverTitle')} body={t('privacy.startOverBody')} confirmLabel={t('set.startOver')}
        onCancel={() => setConfirmStartOver(false)} onConfirm={startOver} />

      <ConfirmSheet open={confirmAll} title={t('set.deleteAllTitle')} body={t('privacy.deleteAllBody')} confirmLabel={t('c.delete')}
        onCancel={() => setConfirmAll(false)} onConfirm={async () => { setConfirmAll(false); toast(t((await deleteAll()) ? 'c.done' : 'privacy.deleteLater')); }} />
    </div>
  );
}

const Row = ({ k, v }: { k: string; v: string | number }) => (
  <div className="flex items-center justify-between gap-3 border-b border-line py-2 last:border-0"><span className="text-base">{k}</span><span className="font-bold tabular-nums">{v}</span></div>
);
