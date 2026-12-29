import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { cn } from '@/lib/utils';

export const LEGAL_PAGES = ['terms', 'privacy', 'refunds'] as const;
/** On every page that visitors and buyers see. */
export function LegalLinks({ className }: { className?: string }) {
  const t = useTranslations('legal');
  return <nav aria-label={t('nav')} className={cn('flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted', className)}>{LEGAL_PAGES.map((p) => <Link key={p} href={`/${p}`} className="underline-offset-4 hover:text-ink hover:underline">{t(p)}</Link>)}</nav>;
}
