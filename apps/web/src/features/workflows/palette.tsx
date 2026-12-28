'use client';
import type { NodeType } from '@omniai/shared';
import { Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { controlStyles } from '@/components/ui';
import { cn } from '@/lib/utils';
import { GROUPS, ICONS, type GroupKey } from './meta';

export const DRAG_TYPE = 'application/x-omniai-step';

/** All kinds of steps, to click or to drag onto the canvas. */
export function Palette({ trigger, onPick }: { /** Show ways to start, or steps. */ trigger: boolean; onPick: (type: NodeType) => void }) {
  const t = useTranslations('wf');
  const [q, setQ] = useState('');
  const groups = (Object.keys(GROUPS) as GroupKey[]).filter((g) => (g === 'trigger') === trigger);
  const fits = (type: NodeType) => `${t(`types.${type}`)} ${t(`about.${type}`)}`.toLowerCase().includes(q.trim().toLowerCase());
  return (
    <div className="space-y-4">
      {!trigger && <div className="relative"><Search className="pointer-events-none absolute left-3 top-3.5 size-4 text-muted" /><input type="search" aria-label={t('findStep')} placeholder={t('findStep')} value={q} onChange={(e) => setQ(e.target.value)} className={cn(controlStyles, 'pl-9')} /></div>}
      {groups.map((g) => {
        const types = (GROUPS[g] as readonly NodeType[]).filter(fits);
        return types.length > 0 && (
          <section key={g} aria-label={t(`groups.${g}`)}>
            {!trigger && <h3 className="mb-1 px-2 text-xs font-semibold text-muted">{t(`groups.${g}`)}</h3>}
            <ul>
              {types.map((type) => {
                const Icon = ICONS[type];
                return (
                  <li key={type}>
                    <button type="button" draggable onDragStart={(e) => { e.dataTransfer.setData(DRAG_TYPE, type); e.dataTransfer.effectAllowed = 'copy'; }} onClick={() => onPick(type)} className="flex w-full items-start gap-3 rounded-xl p-2 text-left hover:bg-raised">
                      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-raised [&_svg]:size-[18px]"><Icon /></span>
                      <span className="min-w-0"><span className="block text-sm font-medium">{t(`types.${type}`)}</span><span className="block text-xs text-muted">{t(`about.${type}`)}</span></span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
