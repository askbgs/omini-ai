import { LOCALES, type Locale } from '@omniai/shared';
import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { LegalLinks } from '@/components/legal-links';
import { Logo } from '@/components/logo';
import { buttonStyles } from '@/components/ui/button-styles';
import { LANGUAGE_NAMES } from '@/lib/languages';
import { platform } from '@/lib/server';
import { sitePath, type SitePage } from '@/lib/site';
import { cn } from '@/lib/utils';
import { LanguageLink } from './language-link';

/** On yellow, buttons are black. */
export const DARK = 'bg-on-fill text-fill hover:bg-black';
export const WRAP = 'mx-auto w-full max-w-7xl px-5 sm:px-8';

async function Languages({ page, className, on, off }: { page: SitePage; className?: string; on: string; off: string }) {
  const [t, locale] = await Promise.all([getTranslations('common'), getLocale()]);
  return (
    <nav aria-label={t('language')} className={cn('flex flex-wrap gap-1', className)}>
      {LOCALES.map((l: Locale) => <LanguageLink key={l} locale={l} href={sitePath(page, l)} current={l === locale} className={cn('inline-flex min-h-10 items-center rounded-xl px-3 text-sm font-semibold', l === locale ? on : off)}>{LANGUAGE_NAMES[l]}</LanguageLink>)}
    </nav>
  );
}

/** Head and foot of the pages for visitors. All links are plain ones: these pages load only their own texts. */
export async function SiteFrame({ page, signedIn, hero, children }: { page: SitePage; signedIn: boolean; /** Stands on yellow, together with the menu. */ hero: ReactNode; children: ReactNode }) {
  const [t, locale, open] = await Promise.all([getTranslations('site'), getLocale() as Promise<Locale>, platform()]), home = sitePath('/home', locale);
  const link = 'inline-flex min-h-10 items-center rounded-xl px-3 text-sm font-semibold hover:bg-on-fill/10', s = open?.seller;
  const place = [s?.name, s?.city, s?.country].filter(Boolean).join(', ');
  return (
    <div className="min-h-dvh overflow-x-clip">
      <div className="bg-fill text-on-fill [&_:focus-visible]:outline-on-fill">
        <header className={cn(WRAP, 'flex flex-wrap items-center gap-x-2 gap-y-1 py-4')}>
          <a href={signedIn ? '/home' : home} aria-label="OmniAI" className="mr-auto lg:mr-6"><Logo solid /></a>
          <nav aria-label={t('menu')} className="order-last flex lg:order-none lg:mr-auto">
            <a href={`${page === '/home' ? '' : signedIn ? '/home' : home}#features`} className={cn(link, 'max-lg:-ml-3')}>{t('features')}</a>
            <a href={sitePath('/pricing', locale)} aria-current={page === '/pricing' ? 'page' : undefined} className={cn(link, 'aria-[current]:underline aria-[current]:decoration-2 aria-[current]:underline-offset-8')}>{t('prices')}</a>
          </nav>
          <Languages page={page} className="order-last ml-auto max-sm:hidden lg:order-none lg:ml-0 lg:mr-3" on="bg-on-fill/10" off="hover:bg-on-fill/10" />
          {signedIn ? <a href="/" className={cn(buttonStyles(), DARK)}>{t('open')}</a> : <><a href="/login" className={link}>{t('login')}</a>{open?.registration !== false && <a href="/register" className={cn(buttonStyles(), DARK, 'max-sm:hidden')}>{t('start')}</a>}</>}
          <Languages page={page} className="order-last -ml-3 w-full sm:hidden" on="bg-on-fill/10" off="hover:bg-on-fill/10" />
        </header>
        {hero}
      </div>
      <main>{children}</main>
      <footer className="border-t">
        <div className={cn(WRAP, 'flex flex-wrap items-center justify-between gap-x-10 gap-y-6 py-10')}>
          <div><Logo />{place && <p className="mt-2 text-sm text-muted">{place}</p>}</div>
          <LegalLinks />
          <Languages page={page} on="bg-panel" off="text-muted hover:text-ink" />
        </div>
      </footer>
    </div>
  );
}
