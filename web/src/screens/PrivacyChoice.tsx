import { useEffect, useState } from 'react';
import { Building2, ChevronLeft, Languages, Loader2, type LucideIcon, Server, Smartphone, Sparkles } from 'lucide-react';
import { type Key, useT } from '../i18n';
import { Button, Card, IconButton, Sheet, toast } from '../components/ui';
import { ReadAloud } from '../components/ReadAloud';
import { prewarm } from '../lib/tts';
import { LANGUAGES, UI_LANGS } from '../lib/languages';
import { updateSettings, useAppState } from '../lib/store';
import { type Privacy, type SwitchResult, choosePrivacy } from '../lib/sync';

const CHOICES: { v: Privacy; lines: [LucideIcon, Key][] }[] = [
  { v: 'standard', lines: [[Server, 'privacy.standard.where'], [Building2, 'privacy.standard.who'], [Sparkles, 'privacy.standard.words']] },
  { v: 'private', lines: [[Smartphone, 'privacy.private.where'], [Building2, 'privacy.private.who'], [Sparkles, 'privacy.private.words']] },
];

export function PrivacyOptions({ value, onChange }: { value: Privacy; onChange: (v: Privacy) => void }) {
  const { t } = useT();
  return (
    <div role="radiogroup" aria-label={t('privacy.title')} className="flex flex-col gap-3">
      {CHOICES.map(({ v, lines }) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
          className={`press flex flex-col gap-2.5 rounded-[20px] p-4 text-left text-ink cursor-pointer ${value === v ? 'border-[2.5px] border-primary bg-lav-soft' : 'border-[1.5px] border-line-strong bg-surface'}`}>
          <span className="flex items-center justify-between gap-3 text-xl font-bold">
            {t(`privacy.${v}`)}
            <span aria-hidden className={`size-6 shrink-0 rounded-full ${value === v ? 'border-[7px] border-primary bg-surface' : 'border-2 border-muted'}`} />
          </span>
          {lines.map(([Icon, key]) => (
            <span key={key} className="flex gap-2.5 text-base leading-snug text-body"><Icon size={20} className="mt-0.5 shrink-0 text-primary" aria-hidden />{t(key)}</span>
          ))}
        </button>
      ))}
    </div>
  );
}

/** During onboarding (onBack/onChosen given) it comes right after the language is found, in that language, so it has a
 *  back button instead of a language picker. Shown alone, it asks people who set the app up before this choice existed. */
export function PrivacyChoice({ onBack, onChosen }: { onBack?: () => void; onChosen?: () => void } = {}) {
  const { t, lang } = useT();
  const { settings, memories } = useAppState();
  const [choice, setChoice] = useState<Privacy>('standard');
  const returning = settings.onboarded || memories.length > 0;

  useEffect(() => {
    Object.assign(document.documentElement.dataset, { theme: settings.theme, size: settings.textSize });
    document.documentElement.lang = lang;
  }, [settings.theme, settings.textSize, lang]);

  const spoken = [...(returning ? ['privacy.returning'] : []), 'privacy.setup.label', `privacy.setup.${choice}`, 'privacy.changeLater'].map((k) => t(k as Key));
  useEffect(() => prewarm(spoken), [lang, choice]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="fade-in mx-auto flex min-h-(--app-h) w-full max-w-[520px] flex-col gap-5 px-6 pt-12 pb-8">
      <div className="flex items-center justify-between gap-3">
        {onBack ? <IconButton label={t('c.back')} onClick={onBack}><ChevronLeft size={24} /></IconButton> : (
        <label className="flex min-h-12 items-center gap-2 rounded-full border-[1.5px] border-line-strong bg-surface px-4 text-ink focus-within:outline-2 focus-within:outline-primary">
          <Languages size={20} aria-hidden />
          <select aria-label={t('set.appLang')} value={lang} className="min-h-12 bg-surface text-lg font-semibold text-ink outline-none"
            onChange={(e) => updateSettings({ appLang: e.target.value, ...(returning ? {} : { speechLang: e.target.value }) })}>
            {UI_LANGS.map((code) => <option key={code} value={code}>{LANGUAGES.find((l) => l.code === code)!.native}</option>)}
          </select>
        </label>
        )}
        <ReadAloud text={spoken.join(' ')} />
      </div>
      <h1 className="m-0 text-[2rem] leading-tight font-bold tracking-tight">{t('privacy.title')}</h1>
      {returning && <p className="m-0 text-lg text-muted">{t('privacy.returning')}</p>}
      <Card className="flex flex-col gap-3 p-5">
        <label className="flex min-h-12 cursor-pointer items-center gap-4">
          <input type="checkbox" checked={choice === 'standard'} aria-describedby="privacy-now" onChange={(e) => setChoice(e.target.checked ? 'standard' : 'private')}
            className="size-8 shrink-0 cursor-pointer accent-[var(--color-primary)]" />
          <span className="text-xl leading-snug font-bold">{t('privacy.setup.label')}</span>
        </label>
        <p id="privacy-now" aria-live="polite" className="m-0 text-lg leading-snug text-body">{t(`privacy.setup.${choice}`)}</p>
      </Card>
      <p className="m-0 text-base text-muted">{t('privacy.changeLater')}</p>
      <details className="text-base text-body">
        <summary className="flex min-h-12 cursor-pointer items-center font-semibold text-primary">{t('privacy.setup.more')}</summary>
        <div className="flex flex-col gap-4 pt-2">
          {CHOICES.map(({ v, lines }) => (
            <div key={v} className="flex flex-col gap-1.5">
              <h2 className="m-0 text-lg font-bold text-ink">{t(`privacy.${v}`)}</h2>
              {lines.map(([, key]) => <p key={key} className="m-0">{t(key)}</p>)}
            </div>
          ))}
          <p className="m-0">{t('privacy.lostPhone')} {t('privacy.map')}</p>
        </div>
      </details>
      <div className="mt-auto"><Button variant="primary" size="lg" className="w-full" onClick={() => void choosePrivacy(choice).then((r) => r.ok && onChosen?.())}>{t('c.continue')}</Button></div>
    </div>
  );
}

export function PrivacySwitch({ to, onClose }: { to: Privacy | null; onClose: () => void }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Extract<SwitchResult, { ok: false }>['reason'] | null>(null);
  if (!to) return null;

  const close = () => { setProblem(null); onClose(); };
  const move = async () => {
    setBusy(true);
    setProblem(null);
    const result = await choosePrivacy(to);
    setBusy(false);
    if (!result.ok) return setProblem(result.reason);
    toast(t(`privacy.now.${to}`));
    close();
  };

  return (
    <Sheet open onClose={busy ? undefined : close} label={t(`privacy.to.${to}.title`)}>
      <h2 className="m-0 text-[1.375rem] font-bold">{t(`privacy.to.${to}.title`)}</h2>
      <p className="mt-2 mb-4 text-lg text-body">{t(`privacy.to.${to}.body`)}</p>
      <div aria-live="polite">
        {busy && <p className="m-0 mb-4 flex items-center gap-2 text-base font-semibold text-primary"><Loader2 size={20} className="shrink-0 animate-spin" aria-hidden />{t('privacy.checking')}</p>}
        {problem && <p className="m-0 mb-4 rounded-2xl bg-warn px-4 py-3 text-base font-semibold text-warn-ink">{t(`privacy.failed.${problem}`)}</p>}
      </div>
      <div className="flex flex-col gap-3">
        <Button variant="primary" disabled={busy} onClick={move}>{t(problem ? 'c.tryAgain' : `privacy.to.${to}.do`)}</Button>
        <Button disabled={busy} onClick={close}>{t('c.cancel')}</Button>
      </div>
    </Sheet>
  );
}
