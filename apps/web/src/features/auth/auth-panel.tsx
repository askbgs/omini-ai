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
const TINT: Record<Locale, string> = { en: 'text-blue', ta: 'text-cyan', si: 'text-violet' };

/** The tagline in all three languages doubles as the language switch. */
export function AuthPanel({ children }: { children: ReactNode }) {
  const locale = useLocale();
  const t = useTranslations('common');
  const { switchTo, pending } = useSwitchLanguage();
  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr] lg:grid-cols-[1.1fr_1fr] lg:grid-rows-1">
      <aside className="flex flex-col justify-between gap-6 border-b bg-panel px-5 py-5 sm:px-8 lg:border-b-0 lg:border-r lg:p-12">
        <Logo />
        <div role="group" aria-label={t('language')} className="flex gap-2 lg:flex-col lg:gap-7">
          {LOCALES.map((l) => (
            <button
              key={l} type="button" lang={l} aria-pressed={l === locale} disabled={pending} onClick={() => switchTo(l)}
              className={cn(
                'rounded-lg border px-3 py-1.5 text-left transition-colors lg:border-0 lg:p-0',
                l === locale ? cn(TINT[l], 'border-current') : 'text-muted hover:text-ink lg:opacity-55 lg:hover:opacity-100',
              )}
            >
              <span className="hidden text-[clamp(1.75rem,3vw,2.75rem)] font-bold leading-[1.3] tracking-tight lg:block">{TAGLINE[l]}</span>
              <span className="text-sm font-medium lg:mt-1 lg:block">{LANGUAGE_NAMES[l]}</span>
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
