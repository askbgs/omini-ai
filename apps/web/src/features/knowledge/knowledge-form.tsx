'use client';
import { knowledgeBaseSchema, type KnowledgeBaseDetail } from '@omniai/shared';
import { useTranslations } from 'next-intl';
import { Button, ErrorNote, Field, TextArea } from '@/components/ui';
import { useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useApiForm } from '@/lib/use-api-form';

type Input = { name: string; description: string; chunkSize: number | string; chunkOverlap: number | string };

export function KnowledgeForm({ base, onSaved }: { base?: KnowledgeBaseDetail; onSaved: (id: string) => void }) {
  const t = useTranslations('knowledge');
  const { org } = useWorkspace();
  const form = useApiForm<Input, { id: string } | undefined>({
    schema: knowledgeBaseSchema as never,
    defaultValues: { name: base?.name ?? '', description: base?.description ?? '', chunkSize: base?.chunkSize ?? 1500, chunkOverlap: base?.chunkOverlap ?? 200 },
    submit: (body) => api(base ? `/knowledge-bases/${base.id}` : '/knowledge-bases', { method: base ? 'PATCH' : 'POST', body, org: org.id }),
    onSuccess: (created) => onSaved(base?.id ?? created!.id),
  });
  const { chunkSize, chunkOverlap } = form.formState.errors;
  return (
    <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
      {form.mutation.error && <ErrorNote error={form.mutation.error} />}
      <Field label={t('name')} placeholder={t('namePlaceholder')} {...form.field('name')} />
      <TextArea label={t('description')} rows={2} {...form.field('description')} />
      <details open={!!(chunkSize || chunkOverlap)} className="text-sm">
        <summary className="cursor-pointer font-medium">{t('advanced')}</summary>
        <p className="my-3 text-muted">{t('chunkHint')}</p>
        <div className="grid grid-cols-2 gap-4">
          <Field label={t('chunkSize')} inputMode="numeric" {...form.field('chunkSize')} />
          <Field label={t('chunkOverlap')} inputMode="numeric" {...form.field('chunkOverlap')} />
        </div>
      </details>
      <Button type="submit" busy={form.mutation.isPending}>{t(base ? 'save' : 'create')}</Button>
    </form>
  );
}
