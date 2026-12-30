'use client';
import type { Locale } from '@omniai/shared';
import type { ReactNode } from 'react';
import { setCookie } from '@/lib/utils';

/** A real address, which search engines can follow, and the choice is kept for the rest of OmniAI. */
export const LanguageLink = ({ locale, current, children, ...props }: { locale: Locale; href: string; current: boolean; className?: string; children: ReactNode }) => (
  <a {...props} lang={locale} hrefLang={locale} aria-current={current || undefined} onClick={() => setCookie('locale', locale)}>{children}</a>
);
