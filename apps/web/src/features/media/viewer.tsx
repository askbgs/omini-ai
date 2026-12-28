'use client';
import type { MediaAssetItem } from '@omniai/shared';
import { useMutation } from '@tanstack/react-query';
import { Clapperboard, Copy, Download, Heart, Trash2, WandSparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { Button, ConfirmDialog, controlStyles, Dialog, useErrorText } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useMediaReload } from './data';
import { Preview } from './parts';

export interface Folder { id: string; name: string }

function useChangeAsset() {
  const { org } = useWorkspace();
  const toast = useToast();
  const errorText = useErrorText();
  const reload = useMediaReload();
  return useMutation({ mutationFn: ({ id, ...body }: { id: string; name?: string; isFavorite?: boolean; folderId?: string | null }) => api(`/media/assets/${id}`, { method: 'PATCH', body, org: org.id }), onSettled: reload, onError: (e) => toast(errorText(e), true) });
}

/** One picture or video in a grid, with a heart. A click opens it large. */
export function AssetTile({ asset, square, onOpen }: { asset: MediaAssetItem; square?: boolean; onOpen: () => void }) {
  const t = useTranslations('media');
  const change = useChangeAsset();
  const favorite = change.isPending ? change.variables.isFavorite! : asset.isFavorite;
  return (
    <div className="group relative overflow-hidden rounded-2xl bg-raised">
      <button type="button" onClick={onOpen} aria-label={t('open', { name: asset.name })} className="block w-full">
        <Preview asset={asset} alt="" className={cn('w-full transition-opacity group-hover:opacity-90', square || !asset.width ? 'aspect-square' : 'h-auto')} />
      </button>
      <button type="button" aria-pressed={favorite} aria-label={t('favorite', { name: asset.name })} onClick={() => change.mutate({ id: asset.id, isFavorite: !favorite })}
        className="absolute right-2 top-2 grid size-9 place-items-center rounded-full bg-black/60 text-white hover:bg-black/80"><Heart className={cn('size-[18px]', favorite && 'fill-[#ffd60a] text-[#ffd60a]')} /></button>
    </div>
  );
}

export function AssetViewer({ asset, onClose }: { asset: MediaAssetItem | null; onClose: () => void }) {
  return <Dialog open={!!asset} onOpenChange={(o) => { if (!o) onClose(); }} title={asset?.name ?? ''} wide>{asset && <Details key={asset.id} asset={asset} onClose={onClose} />}</Dialog>;
}

function Details({ asset: a, onClose }: { asset: MediaAssetItem; onClose: () => void }) {
  const t = useTranslations();
  const format = useFormat();
  const toast = useToast();
  const errorText = useErrorText();
  const { org } = useWorkspace();
  const reload = useMediaReload();
  const change = useChangeAsset();
  const [name, setName] = useState(a.name);
  const [deleting, setDeleting] = useState(false);
  const { data: folders } = useOrgQuery<Folder[]>('/media/folders');
  const remove = useMutation({ mutationFn: () => api(`/media/assets/${a.id}`, { method: 'DELETE', org: org.id }), onSuccess: async () => { setDeleting(false); onClose(); await reload(); }, onError: (e) => { setDeleting(false); toast(errorText(e), true); } });
  const saveName = () => { const next = name.trim(); if (next && next !== a.name) change.mutate({ id: a.id, name: next }); else setName(a.name); };
  return (
    <div className="grid grid-cols-1 gap-6 md:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="grid place-items-center self-start overflow-hidden rounded-2xl bg-bg">
        {a.kind === 'VIDEO' ? <video src={a.url} controls playsInline preload="metadata" className="max-h-[70vh] w-full" aria-label={a.name} />
          // eslint-disable-next-line @next/next/no-img-element
          : <img src={a.url} alt={a.prompt ?? a.name} className="max-h-[70vh] w-auto" />}
      </div>
      <div className="space-y-4 text-sm">
        <div className="flex flex-col gap-2">
          <Button asChild><a href={a.downloadUrl}><Download />{t('media.download')}</a></Button>
          {a.kind === 'IMAGE' && <>
            <Button asChild variant="secondary"><Link href={`/images?op=EDIT&ref=${a.id}`}><WandSparkles />{t('media.editThis')}</Link></Button>
            <Button asChild variant="secondary"><Link href={`/videos?first=${a.id}`}><Clapperboard />{t('media.animateThis')}</Link></Button>
          </>}
        </div>
        <label className="block space-y-1.5"><span className="font-medium">{t('media.name')}</span><input className={controlStyles} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} onBlur={saveName} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} /></label>
        <label className="block space-y-1.5"><span className="font-medium">{t('media.folder')}</span>
          <select className={controlStyles} value={a.folderId ?? ''} onChange={(e) => change.mutate({ id: a.id, folderId: e.target.value || null })}>
            <option value="">{t('media.noFolder')}</option>{folders?.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </label>
        {a.prompt && <div><p className="flex items-center justify-between font-medium">{t('media.prompt')}
          <Button variant="ghost" size="sm" className="px-2" aria-label={t('media.copyPrompt')} onClick={() => void navigator.clipboard.writeText(a.prompt!).then(() => toast(t('media.promptCopied')))}><Copy /></Button></p>
          <p className="max-h-32 overflow-y-auto whitespace-pre-wrap text-muted [overflow-wrap:anywhere]">{a.prompt}</p></div>}
        <p className="text-muted">{[a.modelName, a.width && `${a.width} × ${a.height}`, `${format.number(Math.max(0.1, Math.round(a.size / 104_857.6) / 10))} MB`, format.date(a.createdAt)].filter(Boolean).join(', ')}</p>
        <Button variant="danger" size="sm" onClick={() => setDeleting(true)}><Trash2 />{t('media.delete')}</Button>
      </div>
      <ConfirmDialog open={deleting} onOpenChange={setDeleting} busy={remove.isPending} onConfirm={() => remove.mutate()} title={t('media.deleteTitle')} body={t('media.deleteBody')} action={t('media.delete')} />
    </div>
  );
}
