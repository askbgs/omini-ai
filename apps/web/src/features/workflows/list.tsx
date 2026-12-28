'use client';
import { workflowDefinitionSchema, type WorkflowDefinition, type WorkflowItem } from '@omniai/shared';
import { useMutation } from '@tanstack/react-query';
import { History, Plus, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Button, Dialog, EmptyState, ErrorNote, PageTitle, Skeleton, useErrorText } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useReload, useWorkflows } from './data';
import { ICONS } from './meta';
import { RunBadge } from './steps-view';
import { empty, TEMPLATES } from './templates';

export function Workflows() {
  const t = useTranslations('wf');
  const { can } = useWorkspace();
  const [creating, setCreating] = useState(false);
  const { data, error, refetch } = useWorkflows();
  const manage = can('workflows.manage');
  if (!can('workflows.use')) return <><PageTitle>{t('title')}</PageTitle><p className="text-muted">{t('viewerOnly')}</p></>;
  return (
    <>
      <PageTitle action={!!data?.length && <div className="flex flex-wrap gap-2"><Button asChild variant="secondary"><Link href="/workflows/runs"><History />{t('history')}</Link></Button>{manage && <Button onClick={() => setCreating(true)}><Plus />{t('new')}</Button>}</div>}>{t('title')}</PageTitle>
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-60 rounded-3xl" />}
      {data?.length === 0 && (manage ? <><EmptyState title={t('emptyTitle')} body={t('emptyBody')} /><Starters /></> : <p className="text-muted">{t('nothingYet')}</p>)}
      {!!data?.length && <ul className="grid gap-4 md:grid-cols-2">{data.map((w) => <Item key={w.id} w={w} />)}</ul>}
      <Dialog open={creating} onOpenChange={setCreating} title={t('new')} wide><Starters /></Dialog>
    </>
  );
}

function Item({ w }: { w: WorkflowItem }) {
  const t = useTranslations('wf');
  const format = useFormat();
  const Icon = w.trigger ? ICONS[w.trigger] : Plus;
  return (
    <li className="relative flex gap-4 rounded-3xl bg-panel p-5 hover:bg-raised">
      <span className={cn('grid size-11 shrink-0 place-items-center rounded-2xl', w.isActive ? 'bg-fill text-on-fill' : 'bg-raised text-muted')}><Icon className="size-5" /></span>
      <div className="min-w-0 flex-1 space-y-1">
        <h2 className="font-semibold [overflow-wrap:anywhere]"><Link href={`/workflows/${w.id}`} className="after:absolute after:inset-0">{w.name}</Link></h2>
        <p className="text-sm text-muted">{w.trigger ? t(`types.${w.trigger}`) : t('noTrigger')}{w.nextRunAt && `. ${t('nextRun', { x: format.date(w.nextRunAt) })}`}</p>
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-sm"><span className={cn('font-semibold', w.isActive ? 'text-good' : 'text-muted')}>{t(w.isActive ? 'on' : w.version ? 'off' : 'draftOnly')}</span>{w.lastRun && <span className="flex items-center gap-2 text-muted"><RunBadge status={w.lastRun.status} />{format.ago(w.lastRun.at)}</span>}</p>
      </div>
    </li>
  );
}

const readFile = async (file: File): Promise<{ name: string; definition: WorkflowDefinition } | null> => {
  if (file.size > 1_000_000) return null;
  try { const raw = JSON.parse(await file.text()) as { name?: unknown; definition?: unknown }, parsed = workflowDefinitionSchema.safeParse(raw.definition); return parsed.success ? { name: String(raw.name ?? '').trim().slice(0, 80) || 'Workflow', definition: parsed.data } : null; } catch { return null; }
};

function Starters() {
  const t = useTranslations('wf'), tpl = (k: string) => t(`tpl.${k}` as 'tpl.q.name');
  const toast = useToast(), errorText = useErrorText(), router = useRouter(), reload = useReload();
  const { org } = useWorkspace();
  const file = useRef<HTMLInputElement>(null);
  const create = useMutation({
    mutationFn: ({ name, definition }: { key: string; name: string; definition: WorkflowDefinition }) => api<{ id: string }>('/workflows', { method: 'POST', org: org.id, body: { name, definition } }),
    onSuccess: async ({ id }) => { await reload('/workflows'); router.push(`/workflows/${id}`); }, onError: (e) => toast(errorText(e), true),
  });
  const load = async (f: File | undefined) => { if (!f) return; const read = await readFile(f); if (read) create.mutate({ key: 'file', ...read }); else toast(t('badFile'), true); };
  const box = 'flex h-full w-full flex-col items-start gap-1 rounded-2xl border p-4 text-left hover:border-fill hover:bg-raised disabled:opacity-60';
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <li><button type="button" className={box} disabled={create.isPending} onClick={() => create.mutate({ key: 'empty', name: t('untitled'), definition: empty() })}><Plus className="mb-1 size-5 text-accent" /><span className="font-semibold">{t('blank')}</span><span className="text-sm text-muted">{t('blankBody')}</span></button></li>
      {TEMPLATES.map(({ key, build }) => { const definition = build(tpl), Icon = ICONS[definition.nodes[0]!.type]; return <li key={key}><button type="button" className={box} disabled={create.isPending} onClick={() => create.mutate({ key, name: tpl(`${key}.name`), definition })}><Icon className="mb-1 size-5 text-accent" /><span className="font-semibold">{tpl(`${key}.name`)}</span><span className="text-sm text-muted">{tpl(`${key}.about`)}</span></button></li>; })}
      <li><button type="button" className={box} disabled={create.isPending} onClick={() => file.current?.click()}><Upload className="mb-1 size-5 text-accent" /><span className="font-semibold">{t('import')}</span><span className="text-sm text-muted">{t('importBody')}</span></button><input ref={file} type="file" accept=".json,application/json" hidden aria-label={t('import')} onChange={(e) => { void load(e.target.files?.[0]); e.target.value = ''; }} /></li>
    </ul>
  );
}
