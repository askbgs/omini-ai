'use client';
import type { ConversationItem, FolderItem, Page } from '@omniai/shared';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Ellipsis, Folder, FolderPlus, SquarePen } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { DropdownMenu } from 'radix-ui';
import { useDeferredValue, useState } from 'react';
import { Button, ConfirmDialog, controlStyles, ErrorNote, Skeleton, useErrorText } from '@/components/ui';
import { menuBox, MenuItem } from '@/components/ui/menu';
import { useToast } from '@/components/ui/toast';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { NameDialog } from './dialogs';

type Dialog = { kind: 'rename' | 'delete'; chat: ConversationItem } | { kind: 'renameFolder' | 'deleteFolder'; folder: FolderItem } | { kind: 'newFolder' } | null;

export function ChatList({ activeId, folderId, onFolder, onOpen }: { activeId: string | null; folderId: string | null; onFolder: (id: string | null) => void; onOpen: (id: string | null) => void }) {
  const t = useTranslations();
  const { org } = useWorkspace();
  const toast = useToast();
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const q = useDeferredValue(query.trim());
  const [dialog, setDialog] = useState<Dialog>(null);
  const folders = useOrgQuery<FolderItem[]>('/chat/folders');
  const folder = folders.data?.find((f) => f.id === folderId);
  const chats = useInfiniteQuery({
    queryKey: ['org', org.id, 'conversations', q, folderId], initialPageParam: '',
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '30', ...(q && { q }), ...(folderId && { folderId }), ...(pageParam && { cursor: pageParam }) });
      return api<Page<ConversationItem>>(`/chat/conversations?${params}`, { org: org.id });
    },
    getNextPageParam: (last) => last.nextCursor,
  });
  const reload = () => queryClient.invalidateQueries({ queryKey: ['org', org.id] });
  const call = (path: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown) => api<{ id: string }>(path, { method, body, org: org.id }).then((r) => { void reload(); return r; });
  const act = useMutation({ mutationFn: (run: () => Promise<unknown>) => run(), onError: (e) => toast(errorText(e), true), onSettled: () => setDialog(null) });
  const items = chats.data?.pages.flatMap((p) => p.items);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-2 p-3">
        <Button className="w-full" variant="secondary" onClick={() => onOpen(null)}><SquarePen />{t('chat.new')}</Button>
        <input type="search" className={controlStyles} aria-label={t('chat.search')} placeholder={t('chat.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="flex items-center gap-1">
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild><Button variant="ghost" size="sm" className="min-w-0 flex-1 justify-start px-2" aria-label={`${t('chat.folder')}: ${folder?.name ?? t('chat.allChats')}`}><Folder /><span className="truncate">{folder?.name ?? t('chat.allChats')}</span></Button></DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content align="start" sideOffset={4} className={menuBox}>
                <MenuItem onSelect={() => onFolder(null)}>{t('chat.allChats')}</MenuItem>
                {folders.data?.map((f) => <MenuItem key={f.id} onSelect={() => onFolder(f.id)}><Folder className="text-muted" /><span className="truncate">{f.name}</span></MenuItem>)}
                {folder && <>
                  <DropdownMenu.Separator className="my-1.5 border-t" />
                  <MenuItem onSelect={() => setDialog({ kind: 'renameFolder', folder })}>{t('chat.renameFolder')}</MenuItem>
                  <MenuItem className="text-bad" onSelect={() => setDialog({ kind: 'deleteFolder', folder })}>{t('chat.deleteFolder')}</MenuItem>
                </>}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
          <Button variant="ghost" size="sm" className="px-2" aria-label={t('chat.newFolder')} title={t('chat.newFolder')} onClick={() => setDialog({ kind: 'newFolder' })}><FolderPlus /></Button>
        </div>
      </div>
      <nav aria-label={t('chat.chats')} className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {chats.error && <ErrorNote error={chats.error} onRetry={() => void chats.refetch()} />}
        {chats.isPending && <div className="space-y-2 p-2"><Skeleton className="h-8" /><Skeleton className="h-8" /><Skeleton className="h-8" /></div>}
        {items?.length === 0 && <p className="px-3 py-2 text-sm text-muted">{q ? t('chat.noneFound', { query: q }) : t('chat.noneYet')}</p>}
        <ul>
          {items?.map((c) => (
            <li key={c.id} className={cn('group flex items-center rounded-lg', c.id === activeId ? 'bg-raised' : 'hover:bg-raised/60')}>
              <button type="button" onClick={() => onOpen(c.id)} aria-current={c.id === activeId ? 'page' : undefined} className="min-h-10 min-w-0 flex-1 truncate px-3 text-left text-sm">{c.title}</button>
              <DropdownMenu.Root>
                <DropdownMenu.Trigger asChild><Button variant="ghost" size="sm" className="px-2" aria-label={t('chat.menuFor', { name: c.title })}><Ellipsis /></Button></DropdownMenu.Trigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.Content align="end" className={menuBox}>
                    <MenuItem onSelect={() => setDialog({ kind: 'rename', chat: c })}>{t('chat.rename')}</MenuItem>
                    {folders.data?.filter((f) => f.id !== c.folderId).map((f) => <MenuItem key={f.id} onSelect={() => act.mutate(() => call(`/chat/conversations/${c.id}`, 'PATCH', { folderId: f.id }))}>{t('chat.moveTo', { name: f.name })}</MenuItem>)}
                    {c.folderId && <MenuItem onSelect={() => act.mutate(() => call(`/chat/conversations/${c.id}`, 'PATCH', { folderId: null }))}>{t('chat.removeFromFolder')}</MenuItem>}
                    <MenuItem className="text-bad" onSelect={() => setDialog({ kind: 'delete', chat: c })}>{t('chat.delete')}</MenuItem>
                  </DropdownMenu.Content>
                </DropdownMenu.Portal>
              </DropdownMenu.Root>
            </li>
          ))}
        </ul>
        {chats.hasNextPage && <Button variant="ghost" className="mt-1 w-full" busy={chats.isFetchingNextPage} onClick={() => void chats.fetchNextPage()}>{t('common.loadMore')}</Button>}
      </nav>

      <NameDialog open={dialog?.kind === 'rename'} onOpenChange={(o) => !o && setDialog(null)} title={t('chat.renameTitle')} label={t('chat.title')} action={t('common.save')}
        initial={dialog?.kind === 'rename' ? dialog.chat.title : ''} onSave={async (title) => { if (dialog?.kind === 'rename') await call(`/chat/conversations/${dialog.chat.id}`, 'PATCH', { title }); }} />
      <NameDialog open={dialog?.kind === 'newFolder' || dialog?.kind === 'renameFolder'} onOpenChange={(o) => !o && setDialog(null)} label={t('chat.folderName')} action={t('common.save')}
        title={t(dialog?.kind === 'renameFolder' ? 'chat.renameFolder' : 'chat.newFolder')} initial={dialog?.kind === 'renameFolder' ? dialog.folder.name : ''}
        onSave={async (name) => { if (dialog?.kind === 'renameFolder') await call(`/chat/folders/${dialog.folder.id}`, 'PATCH', { name }); else onFolder((await call('/chat/folders', 'POST', { name })).id); }} />
      <ConfirmDialog open={dialog?.kind === 'delete'} onOpenChange={(o) => !o && setDialog(null)} busy={act.isPending} title={t('chat.deleteTitle')} body={t('chat.deleteBody')} action={t('chat.delete')}
        onConfirm={() => { if (dialog?.kind !== 'delete') return; const { id } = dialog.chat; act.mutate(() => call(`/chat/conversations/${id}`, 'DELETE').then(() => { if (id === activeId) onOpen(null); })); }} />
      <ConfirmDialog open={dialog?.kind === 'deleteFolder'} onOpenChange={(o) => !o && setDialog(null)} busy={act.isPending} body={t('chat.deleteFolderBody')} action={t('chat.deleteFolder')}
        title={t('chat.deleteFolderTitle', { name: dialog?.kind === 'deleteFolder' ? dialog.folder.name : '' })}
        onConfirm={() => { if (dialog?.kind !== 'deleteFolder') return; const { id } = dialog.folder; act.mutate(() => call(`/chat/folders/${id}`, 'DELETE').then(() => onFolder(null))); }} />
    </div>
  );
}
