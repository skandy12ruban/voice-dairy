import { HeartHandshake, Phone } from 'lucide-react';
import { useT } from '../i18n';
import { HELPLINES } from '../lib/safety';

/** Shown when a memory or question sounds like the person may harm themselves: warm words and free helplines. */
export function SupportCard() {
  const { t } = useT();
  return (
    <section role="note" className="flex flex-col gap-3 rounded-[20px] bg-sage p-4 text-sage-ink">
      <span className="flex items-center gap-2 text-[1.0625rem] font-bold"><HeartHandshake size={20} aria-hidden />{t('safety.title')}</span>
      <p className="m-0 text-base">{t('safety.body')}</p>
      <div className="flex flex-col gap-2">
        {HELPLINES.map((h) => (
          <a key={h.number} href={`tel:${h.number}`}
            className="flex min-h-14 items-center gap-3 rounded-2xl bg-surface px-4 font-semibold text-ink no-underline">
            <Phone size={18} aria-hidden /><span className="flex-1">{t(h.key)}</span><span className="tabular-nums">{h.number}</span>
          </a>
        ))}
      </div>
    </section>
  );
}
