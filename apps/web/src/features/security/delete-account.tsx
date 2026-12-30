'use client';
import { deleteAccountSchema, type DeleteAccountPreview } from '@omniai/shared';
import { useQuery } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, Dialog, ErrorNote, Field, Skeleton } from '@/components/ui';
import { PasswordField } from '@/features/auth/forms';
import { useWorkspace } from '@/features/shell/workspace';
import { SetPassword } from './set-password';
import { api } from '@/lib/api';
import { useApiForm } from '@/lib/use-api-form';

export function DeleteAccountCard() {
  const t = useTranslations('deleteAccount');
  const { me } = useWorkspace();
  const [open, setOpen] = useState(false);
  return (
    <Card title={t('title')}>
      <p className="mb-5 max-w-prose text-sm text-muted">{t('body')}</p>
      <Button variant="danger" onClick={() => setOpen(true)}><Trash2 />{t('button')}</Button>
      <Dialog open={open} onOpenChange={setOpen} title={t('ask')}>{open && (me.user.hasPassword ? <Confirm close={() => setOpen(false)} /> : <SetPassword />)}</Dialog>
    </Card>
  );
}

const FATES = ['blocked', 'delete', 'leave'] as const;
function Confirm({ close }: { close: () => void }) {
  const t = useTranslations();
  const { data: p, error, refetch } = useQuery({ queryKey: ['delete-account'], queryFn: () => api<DeleteAccountPreview>('/users/me/delete'), staleTime: 0, gcTime: 0 });
  const form = useApiForm<{ password: string; code: string }>({ schema: deleteAccountSchema as never, defaultValues: { password: '', code: '' }, submit: (body) => api('/users/me/delete', { method: 'POST', body }), onSuccess: () => location.assign('/login?deleted=1') });
  if (error) return <ErrorNote error={error} onRetry={() => void refetch()} />;
  if (!p) return <Skeleton className="h-60" />;
  const blocked = p.workspaces.some((w) => w.fate === 'blocked'), plan = p.workspaces.some((w) => w.plan);
  return (
    <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-5">
      {FATES.map((fate) => {
        const list = p.workspaces.filter((w) => w.fate === fate);
        return list.length > 0 && (
          <div key={fate} className={fate === 'blocked' ? 'rounded-2xl bg-bad/10 p-4 text-sm' : 'text-sm'}>
            <p className={fate === 'blocked' ? 'font-medium' : 'text-muted'}>{t(`deleteAccount.${fate}`)}</p>
            <ul className="mt-1.5 space-y-1 font-semibold [overflow-wrap:anywhere]">{list.map((w) => <li key={w.id}>{w.name}</li>)}</ul>
          </div>
        );
      })}
      {blocked ? <Button variant="secondary" onClick={close}>{t('common.cancel')}</Button> : (
        <>
          {plan && <p className="text-sm">{t('deleteAccount.plan')}</p>}
          <p className="text-sm">{t('deleteAccount.kept')}</p>
          {form.mutation.error && <ErrorNote error={form.mutation.error} />}
          <PasswordField label={t('auth.password')} autoComplete="current-password" {...form.field('password')} />
          {p.twoStep && <Field label={t('auth.code.label')} hint={t('auth.code.hint')} autoComplete="one-time-code" maxLength={20} {...form.field('code')} />}
          <div className="flex flex-wrap justify-end gap-2"><Button variant="secondary" onClick={close}>{t('common.cancel')}</Button><Button type="submit" variant="danger" busy={form.mutation.isPending || form.mutation.isSuccess}>{t('deleteAccount.now')}</Button></div>
        </>
      )}
    </form>
  );
}
