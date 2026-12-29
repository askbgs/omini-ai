'use client';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { cn } from '@/lib/utils';

export interface Point { key: string; name: string; value: number }

/** One bar for each point, on one scale. Every bar can be hovered or focused, and the same figures are in a table. */
export function Bars({ label, points, show, height = 'h-48', whole = false }: { label: string; points: Point[]; show: (n: number) => string; height?: string; /** Counts of things: no half of one on the scale. */ whole?: boolean }) {
  const t = useTranslations('billing');
  const [at, setAt] = useState<number | null>(null);
  const max = Math.max(whole ? 1 : 0.001, ...points.map((p) => p.value)), power = 10 ** Math.floor(Math.log10(max / 3)), step = [1, 2, 5, 10].map((m) => m * power).find((s) => max / s <= 4 && (!whole || s >= 1)) ?? 1, lines = Math.ceil(max / step), top = lines * step;
  const every = Math.ceil(points.length / 7), shown = at === null ? null : points[at], total = points.reduce((n, p) => n + p.value, 0);
  return (
    <figure>
      <figcaption className="mb-5 flex min-h-6 flex-wrap items-baseline gap-x-3 text-sm"><span className="text-muted">{label}{shown && `, ${shown.name}`}</span><strong className="tabular-nums">{show(shown ? shown.value : total)}</strong></figcaption>
      <div className={cn('relative ml-[4.25rem]', height)} onMouseLeave={() => setAt(null)}>
        {Array.from({ length: lines + 1 }, (_, i) => <div key={i} aria-hidden className="absolute inset-x-0 border-t" style={{ bottom: `${(i * 100) / lines}%` }}><span className="absolute right-full -translate-y-1/2 whitespace-nowrap pr-2 text-xs tabular-nums text-muted">{show(i * step)}</span></div>)}
        <div className="absolute inset-0 flex">
          {points.map((p, i) => (
            <button key={p.key} type="button" aria-label={`${p.name}: ${show(p.value)}`} onMouseEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)} className={cn('flex h-full min-w-0 flex-1 items-end justify-center rounded-sm px-px', at === i && 'bg-ink/5')}>
              <span className="w-full max-w-6 rounded-t" style={{ height: `${(p.value * 100) / top}%`, background: 'var(--chart-sent)' }} />
            </button>
          ))}
        </div>
      </div>
      <div aria-hidden className="ml-[4.25rem] mt-2 flex text-xs text-muted">{points.map((p, i) => <span key={p.key} className="flex min-w-0 flex-1 justify-center overflow-visible whitespace-nowrap">{i % every === 0 && <span className={cn(i % (every * 2) !== 0 && 'max-sm:hidden')}>{p.name}</span>}</span>)}</div>
      <details className="mt-4 text-sm"><summary className="cursor-pointer text-muted hover:text-ink">{t('asTable')}</summary>
        <table className="mt-3 w-full max-w-xs tabular-nums"><tbody>{points.toReversed().map((p) => <tr key={p.key} className="border-t"><th scope="row" className="py-1 text-left font-normal text-muted">{p.name}</th><td className="text-right">{show(p.value)}</td></tr>)}</tbody></table>
      </details>
    </figure>
  );
}
