'use client';
import { suspendSchema, type AdminWorkspaceDetail } from '@omniai/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { Button, ErrorNote, Field, Skeleton } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useRoleName } from '@/features/security/roles';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { useDraft } from '@/lib/use-draft';
import { useStaff } from './staff';

export function WorkspaceDetail({ id, paying }: { id: string; paying: boolean }) {
  const t = useTranslations('adminWorkspaces');
  const common = useTranslations('common');
  const format = useFormat();
  const role = useRoleName();
  const may = useStaff();
  const toast = useToast();
  const client = useQueryClient();
  const [suspending, setSuspending] = useState(false);
  const { data: w, error, refetch } = useQuery({ queryKey: ['admin', 'workspace', id], queryFn: () => api<AdminWorkspaceDetail>(`/admin/workspaces/${id}`) });
  const after = async () => { toast(common('saved')); setSuspending(false); await client.invalidateQueries({ queryKey: ['admin'] }); };
  const back = useMutation({ mutationFn: () => api(`/admin/workspaces/${id}/unsuspend`, { method: 'POST' }), onSuccess: after });
  const suspend = useDraft({ start: { reason: '' }, convert: (d) => d, schema: suspendSchema, submit: (body) => api(`/admin/workspaces/${id}/suspend`, { method: 'POST', body }), onSuccess: after });
  if (error) return <ErrorNote error={error} onRetry={() => void refetch()} />;
  if (!w) return <Skeleton className="h-48" />;
  const size = w.storageBytes > 1e9 ? `${(w.storageBytes / 1e9).toFixed(1)} GB` : `${Math.round(w.storageBytes / 1e6)} MB`;
  const facts = [['created', format.dayLong(w.createdAt)], ['used30', format.number(Math.round(w.credits30))], ['requests30', format.number(w.requests30)], ['agents', format.number(w.counts.agents)], ['workflows', format.number(w.counts.activeWorkflows)], ['documents', format.number(w.counts.documents)], ['whatsapp', format.number(w.counts.whatsapp)], ['files', `${format.number(w.counts.media)}, ${size}`]] as const;
  return (
    <div className="space-y-6 text-sm">
      {w.suspendedAt && <div className="rounded-2xl bg-bad/10 p-3"><p className="font-semibold">{t('suspendedOn', { date: format.dayLong(w.suspendedAt) })}</p><p className="text-muted [overflow-wrap:anywhere]">{w.suspendedReason}</p></div>}
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3">{facts.map(([k, v]) => <div key={k}><dt className="text-muted">{t(`fact.${k}`)}</dt><dd className="font-medium tabular-nums">{v}</dd></div>)}</dl>
      <section><h3 className="mb-2 font-semibold">{t('people')}</h3><ul className="space-y-1.5">{w.members.map((m) => <li key={m.userId} className="flex justify-between gap-4"><Link href={`/admin/users?user=${m.userId}`} className="min-w-0 underline-offset-4 [overflow-wrap:anywhere] hover:underline">{m.name}, <span className="text-muted">{m.email}</span></Link><span className="shrink-0 text-muted">{role(m)}</span></li>)}</ul></section>
      {back.error && <ErrorNote error={back.error} />}
      {may('users') && (w.suspendedAt ? <Button size="sm" busy={back.isPending} onClick={() => back.mutate()}>{t('unsuspend')}</Button> : !suspending ? <Button size="sm" variant="danger" onClick={() => setSuspending(true)}>{t('suspend')}</Button> : (
        <form method="post" noValidate onSubmit={suspend.submit} className="space-y-3 rounded-2xl bg-raised p-4"><p>{t('suspendBody')}</p>{paying && <p className="font-medium">{t('suspendPaying')}</p>}<Field label={t('suspendReason')} hint={t('suspendReasonHint')} maxLength={300} {...suspend.field('reason')} />{suspend.mutation.error && <ErrorNote error={suspend.mutation.error} />}<div className="flex gap-2"><Button type="submit" variant="danger" busy={suspend.mutation.isPending}>{t('suspend')}</Button><Button variant="ghost" onClick={() => setSuspending(false)}>{common('cancel')}</Button></div></form>
      ))}
    </div>
  );
}
