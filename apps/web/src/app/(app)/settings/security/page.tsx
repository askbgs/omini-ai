'use client';
import { changePasswordSchema, deviceName, type AuditItem, type ChangePasswordInput, type SessionItem } from '@omniai/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Button, Card, ErrorNote, Skeleton, useErrorText } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { PasswordField } from '@/features/auth/forms';
import { useAuditText } from '@/features/security/audit-log';
import { DeleteAccountCard } from '@/features/security/delete-account';
import { SetPassword } from '@/features/security/set-password';
import { TwoStepCard } from '@/features/security/two-step';
import { useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { useApiForm } from '@/lib/use-api-form';

export default function SecurityPage() {
  const t = useTranslations();
  const { me } = useWorkspace();
  const toast = useToast();
  const format = useFormat();
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const reload = () => queryClient.invalidateQueries({ queryKey: ['sessions'] });
  const sessions = useQuery({ queryKey: ['sessions'], queryFn: () => api<SessionItem[]>('/auth/sessions') });
  const revoke = useMutation({ mutationFn: (id: string) => api(`/auth/sessions/${id}`, { method: 'DELETE' }), onSettled: reload, onError: (e) => toast(errorText(e), true) });
  const form = useApiForm<ChangePasswordInput>({
    schema: changePasswordSchema, defaultValues: { currentPassword: '', newPassword: '' },
    submit: (body) => api('/auth/change-password', { method: 'POST', body }),
    onSuccess: () => { form.reset(); toast(t('settings.passwordChanged')); void reload(); },
  });
  const text = useAuditText();
  const events = useQuery({ queryKey: ['security-events'], queryFn: () => api<AuditItem[]>('/auth/activity') });
  return (
    <>
      <TwoStepCard />
      <Card title={t(me.user.hasPassword ? 'settings.changePassword' : 'security.setPassword')}>
        {!me.user.hasPassword ? <SetPassword /> : <form onSubmit={form.onSubmit} noValidate className="space-y-4">
          {form.mutation.error && <ErrorNote error={form.mutation.error} />}
          <PasswordField label={t('settings.currentPassword')} autoComplete="current-password" {...form.field('currentPassword')} />
          <PasswordField label={t('auth.newPassword')} autoComplete="new-password" hint={t('auth.passwordHint')} {...form.field('newPassword')} />
          <Button type="submit" busy={form.mutation.isPending}>{t('settings.changePassword')}</Button>
        </form>}
      </Card>
      <Card title={t('settings.sessions')}>
        {sessions.error && <ErrorNote error={sessions.error} onRetry={() => void sessions.refetch()} />}
        {sessions.isPending && <Skeleton className="h-16" />}
        <ul className="-my-3 divide-y">
          {sessions.data?.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-4 py-3 text-sm">
              <div className="min-w-0">
                <p className="font-medium">{deviceName(s.userAgent) ?? t('settings.unknownDevice')}</p>
                <p className="text-muted">{s.current ? t('settings.thisDevice') : t('settings.lastSeen', { when: format.ago(s.lastSeenAt) })}{s.ipAddress && ` · ${s.ipAddress}`}</p>
              </div>
              {!s.current && <Button variant="secondary" size="sm" busy={revoke.isPending && revoke.variables === s.id} onClick={() => revoke.mutate(s.id)}>{t('settings.logoutDevice')}</Button>}
            </li>
          ))}
        </ul>
      </Card>
      <Card title={t('settings.events')}>
        {events.error && <ErrorNote error={events.error} onRetry={() => void events.refetch()} />}
        {events.isPending && <Skeleton className="h-16" />}
        <ul className="space-y-2.5 text-sm">{events.data?.map((e) => <li key={e.id} className="flex items-baseline justify-between gap-4"><span className="min-w-0 [overflow-wrap:anywhere]">{text(e)}<span className="block text-muted">{[e.metadata.device, e.ip].filter(Boolean).join(', ')}</span></span><time className="shrink-0 text-muted">{format.date(e.at)}</time></li>)}</ul>
      </Card>
      <DeleteAccountCard />
    </>
  );
}
