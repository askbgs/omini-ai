'use client';
import { characterSchema, type CharacterItem } from '@omniai/shared';
import { useMutation } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, ConfirmDialog, Dialog, EmptyState, ErrorNote, Field, Skeleton, TextArea } from '@/components/ui';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useApiForm } from '@/lib/use-api-form';
import { useMediaReload } from './data';
import { PictureField, Preview, Studio, VideoHeader } from './parts';

export const Characters = () => <Studio title={<VideoHeader />}><List /></Studio>;

function List() {
  const t = useTranslations('media');
  const { org } = useWorkspace();
  const reload = useMediaReload();
  const { data, error, refetch } = useOrgQuery<CharacterItem[]>('/media/characters');
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<CharacterItem | null>(null);
  const remove = useMutation({ mutationFn: (id: string) => api(`/media/characters/${id}`, { method: 'DELETE', org: org.id }), onSettled: () => { setRemoving(null); return reload(); } });
  const button = <Button onClick={() => setAdding(true)}><Plus />{t('newCharacter')}</Button>;
  return (
    <>
      {(error ?? remove.error) && <ErrorNote error={error ?? remove.error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-40 rounded-3xl" />}
      {data?.length === 0 && <EmptyState title={t('charactersEmpty')} body={t('charactersEmptyBody')} action={button} />}
      {!!data?.length && <>
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3"><p className="max-w-prose text-muted">{t('charactersEmptyBody')}</p>{button}</div>
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {data.map((c) => (
            <li key={c.id} className="flex gap-4 rounded-3xl bg-panel p-4">
              <Preview asset={c.asset} alt={c.name} className="size-24 shrink-0 rounded-2xl" />
              <div className="min-w-0 flex-1"><p className="text-lg font-semibold [overflow-wrap:anywhere]">{c.name}</p><p className="line-clamp-3 text-sm text-muted">{c.description}</p></div>
              <Button variant="ghost" size="icon" aria-label={t('deleteCharacter', { name: c.name })} onClick={() => setRemoving(c)}><Trash2 /></Button>
            </li>
          ))}
        </ul>
      </>}
      <Dialog open={adding} onOpenChange={setAdding} title={t('newCharacter')}><CharacterForm onSaved={() => { setAdding(false); void reload(); }} /></Dialog>
      <ConfirmDialog open={!!removing} onOpenChange={() => setRemoving(null)} busy={remove.isPending} onConfirm={() => removing && remove.mutate(removing.id)} title={t('deleteCharacter', { name: removing?.name ?? '' })} body={t('deleteCharacterBody')} action={t('delete')} />
    </>
  );
}

function CharacterForm({ onSaved }: { onSaved: () => void }) {
  const t = useTranslations('media');
  const { org } = useWorkspace();
  const form = useApiForm<{ name: string; description: string; assetId: string }>({
    schema: characterSchema as never, defaultValues: { name: '', description: '', assetId: '' }, submit: (body) => api('/media/characters', { method: 'POST', body, org: org.id }), onSuccess: onSaved,
  });
  const assetId = form.watch('assetId');
  return (
    <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">
      {form.mutation.error && <ErrorNote error={form.mutation.error} />}
      <PictureField label={t('picture')} hint={t('characterPictureHint')} ids={assetId ? [assetId] : []} max={1} onChange={(ids) => form.setValue('assetId', ids[0] ?? '')} />
      <Field label={t('name')} {...form.field('name')} />
      <TextArea label={t('characterLook')} rows={2} placeholder={t('characterLookPlaceholder')} {...form.field('description')} />
      <Button type="submit" busy={form.mutation.isPending} disabled={!assetId}>{t('save')}</Button>
    </form>
  );
}
