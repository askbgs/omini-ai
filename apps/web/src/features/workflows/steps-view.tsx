'use client';
import type { WorkflowRunDetail, WorkflowStepItem } from '@omniai/shared';
import { useMutation } from '@tanstack/react-query';
import { Check, Clock, Download, LoaderCircle, RotateCcw, Square, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button, ErrorNote, useErrorText } from '@/components/ui';
import { useWorkspace } from '@/features/shell/workspace';
import { api, ApiError } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useReload } from './data';
import { handleLabel } from './node';
import { ICONS } from './meta';

export function RunBadge({ status, waitingFor }: { status: WorkflowRunDetail['status']; waitingFor?: 'approval' | 'time' | null }) {
  const t = useTranslations('wf');
  const Icon = { RUNNING: LoaderCircle, WAITING: Clock, COMPLETE: Check, FAILED: X, STOPPED: Square }[status];
  return <span className={cn('inline-flex items-center gap-1.5 text-sm font-semibold [&_svg]:size-4', { RUNNING: 'text-ink [&_svg]:animate-spin', WAITING: 'text-accent', COMPLETE: 'text-good', FAILED: 'text-bad', STOPPED: 'text-muted' }[status])}><Icon />{status === 'WAITING' && waitingFor === 'approval' ? t('status.APPROVAL') : t(`status.${status}`)}</span>;
}

export function useProblem() {
  const text = useErrorText();
  return (code: string | null, said: string | null) => (code ? [text(new ApiError(code as 'INTERNAL')), said].filter(Boolean).join(' ') : null);
}

/** Every step of a run in the order it happened, with what went in and what came out. */
export function StepsView({ run }: { run: WorkflowRunDetail }) {
  const t = useTranslations('wf');
  const { org } = useWorkspace();
  const reload = useReload();
  const problem = useProblem();
  const act = useMutation({ mutationFn: ({ path, body }: { path: string; body?: object }) => api(`/workflow-runs/${run.id}/${path}`, { method: 'POST', org: org.id, body }), onSettled: () => reload('/workflow-runs') });
  const open = run.status === 'RUNNING' || run.status === 'WAITING';
  return (
    <div className="space-y-4">
      {act.error && <ErrorNote error={act.error} />}
      {run.errorCode && <p role="alert" className="rounded-2xl border border-bad/40 bg-bad/10 p-3 text-sm [overflow-wrap:anywhere]">{problem(run.errorCode, run.errorText)}</p>}
      {(open || run.canRetry) && <div className="flex flex-wrap gap-2">
        {open && <Button size="sm" variant="secondary" busy={act.isPending && act.variables.path === 'stop'} onClick={() => act.mutate({ path: 'stop' })}><Square />{t('stop')}</Button>}
        {run.canRetry && <Button size="sm" busy={act.isPending} onClick={() => act.mutate({ path: 'retry' })}><RotateCcw />{t('retry')}</Button>}
      </div>}
      {run.canRetry && <p className="text-sm text-muted">{t('retryHint')}</p>}
      <ol className="space-y-2">
        <Entry title={t(`types.${run.trigger}`)} type={run.trigger} output={run.input} />
        {run.steps.map((s) => <Step key={s.id} run={run} step={s} busy={act.isPending} onDecide={(approve) => act.mutate({ path: `steps/${s.id}/decision`, body: { approve } })} />)}
      </ol>
    </div>
  );
}

function Step({ run, step: s, busy, onDecide }: { run: WorkflowRunDetail; step: WorkflowStepItem; busy: boolean; onDecide: (approve: boolean) => void }) {
  const t = useTranslations('wf');
  const format = useFormat();
  const problem = useProblem();
  const node = run.definition.nodes.find((n) => n.id === s.nodeId), way = node && s.handle && s.handle !== 'out' && s.status === 'COMPLETE' ? handleLabel(t, node, s.handle) : null;
  const asks = s.type === 'approval' && s.status === 'WAITING';
  const facts = [s.iteration >= 0 && t('round', { n: s.iteration + 1 }), way, s.durationMs !== null && s.durationMs >= 100 && t('seconds', { n: format.number(Math.round(s.durationMs / 100) / 10) }), s.credits > 0 && t('credits', { n: format.number(s.credits) }), s.attempts > 1 && t('attempts', { n: s.attempts }), s.decidedBy].filter(Boolean).join(', ');
  return (
    <Entry title={s.name || t(`types.${s.type}`)} facts={facts} type={s.type} status={s.status} input={s.input} output={s.status === 'COMPLETE' || s.status === 'LOOPING' ? s.output : undefined}>
      {s.errorCode && <p className="text-sm text-bad [overflow-wrap:anywhere]">{problem(s.errorCode, s.errorText)}</p>}
      {asks && <div className="space-y-3"><p className="whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{String((s.input as { message?: string } | null)?.message ?? '')}</p><div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy} onClick={() => onDecide(true)}><Check />{t('approve')}</Button><Button size="sm" variant="secondary" className="bg-line" disabled={busy} onClick={() => onDecide(false)}><X />{t('decline')}</Button></div></div>}
      {s.status === 'WAITING' && s.wakeAt && <p className="text-sm text-muted">{t(asks ? 'decideUntil' : 'goesOnAt', { x: format.date(s.wakeAt) })}</p>}
      {s.fileUrl && <Button asChild size="sm" variant="secondary" className="bg-line"><a href={s.fileUrl}><Download />{t('download')}</a></Button>}
    </Entry>
  );
}

function Entry({ title, facts, type, status, input, output, children }: { title: string; facts?: string; type: WorkflowStepItem['type']; status?: WorkflowStepItem['status']; input?: unknown; output?: unknown; children?: React.ReactNode }) {
  const t = useTranslations('wf');
  const Icon = ICONS[type];
  const empty = (v: unknown) => v === undefined || v === null || (typeof v === 'object' && !Object.keys(v).length);
  return (
    <li className="space-y-2 rounded-2xl bg-raised p-3">
      <div className="flex items-center gap-3">
        <Icon className="size-4 shrink-0 text-muted" />
        <div className="min-w-0 flex-1"><p className="text-sm font-medium [overflow-wrap:anywhere]">{title}</p>{facts && <p className="text-xs text-muted [overflow-wrap:anywhere]">{facts}</p>}</div>
        {status && <span className={cn('text-xs font-semibold', { COMPLETE: 'text-good', FAILED: 'text-bad', WAITING: 'text-accent', RUNNING: 'text-muted', LOOPING: 'text-muted' }[status])}>{t(`stepStatus.${status}`)}</span>}
      </div>
      {children}
      {(!empty(input) || !empty(output)) && <details><summary className="cursor-pointer text-xs font-medium text-muted hover:text-ink">{t('showData')}</summary><div className="mt-2 space-y-3">{!empty(input) && <Data title={t('wentIn')} value={input} />}{!empty(output) && <Data title={t('cameOut')} value={output} />}</div></details>}
    </li>
  );
}
const Data = ({ title, value }: { title: string; value: unknown }) => {
  const entries = value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : [['', value] as const];
  return (
    <div className="text-xs"><p className="mb-1 font-semibold">{title}</p>
      <dl className="max-h-72 space-y-1.5 overflow-auto rounded-xl bg-bg p-3">{entries.map(([k, v]) => <div key={k}>{k && <dt className="text-muted">{k}</dt>}<dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{v === null || v === '' ? '–' : typeof v === 'object' ? JSON.stringify(v, null, 2) : String(v)}</dd></div>)}</dl>
    </div>
  );
};
