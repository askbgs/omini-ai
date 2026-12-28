'use client';
import { organizationSchema } from '@omniai/shared';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { Button, Card, ErrorNote, Field } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useApiForm } from '@/lib/use-api-form';

export default function ProfilePage() {
  const t = useTranslations();
  const { me } = useWorkspace();
  const router = useRouter();
  const toast = useToast();
  const form = useApiForm<{ name: string }>({
    schema: organizationSchema, defaultValues: { name: me.user.name },
    submit: (body) => api('/users/me', { method: 'PATCH', body }),
    onSuccess: () => { toast(t('common.saved')); router.refresh(); },
  });
  return (
    <Card title={t('settings.profile')}>
      <form onSubmit={form.onSubmit} noValidate className="space-y-4">
        {form.mutation.error && <ErrorNote error={form.mutation.error} />}
        <Field label={t('auth.name')} autoComplete="name" {...form.field('name')} />
        <Field label={t('auth.email')} value={me.user.email} readOnly className="opacity-70" />
        <Button type="submit" busy={form.mutation.isPending}>{t('common.save')}</Button>
      </form>
    </Card>
  );
}
