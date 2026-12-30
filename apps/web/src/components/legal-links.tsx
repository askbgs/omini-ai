import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

export const LEGAL_PAGES = ['terms', 'privacy', 'refunds'] as const;
/** On every page that visitors and buyers see. Plain links: pages for visitors load only their own texts, so leaving them has to be a real page load. */
export function LegalLinks({ className }: { className?: string }) {
  const t = useTranslations('legal');
  return <nav aria-label={t('nav')} className={cn('flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted', className)}>{LEGAL_PAGES.map((p) => <a key={p} href={`/${p}`} className="underline-offset-4 hover:text-ink hover:underline">{t(p)}</a>)}</nav>;
}
