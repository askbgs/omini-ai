'use client';
import type { Currency, InvoiceItem, PackItem, PlanItem } from '@omniai/shared';
import { Check, Minus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useFormat } from '@/lib/format';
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

export const price = (x: PlanItem | PackItem, c: Currency) => (c === 'LKR' ? x.priceLkrCents : x.priceUsdCents);
/** One plan with everything in it. The buttons come from the page. */
export function PlanCard({ plan: p, currency, current = false, noPrice, className, children }: { plan: PlanItem; currency: Currency; current?: boolean; noPrice?: string; className?: string; children?: React.ReactNode }) {
  const t = useTranslations(), format = useFormat(), cost = price(p, currency);
  const lines: [string, boolean][] = [
    [t('billing.monthly', { credits: format.number(p.monthlyCredits) }), true], [t('billing.seats', { count: p.maxMembers }), true],
    [p.maxAgents === null ? t('billing.has.agentsAll') : t('billing.has.agents', { count: p.maxAgents }), p.maxAgents !== 0], [p.maxWorkflows === null ? t('billing.has.workflowsAll') : t('billing.has.workflows', { count: p.maxWorkflows }), p.maxWorkflows !== 0],
    [p.maxWhatsapp === null ? t('billing.has.whatsappAll') : t('billing.has.whatsapp', { count: p.maxWhatsapp }), p.maxWhatsapp !== 0], [t('billing.has.video'), p.video], [t('billing.has.roles'), p.customRoles],
  ];
  return (
    <li className={cn('flex flex-col rounded-3xl bg-panel p-6', current && 'outline-2 -outline-offset-2 outline-fill', className)}>
      <div className="flex min-h-7 items-center justify-between gap-2"><h2 className="text-lg font-bold">{t(`plans.${p.key}`)}</h2>{current && <Tag>{t('billing.current')}</Tag>}</div>
      <p className="mt-3 min-h-14">{p.key === 'FREE' ? <span className="text-3xl font-extrabold tracking-tight">{format.money(0, currency)}</span> : cost ? <><span className="text-3xl font-extrabold tracking-tight tabular-nums">{format.money(cost, currency)}</span><span className="block text-sm text-muted">{t('billing.aMonth')}</span></> : <span className="text-muted">{noPrice ?? t('billing.noPrice')}</span>}</p>
      <ul className="mb-6 mt-5 space-y-2.5 text-sm">{lines.map(([text, yes]) => <li key={text} className={cn('flex gap-2.5', !yes && 'text-muted')}>{yes ? <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-accent" /> : <Minus aria-hidden className="mt-0.5 size-4 shrink-0" />}<span>{yes ? text : t('billing.has.not', { what: text })}</span></li>)}</ul>
      <div className="mt-auto space-y-2">{children}</div>
    </li>
  );
}
