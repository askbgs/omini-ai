'use client';
import { googleAppSchema, type AdminGoogleOverview } from '@omniai/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, ConfirmDialog, ErrorNote, Field, PageTitle, Skeleton } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { useApiForm } from '@/lib/use-api-form';
import { AdminTabs } from './tabs';

const KEY = ['admin', 'google'];

export function GoogleAdmin() {
  const t = useTranslations();
  const { data, error, refetch } = useQuery({ queryKey: KEY, queryFn: () => api<AdminGoogleOverview>('/admin/google') });
  return (
    <>
      <PageTitle>Google</PageTitle>
      <p className="-mt-4 mb-6 text-muted">{t('admin.scope')}</p>
      <AdminTabs />
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-80 rounded-3xl" />}
      {data && <div className="grid items-start gap-4 lg:grid-cols-2"><Steps redirect={data.redirectUrl} /><Keys data={data} /></div>}
    </>
  );
}

function Steps({ redirect }: { redirect: string }) {
  const t = useTranslations('adminGoogle'), wf = useTranslations('wf');
  const toast = useToast();
  const link = (href: string) => (chunks: React.ReactNode) => <a href={href} target="_blank" rel="noreferrer" className="font-medium text-accent underline underline-offset-4">{chunks}</a>;
  const b = (chunks: React.ReactNode) => <strong>{chunks}</strong>;
  return (
    <Card title={t('how')}>
      <ol className="list-decimal space-y-3 pl-5 text-sm marker:text-muted">
        <li>{t.rich('step1', { a: link('https://console.cloud.google.com/projectcreate') })}</li>
        <li>{t.rich('step2', { a: link('https://console.cloud.google.com/apis/library'), b })}</li>
        <li>{t.rich('step3', { a: link('https://console.cloud.google.com/auth/overview'), b })}</li>
        <li>{t.rich('step4', { a: link('https://console.cloud.google.com/auth/clients'), b })}<span className="mt-2 flex flex-wrap items-center gap-2"><code className="select-all break-all rounded-lg bg-raised px-2 py-1 text-xs">{redirect}</code><Button size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(redirect).then(() => toast(wf('copied')))}><Copy />{wf('copy')}</Button></span></li>
        <li>{t('step5')}</li>
      </ol>
      <p className="mt-4 border-t pt-4 text-sm text-muted">{t('review')}</p>
    </Card>
  );
}

function Keys({ data }: { data: AdminGoogleOverview }) {
  const t = useTranslations('adminGoogle'), common = useTranslations('common'), errors = useTranslations('errors');
  const toast = useToast(), client = useQueryClient();
  const [removing, setRemoving] = useState(false);
  const reload = () => client.invalidateQueries({ queryKey: KEY });
  const form = useApiForm<{ clientId: string; clientSecret: string }>({ schema: googleAppSchema as never, defaultValues: { clientId: data.clientId ?? '', clientSecret: '' }, submit: (body) => api('/admin/google', { method: 'PUT', body }), onSuccess: async (_r, v) => { form.reset({ ...v, clientSecret: '' }); toast(common('saved')); await reload(); } });
  const remove = useMutation({ mutationFn: () => api('/admin/google', { method: 'DELETE' }), onSettled: () => { setRemoving(false); form.reset({ clientId: '', clientSecret: '' }); return reload(); } });
  if (!data.encryptionReady) return <Card title={t('keys')}><p className="text-sm text-muted">{errors('ENCRYPTION_NOT_CONFIGURED')}</p></Card>;
  return (
    <Card title={t('keys')}>
      <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
        {(form.mutation.error ?? remove.error) && <ErrorNote error={form.mutation.error ?? remove.error} />}
        <Field label={t('clientId')} autoComplete="off" placeholder="1234-abc.apps.googleusercontent.com" {...form.field('clientId')} />
        <Field label={t('clientSecret')} type="password" autoComplete="off" hint={data.hint ? t('kept', { x: data.hint }) : undefined} {...form.field('clientSecret')} />
        <div className="flex flex-wrap gap-2"><Button type="submit" busy={form.mutation.isPending}>{common('save')}</Button>{data.clientId && <Button variant="danger" onClick={() => setRemoving(true)}>{t('remove')}</Button>}</div>
      </form>
      <ConfirmDialog open={removing} onOpenChange={setRemoving} busy={remove.isPending} onConfirm={() => remove.mutate()} title={t('removeTitle')} body={t('removeBody')} action={t('remove')} />
    </Card>
  );
}
