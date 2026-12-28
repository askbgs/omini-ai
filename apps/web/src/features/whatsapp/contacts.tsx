'use client';
import type { Page, WaContactItem } from '@omniai/shared';
import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { MessageCircle, Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useDeferredValue, useState } from 'react';
import { Button, ConfirmDialog, controlStyles, Dialog, ErrorNote, Skeleton, useErrorText } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { ContactDetails, NewContactForm } from './contact-form';
import { shownPhone, useWaReload } from './data';
import { WaFrame } from './frame';
import { TemplateDialog } from './template-dialog';

export function Contacts() {
  const t = useTranslations('wa');
  const [adding, setAdding] = useState(false);
  const { can } = useWorkspace();
  return (
    <WaFrame title={t('tabs.contacts')} action={can('whatsapp.use') && <Button onClick={() => setAdding(true)}><Plus />{t('newContact')}</Button>}>
      <List />
      <Dialog open={adding} onOpenChange={setAdding} title={t('newContact')}><NewContactForm onSaved={() => setAdding(false)} /></Dialog>
    </WaFrame>
  );
}

function List() {
  const t = useTranslations('wa');
  const router = useRouter();
  const toast = useToast();
  const errorText = useErrorText();
  const { org, can } = useWorkspace();
  const reload = useWaReload();
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [writeTo, setWriteTo] = useState<string | null>(null);
  const [removing, setRemoving] = useState<WaContactItem | null>(null);
  const q = useDeferredValue(query.trim());
  const params = new URLSearchParams({ limit: '50', ...(q && { q }), ...(tag && { tag }) });
  const { data, error, refetch, hasNextPage, fetchNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: ['org', org.id, 'wa-contacts', params.toString()], initialPageParam: '', placeholderData: (d) => d, getNextPageParam: (last: Page<WaContactItem> & { tags: string[] }) => last.nextCursor ?? undefined,
    queryFn: ({ pageParam }) => api<Page<WaContactItem> & { tags: string[] }>(`/whatsapp/contacts?${params}${pageParam && `&cursor=${pageParam}`}`, { org: org.id }),
  });
  const items = data?.pages.flatMap((p) => p.items), tags = data?.pages[0]?.tags ?? [];
  const contact = items?.find((c) => c.id === open);
  const remove = useMutation({ mutationFn: (id: string) => api(`/whatsapp/contacts/${id}`, { method: 'DELETE', org: org.id }), onSuccess: async () => { setRemoving(null); setOpen(null); await reload(); }, onError: (e) => { setRemoving(null); toast(errorText(e), true); } });
  return (
    <>
      <input type="search" className={controlStyles} aria-label={t('searchContacts')} placeholder={t('searchContacts')} value={query} onChange={(e) => setQuery(e.target.value)} />
      {!!tags.length && <div className="mt-3 flex flex-wrap gap-1.5">{['', ...tags].map((x) => <button key={x} type="button" aria-pressed={tag === x} onClick={() => setTag(x)} className={cn('min-h-9 rounded-xl px-3.5 text-sm font-medium', tag === x ? 'bg-fill text-on-fill' : 'bg-panel text-muted hover:text-ink')}>{x || t('allTags')}</button>)}</div>}
      <div className="mt-5">
        {error && !data && <ErrorNote error={error} onRetry={() => void refetch()} />}
        {!data && !error && <Skeleton className="h-60 rounded-3xl" />}
        {items?.length === 0 && <p className="py-6 text-muted">{t(q || tag ? 'nothingHere' : 'contactsEmpty')}</p>}
        <ul className="divide-y">
          {items?.map((c) => (
            <li key={c.id} className="flex items-center gap-3 py-2">
              <button type="button" onClick={() => setOpen(c.id)} className="-mx-3 min-w-0 flex-1 rounded-xl px-3 py-2 text-left hover:bg-panel">
                <span className="block font-semibold [overflow-wrap:anywhere]">{c.name}</span>
                <span className="block text-sm text-muted">{[shownPhone(c), c.optedOutAt && t('optedOut'), ...c.tags].filter(Boolean).join(', ')}</span>
              </button>
              <Button variant="ghost" size="icon" aria-label={t('writeTo', { name: c.name })} title={t('writeTo', { name: c.name })} onClick={() => (c.conversationId ? router.push(`/whatsapp?c=${c.conversationId}`) : setWriteTo(c.id))}><MessageCircle className="size-5!" /></Button>
            </li>
          ))}
        </ul>
        {hasNextPage && <Button variant="secondary" className="mt-4" busy={isFetchingNextPage} onClick={() => void fetchNextPage()}>{t('loadMore')}</Button>}
      </div>
      <Dialog open={!!contact} onOpenChange={(o) => { if (!o) setOpen(null); }} title={contact?.name ?? ''}>{contact && <><p className="-mt-2 mb-4 text-sm text-muted">{shownPhone(contact)}</p><ContactDetails contact={contact} />
        {can('whatsapp.manage') && <Button variant="danger" size="sm" className="mt-6" onClick={() => setRemoving(contact)}><Trash2 />{t('deleteContact')}</Button>}</>}</Dialog>
      <ConfirmDialog open={!!removing} onOpenChange={() => setRemoving(null)} busy={remove.isPending} onConfirm={() => removing && remove.mutate(removing.id)} title={t('deleteContactTitle', { name: removing?.name ?? '' })} body={t('deleteContactBody')} action={t('deleteContact')} />
      {writeTo && <TemplateDialog open onOpenChange={() => setWriteTo(null)} to={{ contactId: writeTo }} onSent={() => router.push('/whatsapp')} />}
    </>
  );
}
