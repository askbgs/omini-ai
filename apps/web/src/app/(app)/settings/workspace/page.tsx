'use client';
import { organizationSchema } from '@omniai/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { Button, Card, ErrorNote, Field } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useApiForm } from '@/lib/use-api-form';

export default function WorkspacePage() {
  const t = useTranslations();
  const { org } = useWorkspace();
  const router = useRouter();
  const toast = useToast();
  const queryClient = useQueryClient();
  const form = useApiForm<{ name: string }>({
    schema: organizationSchema, defaultValues: { name: org.name },
    submit: (body) => api('/organizations/current', { method: 'PATCH', body, org: org.id }),
    onSuccess: () => { toast(t('common.saved')); void queryClient.invalidateQueries({ queryKey: ['org', org.id] }); router.refresh(); },
  });
  return (
    <Card title={t('settings.workspace')}>
      <form onSubmit={form.onSubmit} noValidate className="space-y-4">
        {form.mutation.error && <ErrorNote error={form.mutation.error} />}
        <Field label={t('header.workspaceName')} hint={t('settings.renameHint')} {...form.field('name')} />
        <Button type="submit" busy={form.mutation.isPending}>{t('common.save')}</Button>
      </form>
    </Card>
  );
}
