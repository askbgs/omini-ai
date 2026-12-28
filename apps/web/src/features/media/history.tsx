'use client';
import type { GenerationItem, MediaAssetItem, MediaKind } from '@omniai/shared';
import { useMutation } from '@tanstack/react-query';
import { LoaderCircle, RotateCcw, Trash2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, ErrorNote, Skeleton, useErrorText } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';
import { isActive, useGenerations, useMediaReload, usePrice } from './data';
import { AssetTile, AssetViewer } from './viewer';

/** Says what is really known: waiting, being made, failed. Never a made-up percentage. */
export function Waiting({ g, className }: { g: GenerationItem; className?: string }) {
  const t = useTranslations('media');
  return (
    <div role="status" className={cn('flex items-center gap-3 rounded-2xl bg-raised p-5 text-sm', className)}>
      <LoaderCircle className="size-5 shrink-0 animate-spin text-accent" />
      <span>{t(g.status === 'QUEUED' ? 'waiting' : g.kind === 'IMAGE' ? 'makingImage' : 'makingVideo')}</span>
    </div>
  );
}

export function Failed({ g }: { g: GenerationItem }) {
  const t = useTranslations();
  return <p className="rounded-2xl border border-bad/40 bg-bad/10 p-4 text-sm">{t(`errors.${g.errorCode ?? 'INTERNAL'}`)} <span className="text-muted">{t('media.notCharged')}</span></p>;
}

function Entry({ g, onReuse, onOpen }: { g: GenerationItem; onReuse: () => void; onOpen: (a: MediaAssetItem) => void }) {
  const t = useTranslations('media');
  const format = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const { org } = useWorkspace();
  const reload = useMediaReload();
  const act = useMutation({ mutationFn: (what: 'cancel' | 'remove') => (what === 'cancel' ? api(`/media/generations/${g.id}/cancel`, { method: 'POST', org: org.id }) : api(`/media/generations/${g.id}`, { method: 'DELETE', org: org.id })), onSettled: reload, onError: (e) => toast(errorText(e), true) });
  const price = usePrice();
  const operation = g.params.operation as string | undefined;
  const cost = isActive(g) ? t('upTo', price(g.estimate, true)) : g.credits ? t('spentBoth', price(g.credits)) : t('spent', { amount: '0' });
  return (
    <li className="py-6 first:pt-0">
      <div className="mb-3 flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="line-clamp-3 [overflow-wrap:anywhere]">{g.prompt || t(`ops.${operation ?? 'CREATE'}` as 'ops.CREATE')}</p>
          <p className="mt-1 text-sm text-muted">{g.modelName}, {cost}, {format.ago(g.createdAt)}</p>
        </div>
        <Button variant="ghost" size="icon" aria-label={t('reuse')} title={t('reuse')} onClick={onReuse}><RotateCcw /></Button>
        {g.status === 'QUEUED' && <Button variant="ghost" size="icon" aria-label={t('cancel')} title={t('cancel')} disabled={act.isPending} onClick={() => act.mutate('cancel')}><X /></Button>}
        {!isActive(g) && <Button variant="ghost" size="icon" aria-label={t('removeEntry')} title={t('removeEntry')} disabled={act.isPending} onClick={() => act.mutate('remove')}><Trash2 /></Button>}
      </div>
      {isActive(g) && <Waiting g={g} />}
      {g.status === 'FAILED' && <Failed g={g} />}
      {g.status === 'CANCELLED' && <p className="text-sm text-muted">{t('cancelled')}</p>}
      {g.status === 'COMPLETE' && !g.assets.length && <p className="text-sm text-muted">{t('allDeleted')}</p>}
      {!!g.assets.length && <div className={cn('grid gap-3', g.assets.length > 1 ? 'grid-cols-2' : g.kind === 'IMAGE' ? 'max-w-lg' : 'max-w-2xl')}>
        {g.kind === 'IMAGE' ? g.assets.map((a) => <AssetTile key={a.id} asset={a} onOpen={() => onOpen(a)} />)
          : g.assets.map((a) => <div key={a.id}><video src={a.url} controls playsInline preload="metadata" aria-label={g.prompt} className="max-h-[70vh] w-full rounded-2xl bg-black" /><Button variant="secondary" size="sm" className="mt-2" onClick={() => onOpen(a)}>{t('details')}</Button></div>)}
      </div>}
    </li>
  );
}

export function History({ kind, onReuse }: { kind: MediaKind; onReuse: (g: GenerationItem) => void }) {
  const t = useTranslations();
  const { data, error, refetch, hasNextPage, fetchNextPage, isFetchingNextPage } = useGenerations(kind);
  const [open, setOpen] = useState<string | null>(null);
  const items = data?.pages.flatMap((p) => p.items);
  return (
    <section aria-label={t('media.history')}>
      {error && !data && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-80 rounded-3xl" />}
      {items?.length === 0 && <div className="max-w-md py-4 lg:py-10"><h2 className="text-2xl font-bold tracking-tight">{t(kind === 'IMAGE' ? 'media.imagesEmpty' : 'media.videosEmpty')}</h2><p className="mt-2 text-muted">{t(kind === 'IMAGE' ? 'media.imagesEmptyBody' : 'media.videosEmptyBody')}</p></div>}
      <ul className="divide-y">{items?.map((g) => <Entry key={g.id} g={g} onReuse={() => onReuse(g)} onOpen={(a) => setOpen(a.id)} />)}</ul>
      {hasNextPage && <Button variant="secondary" busy={isFetchingNextPage} onClick={() => void fetchNextPage()}>{t('common.loadMore')}</Button>}
      <AssetViewer asset={items?.flatMap((g) => g.assets).find((a) => a.id === open) ?? null} onClose={() => setOpen(null)} />
    </section>
  );
}
