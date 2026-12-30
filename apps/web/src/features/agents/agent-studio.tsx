'use client';
import type { AgentDetail, AgentVersionItem, MemoryItem, ThreadItem } from '@omniai/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowUp, Ellipsis, Globe, History, Pencil, Plus, Share2, Square, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DropdownMenu } from 'radix-ui';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button, ConfirmDialog, Dialog, ErrorNote, Skeleton, useErrorText } from '@/components/ui';
import { menuBox, MenuItem } from '@/components/ui/menu';
import { useToast } from '@/components/ui/toast';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { Avatar } from './avatar';
import { RunView } from './run-view';
import { useRuns } from './use-run';

function Threads({ agentId, current, onOpen }: { agentId: string; current: string | null; onOpen: (id: string) => void }) {
  const t = useTranslations('agents');
  const format = useFormat();
  const { data, error } = useOrgQuery<ThreadItem[]>(`/agents/${agentId}/threads`);
  if (error) return <ErrorNote error={error} />;
  if (!data) return <Skeleton className="h-24" />;
  if (!data.length) return <p className="text-sm text-muted">{t('noHistory')}</p>;
  return (
    <ul className="-mx-3 space-y-0.5 text-sm">
      {data.map((x) => (
        <li key={x.id}>
          <button type="button" aria-current={x.id === current || undefined} onClick={() => onOpen(x.id)} className="w-full rounded-xl px-3 py-2.5 text-left hover:bg-raised aria-current:bg-raised">
            <span className="line-clamp-2 font-medium [overflow-wrap:anywhere]">{x.title}</span>
            <span className="flex flex-wrap gap-x-3 text-muted"><span>{format.ago(x.lastRunAt)}</span><span>{t('credits', { credits: format.number(x.credits) })}</span>{x.status === 'WAITING_APPROVAL' && <span className="text-accent">{t('waiting')}</span>}{x.status === 'FAILED' && <span className="text-bad">{t('failed')}</span>}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Versions({ agent, onRestored }: { agent: AgentDetail; onRestored: () => void }) {
  const t = useTranslations('agents');
  const format = useFormat();
  const { org } = useWorkspace();
  const { data, error } = useOrgQuery<AgentVersionItem[]>(`/agents/${agent.id}/versions`);
  const restore = useMutation({ mutationFn: (n: number) => api(`/agents/${agent.id}/versions/${n}/restore`, { method: 'POST', org: org.id }), onSuccess: onRestored });
  return (
    <>
      {(error ?? restore.error) && <ErrorNote error={error ?? restore.error} />}
      {!data && !error && <Skeleton className="h-24" />}
      <ul className="-my-3 divide-y text-sm">
        {data?.map((v) => (
          <li key={v.number} className="py-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0"><p className="font-medium">{t('version', { n: v.number })}{v.number === agent.version && <span className="ml-2 text-accent">{t('inUse')}</span>}</p><p className="text-muted">{v.createdBy}, {format.ago(v.createdAt)}</p></div>
              {agent.canManage && v.number !== agent.version && <Button size="sm" variant="secondary" busy={restore.isPending && restore.variables === v.number} onClick={() => restore.mutate(v.number)}>{t('restore')}</Button>}
            </div>
            <p className="mt-1.5 line-clamp-2 text-muted [overflow-wrap:anywhere]">{v.config.instructions}</p>
          </li>
        ))}
      </ul>
    </>
  );
}

function Memories({ agentId }: { agentId: string }) {
  const t = useTranslations('agents');
  const { org } = useWorkspace();
  const client = useQueryClient();
  const path = `/agents/${agentId}/memories`;
  const { data, error } = useOrgQuery<MemoryItem[]>(path);
  const forget = useMutation({ mutationFn: (id: string) => api(`${path}/${id}`, { method: 'DELETE', org: org.id }), onSettled: () => client.invalidateQueries({ queryKey: ['org', org.id, path] }) });
  return (
    <>
      <p className="mb-4 text-sm text-muted">{t('memoryHint')}</p>
      {(error ?? forget.error) && <ErrorNote error={error ?? forget.error} />}
      {data?.length === 0 && <p className="text-sm">{t('noMemories')}</p>}
      <ul className="divide-y text-sm">
        {data?.map((m) => <li key={m.id} className="flex items-center gap-3 py-2"><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{m.content}</span><Button variant="ghost" size="icon" aria-label={t('forget', { text: m.content.slice(0, 40) })} onClick={() => forget.mutate(m.id)}><Trash2 /></Button></li>)}
      </ul>
    </>
  );
}

const threadInUrl = () => (typeof window === 'undefined' ? null : new URLSearchParams(location.search).get('thread'));

export function AgentStudio({ id }: { id: string }) {
  const t = useTranslations();
  const router = useRouter();
  const toast = useToast();
  const errorText = useErrorText();
  const client = useQueryClient();
  const { org, can } = useWorkspace();
  const { data: agent, error, refetch } = useOrgQuery<AgentDetail>(`/agents/${id}`);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'threads' | 'versions' | 'memory' | 'delete' | null>(null);
  const [text, setText] = useState('');
  const { runs, live, start, decide, stop, error: runsError, loading, refetch: reloadRuns } = useRuns(`/agents/${id}`, threadId);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => { setThreadId(threadInUrl()); if (box.current?.value) setText(box.current.value); }, []);
  const open = (next: string | null) => { history.replaceState(null, '', `/agents/${id}${next ? `?thread=${next}` : ''}`); setThreadId(next); setDialog(null); };

  const scroller = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useLayoutEffect(() => { const el = scroller.current; if (el && follow.current) el.scrollTop = el.scrollHeight; });

  const last = runs.at(-1);
  const running = !!live || last?.status === 'RUNNING';
  const blocked = running || last?.status === 'WAITING_APPROVAL';
  const send = () => {
    const input = text.trim();
    if (!input || blocked || !agent || agent.modelProblem) return;
    setText('');
    follow.current = true;
    start(input, (run) => { if (!threadId) open(run.threadId); }).catch((e: unknown) => { toast(errorText(e), true); setText((now) => now || input); });
  };
  const remove = useMutation({
    mutationFn: () => api(`/agents/${id}`, { method: 'DELETE', org: org.id }),
    onSuccess: async () => { router.replace('/agents'); await client.invalidateQueries({ queryKey: ['org', org.id, '/agents'] }); },
    onError: (e) => { setDialog(null); toast(errorText(e), true); },
  });
  const close = (o: boolean) => !o && setDialog(null);

  if (error) return <div className="mx-auto max-w-3xl p-6"><ErrorNote error={error} onRetry={() => void refetch()} /></div>;
  const stoppable = live?.run?.id ?? (last?.status === 'RUNNING' || last?.status === 'WAITING_APPROVAL' ? last.id : null);
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b px-2 py-2.5 sm:px-4">
        <Button asChild variant="ghost" size="icon"><Link href="/agents" aria-label={t('nav.agents')}><ArrowLeft className="size-[18px]!" /></Link></Button>
        {agent ? <><Avatar name={agent.avatar} className="size-9 rounded-xl" /><h1 className="min-w-0 flex-1 truncate px-2 font-semibold">{agent.name}</h1></> : <Skeleton className="h-9 flex-1" />}
        {(threadId || runs.length > 0) && <Button variant="ghost" size="icon" aria-label={t('agents.newConversation')} title={t('agents.newConversation')} disabled={!!live} onClick={() => open(null)}><Plus className="size-[18px]!" /></Button>}
        <Button variant="ghost" size="icon" aria-label={t('agents.history')} title={t('agents.history')} onClick={() => setDialog('threads')}><History className="size-[18px]!" /></Button>
        {agent?.canManage && <Button asChild variant="ghost" size="icon"><Link href={`/agents/${id}/edit`} aria-label={t('agents.edit')} title={t('agents.edit')}><Pencil className="size-[17px]!" /></Link></Button>}
        {can('agents.manage') && <Button asChild variant={agent?.shared ? 'ghost' : 'secondary'} size="sm"><Link href={`/agents/${id}/share`}>{agent?.shared ? <Globe className="text-accent" /> : <Share2 />}<span className="max-sm:sr-only">{t('share.title')}</span></Link></Button>}
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild><Button variant="ghost" size="icon" aria-label={t('agents.options')} disabled={!agent}><Ellipsis /></Button></DropdownMenu.Trigger>
          <DropdownMenu.Portal><DropdownMenu.Content align="end" className={menuBox}>
            <MenuItem onSelect={() => setDialog('versions')}>{t('agents.versions')}</MenuItem>
            <MenuItem onSelect={() => setDialog('memory')}>{t('agents.memory')}</MenuItem>
            <MenuItem onSelect={() => router.push(`/agents/new?copy=${id}` as never)}>{t('agents.duplicate')}</MenuItem>
            {agent?.canManage && <MenuItem className="text-bad" onSelect={() => setDialog('delete')}>{t('agents.delete')}</MenuItem>}
          </DropdownMenu.Content></DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>

      <div ref={scroller} onScroll={(e) => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-10 px-4 py-8 sm:px-6">
          {runsError && <ErrorNote error={runsError} onRetry={() => void reloadRuns()} />}
          {loading && <Skeleton className="h-32" />}
          {agent && !runs.length && !live && !loading && (
            <div className="pt-[6vh]"><Avatar name={agent.avatar} className="size-16 rounded-3xl" /><h2 className="mt-6 text-3xl font-extrabold tracking-tight [overflow-wrap:anywhere] sm:text-4xl">{agent.name}</h2>{agent.description && <p className="mt-3 max-w-prose text-lg text-muted">{agent.description}</p>}</div>
          )}
          {runs.map((r) => {
            const now = live?.run?.id === r.id;
            return <RunView key={r.id} run={r} agentName={agent?.name ?? ''} live={now} text={now ? live.text : ''} thinking={now && live.thinking} onDecide={(a, d) => void decide(r, a, d).catch((e: unknown) => { toast(errorText(e), true); void reloadRuns(); })} />;
          })}
          {live && !live.run && <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-3xl rounded-br-lg bg-raised px-5 py-3 [overflow-wrap:anywhere]">{live.input}</p>}
        </div>
      </div>

      <div className="mx-auto w-full max-w-3xl shrink-0 px-3 pb-3 sm:px-6 sm:pb-5">
        {agent?.modelProblem && <p role="alert" className="mb-2 px-2 text-sm text-bad">{t(`errors.${agent.modelProblem}`)}</p>}
        <form onSubmit={(e) => { e.preventDefault(); send(); }} className="flex items-end gap-2 rounded-3xl border bg-panel p-2.5 focus-within:border-accent">
          <textarea
            ref={box} rows={1} value={text} maxLength={20_000} aria-label={t('agents.task')} placeholder={t(last?.status === 'WAITING_APPROVAL' && !live ? 'agents.answerFirst' : 'agents.task')} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || matchMedia('(pointer: coarse)').matches) return; e.preventDefault(); send(); }}
            className="max-h-[35vh] min-h-11 w-full resize-none bg-transparent px-3 py-2.5 text-base outline-none [field-sizing:content] placeholder:text-muted"
          />
          {stoppable
            ? <Button size="icon" variant="secondary" aria-label={t('chat.stop')} title={t('chat.stop')} onClick={() => void stop(stoppable).catch((e: unknown) => toast(errorText(e), true))}><Square className="size-3.5! fill-current" /></Button>
            : <Button type="submit" size="icon" aria-label={t('chat.send')} disabled={!text.trim() || blocked || !agent || !!agent.modelProblem}><ArrowUp className="size-5!" /></Button>}
        </form>
      </div>

      <Dialog open={dialog === 'threads'} onOpenChange={close} title={t('agents.history')}><Threads agentId={id} current={threadId} onOpen={open} /></Dialog>
      {agent && <Dialog open={dialog === 'versions'} onOpenChange={close} title={t('agents.versions')}><Versions agent={agent} onRestored={() => { toast(t('common.saved')); setDialog(null); void client.invalidateQueries({ queryKey: ['org', org.id] }); }} /></Dialog>}
      <Dialog open={dialog === 'memory'} onOpenChange={close} title={t('agents.memory')}><Memories agentId={id} /></Dialog>
      <ConfirmDialog open={dialog === 'delete'} onOpenChange={close} busy={remove.isPending} onConfirm={() => remove.mutate()} title={t('agents.deleteTitle', { name: agent?.name ?? '' })} body={t('agents.deleteBody')} action={t('agents.delete')} />
    </div>
  );
}
