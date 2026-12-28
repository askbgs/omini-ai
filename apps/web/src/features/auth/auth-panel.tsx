'use client';
import { LOCALES, type Locale } from '@omniai/shared';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { LANGUAGE_NAMES, useSwitchLanguage } from '@/components/language';
import { Logo } from '@/components/logo';
import { cn } from '@/lib/utils';

const TAGLINE: Record<Locale, string> = {
  en: 'One platform. Every AI.',
  ta: 'ஒரே தளம். எல்லா AI-யும்.',
  si: 'එක වේදිකාවක්. සියලු AI.',
};

/** The tagline in all three languages doubles as the language switch. */
export function AuthPanel({ children }: { children: ReactNode }) {
  const locale = useLocale();
  const t = useTranslations('common');
  const { switchTo, pending } = useSwitchLanguage();
  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr] lg:grid-cols-[1.25fr_1fr] lg:grid-rows-1">
      <aside className="flex flex-col justify-between gap-5 bg-fill px-5 py-5 text-on-fill sm:px-8 lg:p-12">
        <Logo solid />
        <div role="group" aria-label={t('language')} className="flex gap-2 lg:flex-col lg:gap-9">
          {LOCALES.map((l) => (
            <button
              key={l} type="button" lang={l} aria-pressed={l === locale} disabled={pending} onClick={() => switchTo(l)}
              className={cn(
                'rounded-xl px-3.5 py-2 text-left outline-on-fill transition-opacity lg:rounded-none lg:p-0',
                l === locale ? 'bg-on-fill text-fill lg:bg-transparent lg:text-on-fill' : 'bg-on-fill/10 lg:bg-transparent lg:opacity-55 lg:hover:opacity-100',
              )}
            >
              <span className="hidden whitespace-nowrap text-[clamp(1.75rem,3.1vw,3.5rem)] font-extrabold leading-[1.25] tracking-tight lg:block">{TAGLINE[l]}</span>
              <span className="text-sm font-semibold lg:mt-1.5 lg:block lg:text-base">{LANGUAGE_NAMES[l]}</span>
            </button>
          ))}
        </div>
        <span className="hidden lg:block" />
      </aside>
      <main className="flex items-start justify-center px-5 py-10 sm:px-8 lg:items-center">
        <div className="w-full max-w-sm">{children}</div>
      </main>
    </div>
  );
}
