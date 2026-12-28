'use client';
import { MAX_PERSONAL_MEMORIES, MEMORY_KINDS, personalMemorySchema, type MemoryKind, type PersonalMemoryItem } from '@omniai/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, ConfirmDialog, Dialog, EmptyState, ErrorNote, SelectField, Skeleton, TextArea } from '@/components/ui';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { useApiForm } from '@/lib/use-api-form';
import { AssistantFrame } from './frame';

const PATH = '/assistant/memory';
const useReload = () => { const client = useQueryClient(), { org } = useWorkspace(); return () => client.invalidateQueries({ queryKey: ['org', org.id, PATH] }); };

export function Memory() {
  const t = useTranslations('asst');
  const format = useFormat(), reload = useReload();
  const { org, can } = useWorkspace();
  const { data, error, refetch } = useOrgQuery<PersonalMemoryItem[]>(PATH, { enabled: can('assistant.use') });
  const [editing, setEditing] = useState<PersonalMemoryItem | 'new' | null>(null);
  const [removing, setRemoving] = useState<PersonalMemoryItem | null>(null);
  const remove = useMutation({ mutationFn: (id: string) => api(`${PATH}/${id}`, { method: 'DELETE', org: org.id }), onSettled: () => { setRemoving(null); return reload(); } });
  const add = <Button onClick={() => setEditing('new')}><Plus />{t('addMemory')}</Button>;
  return (
    <AssistantFrame title={t('tabs.memory')} action={!!data?.length && add}>
      <p className="mb-6 max-w-prose text-muted">{t('memoryIntro')}</p>
      {(error ?? remove.error) && <ErrorNote error={error ?? remove.error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-60 rounded-3xl" />}
      {data?.length === 0 && <EmptyState title={t('noMemory')} body={t('noMemoryBody')} action={add} />}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {MEMORY_KINDS.map((k) => [k, data?.filter((m) => m.kind === k) ?? []] as const).filter(([, list]) => list.length).map(([kind, list]) => (
          <Card key={kind} title={t(`kinds.${kind}`)}>
            <ul className="-my-3 divide-y">
              {list.map((m) => (
                <li key={m.id} className="flex items-start gap-1 py-3">
                  <div className="min-w-0 flex-1"><p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{m.content}</p><p className="text-sm text-muted">{format.ago(m.updatedAt)}</p></div>
                  <Button variant="ghost" size="icon" aria-label={t('editMemory', { text: m.content.slice(0, 40) })} onClick={() => setEditing(m)}><Pencil /></Button>
                  <Button variant="ghost" size="icon" aria-label={t('forget', { text: m.content.slice(0, 40) })} onClick={() => setRemoving(m)}><Trash2 /></Button>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
      {!!data?.length && <p className="mt-6 text-sm text-muted">{t('memoryCount', { n: data.length, max: MAX_PERSONAL_MEMORIES })}</p>}
      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)} title={t(editing === 'new' ? 'addMemory' : 'changeMemory')}>{editing && <MemoryForm item={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} />}</Dialog>
      <ConfirmDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} busy={remove.isPending} onConfirm={() => remove.mutate(removing!.id)} title={t('forgetTitle')} body={removing?.content ?? ''} action={t('forgetAction')} />
    </AssistantFrame>
  );
}

function MemoryForm({ item, onDone }: { item?: PersonalMemoryItem; onDone: () => void }) {
  const t = useTranslations('asst'), common = useTranslations('common');
  const { org } = useWorkspace();
  const reload = useReload();
  const form = useApiForm<{ kind: MemoryKind; content: string }>({
    schema: personalMemorySchema as never, defaultValues: { kind: item?.kind ?? 'FACT', content: item?.content ?? '' }, submit: (body) => api(item ? `${PATH}/${item.id}` : PATH, { method: item ? 'PATCH' : 'POST', org: org.id, body }), onSuccess: async () => { await reload(); onDone(); },
  });
  return (
    <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
      {form.mutation.error && <ErrorNote error={form.mutation.error} />}
      <TextArea label={t('memoryText')} hint={t('memoryHint')} {...form.field('content')} />
      <SelectField label={t('memoryKind')} {...form.register('kind')}>{MEMORY_KINDS.map((k) => <option key={k} value={k}>{t(`kinds.${k}`)}</option>)}</SelectField>
      <Button type="submit" busy={form.mutation.isPending}>{common('save')}</Button>
    </form>
  );
}
