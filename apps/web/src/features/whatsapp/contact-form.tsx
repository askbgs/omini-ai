'use client';
import { waContactSchema, type WaContactItem } from '@omniai/shared';
import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, CheckRow, ErrorNote, Field, TextArea, useErrorText } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { useApiForm } from '@/lib/use-api-form';
import { useWaReload } from './data';

const toTags = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean);

export function NewContactForm({ onSaved }: { onSaved: (id: string) => void }) {
  const t = useTranslations('wa');
  const { org } = useWorkspace();
  const reload = useWaReload();
  const form = useApiForm<{ phone: string; name: string; email: string; notes: string; optIn: boolean; optInSource: string }, { id: string }>({
    schema: waContactSchema as never, defaultValues: { phone: '', name: '', email: '', notes: '', optIn: false, optInSource: '' },
    submit: (body) => api('/whatsapp/contacts', { method: 'POST', body, org: org.id }), onSuccess: async ({ id }) => { await reload(); onSaved(id); },
  });
  return (
    <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
      {form.mutation.error && <ErrorNote error={form.mutation.error} />}
      <Field label={t('phone')} hint={t('phoneHint')} inputMode="tel" autoComplete="off" {...form.field('phone')} />
      <Field label={t('name')} autoComplete="off" {...form.field('name')} />
      <CheckRow className="-mx-3" title={t('optIn')} body={t('optInHint')} {...form.register('optIn')} />
      {form.watch('optIn') && <Field label={t('optInSource')} placeholder={t('optInPlaceholder')} {...form.field('optInSource')} />}
      <Button type="submit" busy={form.mutation.isPending}>{t('save')}</Button>
    </form>
  );
}

/** Profile, tags, notes and permission of one customer. */
export function ContactDetails({ contact: c, onChanged }: { contact: WaContactItem; onChanged?: () => void }) {
  const t = useTranslations('wa');
  const format = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const { org } = useWorkspace();
  const reload = useWaReload();
  const [draft, setDraft] = useState({ name: c.name, email: c.email ?? '', tags: c.tags.join(', '), notes: c.notes });
  const [source, setSource] = useState('');
  const [asking, setAsking] = useState(false);
  const save = useMutation({
    mutationFn: (body: object) => api(`/whatsapp/contacts/${c.id}`, { method: 'PATCH', body, org: org.id }),
    onSuccess: async () => { toast(t('saved')); setAsking(false); await reload(); onChanged?.(); }, onError: (e) => toast(errorText(e), true),
  });
  const changed = draft.name !== c.name || draft.email !== (c.email ?? '') || draft.notes !== c.notes || toTags(draft.tags).join() !== c.tags.join();
  const set = (key: keyof typeof draft) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [key]: e.target.value }));
  const state = c.optedOutAt ? 'optedOut' : c.optedInAt ? 'optedIn' : 'optUnknown';
  return (
    <div className="space-y-5 text-sm">
      <div className="rounded-2xl bg-raised p-4">
        <p className="font-semibold">{t(state)}</p>
        <p className="mt-1 text-muted">{state === 'optedIn' ? t('optedInHow', { source: c.optInSource ?? '', when: format.date(c.optedInAt!) }) : t(`${state}Hint`)}</p>
        {state === 'optedIn' ? <Button variant="ghost" size="sm" className="-ml-3 mt-1" busy={save.isPending} onClick={() => save.mutate({ optIn: false })}>{t('withdraw')}</Button>
          : asking ? (
            <form method="post" className="mt-3 space-y-2" onSubmit={(e) => { e.preventDefault(); save.mutate({ optIn: true, optInSource: source }); }}>
              <Field label={t('optInSource')} placeholder={t('optInPlaceholder')} value={source} maxLength={200} onChange={(e) => setSource(e.target.value)} />
              <Button type="submit" size="sm" busy={save.isPending} disabled={!source.trim()}>{t('confirmOptIn')}</Button>
            </form>
          ) : <Button variant="secondary" size="sm" className="mt-3 bg-panel" onClick={() => setAsking(true)}>{t('recordOptIn')}</Button>}
      </div>
      <form method="post" className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate({ name: draft.name, email: draft.email, notes: draft.notes, tags: toTags(draft.tags) }); }}>
        <Field label={t('name')} value={draft.name} maxLength={80} onChange={set('name')} />
        <Field label={t('email')} type="email" value={draft.email} onChange={set('email')} />
        <Field label={t('tags')} hint={t('tagsHint')} value={draft.tags} onChange={set('tags')} />
        <TextArea label={t('notes')} rows={3} className="min-h-20" maxLength={2000} value={draft.notes} onChange={set('notes')} />
        <Button type="submit" variant="secondary" busy={save.isPending} disabled={!changed || !draft.name.trim()}>{t('save')}</Button>
      </form>
    </div>
  );
}
