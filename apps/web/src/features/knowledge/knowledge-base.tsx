'use client';
import { DOCUMENT_EXTENSIONS, MAX_FILE_BYTES, websiteSchema, type DocumentItem, type KnowledgeBaseDetail, type PassageItem, type Visibility } from '@omniai/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Ellipsis, FileText, Globe, LoaderCircle, Lock, Search, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DropdownMenu } from 'radix-ui';
import { useRef, useState } from 'react';
import { Button, Card, CheckRow, ConfirmDialog, controlStyles, Dialog, ErrorNote, Field, PageTitle, Skeleton, useErrorText } from '@/components/ui';
import { menuBox, MenuItem } from '@/components/ui/menu';
import { useToast } from '@/components/ui/toast';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api, ApiError } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { useApiForm } from '@/lib/use-api-form';
import { cn } from '@/lib/utils';
import { KnowledgeForm } from './knowledge-form';

const useReload = () => { const c = useQueryClient(); const { org } = useWorkspace(); return () => c.invalidateQueries({ queryKey: ['org', org.id] }); };

async function upload(baseId: string, org: string, file: File, visibility: Visibility) {
  if (file.size > MAX_FILE_BYTES) throw new ApiError('FILE_TOO_LARGE');
  const body = new FormData();
  body.append('visibility', visibility);
  body.append('file', file);
  const res = await fetch(`/api/v1/knowledge-bases/${baseId}/documents`, { method: 'POST', body, headers: { 'x-organization-id': org } }).catch(() => { throw new ApiError('NETWORK'); });
  if (!res.ok) throw new ApiError((await res.json().catch(() => null))?.error?.code ?? 'SERVICE_UNAVAILABLE');
}

function AddDocuments({ baseId }: { baseId: string }) {
  const t = useTranslations('knowledge');
  const toast = useToast();
  const errorText = useErrorText();
  const reload = useReload();
  const { org } = useWorkspace();
  const input = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [mine, setMine] = useState(false);
  const [sending, setSending] = useState<{ done: number; total: number } | null>(null);
  const visibility: Visibility = mine ? 'PRIVATE' : 'WORKSPACE';
  const website = useApiForm<{ url: string }>({
    schema: websiteSchema as never, defaultValues: { url: '' },
    submit: ({ url }) => api(`/knowledge-bases/${baseId}/websites`, { method: 'POST', body: { url, visibility }, org: org.id }),
    onSuccess: async () => { website.reset(); await reload(); },
  });
  const send = async (files: File[]) => {
    if (!files.length || sending) return;
    for (const [i, file] of files.entries()) {
      setSending({ done: i, total: files.length });
      await upload(baseId, org.id, file, visibility).catch((e: unknown) => toast(`${file.name}: ${errorText(e)}`, true));
      void reload();
    }
    setSending(null);
  };
  return (
    <Card title={t('add')}>
      <div
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); void send([...e.dataTransfer.files]); }}
        className={cn('rounded-2xl border border-dashed p-5 text-sm', dragging && 'border-accent bg-raised')}
      >
        <input ref={input} type="file" multiple hidden accept={DOCUMENT_EXTENSIONS.map((x) => `.${x}`).join(',')} onChange={(e) => { void send([...(e.target.files ?? [])]); e.target.value = ''; }} />
        <Button busy={!!sending} onClick={() => input.current?.click()}>{!sending && <Upload />}{sending ? t('uploading', { n: sending.done + 1, total: sending.total }) : t('chooseFiles')}</Button>
        <p className="mt-3 text-muted">{t('fileHint')}</p>
      </div>
      <form method="post" onSubmit={website.onSubmit} noValidate className="mt-5 space-y-3">
        {website.mutation.error && <ErrorNote error={website.mutation.error} />}
        <Field label={t('website')} inputMode="url" autoComplete="off" placeholder="example.lk/about" hint={t('websiteHint')} {...website.field('url')} />
        <Button type="submit" variant="secondary" busy={website.mutation.isPending}>{t('addWebsite')}</Button>
      </form>
      <CheckRow className="-mx-3 mt-4" title={t('onlyMe')} body={t('onlyMeHint')} checked={mine} onChange={(e) => setMine(e.target.checked)} />
    </Card>
  );
}

function DocumentRow({ d, baseId, onDelete }: { d: DocumentItem; baseId: string; onDelete: () => void }) {
  const t = useTranslations('knowledge');
  const errors = useTranslations('errors');
  const format = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const reload = useReload();
  const { org } = useWorkspace();
  const act = useMutation({
    mutationFn: (change: 'reindex' | Visibility) => api(`/knowledge-bases/${baseId}/documents/${d.id}${change === 'reindex' ? '/reindex' : ''}`, change === 'reindex' ? { method: 'POST', org: org.id } : { method: 'PATCH', body: { visibility: change }, org: org.id }),
    onSettled: reload, onError: (e) => toast(errorText(e), true),
  });
  const working = d.status === 'QUEUED' || d.status === 'PROCESSING';
  const Icon = d.source === 'WEBSITE' ? Globe : FileText;
  return (
    <li className="flex items-start gap-3 py-3.5 text-sm">
      <Icon className="mt-0.5 size-5 shrink-0 text-accent" />
      <div className="min-w-0 flex-1">
        <p className="font-medium [overflow-wrap:anywhere]">{d.url ? <a href={d.url} target="_blank" rel="noreferrer noopener" className="hover:underline">{d.name}</a> : d.name}{d.visibility === 'PRIVATE' && <Lock className="ml-1.5 inline size-3.5 text-muted" aria-label={t('private')} />}</p>
        {working && <p role="status" className="flex items-center gap-1.5 text-muted"><LoaderCircle className="size-3.5 animate-spin" />{t(`status.${d.status as 'QUEUED'}`)}</p>}
        {d.status === 'READY' && <p className="text-muted">{t('ready', { count: d.chunks, credits: format.number(d.credits) })}{d.truncated && ` ${t('truncated')}`}</p>}
        {d.status === 'FAILED' && <p className="text-bad">{errors(d.errorCode ?? 'INTERNAL')}</p>}
      </div>
      {d.canManage && (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild><Button variant="ghost" size="icon" aria-label={t('menuFor', { name: d.name })}><Ellipsis /></Button></DropdownMenu.Trigger>
          <DropdownMenu.Portal><DropdownMenu.Content align="end" className={menuBox}>
            <MenuItem disabled={working} onSelect={() => act.mutate('reindex')}>{t(d.status === 'FAILED' ? 'retry' : 'reindex')}</MenuItem>
            <MenuItem onSelect={() => act.mutate(d.visibility === 'PRIVATE' ? 'WORKSPACE' : 'PRIVATE')}>{t(d.visibility === 'PRIVATE' ? 'shareIt' : 'hideIt')}</MenuItem>
            <MenuItem className="text-bad" onSelect={onDelete}>{t('delete')}</MenuItem>
          </DropdownMenu.Content></DropdownMenu.Portal>
        </DropdownMenu.Root>
      )}
    </li>
  );
}

function Documents({ baseId }: { baseId: string }) {
  const t = useTranslations('knowledge');
  const { org } = useWorkspace();
  const reload = useReload();
  const [removing, setRemoving] = useState<DocumentItem | null>(null);
  const { data, error, refetch } = useOrgQuery<DocumentItem[]>(`/knowledge-bases/${baseId}/documents`, {
    refetchInterval: (q) => (q.state.data?.some((d) => d.status === 'QUEUED' || d.status === 'PROCESSING') ? 2000 : false),
  });
  const remove = useMutation({ mutationFn: (d: DocumentItem) => api(`/knowledge-bases/${baseId}/documents/${d.id}`, { method: 'DELETE', org: org.id }), onSettled: () => { setRemoving(null); return reload(); } });
  return (
    <Card title={t('documents')}>
      {(error ?? remove.error) && <ErrorNote error={error ?? remove.error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-24" />}
      {data?.length === 0 && <p className="text-sm text-muted">{t('noDocuments')}</p>}
      <ul className="-my-3.5 divide-y">{data?.map((d) => <DocumentRow key={d.id} d={d} baseId={baseId} onDelete={() => setRemoving(d)} />)}</ul>
      <ConfirmDialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} busy={remove.isPending} onConfirm={() => removing && remove.mutate(removing)} title={t('deleteDocument', { name: removing?.name ?? '' })} body={t('deleteDocumentBody')} action={t('delete')} />
    </Card>
  );
}

function TrySearch({ baseId }: { baseId: string }) {
  const t = useTranslations('knowledge');
  const format = useFormat();
  const { org } = useWorkspace();
  const [query, setQuery] = useState('');
  const search = useMutation({ mutationFn: () => api<PassageItem[]>(`/knowledge-bases/${baseId}/search`, { method: 'POST', body: { query }, org: org.id }) });
  return (
    <Card title={t('try')}>
      <form onSubmit={(e) => { e.preventDefault(); if (query.trim()) search.mutate(); }} className="flex gap-2">
        <input className={controlStyles} aria-label={t('question')} placeholder={t('question')} value={query} maxLength={1000} onChange={(e) => setQuery(e.target.value)} />
        <Button type="submit" size="icon" className="size-11" aria-label={t('search')} busy={search.isPending} disabled={!query.trim()}>{!search.isPending && <Search />}</Button>
      </form>
      {search.error && <div className="mt-4"><ErrorNote error={search.error} /></div>}
      {!search.data && !search.error && <p className="mt-3 text-sm text-muted">{t('tryHint')}</p>}
      {search.data?.length === 0 && <p role="status" className="mt-4 text-sm text-muted">{t('nothing')}</p>}
      <ol className="mt-2 divide-y">
        {search.data?.map((p, i) => (
          <li key={i} className="py-4 text-sm">
            <p className="flex flex-wrap items-baseline justify-between gap-x-3"><span className="font-medium [overflow-wrap:anywhere]">{p.documentName}{p.location && <span className="font-normal text-muted">, {p.location}</span>}</span>
              <span className="tabular-nums text-accent">{t('match', { percent: format.number(Math.round(p.similarity * 100)) })}{p.wordMatch && <span className="text-muted"> {t('wordMatch')}</span>}</span></p>
            <p className="mt-1.5 line-clamp-5 whitespace-pre-line text-muted [overflow-wrap:anywhere]">{p.content}</p>
          </li>
        ))}
      </ol>
    </Card>
  );
}

export function KnowledgeBase({ id }: { id: string }) {
  const t = useTranslations();
  const router = useRouter();
  const reload = useReload();
  const toast = useToast();
  const errorText = useErrorText();
  const { org } = useWorkspace();
  const { data: base, error, refetch } = useOrgQuery<KnowledgeBaseDetail>(`/knowledge-bases/${id}`);
  const [dialog, setDialog] = useState<'edit' | 'delete' | 'reindex' | null>(null);
  const act = useMutation({
    mutationFn: (what: 'delete' | 'reindex') => api(`/knowledge-bases/${id}${what === 'reindex' ? '/reindex' : ''}`, { method: what === 'reindex' ? 'POST' : 'DELETE', org: org.id }),
    onSuccess: async (_, what) => { setDialog(null); if (what === 'delete') router.replace('/knowledge'); else await reload(); },
    onError: (e) => { setDialog(null); toast(errorText(e), true); },
  });
  const close = (o: boolean) => !o && setDialog(null);
  return (
    <>
      <Link href="/knowledge" className="mb-4 inline-flex items-center gap-2 text-sm font-medium text-muted hover:text-ink"><ArrowLeft className="size-4" />{t('nav.knowledge')}</Link>
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!base && !error && <Skeleton className="h-60" />}
      {base && <>
        <PageTitle action={base.canManage && (
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild><Button variant="secondary" size="icon" aria-label={t('knowledge.menuFor', { name: base.name })}><Ellipsis /></Button></DropdownMenu.Trigger>
            <DropdownMenu.Portal><DropdownMenu.Content align="end" className={menuBox}>
              <MenuItem onSelect={() => setDialog('edit')}>{t('knowledge.edit')}</MenuItem>
              <MenuItem onSelect={() => setDialog('reindex')}>{t('knowledge.reindexAll')}</MenuItem>
              <MenuItem className="text-bad" onSelect={() => setDialog('delete')}>{t('knowledge.delete')}</MenuItem>
            </DropdownMenu.Content></DropdownMenu.Portal>
          </DropdownMenu.Root>
        )}>{base.name}</PageTitle>
        {base.description && <p className="-mt-4 mb-6 max-w-prose text-muted">{base.description}</p>}
        {base.outdated && base.canManage && base.documents > 0 && <div className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-3 text-sm"><span className="min-w-0 flex-1 basis-60">{t('knowledge.outdated')}</span><Button size="sm" variant="secondary" onClick={() => setDialog('reindex')}>{t('knowledge.reindexAll')}</Button></div>}
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-5">
          <div className="grid grid-cols-1 gap-4 lg:col-span-3"><Documents baseId={id} /><TrySearch baseId={id} /></div>
          <div className="max-lg:order-first lg:col-span-2"><AddDocuments baseId={id} /></div>
        </div>
        <Dialog open={dialog === 'edit'} onOpenChange={close} title={t('knowledge.edit')}><KnowledgeForm base={base} onSaved={() => { setDialog(null); toast(t('common.saved')); void reload(); }} /></Dialog>
        <ConfirmDialog open={dialog === 'delete'} onOpenChange={close} busy={act.isPending} onConfirm={() => act.mutate('delete')} title={t('knowledge.deleteTitle', { name: base.name })} body={t('knowledge.deleteBody')} action={t('knowledge.delete')} />
        <ConfirmDialog open={dialog === 'reindex'} onOpenChange={close} busy={act.isPending} onConfirm={() => act.mutate('reindex')} title={t('knowledge.reindexTitle')} body={t('knowledge.reindexBody')} action={t('knowledge.reindexAll')} />
      </>}
    </>
  );
}
