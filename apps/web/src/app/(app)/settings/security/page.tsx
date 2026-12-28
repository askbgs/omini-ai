'use client';
import { changePasswordSchema, type ChangePasswordInput, type SessionItem } from '@omniai/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { Button, Card, ErrorNote, Skeleton, useErrorText } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { PasswordField } from '@/features/auth/forms';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { useApiForm } from '@/lib/use-api-form';

/** "Chrome, Windows" from a user-agent string; null when it is not recognized. */
function deviceName(ua: string | null) {
  const browser = /(Edg|OPR|Firefox|Chrome|Safari)\//.exec(ua ?? '')?.[1];
  const system = /(Windows|Android|iPhone|iPad|Mac OS|Linux)/.exec(ua ?? '')?.[1];
  const name = [browser && ({ Edg: 'Edge', OPR: 'Opera' }[browser] ?? browser), system && ({ 'Mac OS': 'macOS' }[system] ?? system)].filter(Boolean).join(', ');
  return name || null;
}

export default function SecurityPage() {
  const t = useTranslations();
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
  return (
    <>
      <Card title={t('settings.changePassword')}>
        <form onSubmit={form.onSubmit} noValidate className="space-y-4">
          {form.mutation.error && <ErrorNote error={form.mutation.error} />}
          <PasswordField label={t('settings.currentPassword')} autoComplete="current-password" {...form.field('currentPassword')} />
          <PasswordField label={t('auth.newPassword')} autoComplete="new-password" hint={t('auth.passwordHint')} {...form.field('newPassword')} />
          <Button type="submit" busy={form.mutation.isPending}>{t('settings.changePassword')}</Button>
        </form>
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
    </>
  );
}
