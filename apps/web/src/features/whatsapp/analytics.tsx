'use client';
import type { WaAnalytics } from '@omniai/shared';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Card, ErrorNote, Skeleton } from '@/components/ui';
import { useOrgQuery } from '@/features/shell/workspace';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';
import { WaFrame } from './frame';

export function Analytics() {
  const t = useTranslations('wa');
  return <WaFrame title={t('tabs.analytics')}><Figures /></WaFrame>;
}

function Figures() {
  const t = useTranslations('wa');
  const format = useFormat();
  const [days, setDays] = useState(7);
  const { data: a, error, refetch } = useOrgQuery<WaAnalytics>(`/whatsapp/analytics?days=${days}`, { placeholderData: (d) => d });
  const sent = a ? a.sentByAi + a.sentByPerson + a.sentAuto : 0;
  const percent = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : '–');
  const wait = (s: number | null) => (s === null ? '–' : s < 90 ? t('inSeconds', { n: Math.round(s) }) : s < 5400 ? t('inMinutes', { n: Math.round(s / 60) }) : t('inHours', { n: Math.round(s / 3600) }));
  return (
    <>
      <div role="group" aria-label={t('period')} className="mb-6 flex flex-wrap gap-1.5">{[7, 30, 90].map((d) => <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)} className={cn('min-h-10 rounded-xl px-4 text-sm font-medium', days === d ? 'bg-fill text-on-fill' : 'bg-panel text-muted hover:text-ink')}>{t('lastDays', { n: d })}</button>)}</div>
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!a && !error && <Skeleton className="h-80 rounded-3xl" />}
      {a && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Card title={t('messagesPerDay')} className="lg:col-span-2"><Chart days={a.days} /></Card>
          <Card title={t('answers')}>
            <Rows rows={[[t('medianAnswer'), wait(a.answerSeconds)], [t('byAi'), `${format.number(a.sentByAi)} (${percent(a.sentByAi, a.sentByAi + a.sentByPerson)})`], [t('byPeople'), format.number(a.sentByPerson)], [t('automaticMessages'), format.number(a.sentAuto)], [t('waitingNow'), format.number(a.needsPerson)]]} />
          </Card>
          <Card title={t('customers')}><Rows rows={[[t('conversations'), format.number(a.conversations)], [t('newContacts'), format.number(a.newContacts)], [t('received'), format.number(a.received)]]} /></Card>
          <Card title={t('delivery')}><Rows rows={[[t('delivered'), percent(a.delivered, sent)], [t('readShare'), percent(a.read, sent)], [t('failedMessages'), format.number(a.failed)]]} /></Card>
          <Card title={t('costs')}><Rows rows={[[t('aiCredits'), format.number(Math.round(a.credits * 10) / 10)], [t('billable'), format.number(a.billable)]]} /><p className="mt-4 text-sm text-muted">{t('billableHint')}</p></Card>
        </div>
      )}
    </>
  );
}

const Rows = ({ rows }: { rows: [string, string][] }) => <dl className="space-y-3 text-sm">{rows.map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="text-muted">{k}</dt><dd className="shrink-0 font-semibold tabular-nums">{v}</dd></div>)}</dl>;

/** Two bars a day on one scale. Every day can be hovered or focused, and the same figures are in a table. */
function Chart({ days }: { days: WaAnalytics['days'] }) {
  const t = useTranslations('wa');
  const format = useFormat();
  const [at, setAt] = useState<number | null>(null);
  const max = Math.max(4, ...days.flatMap((d) => [d.received, d.sent]));
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000, 20_000, 50_000].find((s) => max / s <= 4) ?? Math.ceil(max / 4);
  const top = Math.ceil(max / step) * step;
  const every = Math.ceil(days.length / 7);
  const shown = at === null ? null : days[at];
  const label = (d: string) => format.dayShort(`${d}T06:00:00Z`);
  return (
    <figure>
      <figcaption className="mb-4 flex min-h-6 flex-wrap items-center gap-x-5 gap-y-1 text-sm">
        {(['received', 'sent'] as const).map((k) => <span key={k} className="flex items-center gap-2"><span aria-hidden className="size-3 rounded-[3px]" style={{ background: `var(--chart-${k})` }} />{t(k)}{shown && <strong className="tabular-nums">{format.number(shown[k])}</strong>}</span>)}
        {shown && <span className="text-muted">{label(shown.date)}</span>}
      </figcaption>
      <div className="relative ml-9 h-52" onMouseLeave={() => setAt(null)}>
        {Array.from({ length: top / step + 1 }, (_, i) => <div key={i} aria-hidden className="absolute inset-x-0 border-t" style={{ bottom: `${(i * step * 100) / top}%` }}><span className="absolute right-full -translate-y-1/2 pr-2 text-xs tabular-nums text-muted">{format.number(i * step)}</span></div>)}
        <div className="absolute inset-0 flex">
          {days.map((d, i) => (
            <button key={d.date} type="button" aria-label={`${label(d.date)}: ${t('received')} ${d.received}, ${t('sent')} ${d.sent}`} onMouseEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)} className={cn('flex h-full min-w-0 flex-1 items-end justify-center gap-[2px] rounded-sm', at === i && 'bg-ink/5')}>
              {(['received', 'sent'] as const).map((k) => <span key={k} className="w-[34%] max-w-5 rounded-t" style={{ height: `${(d[k] * 100) / top}%`, background: `var(--chart-${k})` }} />)}
            </button>
          ))}
        </div>
      </div>
      <div aria-hidden className="ml-9 mt-2 flex text-xs text-muted">{days.map((d, i) => <span key={d.date} className="min-w-0 flex-1 overflow-visible whitespace-nowrap text-center">{i % every === 0 && <span className={cn(i % (every * 2) !== 0 && 'max-sm:hidden')}>{label(d.date)}</span>}</span>)}</div>
      <details className="mt-4 text-sm"><summary className="cursor-pointer text-muted hover:text-ink">{t('asTable')}</summary>
        <table className="mt-3 w-full max-w-sm tabular-nums"><thead><tr className="text-left text-muted"><th className="py-1 font-medium">{t('day')}</th><th className="font-medium">{t('received')}</th><th className="font-medium">{t('sent')}</th></tr></thead><tbody>{days.toReversed().map((d) => <tr key={d.date} className="border-t"><td className="py-1">{label(d.date)}</td><td>{format.number(d.received)}</td><td>{format.number(d.sent)}</td></tr>)}</tbody></table>
      </details>
    </figure>
  );
}
