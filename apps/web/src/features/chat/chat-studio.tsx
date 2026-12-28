'use client';
import type { ChatModel } from '@omniai/shared';
import { useQuery } from '@tanstack/react-query';
import { Ellipsis, PanelLeft, Share2, SlidersHorizontal, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Dialog as DialogPrimitive, DropdownMenu } from 'radix-ui';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, ErrorNote, Skeleton, useErrorText } from '@/components/ui';
import { menuBox, MenuItem } from '@/components/ui/menu';
import { useToast } from '@/components/ui/toast';
import { useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { takeQuestion } from '@/lib/ask';
import { latestLeaf, pathTo, versionsOf } from '@/lib/message-tree';
import { cn } from '@/lib/utils';
import { ChatList } from './chat-list';
import { Composer, type Draft } from './composer';
import { InstructionsDialog, ShareDialog } from './dialogs';
import { Message, type ShownMessage } from './message';
import { useChat, useConversation, type SendInput } from './use-chat';

const EMPTY: Draft = { content: '', attachments: [] };
const NEW = 'new';
const remembered = () => { try { return localStorage.getItem('omniai:model'); } catch { return null; } };

export function ChatStudio() {
  const t = useTranslations();
  const { me, org } = useWorkspace();
  const toast = useToast();
  const errorText = useErrorText();
  const id = /^\/chat\/([\w-]+)/.exec(usePathname())?.[1] ?? null;
  const models = useQuery({ queryKey: ['models'], queryFn: () => api<ChatModel[]>('/ai/models') });
  const chat = useChat();
  // A brand-new chat has no id until the server answers, and the address follows a moment later.
  const [creating, setCreating] = useState<Draft | null>(null);
  const live = id ? chat.live[id] : undefined;
  const { data, error, refetch } = useConversation(id, !!live);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [folderId, setFolderId] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [dialog, setDialog] = useState<'share' | 'instructions' | null>(null);
  // Instructions set before the first message, while there is no chat to save them on.
  const [newInstructions, setNewInstructions] = useState<string | null>(null);

  useEffect(() => { if (live) setCreating(null); }, [live]);
  useEffect(() => setChosen(null), [id]);
  const find = (modelId?: string | null) => models.data?.find((m) => m.id === modelId);
  // A model that was withdrawn is not replaced silently: the picker asks for a new choice.
  const model = find(chosen) ?? (data?.modelId ? find(data.modelId) : (find(typeof window === 'undefined' ? null : remembered()) ?? models.data?.find((m) => m.isDefault) ?? models.data?.[0]));
  const chooseModel = (m: ChatModel) => { setChosen(m.id); try { localStorage.setItem('omniai:model', m.id); } catch { /* private window */ } };

  const key = id ?? NEW;
  const draft = drafts[key] ?? EMPTY;
  const setDraft = (forKey: string) => (change: (d: Draft) => Draft) => setDrafts((all) => ({ ...all, [forKey]: change(all[forKey] ?? EMPTY) }));

  // The address changes without a page load, so a reply that is being written keeps going.
  const open = (next: string | null) => { history.pushState(null, '', next ? `/chat/${next}` : '/chat'); setListOpen(false); };

  const send = async (input: Omit<SendInput, 'modelId'>, restore: boolean) => {
    if (!model) return;
    if (restore) setDraft(key)(() => EMPTY);
    let target = id;
    try {
      if (!target) {
        setCreating(input);
        target = (await chat.create(folderId)).id;
        if (newInstructions !== null) await api(`/chat/conversations/${target}`, { method: 'PATCH', body: { instructions: newInstructions }, org: org.id });
        history.replaceState(null, '', `/chat/${target}`);
        setNewInstructions(null);
      }
      await chat.send(target, data?.activeLeafId ?? null, { ...input, modelId: model.id });
    } catch (e) {
      toast(errorText(e), true);
      if (restore) setDraft(target ?? NEW)((d) => (d.content || d.attachments.length ? d : { content: input.content, attachments: input.attachments })); // give the text back
    } finally {
      setCreating(null);
    }
  };

  const messages = data?.messages ?? [];
  const saved = !!live?.assistantId && messages.some((m) => m.id === live.assistantId);
  const shown: ShownMessage[] = live && !saved ? pathTo(messages, live.parentId) : pathTo(messages, data?.activeLeafId ?? null);
  const starting = live ? null : creating;
  const pending = live ? !saved && live.question : starting;
  if (pending) shown.push({ id: 'question', role: 'USER', status: 'COMPLETE', errorCode: null, modelName: null, credits: null, ...pending });
  if ((live && !saved) || starting) shown.push({ id: 'answer', role: 'ASSISTANT', status: 'STREAMING', errorCode: null, modelName: model?.name ?? null, credits: null, content: live?.text ?? '', attachments: [] });
  const busy = !!live || !!starting || messages.some((m) => m.status === 'STREAMING');

  const fresh = !id && !shown.length;

  // Follow the reply, unless the reader has scrolled up.
  const scroller = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => { follow.current = true; }, [id]);
  useLayoutEffect(() => { const el = scroller.current; if (el && follow.current) el.scrollTop = el.scrollHeight; });

  // A question typed on the overview page is sent as soon as the models are known.
  const ready = !!model && !id;
  useEffect(() => {
    const question = ready ? takeQuestion() : null;
    if (question) void send({ content: question, attachments: [] }, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const patch = (body: object) => api(`/chat/conversations/${id}`, { method: 'PATCH', body, org: org.id }).then(() => chat.refresh(id!));
  const stop = () => { if (id) chat.stop(id).catch((e: unknown) => toast(errorText(e), true)); };
  const download = async (format: 'md' | 'json') => {
    const res = await fetch(`/api/v1/chat/conversations/${id}/export?format=${format}`, { headers: { 'x-organization-id': org.id } }).catch(() => null);
    if (!res?.ok) return toast(t('errors.SERVICE_UNAVAILABLE'), true);
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(await res.blob()), download: `${data!.title.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'chat'}.${format}` });
    link.click();
    URL.revokeObjectURL(link.href);
  };
  const list = <ChatList activeId={id} folderId={folderId} onFolder={setFolderId} onOpen={open} />;

  if (models.data?.length === 0) {
    return (
      <div className="mx-auto max-w-md px-5 py-20">
        <h1 className="text-2xl font-bold">{t('chat.noModels')}</h1><p className="mb-6 mt-2 text-muted">{t('chat.noModelsBody')}</p>
        {me.user.platformRole === 'ADMIN' && <Button asChild><Link href="/admin/ai">{t('chat.openSetup')}</Link></Button>}
      </div>
    );
  }
  return (
    <div className="flex h-full min-h-0">
      <aside className="hidden w-72 shrink-0 border-r xl:block">{list}</aside>
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-14 shrink-0 items-center gap-1 px-2 sm:px-4">
          <DialogPrimitive.Root open={listOpen} onOpenChange={setListOpen}>
            <DialogPrimitive.Trigger asChild><Button variant="ghost" size="icon" className="xl:hidden" aria-label={t('chat.showChats')}><PanelLeft className="size-[18px]!" /></Button></DialogPrimitive.Trigger>
            <DialogPrimitive.Portal>
              <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60 xl:hidden" />
              <DialogPrimitive.Content aria-describedby={undefined} className="fixed inset-y-0 left-0 z-50 flex w-80 max-w-[88vw] flex-col border-r bg-panel xl:hidden">
                <div className="flex h-14 items-center justify-between pl-5 pr-2"><DialogPrimitive.Title className="font-semibold">{t('chat.chats')}</DialogPrimitive.Title><DialogPrimitive.Close asChild><Button variant="ghost" size="icon" aria-label={t('common.close')}><X /></Button></DialogPrimitive.Close></div>
                <div className="min-h-0 flex-1">{list}</div>
              </DialogPrimitive.Content>
            </DialogPrimitive.Portal>
          </DialogPrimitive.Root>
          <h1 className="min-w-0 flex-1 truncate px-2 font-semibold">{id ? data?.title : t('chat.new')}</h1>
          <Button variant="ghost" size="icon" aria-label={t('chat.instructions')} title={t('chat.instructions')} onClick={() => setDialog('instructions')}>
            <SlidersHorizontal className={(id ? data?.instructions : (newInstructions ?? me.user.chatInstructions)) ? 'text-accent' : undefined} />
          </Button>
          {id && data && <>
            <Button variant="ghost" size="icon" aria-label={t('chat.share')} title={t('chat.share')} disabled={busy} onClick={() => setDialog('share')}><Share2 className={data.share ? 'text-accent' : undefined} /></Button>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger asChild><Button variant="ghost" size="icon" aria-label={t('chat.options')}><Ellipsis /></Button></DropdownMenu.Trigger>
              <DropdownMenu.Portal><DropdownMenu.Content align="end" className={menuBox}>
                <MenuItem onSelect={() => void download('md')}>{t('chat.exportMd')}</MenuItem>
                <MenuItem onSelect={() => void download('json')}>{t('chat.exportJson')}</MenuItem>
              </DropdownMenu.Content></DropdownMenu.Portal>
            </DropdownMenu.Root>
          </>}
        </div>

        <div ref={scroller} onScroll={(e) => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }} className={cn('min-h-0 overflow-y-auto', fresh ? 'mt-[9vh]' : 'flex-1')}>
          <div className="mx-auto max-w-3xl space-y-6 px-4 pb-8 pt-4 sm:px-6">
            {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
            {id && !data && !error && !shown.length && <div className="space-y-4"><Skeleton className="ml-auto h-11 w-1/2" /><Skeleton className="h-32" /></div>}
            {fresh && (
              <div><h2 className="text-4xl font-extrabold tracking-tight sm:text-5xl">{t('chat.empty')}</h2><p className="mt-4 max-w-lg text-muted">{t('chat.emptyHint')}</p></div>
            )}
            {live?.trimmed && <p className="text-sm text-muted">{t('chat.trimmed')}</p>}
            {shown.map((m) => {
              const node = messages.find((x) => x.id === m.id);
              const versions = node ? versionsOf(messages, node) : [];
              const index = versions.findIndex((v) => v.id === m.id);
              const writing = m.status === 'STREAMING';
              return (
                <Message
                  // The same key before and after saving, so the text does not flicker when the server's copy arrives.
                  key={m.id === live?.assistantId ? 'answer' : m.id}
                  message={writing && live ? { ...m, content: live.text || m.content } : m}
                  writing={writing} thinking={!!live?.thinking} busy={busy}
                  versions={node ? { index, total: versions.length } : null}
                  onVersion={(step) => void patch({ activeLeafId: latestLeaf(messages, versions[index + step]!).id }).catch((e: unknown) => toast(errorText(e), true))}
                  onEdit={node && m.role === 'USER' ? (content) => void send({ content, attachments: node.attachments, parentId: node.parentId }, false) : undefined}
                  onRegenerate={node && m.role === 'ASSISTANT' && model ? () => void chat.regenerate(id!, node, model.id).catch((e: unknown) => toast(errorText(e), true)) : undefined}
                />
              );
            })}
          </div>
        </div>

        <div className="mx-auto w-full max-w-3xl shrink-0 px-3 pb-3 sm:px-6 sm:pb-5">
          <Composer key={key === NEW ? NEW : 'chat'} draft={draft} onDraft={setDraft(key)} busy={busy} onSend={() => void send({ content: draft.content.trim(), attachments: draft.attachments }, true)} onStop={stop} models={models.data ?? []} model={model} onModel={chooseModel} />
          {fresh && (
            <ul className="mt-4 flex flex-wrap gap-2">
              {(['starter1', 'starter2', 'starter3'] as const).map((k) => (
                <li key={k}><Button variant="secondary" size="sm" className="min-h-10 whitespace-normal py-2 text-left font-medium" onClick={() => setDraft(NEW)((d) => ({ ...d, content: t(`chat.${k}`) }))}>{t(`chat.${k}`)}</Button></li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <InstructionsDialog open={dialog === 'instructions'} onOpenChange={(o) => !o && setDialog(null)} value={(id ? data?.instructions : (newInstructions ?? me.user.chatInstructions)) ?? ''}
        onSave={async (text) => { if (id) await patch({ instructions: text || null }); else setNewInstructions(text); }} />
      {data && <ShareDialog open={dialog === 'share'} onOpenChange={(o) => !o && setDialog(null)} chat={data} onChanged={() => void chat.refresh(data.id)} />}
    </div>
  );
}
