'use client';
import type { ChatMessageItem } from '@omniai/shared';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Copy, Pencil, RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Button, controlStyles } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useWorkspace } from '@/features/shell/workspace';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';
import { FileChip } from './composer';
import { Markdown } from './markdown';

export type ShownMessage = Omit<ChatMessageItem, 'createdAt' | 'parentId'>;

function Picture({ id, name }: { id: string; name: string }) {
  const { org } = useWorkspace();
  const { data } = useQuery({
    queryKey: ['org', org.id, 'image', id], staleTime: Infinity,
    queryFn: async () => { const r = await fetch(`/api/v1/chat/attachments/${id}/image`, { headers: { 'x-organization-id': org.id } }); if (!r.ok) throw new Error('image'); return r.blob(); },
  });
  const [url, setUrl] = useState<string>();
  useEffect(() => { if (!data) return; const u = URL.createObjectURL(data); setUrl(u); return () => URL.revokeObjectURL(u); }, [data]);
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img src={url} alt={name} className="max-h-60 max-w-full rounded-xl border" /> : <span className="h-24 w-32 animate-pulse rounded-xl bg-raised" />;
}

const Action = (props: React.ComponentProps<typeof Button>) => <Button variant="ghost" size="sm" className="size-9 min-h-0 p-0" title={props['aria-label']} {...props} />;

export function Message({ message: m, writing, thinking, busy, versions, onVersion, onEdit, onRegenerate }: {
  message: ShownMessage; writing: boolean; thinking: boolean; busy: boolean;
  versions: { index: number; total: number } | null; onVersion: (step: 1 | -1) => void; onEdit?: (content: string) => void; onRegenerate?: () => void;
}) {
  const t = useTranslations();
  const format = useFormat();
  const toast = useToast();
  const [editing, setEditing] = useState<string | null>(null);
  const mine = m.role === 'USER';
  const copy = () => void navigator.clipboard.writeText(m.content).then(() => toast(t('chat.copied')));

  if (editing !== null) {
    return (
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (editing.trim()) { onEdit?.(editing); setEditing(null); } }}>
        <textarea autoFocus aria-label={t('chat.message')} value={editing} onChange={(e) => setEditing(e.target.value)} className={cn(controlStyles, 'max-h-[50vh] resize-none px-4 py-3 text-base! [field-sizing:content]')} />
        <div className="flex flex-wrap justify-end gap-2"><Button variant="secondary" onClick={() => setEditing(null)}>{t('common.cancel')}</Button><Button type="submit" disabled={busy || !editing.trim()}>{t('chat.saveAndSend')}</Button></div>
      </form>
    );
  }
  return (
    <article className={cn('group', mine && 'flex flex-col items-end')} aria-label={mine ? t('chat.you') : (m.modelName ?? 'AI')}>
      {!mine && <p className="mb-1.5 text-sm font-medium text-muted">{m.modelName?.replace(/^[^:]+: /, '')}</p>}
      {m.attachments.length > 0 && (
        <div className="mb-2 flex max-w-[85%] flex-wrap justify-end gap-2">
          {m.attachments.map((a) => (a.kind === 'IMAGE' ? <Picture key={a.id} id={a.id} name={a.name} /> : <FileChip key={a.id} file={a} />))}
        </div>
      )}
      {mine
        ? <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-raised px-4 py-2.5 [overflow-wrap:anywhere]">{m.content}</p>
        : m.content && <Markdown text={m.content} />}
      {writing && !m.content && (
        <p role="status" className="flex items-center gap-2.5 text-muted">
          <span className="flex gap-1" aria-hidden>{['bg-blue', 'bg-cyan', 'bg-violet'].map((c, i) => <span key={c} className={cn('size-1.5 animate-pulse rounded-full', c)} style={{ animationDelay: `${i * 200}ms` }} />)}</span>
          {t(thinking ? 'chat.thinking' : 'chat.writing')}
        </p>
      )}
      {m.status === 'FAILED' && <p role="alert" className={cn('text-sm text-bad', m.content && 'mt-3')}>{t(`errors.${m.errorCode ?? 'INTERNAL'}`)} <span className="text-muted">{t('chat.failedFree')}</span></p>}
      {m.status === 'STOPPED' && <p className="mt-3 text-sm text-muted">{t('chat.stopped')}</p>}
      {!writing && (
        <div className={cn('mt-1 flex min-h-9 flex-wrap items-center text-sm text-muted', mine ? 'justify-end' : '-ml-2')}>
          {versions && versions.total > 1 && (
            <span className="flex items-center tabular-nums">
              <Action aria-label={t('chat.previousVersion')} disabled={busy || versions.index === 0} onClick={() => onVersion(-1)}><ChevronLeft /></Action>
              {t('chat.version', { n: versions.index + 1, total: versions.total })}
              <Action aria-label={t('chat.nextVersion')} disabled={busy || versions.index === versions.total - 1} onClick={() => onVersion(1)}><ChevronRight /></Action>
            </span>
          )}
          {m.content && <Action aria-label={t('chat.copy')} onClick={copy}><Copy /></Action>}
          {onEdit && <Action aria-label={t('chat.edit')} disabled={busy} onClick={() => setEditing(m.content)}><Pencil /></Action>}
          {onRegenerate && <Action aria-label={t('chat.regenerate')} disabled={busy} onClick={onRegenerate}><RefreshCw /></Action>}
          {!mine && !!m.credits && <span className="ml-2 text-xs">{t('chat.cost', { credits: format.number(Number(m.credits.toFixed(2)) || m.credits) })}</span>}
        </div>
      )}
    </article>
  );
}
