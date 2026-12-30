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

const KEY = ['admin', 'google'];

export function GoogleAdmin() {
  const t = useTranslations();
  const { data, error, refetch } = useQuery({ queryKey: KEY, queryFn: () => api<AdminGoogleOverview>('/admin/google') });
  return (
    <>
      <PageTitle>Google</PageTitle>
      <p className="-mt-4 mb-6 text-muted">{t('admin.scope')}</p>
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-80 rounded-3xl" />}
      {data && <div className="grid items-start gap-4 lg:grid-cols-2"><Steps redirect={data.redirectUrl} /><Keys data={data} /><Login data={data} /></div>}
    </>
  );
}

const link = (href: string) => (chunks: React.ReactNode) => <a href={href} target="_blank" rel="noreferrer" className="font-medium text-accent underline underline-offset-4">{chunks}</a>;
const b = (chunks: React.ReactNode) => <strong>{chunks}</strong>;
function Address({ url }: { url: string }) {
  const t = useTranslations('wf'), toast = useToast();
  return <span className="mt-2 flex flex-wrap items-center gap-2"><code className="select-all break-all rounded-lg bg-raised px-2 py-1 text-xs">{url}</code><Button size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(url).then(() => toast(t('copied')))}><Copy />{t('copy')}</Button></span>;
}

/** A switch of its own, because Google has to know the second address first. */
function Login({ data }: { data: AdminGoogleOverview }) {
  const t = useTranslations('adminGoogle'), client = useQueryClient();
  const change = useMutation({ mutationFn: (on: boolean) => api('/admin/google/login', { method: 'PUT', body: { on } }), onSettled: () => client.invalidateQueries({ queryKey: KEY }) });
  return (
    <Card title={t('loginTitle')} className="lg:col-span-2" action={<span className="flex items-center gap-2 text-sm font-medium"><span aria-hidden className={`size-2.5 rounded-full ${data.login ? 'bg-good' : 'bg-muted'}`} />{t(data.login ? 'loginOn' : 'loginOff')}</span>}>
      <p className="max-w-prose text-sm text-muted">{t('loginBody')}</p>
      <ol className="mt-4 list-decimal space-y-3 pl-5 text-sm marker:text-muted">
        <li>{t.rich('loginStep1', { a: link('https://console.cloud.google.com/auth/clients') })}<Address url={data.loginRedirectUrl} /></li>
        <li>{t.rich('loginStep2', { a: link('https://console.cloud.google.com/auth/audience'), b })}</li>
        <li>{t('loginStep3')}</li>
      </ol>
      {change.error && <div className="mt-4"><ErrorNote error={change.error} /></div>}
      <div className="mt-5">{data.clientId ? <Button variant={data.login ? 'secondary' : 'primary'} busy={change.isPending} onClick={() => change.mutate(!data.login)}>{t(data.login ? 'turnOff' : 'turnOn')}</Button> : <p className="text-sm font-medium">{t('loginKeys')}</p>}</div>
    </Card>
  );
}

function Steps({ redirect }: { redirect: string }) {
  const t = useTranslations('adminGoogle');
  return (
    <Card title={t('how')}>
      <ol className="list-decimal space-y-3 pl-5 text-sm marker:text-muted">
        <li>{t.rich('step1', { a: link('https://console.cloud.google.com/projectcreate') })}</li>
        <li>{t.rich('step2', { a: link('https://console.cloud.google.com/apis/library'), b })}</li>
        <li>{t.rich('step3', { a: link('https://console.cloud.google.com/auth/overview'), b })}</li>
        <li>{t.rich('step4', { a: link('https://console.cloud.google.com/auth/clients'), b })}<Address url={redirect} /></li>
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
