'use client';
import { LOCALES, type Locale } from '@omniai/shared';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useSwitchLanguage } from '@/components/language';
import { LANGUAGE_NAMES } from '@/lib/languages';
import { LegalLinks } from '@/components/legal-links';
import { Logo } from '@/components/logo';
import { cn } from '@/lib/utils';
import { Orbit } from './orbit';

const TAGLINE: Record<Locale, string> = {
  en: 'One platform. Every AI.',
  ta: 'ஒரே தளம். எல்லா AI-யும்.',
  si: 'එක වේදිකාවක්. සියලු AI.',
};

/** What OmniAI does, moving, beside the sign-in forms. Phones only get the languages, so that the form comes first. */
export function AuthPanel({ children }: { children: ReactNode }) {
  const locale = useLocale();
  const t = useTranslations('common');
  const { switchTo, pending } = useSwitchLanguage();
  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr] lg:grid-cols-[1.25fr_1fr] lg:grid-rows-1">
      <aside className="flex flex-col gap-5 bg-fill px-5 py-5 text-on-fill sm:px-8 lg:sticky lg:top-0 lg:h-dvh lg:overflow-hidden lg:p-10 xl:p-12">
        <Logo solid />
        <div className="hidden min-h-0 flex-1 lg:flex"><Orbit /></div>
        <p className="hidden text-balance text-[clamp(1.75rem,3.1vw,3.5rem)] font-extrabold leading-[1.2] tracking-tight lg:block">{TAGLINE[locale as Locale]}</p>
        <div role="group" aria-label={t('language')} className="flex gap-2">
          {LOCALES.map((l) => (
            <button
              key={l} type="button" lang={l} aria-pressed={l === locale} disabled={pending} onClick={() => switchTo(l)}
              className={cn('min-h-10 rounded-xl px-3.5 text-sm font-semibold outline-on-fill', l === locale ? 'bg-on-fill text-fill' : 'bg-on-fill/10 hover:bg-on-fill/20')}
            >{LANGUAGE_NAMES[l]}</button>
          ))}
        </div>
      </aside>
      <main className="flex items-start justify-center px-5 py-10 sm:px-8 lg:items-center">
        <div className="w-full max-w-sm">{children}<LegalLinks className="mt-10 border-t pt-5" /></div>
      </main>
    </div>
  );
}
