'use client';
import { MAX_FILE_BYTES, type Page, type WaConversationDetail, type WaMessageItem } from '@omniai/shared';
import { useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { ArrowLeft, Check, CheckCheck, CircleAlert, Clock, FileDown, Paperclip, SendHorizontal, UserRound, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, Dialog, ErrorNote, Skeleton, useErrorText } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api, ApiError } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';
import { ContactDetails } from './contact-form';
import { metaWords, shownPhone, useWaReload } from './data';
import { TemplateDialog } from './template-dialog';

/** Only *bold*, _italic_ and links, as WhatsApp shows them. Built from text, so nothing in a message can become markup. */
function Text({ children }: { children: string }) {
  return <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{children.split(/(https?:\/\/[^\s<>"]+|\*[^\s*](?:[^*\n]*[^\s*])?\*|(?<![\w])_[^\s_](?:[^_\n]*[^\s_])?_(?![\w]))/g).map((part, i) => i % 2 === 0 ? part
    : /^https?:/.test(part) ? <a key={i} href={part} target="_blank" rel="noreferrer nofollow" className="underline underline-offset-2">{part}</a>
    : part.startsWith('*') ? <strong key={i}>{part.slice(1, -1)}</strong> : <em key={i}>{part.slice(1, -1)}</em>)}</p>;
}

function Media({ m }: { m: WaMessageItem }) {
  const t = useTranslations('wa');
  if (m.mediaMissing) return <p className="flex items-center gap-2 text-sm italic opacity-80"><CircleAlert className="size-4 shrink-0" />{t('fileMissing')}</p>;
  if (!m.media) return null;
  const { url, downloadUrl, type, name } = m.media;
  if (type.startsWith('image/')) return <a href={url} target="_blank" rel="noreferrer">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={url} alt={name ?? t('kinds.image')} loading="lazy" className="max-h-80 rounded-xl" /></a>;
  if (type.startsWith('audio/')) return <audio src={url} controls preload="metadata" className="w-64 max-w-full" />;
  if (type.startsWith('video/')) return <video src={url} controls playsInline preload="metadata" className="max-h-80 rounded-xl" />;
  return <a href={downloadUrl} className="flex items-center gap-2 font-medium underline underline-offset-2"><FileDown className="size-5 shrink-0" />{name ?? t('kinds.document')}</a>;
}

function Bubble({ m }: { m: WaMessageItem }) {
  const t = useTranslations('wa');
  const format = useFormat();
  const mine = m.direction === 'OUT';
  if (m.kind === 'reaction') return <p className={cn('text-sm text-muted', mine && 'text-right')}>{t('reacted', { emoji: m.text || '–' })}</p>;
  const Tick = { PENDING: Clock, SENT: Check, DELIVERED: CheckCheck, READ: CheckCheck, FAILED: CircleAlert, RECEIVED: Check }[m.status];
  const who = m.author === 'AI' ? t('assistant') : m.author === 'AUTO' ? t('automatic') : m.userName;
  return (
    <div className={cn('flex', mine && 'justify-end')}>
      <div className={cn('max-w-[85%] space-y-1.5 rounded-2xl px-4 py-2.5 sm:max-w-[70%]', mine ? 'rounded-br-md bg-raised' : 'rounded-bl-md border bg-panel', m.status === 'FAILED' && 'border border-bad/50')}>
        <Media m={m} />
        {m.kind === 'audio' && m.text && <p className="text-xs text-muted">{t('writtenDown')}</p>}
        {m.text ? <Text>{m.text}</Text> : !m.media && !m.mediaMissing && <p className="italic text-muted">{t(m.kind === 'location' ? 'kinds.location' : 'kinds.unsupported')}</p>}
        <p className={cn('flex flex-wrap items-center gap-x-1.5 text-xs text-muted', mine && 'justify-end')}>
          {mine && who && <span>{who}{m.templateName && `, ${m.templateName}`}</span>}<time dateTime={m.sentAt}>{format.time(m.sentAt)}</time>
          {mine && <span role="img" aria-label={t(`status.${m.status}`)} title={t(`status.${m.status}`)}><Tick className={cn('size-3.5', m.status === 'READ' && 'text-accent', m.status === 'FAILED' && 'text-bad')} /></span>}
        </p>
        {m.status === 'FAILED' && <p className="text-sm text-bad">{t('notSent')}{m.errorText && ` ${t('metaSays', { words: m.errorText })}`}</p>}
      </div>
    </div>
  );
}

export function Thread({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useTranslations('wa');
  const toast = useToast();
  const errorText = useErrorText();
  const format = useFormat();
  const { org, me } = useWorkspace();
  const reload = useWaReload();
  const { data: c, error, refetch } = useOrgQuery<WaConversationDetail>(`/whatsapp/conversations/${id}`, { refetchInterval: 5000 });
  const { data: colleagues } = useOrgQuery<{ id: string; name: string }[]>('/whatsapp/colleagues');
  const list = useInfiniteQuery({
    queryKey: ['org', org.id, 'wa-messages', id], initialPageParam: '', refetchInterval: 4000, getNextPageParam: (last: Page<WaMessageItem>) => last.nextCursor ?? undefined,
    queryFn: ({ pageParam }) => api<Page<WaMessageItem>>(`/whatsapp/conversations/${id}/messages?limit=30${pageParam && `&cursor=${pageParam}`}`, { org: org.id }),
  });
  const messages = list.data?.pages.flatMap((p) => p.items).toReversed();
  const [details, setDetails] = useState(false);
  const change = useMutation({ mutationFn: (body: object) => api(`/whatsapp/conversations/${id}`, { method: 'PATCH', body, org: org.id }), onSettled: reload, onError: (e) => toast(errorText(e), true) });

  // Follow new messages, but never pull someone away who is reading further up.
  const box = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const lastId = messages?.at(-1)?.id;
  useLayoutEffect(() => { if (box.current && follow.current) box.current.scrollTop = box.current.scrollHeight; }, [lastId]);

  const unread = c?.unread ?? 0;
  useEffect(() => { if (unread > 0 && document.visibilityState === 'visible') void api(`/whatsapp/conversations/${id}/read`, { method: 'POST', org: org.id }).catch(() => undefined); }, [id, org.id, unread, lastId]);

  if (error && !c) return <div className="p-5"><ErrorNote error={error} onRetry={() => void refetch()} /></div>;
  if (!c) return <div className="p-5"><Skeleton className="h-60" /></div>;
  return (
    <div className="grid h-full min-h-0 grid-cols-1 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <section aria-label={c.contact.name} className="flex min-h-0 flex-col">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-3 py-2.5 sm:px-5">
          <Button variant="ghost" size="icon" className="-ml-1 md:hidden" aria-label={t('back')} onClick={onClose}><ArrowLeft /></Button>
          <button type="button" onClick={() => setDetails(true)} className="min-w-0 flex-1 basis-40 text-left xl:pointer-events-none"><h2 className="truncate text-lg font-bold">{c.contact.name}</h2><p className="truncate text-sm text-muted">{shownPhone(c.contact)}</p></button>
          <Button variant="ghost" size="icon" className="xl:hidden" aria-label={t('details')} onClick={() => setDetails(true)}><UserRound /></Button>
          <select aria-label={t('assignedTo')} className="min-h-10 max-w-40 rounded-xl border bg-bg px-2.5 text-sm" value={c.assignedTo?.id ?? ''} onChange={(e) => change.mutate({ assignedToId: e.target.value || null })}>
            <option value="">{t('nobody')}</option>{colleagues?.map((p) => <option key={p.id} value={p.id}>{p.id === me.user.id ? t('me') : p.name}</option>)}
          </select>
          <Button variant="secondary" size="sm" className="min-h-10" busy={change.isPending && 'isClosed' in change.variables} onClick={() => change.mutate({ isClosed: !c.isClosed })}>{t(c.isClosed ? 'reopen' : 'close')}</Button>
        </header>
        <div ref={box} onScroll={(e) => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60; }} className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-3 py-5 sm:px-5">
          {list.hasNextPage && <div className="text-center"><Button variant="ghost" size="sm" busy={list.isFetchingNextPage} onClick={() => { follow.current = false; void list.fetchNextPage(); }}>{t('earlier')}</Button></div>}
          {!messages && <Skeleton className="h-40" />}
          {messages?.map((m, i) => {
            const day = format.day(m.sentAt);
            return <Fragment key={m.id}>{(i === 0 || format.day(messages[i - 1]!.sentAt) !== day) && <p className="py-2 text-center text-xs font-medium text-muted">{day}</p>}<Bubble m={m} /></Fragment>;
          })}
        </div>
        <Reply c={c} onHandler={(handler) => change.mutate({ handler })} busy={change.isPending && 'handler' in change.variables} />
      </section>
      <aside className="hidden min-h-0 overflow-y-auto border-l p-5 xl:block"><h2 className="mb-4 text-lg font-bold">{t('details')}</h2><ContactDetails key={c.contact.id} contact={c.contact} /></aside>
      <Dialog open={details} onOpenChange={setDetails} title={c.contact.name}><ContactDetails contact={c.contact} /></Dialog>
    </div>
  );
}

function Reply({ c, onHandler, busy }: { c: WaConversationDetail; onHandler: (h: 'AI' | 'PERSON') => void; busy: boolean }) {
  const t = useTranslations('wa');
  const toast = useToast();
  const errorText = useErrorText();
  const { org } = useWorkspace();
  const reload = useWaReload();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [template, setTemplate] = useState(false);
  const problem = (e: unknown) => toast([errorText(e), metaWords(e) && t('metaSays', { words: metaWords(e)! })].filter(Boolean).join(' '), true);
  const send = useMutation({
    mutationFn: async () => {
      if (!file) return api<WaMessageItem>('/whatsapp/messages', { method: 'POST', org: org.id, body: { conversationId: c.id, text } });
      if (file.size > MAX_FILE_BYTES) throw new ApiError('FILE_TOO_LARGE');
      const body = new FormData();
      body.append('caption', text);
      body.append('file', file);
      const res = await fetch(`/api/v1/whatsapp/conversations/${c.id}/files`, { method: 'POST', body, headers: { 'x-organization-id': org.id } }).catch(() => { throw new ApiError('NETWORK'); });
      if (!res.ok) { const e = (await res.json().catch(() => null))?.error; throw new ApiError(e?.code ?? 'SERVICE_UNAVAILABLE', e?.details); }
      return res.json() as Promise<WaMessageItem>;
    },
    onSuccess: () => { setText(''); setFile(null); }, onError: problem, onSettled: reload,
  });
  const ready = (!!text.trim() || !!file) && !send.isPending;
  if (!c.connected) return <p className="border-t p-4 text-sm text-muted">{t('disconnectedNote')}</p>;
  return (
    <footer className="space-y-2.5 border-t p-3 sm:px-5">
      {c.handler === 'AI' ? <p className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted"><span>{t('aiAnswers')}</span><Button variant="secondary" size="sm" busy={busy} onClick={() => onHandler('PERSON')}>{t('takeOver')}</Button></p>
        : c.hasAgent && <p className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted"><span>{t('personAnswers')}</span><Button variant="secondary" size="sm" busy={busy} onClick={() => onHandler('AI')}>{t('giveBack')}</Button></p>}
      {c.windowEndsAt ? (
        <form method="post" className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (ready) send.mutate(); }}>
          <input ref={input} type="file" hidden accept="image/png,image/jpeg,image/webp,application/pdf" onChange={(e) => { setFile(e.target.files?.[0] ?? null); e.target.value = ''; }} />
          <Button variant="ghost" size="icon" className="size-11" aria-label={t('attach')} title={t('attachHint')} onClick={() => input.current?.click()}><Paperclip className="size-5!" /></Button>
          <div className="min-w-0 flex-1 rounded-2xl border bg-bg focus-within:border-accent">
            {file && <p className="flex items-center gap-2 px-4 pt-2.5 text-sm"><span className="min-w-0 truncate">{file.name}</span><button type="button" aria-label={t('removeFile')} onClick={() => setFile(null)}><X className="size-4" /></button></p>}
            <textarea aria-label={t('write')} placeholder={t(file ? 'caption' : 'write')} rows={1} maxLength={file ? 1000 : 4096} value={text} onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); if (ready) send.mutate(); } }}
              className="max-h-40 min-h-11 w-full resize-none bg-transparent px-4 py-2.5 text-base outline-none [field-sizing:content] placeholder:text-muted sm:text-sm" />
          </div>
          <Button type="submit" size="icon" className="size-11" aria-label={t('send')} disabled={!ready} busy={send.isPending}>{!send.isPending && <SendHorizontal className="size-5!" />}</Button>
        </form>
      ) : <div className="flex flex-wrap items-center justify-between gap-3"><p className="min-w-0 flex-1 basis-60 text-sm text-muted">{t('windowClosed')}</p><Button onClick={() => setTemplate(true)}>{t('sendTemplate')}</Button></div>}
      <TemplateDialog open={template} onOpenChange={setTemplate} to={{ conversationId: c.id, numberId: c.numberId }} />
    </footer>
  );
}
