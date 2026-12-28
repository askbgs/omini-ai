'use client';
import { emailSettingsSchema, type AdminEmailOverview } from '@omniai/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, ConfirmDialog, ErrorNote, Field, PageTitle, Skeleton } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useApiForm } from '@/lib/use-api-form';
import { cn } from '@/lib/utils';
import { AdminTabs } from './tabs';

const KEY = ['admin', 'email'];
type Input = { apiKey: string; fromName: string; fromAddress: string };

function Sender({ data }: { data: AdminEmailOverview }) {
  const t = useTranslations('adminEmail');
  const errors = useTranslations('errors');
  const toast = useToast();
  const client = useQueryClient();
  const { me } = useWorkspace();
  const [removing, setRemoving] = useState(false);
  const reload = () => client.invalidateQueries({ queryKey: KEY });
  const form = useApiForm<Input>({
    schema: emailSettingsSchema as never, defaultValues: { apiKey: '', fromName: data.fromName, fromAddress: data.fromAddress },
    submit: (body) => api('/admin/email', { method: 'PUT', body }),
    onSuccess: async (_r, values) => { form.reset({ ...values, apiKey: '' }); toast(t('sent', { email: me.user.email })); await reload(); },
  });
  const remove = useMutation({ mutationFn: () => api('/admin/email', { method: 'DELETE' }), onSettled: () => { setRemoving(false); return reload(); } });
  const state = !data.source ? 'off' : data.testOnly ? 'test' : 'on';
  return (
    <Card title={t('sender')}>
      <div role="status" className="mb-6 flex items-start gap-3 text-sm">
        <span aria-hidden className={cn('mt-1.5 size-2.5 shrink-0 rounded-full', { off: 'bg-muted', test: 'bg-fill', on: 'bg-good' }[state])} />
        <div><p className="font-semibold">{t(`state.${state}`)}</p><p className="text-muted">{t(`stateBody.${state}`)}</p></div>
      </div>
      {data.encryptionReady ? (
        <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
          {(form.mutation.error ?? remove.error) && <ErrorNote error={form.mutation.error ?? remove.error} />}
          <Field label={t('apiKey')} type="password" autoComplete="off" placeholder="re_…" hint={data.keyHint ? t('keyKept', { hint: data.keyHint }) : undefined} {...form.field('apiKey')} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('fromName')} {...form.field('fromName')} />
            <Field label={t('fromAddress')} type="email" autoComplete="off" placeholder="hello@example.lk" {...form.field('fromAddress')} />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" busy={form.mutation.isPending}>{t('save')}</Button>
            {data.source === 'saved' && <Button variant="danger" onClick={() => setRemoving(true)}>{t('remove')}</Button>}
          </div>
          <p className="text-sm text-muted">{t('saveHint', { email: me.user.email })}</p>
        </form>
      ) : <p className="text-sm text-muted">{errors('ENCRYPTION_NOT_CONFIGURED')}</p>}
      <ConfirmDialog open={removing} onOpenChange={setRemoving} busy={remove.isPending} onConfirm={() => remove.mutate()} title={t('removeTitle')} body={t('removeBody')} action={t('remove')} />
    </Card>
  );
}

function Steps() {
  const t = useTranslations('adminEmail');
  const link = (href: string) => (chunks: React.ReactNode) => <a href={href} target="_blank" rel="noreferrer" className="font-medium text-accent underline underline-offset-4">{chunks}</a>;
  return (
    <Card title={t('how')}>
      <ol className="list-decimal space-y-3 pl-5 text-sm marker:text-muted">
        <li>{t.rich('step1', { a: link('https://resend.com/signup') })}</li>
        <li>{t.rich('step2', { a: link('https://resend.com/domains') })}</li>
        <li>{t.rich('step3', { a: link('https://resend.com/api-keys') })}</li>
        <li>{t('step4')}</li>
      </ol>
      <p className="mt-4 border-t pt-4 text-sm text-muted">{t('noDomain')}</p>
    </Card>
  );
}

export function EmailAdmin() {
  const t = useTranslations();
  const { data, error, refetch } = useQuery({ queryKey: KEY, queryFn: () => api<AdminEmailOverview>('/admin/email') });
  return (
    <>
      <PageTitle>{t('adminEmail.title')}</PageTitle>
      <p className="-mt-4 mb-6 text-muted">{t('admin.scope')}</p>
      <AdminTabs />
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-60" />}
      {data && (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-5">
          <div className="lg:col-span-3"><Sender data={data} /></div>
          <div className="lg:col-span-2"><Steps /></div>
        </div>
      )}
    </>
  );
}
