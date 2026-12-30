'use client';
import { setPasswordSchema } from '@omniai/shared';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { Button, ErrorNote } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { PasswordField } from '@/features/auth/forms';
import { api } from '@/lib/api';
import { useApiForm } from '@/lib/use-api-form';

/** For people who came with Google. Takes the place of every form that asks for the password they do not have. */
export function SetPassword() {
  const t = useTranslations(), toast = useToast(), router = useRouter();
  const form = useApiForm<{ newPassword: string }>({ schema: setPasswordSchema, defaultValues: { newPassword: '' }, submit: (body) => api('/auth/set-password', { method: 'POST', body }), onSuccess: () => { toast(t('security.passwordSet')); router.refresh(); } });
  return (
    <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
      <p className="max-w-prose text-sm text-muted">{t('security.noPassword')}</p>
      {form.mutation.error && <ErrorNote error={form.mutation.error} />}
      <PasswordField label={t('auth.newPassword')} autoComplete="new-password" hint={t('auth.passwordHint')} {...form.field('newPassword')} />
      <Button type="submit" busy={form.mutation.isPending}>{t('security.setPassword')}</Button>
    </form>
  );
}
