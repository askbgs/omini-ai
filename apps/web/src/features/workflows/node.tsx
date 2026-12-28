'use client';
import { handlesOf, isTrigger, type StepStatusW, type WorkflowNode } from '@omniai/shared';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { Check, CircleAlert, Clock, LoaderCircle, Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { createContext, useContext } from 'react';
import { cn } from '@/lib/utils';
import { ICONS } from './meta';

export type FlowNode = Node<{ node: WorkflowNode }, 'step'>;
/** What the boxes need to know beyond themselves. In a context, so a finished test does not rebuild every box's data. */
export interface CanvasInfo { status: Map<string, StepStatusW>; problems: Set<string>; taken: Set<string>; onAdd: ((source: string, handle: string) => void) | null }
export const CanvasContext = createContext<CanvasInfo>({ status: new Map(), problems: new Set(), taken: new Set(), onAdd: null });

const MARKS: Record<StepStatusW, { icon: typeof Check; style: string }> = {
  COMPLETE: { icon: Check, style: 'bg-good text-bg' }, FAILED: { icon: X, style: 'bg-bad text-bg' }, WAITING: { icon: Clock, style: 'bg-fill text-on-fill' }, RUNNING: { icon: LoaderCircle, style: 'bg-raised text-ink [&_svg]:animate-spin' }, LOOPING: { icon: LoaderCircle, style: 'bg-raised text-ink [&_svg]:animate-spin' },
};

export function handleLabel(t: ReturnType<typeof useTranslations<'wf'>>, n: WorkflowNode, handle: string): string {
  if (handle === 'other') return t('ways.other');
  if (n.type === 'approval') return t(handle === 'yes' ? 'ways.approved' : 'ways.declined');
  if (['yes', 'no', 'each', 'done'].includes(handle)) return t(`ways.${handle as 'yes'}`);
  const list = (n.config.categories ?? n.config.cases) as { id: string; name?: string; value?: string }[] | undefined, found = list?.find((x) => x.id === handle);
  return found?.name || found?.value || '…';
}

export function StepNode({ data: { node: n }, selected }: NodeProps<FlowNode>) {
  const t = useTranslations('wf');
  const { status, problems, taken, onAdd } = useContext(CanvasContext);
  const Icon = ICONS[n.type], start = isTrigger(n.type), handles = handlesOf(n.type, n.config), state = status.get(n.id), mark = state && MARKS[state], MarkIcon = mark?.icon;
  const several = handles.length > 1;
  return (
    <div className={cn('relative w-60 rounded-2xl border-2 bg-panel text-left', selected ? 'border-fill' : problems.has(n.id) ? 'border-bad' : 'border-line')}>
      {!start && <Handle type="target" position={Position.Left} className="wf-handle" />}
      <div className="flex items-center gap-3 p-3">
        <span className={cn('grid size-9 shrink-0 place-items-center rounded-xl [&_svg]:size-[18px]', start ? 'bg-fill text-on-fill' : 'bg-raised text-ink')}><Icon /></span>
        <span className="min-w-0"><span className="line-clamp-2 text-sm font-semibold leading-snug [overflow-wrap:anywhere]">{n.name || t(`types.${n.type}`)}</span>{n.name && <span className="block truncate text-xs text-muted">{t(`types.${n.type}`)}</span>}</span>
      </div>
      {several ? (
        <ul className="border-t pb-1 pt-1">{handles.map((h) => <li key={h} className="relative flex min-h-8 items-center justify-end pl-3 pr-4 text-xs text-muted"><span className="truncate">{handleLabel(t, n, h)}</span><Out id={h} n={n} several taken={taken} onAdd={onAdd} /></li>)}</ul>
      ) : <Out id="out" n={n} taken={taken} onAdd={onAdd} />}
      {MarkIcon && <span aria-hidden className={cn('absolute -right-2 -top-2 grid size-6 place-items-center rounded-full [&_svg]:size-3.5', mark.style)}><MarkIcon /></span>}
      {!mark && problems.has(n.id) && <span aria-hidden className="absolute -right-2 -top-2 grid size-6 place-items-center rounded-full bg-bad text-bg [&_svg]:size-3.5"><CircleAlert /></span>}
    </div>
  );
}

function Out({ id, n, several, taken, onAdd }: { id: string; n: WorkflowNode; several?: boolean } & Pick<CanvasInfo, 'taken' | 'onAdd'>) {
  const t = useTranslations('wf');
  const name = n.name || t(`types.${n.type}`);
  return (
    <>
      <Handle type="source" id={id} position={Position.Right} className="wf-handle" />
      {!taken.has(`${n.id}:${id}`) && onAdd && <button type="button" onClick={(e) => { e.stopPropagation(); onAdd(n.id, id); }} aria-label={t('addAfter', { x: several ? `${name}, ${handleLabel(t, n, id)}` : name })} className="nodrag nopan absolute left-[calc(100%+14px)] top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-full border bg-panel text-muted hover:border-fill hover:text-ink [&_svg]:size-4"><Plus /></button>}
    </>
  );
}
