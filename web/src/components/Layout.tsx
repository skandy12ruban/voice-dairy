import type { ReactNode } from 'react';
import { BookOpen, House, MessageCircle, Mic, Settings as Gear } from 'lucide-react';
import { useT } from '../i18n';
import { useAppState } from '../lib/store';

type Tab = 'home' | 'memories' | 'ask' | 'settings';

export function Layout({ tab, children }: { tab: Tab | null; children: ReactNode }) {
  const { t } = useT();
  const { settings } = useAppState();
  const items: { id: Tab; label: string; icon: ReactNode; href: string }[] = [
    { id: 'home', label: t('nav.home'), icon: <House aria-hidden />, href: '/home' },
    { id: 'memories', label: t('nav.memories'), icon: <BookOpen aria-hidden />, href: '/memories' },
    { id: 'ask', label: t('nav.askLong'), icon: <MessageCircle aria-hidden />, href: '/ask' },
  ];
  const initial = settings.userName ? settings.userName.slice(0, 1).toUpperCase() : <Gear size={20} aria-hidden />;

  return (
    <div className="min-h-(--app-h) lg:flex">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh w-[250px] shrink-0 flex-col gap-6 border-r border-line bg-surface px-5 py-7 lg:flex">
        <div className="flex items-center gap-2.5">
          <span className="flex size-10 items-center justify-center rounded-xl bg-primary text-on-primary"><Mic size={22} aria-hidden /></span>
          <span className="text-xl font-bold">{t('app.name')}</span>
        </div>
        <nav aria-label={t('nav.main')} className="flex flex-col gap-1">
          <a href="#/record?auto=1" className="press flex min-h-13 items-center gap-3 rounded-[14px] px-3.5 text-[1.0625rem] font-semibold text-body no-underline hover:bg-soft">
            <Mic aria-hidden />{t('nav.record')}
          </a>
          {items.map((it) => (
            <a key={it.id} href={`#${it.href}`} aria-current={tab === it.id ? 'page' : undefined}
              className={`flex min-h-13 items-center gap-3 rounded-[14px] px-3.5 text-[1.0625rem] no-underline ${tab === it.id ? 'bg-lav-soft font-bold text-lav-ink' : 'font-semibold text-body hover:bg-soft'}`}>
              {it.icon}{it.label}
            </a>
          ))}
        </nav>
        <div className="flex-1" />
        <a href="#/settings" className="flex min-h-14 items-center gap-3 rounded-[14px] px-2.5 text-ink no-underline hover:bg-soft">
          <span className="flex size-10 items-center justify-center rounded-full bg-lav font-bold text-lav-ink">{initial}</span>
          <span className="flex flex-col"><span className="font-semibold">{settings.userName || t('nav.settings')}</span>
            {settings.userName && <span className="text-sm text-muted">{t('nav.settings')}</span>}</span>
        </a>
      </aside>

      <main key={tab} className="fade-in min-w-0 flex-1 pb-28 lg:pb-10">{children}</main>

      {/* Mobile bottom nav */}
      <nav aria-label={t('nav.main')} className="fixed inset-x-0 bottom-0 z-30 flex h-[88px] items-center border-t border-line bg-surface px-2 pb-[env(safe-area-inset-bottom)] lg:hidden">
        <NavLink active={tab === 'home'} href="/home" icon={items[0].icon} label={t('nav.home')} />
        <NavLink active={tab === 'memories'} href="/memories" icon={items[1].icon} label={t('nav.memories')} />
        <NavLink active={false} fab href="/record?auto=1" icon={<Mic aria-hidden />} label={t('nav.record')} />
        <NavLink active={tab === 'ask'} href="/ask" icon={items[2].icon} label={t('nav.ask')} />
        <NavLink active={tab === 'settings'} href="/settings" icon={<Gear aria-hidden />} label={t('nav.settings')} />
      </nav>
    </div>
  );
}

function NavLink({ active, href, icon, label, fab }: { active: boolean; href: string; icon: ReactNode; label: string; fab?: boolean }) {
  return (
    <a href={`#${href}`} aria-current={active ? 'page' : undefined}
      className={`flex min-h-14 min-w-0 flex-1 basis-0 flex-col items-center justify-center gap-1 px-0.5 text-center text-[0.75rem] leading-tight no-underline ${active ? 'font-bold text-primary' : 'font-semibold text-muted'}`}>
      {fab
        ? <span className="-mt-7 flex size-14 items-center justify-center rounded-full bg-primary text-on-primary shadow-[0_0_0_6px_var(--color-surface)]">{icon}</span>
        : <span className={`flex h-8 w-12 items-center justify-center rounded-full transition-colors duration-200 ${active ? 'bg-lav-soft text-primary' : ''}`}>{icon}</span>}
      {label}
    </a>
  );
}

/** Page header that stays pinned under the status bar; bleeds to the Page edges so content scrolls under it. */
export const stickyHeader = 'sticky top-[env(safe-area-inset-top)] z-20 -mx-5 bg-ivory px-5 py-2 sm:-mx-8 sm:px-8';

/** Action bar pinned to the bottom of full-screen pages (no tab bar); content fades out under it. */
export const stickyFooter = 'sticky bottom-0 z-10 -mx-5 mt-2 bg-gradient-to-t from-ivory from-70% to-transparent px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:-mx-8 sm:px-8';

/** Page container: narrow column on phones, roomy on desktop. */
export const Page = ({ children, wide, className = '' }: { children: ReactNode; wide?: boolean; className?: string }) => (
  <div className={`mx-auto flex w-full flex-col gap-5 px-5 pt-12 sm:px-8 lg:pt-10 ${wide ? 'max-w-[1180px]' : 'max-w-[760px]'} ${className}`}>{children}</div>
);
