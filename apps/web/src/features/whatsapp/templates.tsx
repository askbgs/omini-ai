'use client';
import { WA_TEMPLATE_CATEGORIES, waTemplateSchema, type WaNumberItem } from '@omniai/shared';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Dialog, ErrorNote, Field, SelectField, Skeleton, TextArea } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useApiForm } from '@/lib/use-api-form';
import { cn } from '@/lib/utils';
import { fillBlanks, useNumbers, useTemplates, useWaReload } from './data';
import { MetaErrorNote, WaFrame } from './frame';

const LANGUAGES = [['en', 'English'], ['ta', 'தமிழ்'], ['si', 'සිංහල']] as const;
const KNOWN = ['APPROVED', 'PENDING', 'REJECTED', 'PAUSED', 'DISABLED'] as const;

export function Templates() {
  const t = useTranslations('wa');
  const { can } = useWorkspace();
  const [creating, setCreating] = useState(false);
  const { data: numbers } = useNumbers();
  return (
    <WaFrame title={t('tabs.templates')} action={can('whatsapp.manage') && !!numbers?.length && <Button onClick={() => setCreating(true)}><Plus />{t('newTemplate')}</Button>}>
      <p className="mb-6 max-w-prose text-muted">{t('templatesIntro')}</p>
      <List />
      {numbers && <Dialog open={creating} onOpenChange={setCreating} title={t('newTemplate')}><NewTemplate numbers={numbers} onSaved={() => setCreating(false)} /></Dialog>}
    </WaFrame>
  );
}

function List() {
  const t = useTranslations('wa');
  const { data, error, refetch } = useTemplates();
  if (error) return <ErrorNote error={error} onRetry={() => void refetch()} />;
  if (!data) return <Skeleton className="h-60 rounded-3xl" />;
  if (!data.length) return <p className="text-muted">{t('templatesEmpty')}</p>;
  return (
    <ul className="grid gap-4 md:grid-cols-2">
      {data.map((x) => {
        const known = KNOWN.find((k) => k === x.status);
        return (
          <li key={x.id} className="flex flex-col rounded-3xl bg-panel p-5">
            <div className="flex items-start justify-between gap-3"><div className="min-w-0"><p className="font-semibold [overflow-wrap:anywhere]">{x.name}</p><p className="text-sm text-muted">{LANGUAGES.find(([k]) => k === x.language)?.[1] ?? x.language}, {t.has(`categories.${x.category}` as 'categories.UTILITY') ? t(`categories.${x.category}` as 'categories.UTILITY') : x.category}</p></div>
              <span className={cn('shrink-0 text-sm font-semibold', x.status === 'APPROVED' ? 'text-good' : x.status === 'REJECTED' || x.status === 'DISABLED' ? 'text-bad' : 'text-muted')}>{known ? t(`templateStatus.${known}`) : x.status}</span></div>
            <p className="mt-3 whitespace-pre-wrap rounded-2xl bg-raised p-4 text-sm [overflow-wrap:anywhere]">{[x.header, x.body, x.footer].filter(Boolean).join('\n\n')}</p>
            {x.reason && <p className="mt-2 text-sm text-bad">{t('metaSays', { words: x.reason })}</p>}
            {x.status === 'APPROVED' && !x.sendable && <p className="mt-2 text-sm text-muted">{t('notSendable')}</p>}
          </li>
        );
      })}
    </ul>
  );
}

function NewTemplate({ numbers, onSaved }: { numbers: WaNumberItem[]; onSaved: () => void }) {
  const t = useTranslations('wa');
  const toast = useToast();
  const { org } = useWorkspace();
  const reload = useWaReload();
  const accounts = [...new Map(numbers.map((n) => [n.connectionId, n])).values()];
  const form = useApiForm<{ connectionId: string; name: string; language: string; category: 'UTILITY' | 'MARKETING'; body: string; footer: string; examples: string[] }>({
    schema: waTemplateSchema as never, defaultValues: { connectionId: accounts[0]!.connectionId, name: '', language: 'en', category: 'UTILITY', body: '', footer: '', examples: [] },
    submit: (v) => api('/whatsapp/templates', { method: 'POST', body: v, org: org.id }), onSuccess: async () => { toast(t('templateSent')); await reload(); onSaved(); },
  });
  const body = form.watch('body'), examples = form.watch('examples');
  const blanks = new Set(body.match(/\{\{\d+\}\}/g) ?? []).size;
  // As many examples as blanks, so the check never complains about fields that are not on the screen.
  if (examples.length !== blanks) form.setValue('examples', Array.from({ length: blanks }, (_, i) => examples[i] ?? ''));
  return (
    <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
      {form.mutation.error && <MetaErrorNote error={form.mutation.error} />}
      {accounts.length > 1 && <SelectField label={t('account')} {...form.register('connectionId')}>{accounts.map((n) => <option key={n.connectionId} value={n.connectionId}>{n.name}</option>)}</SelectField>}
      <Field label={t('templateName')} hint={t('templateNameHint')} placeholder="order_ready" autoComplete="off" {...form.field('name')} />
      <div className="grid grid-cols-2 gap-3">
        <SelectField label={t('language')} {...form.register('language')}>{LANGUAGES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</SelectField>
        <SelectField label={t('category')} {...form.register('category')}>{WA_TEMPLATE_CATEGORIES.map((c) => <option key={c} value={c}>{t(`categories.${c}`)}</option>)}</SelectField>
      </div>
      <TextArea label={t('templateBody')} hint={t('templateBodyHint')} rows={4} className="min-h-28" placeholder={t('templatePlaceholder')} {...form.field('body')} />
      {examples.map((_, i) => <Field key={i} label={t('example', { n: i + 1 })} {...form.field(`examples.${i}` as 'examples')} />)}
      <Field label={t('footer')} maxLength={60} {...form.field('footer')} />
      {body && <p className="whitespace-pre-wrap rounded-2xl bg-raised p-4 text-sm [overflow-wrap:anywhere]">{[fillBlanks(body, examples), form.watch('footer')].filter(Boolean).join('\n\n')}</p>}
      <Button type="submit" busy={form.mutation.isPending}>{t('sendForReview')}</Button>
    </form>
  );
}
