'use client';
import { microsoftAppSchema, type AdminMicrosoftOverview } from '@omniai/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { Button, Card, ConfirmDialog, ErrorNote, Field, PageTitle, Skeleton } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { useApiForm } from '@/lib/use-api-form';
import { AdminTabs } from './tabs';

const KEY = ['admin', 'microsoft'];

export function MicrosoftAdmin() {
  const t = useTranslations(), m = useTranslations('adminMicrosoft'), wf = useTranslations('wf');
  const toast = useToast();
  const { data, error, refetch } = useQuery({ queryKey: KEY, queryFn: () => api<AdminMicrosoftOverview>('/admin/microsoft') });
  const a = (c: ReactNode) => <a href="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade" target="_blank" rel="noreferrer" className="font-medium text-accent underline underline-offset-4">{c}</a>, b = (c: ReactNode) => <strong>{c}</strong>;
  return (
    <>
      <PageTitle>Microsoft</PageTitle>
      <p className="-mt-4 mb-6 text-muted">{t('admin.scope')}</p>
      <AdminTabs />
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-80 rounded-3xl" />}
      {data && (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <Card title={t('adminGoogle.how')}>
            <ol className="list-decimal space-y-3 pl-5 text-sm marker:text-muted">
              <li>{m.rich('step1', { a, b })}</li><li>{m.rich('step2', { b })}</li>
              <li>{m.rich('step3', { b })}<span className="mt-2 flex flex-wrap items-center gap-2"><code className="select-all break-all rounded-lg bg-raised px-2 py-1 text-xs">{data.redirectUrl}</code><Button size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(data.redirectUrl).then(() => toast(wf('copied')))}><Copy />{wf('copy')}</Button></span></li>
              <li>{m.rich('step4', { b })}</li><li>{m.rich('step5', { b })}</li>
            </ol>
            <p className="mt-4 border-t pt-4 text-sm text-muted">{m('review')}</p>
          </Card>
          <Keys data={data} />
        </div>
      )}
    </>
  );
}

function Keys({ data }: { data: AdminMicrosoftOverview }) {
  const t = useTranslations('adminGoogle'), m = useTranslations('adminMicrosoft'), common = useTranslations('common'), errors = useTranslations('errors');
  const toast = useToast(), client = useQueryClient();
  const [removing, setRemoving] = useState(false);
  const reload = () => client.invalidateQueries({ queryKey: KEY });
  const form = useApiForm<{ clientId: string; clientSecret: string }>({ schema: microsoftAppSchema as never, defaultValues: { clientId: data.clientId ?? '', clientSecret: '' }, submit: (body) => api('/admin/microsoft', { method: 'PUT', body }), onSuccess: async (_r, v) => { form.reset({ ...v, clientSecret: '' }); toast(common('saved')); await reload(); } });
  const remove = useMutation({ mutationFn: () => api('/admin/microsoft', { method: 'DELETE' }), onSettled: () => { setRemoving(false); form.reset({ clientId: '', clientSecret: '' }); return reload(); } });
  if (!data.encryptionReady) return <Card title={t('keys')}><p className="text-sm text-muted">{errors('ENCRYPTION_NOT_CONFIGURED')}</p></Card>;
  return (
    <Card title={t('keys')}>
      <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
        {(form.mutation.error ?? remove.error) && <ErrorNote error={form.mutation.error ?? remove.error} />}
        <Field label={m('clientId')} autoComplete="off" placeholder="00000000-0000-0000-0000-000000000000" {...form.field('clientId')} />
        <Field label={m('clientSecret')} type="password" autoComplete="off" hint={data.hint ? t('kept', { x: data.hint }) : undefined} {...form.field('clientSecret')} />
        <div className="flex flex-wrap gap-2"><Button type="submit" busy={form.mutation.isPending}>{common('save')}</Button>{data.clientId && <Button variant="danger" onClick={() => setRemoving(true)}>{t('remove')}</Button>}</div>
      </form>
      <ConfirmDialog open={removing} onOpenChange={setRemoving} busy={remove.isPending} onConfirm={() => remove.mutate()} title={m('removeTitle')} body={m('removeBody')} action={t('remove')} />
    </Card>
  );
}
