'use client';
import type { Currency, InvoiceItem } from '@omniai/shared';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

export function InvoiceStatus({ invoice: i }: { invoice: InvoiceItem }) {
  const t = useTranslations('billing.status');
  const key = i.status === 'OPEN' ? (i.claimedAt ? 'claimed' : 'open') : i.status === 'PAID' ? 'paid' : i.status === 'REFUNDED' ? 'refunded' : 'void';
  return <Tag tone={{ paid: 'good', open: 'warn', claimed: 'plain', refunded: 'plain', void: 'plain' }[key] as 'good'}>{t(key)}</Tag>;
}
export const Tag = ({ tone = 'plain', children }: { tone?: 'good' | 'bad' | 'warn' | 'plain'; children: React.ReactNode }) => (
  <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-raised px-2.5 py-1 text-xs font-medium', tone === 'plain' && 'text-muted')}>{tone !== 'plain' && <span aria-hidden className={cn('size-2 rounded-full', { good: 'bg-good', bad: 'bg-bad', warn: 'bg-fill' }[tone])} />}{children}</span>
);
export function CurrencySwitch({ value, onChange, allowed }: { value: Currency; onChange: (c: Currency) => void; allowed: Currency[] }) {
  const t = useTranslations('billing');
  if (allowed.length < 2) return null;
  return <div role="group" aria-label={t('currency')} className="inline-flex rounded-2xl bg-panel p-1">{allowed.map((c) => <button key={c} type="button" aria-pressed={value === c} onClick={() => onChange(c)} className={cn('min-h-10 rounded-xl px-4 text-sm font-semibold', value === c ? 'bg-fill text-on-fill' : 'text-muted hover:text-ink')}>{t(`currencies.${c}`)}</button>)}</div>;
}
