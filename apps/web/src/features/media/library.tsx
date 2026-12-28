'use client';
import { organizationSchema, type MediaAssetItem, type Page } from '@omniai/shared';
import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { FolderPlus, Pencil, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useDeferredValue, useState } from 'react';
import { Button, ConfirmDialog, controlStyles, Dialog, EmptyState, ErrorNote, Field, PageTitle, Skeleton } from '@/components/ui';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useApiForm } from '@/lib/use-api-form';
import { cn } from '@/lib/utils';
import { useMediaReload } from './data';
import { Studio, UploadButton } from './parts';
import { AssetTile, AssetViewer, type Folder } from './viewer';

const VIEWS = { all: '', images: 'kind=IMAGE', videos: 'kind=VIDEO', favorites: 'favorite=true', uploads: 'uploads=true' } as const;
type View = keyof typeof VIEWS;

export function Library() {
  const t = useTranslations('nav');
  return <Studio title={<PageTitle action={<UploadButton variant="secondary" />}>{t('creations')}</PageTitle>}><Shelves /></Studio>;
}

const pill = (on: boolean) => cn('min-h-10 whitespace-nowrap rounded-xl px-4 text-sm font-medium', on ? 'bg-fill text-on-fill' : 'bg-panel text-muted hover:bg-raised hover:text-ink');

function Shelves() {
  const t = useTranslations();
  const { org } = useWorkspace();
  const reload = useMediaReload();
  const [view, setView] = useState<View>('all');
  const [folderId, setFolderId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState<'new' | 'rename' | null>(null);
  const [deleting, setDeleting] = useState(false);
  const { data: folders } = useOrgQuery<Folder[]>('/media/folders');
  const folder = folders?.find((f) => f.id === folderId);
  const q = useDeferredValue(query.trim());
  const params = new URLSearchParams({ ...(q && { q }), ...(folder && { folderId: folder.id }), limit: '30' });
  const path = `/media/assets?${[folder ? '' : VIEWS[view], params.toString()].filter(Boolean).join('&')}`;
  const { data, error, refetch, hasNextPage, fetchNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: ['org', org.id, 'assets', path], initialPageParam: '', placeholderData: (d) => d, getNextPageParam: (last: Page<MediaAssetItem>) => last.nextCursor ?? undefined,
    queryFn: ({ pageParam }) => api<Page<MediaAssetItem>>(`${path}${pageParam && `&cursor=${pageParam}`}`, { org: org.id }),
  });
  const removeFolder = useMutation({ mutationFn: () => api(`/media/folders/${folderId}`, { method: 'DELETE', org: org.id }), onSettled: () => { setDeleting(false); setFolderId(null); return reload(); } });
  const items = data?.pages.flatMap((p) => p.items);
  const untouched = view === 'all' && !folder && !q;
  return (
    <>
      <div className="mb-6 space-y-3">
        <input type="search" className={controlStyles} aria-label={t('media.searchLibrary')} placeholder={t('media.searchLibrary')} value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(VIEWS) as View[]).map((v) => <button key={v} type="button" aria-pressed={!folder && view === v} onClick={() => { setView(v); setFolderId(null); }} className={pill(!folder && view === v)}>{t(`media.views.${v}`)}</button>)}
          {folders?.map((f) => <button key={f.id} type="button" aria-pressed={f.id === folderId} onClick={() => setFolderId(f.id)} className={cn(pill(f.id === folderId), 'max-w-52 truncate')}>{f.name}</button>)}
          <Button variant="ghost" size="sm" className="min-h-10" onClick={() => setForm('new')}><FolderPlus />{t('media.newFolder')}</Button>
        </div>
        {folder && <div className="flex gap-1"><Button variant="ghost" size="sm" onClick={() => setForm('rename')}><Pencil />{t('media.renameFolder')}</Button><Button variant="ghost" size="sm" onClick={() => setDeleting(true)}><Trash2 />{t('media.deleteFolder')}</Button></div>}
      </div>
      {error && !data && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-80 rounded-3xl" />}
      {items?.length === 0 && (untouched
        ? <EmptyState title={t('media.libraryEmptyTitle')} body={t('media.libraryEmptyBody')} action={<Button asChild><Link href="/images">{t('nav.images')}</Link></Button>} />
        : <p className="py-6 text-muted">{t('media.nothingHere')}</p>)}
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{items?.map((a) => <li key={a.id}><AssetTile asset={a} square onOpen={() => setOpen(a.id)} /></li>)}</ul>
      {hasNextPage && <Button variant="secondary" className="mt-6" busy={isFetchingNextPage} onClick={() => void fetchNextPage()}>{t('common.loadMore')}</Button>}
      <AssetViewer asset={items?.find((a) => a.id === open) ?? null} onClose={() => setOpen(null)} />
      <Dialog open={!!form} onOpenChange={() => setForm(null)} title={t(form === 'rename' ? 'media.renameFolder' : 'media.newFolder')}>
        <FolderForm folder={form === 'rename' ? folder : undefined} onSaved={async (id) => { setForm(null); await reload(); if (id) setFolderId(id); }} />
      </Dialog>
      <ConfirmDialog open={deleting} onOpenChange={setDeleting} busy={removeFolder.isPending} onConfirm={() => removeFolder.mutate()} title={t('media.deleteFolder')} body={t('media.deleteFolderBody')} action={t('media.delete')} />
    </>
  );
}

function FolderForm({ folder, onSaved }: { folder?: Folder; onSaved: (id?: string) => void }) {
  const t = useTranslations('media');
  const { org } = useWorkspace();
  const form = useApiForm<{ name: string }, { id: string } | undefined>({
    schema: organizationSchema, defaultValues: { name: folder?.name ?? '' }, submit: (body) => api(folder ? `/media/folders/${folder.id}` : '/media/folders', { method: folder ? 'PATCH' : 'POST', body, org: org.id }), onSuccess: (r) => onSaved(r?.id),
  });
  return <form method="post" onSubmit={form.onSubmit} noValidate className="space-y-4">{form.mutation.error && <ErrorNote error={form.mutation.error} />}<Field label={t('name')} {...form.field('name')} /><Button type="submit" busy={form.mutation.isPending}>{t('save')}</Button></form>;
}
