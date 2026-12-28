'use client';
import type { AdminMediaModelItem } from '@omniai/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button, Card, ErrorNote, Skeleton, useErrorText } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { api } from '@/lib/api';
import { useSetup } from '@/features/media/data';

/** Which image and video models people may use. */
export function MediaModels() {
  const t = useTranslations('admin');
  const toast = useToast();
  const errorText = useErrorText();
  const client = useQueryClient();
  const { data: setup } = useSetup();
  const { data, error, refetch } = useQuery({ queryKey: ['admin', 'ai', 'media-models'], queryFn: () => api<AdminMediaModelItem[]>('/admin/ai/media-models') });
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const change = useMutation({
    mutationFn: ({ id, body }: { id: string; body: object }) => api(`/admin/ai/media-models/${id}`, { method: 'PATCH', body }),
    onSettled: async (_r, _e, { id }) => { await Promise.all([refetch(), client.invalidateQueries({ queryKey: ['org'] })]); setTicked(({ [id]: _done, ...rest }) => rest); },
    onError: (e) => toast(errorText(e), true),
  });
  return (
    <Card title={t('mediaModels')}>
      <p className="-mt-2 mb-4 text-sm text-muted">{t('mediaModelsHint')}</p>
      {setup?.storageReady === false && <p role="alert" className="mb-4 rounded-xl border border-bad/40 bg-bad/10 p-3 text-sm">{t('storageMissing')}</p>}
      {error && <ErrorNote error={error} onRetry={() => void refetch()} />}
      {!data && !error && <Skeleton className="h-40" />}
      {data?.length === 0 && <p className="text-sm">{t('mediaModelsNone')}</p>}
      {(['IMAGE', 'VIDEO'] as const).map((kind) => {
        const models = data?.filter((m) => m.kind === kind);
        return !!models?.length && (
          <details key={kind} open className="border-t py-3">
            <summary className="cursor-pointer font-semibold">{t(kind === 'IMAGE' ? 'imageModels' : 'videoModels', { on: models.filter((m) => m.isEnabled).length, total: models.length })}</summary>
            <ul className="mt-2 max-h-96 divide-y overflow-y-auto">
              {models.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 py-3 text-sm">
                  <label className="flex min-w-0 flex-1 basis-60 items-start gap-3">
                    <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-fill" aria-label={t('turnOn', { name: m.name })} checked={ticked[m.id] ?? m.isEnabled} onChange={(e) => { const isEnabled = e.target.checked; setTicked((all) => ({ ...all, [m.id]: isEnabled })); change.mutate({ id: m.id, body: { isEnabled } }); }} />
                    <span className="min-w-0"><span className="block font-medium">{m.name}</span><span className="block text-muted [overflow-wrap:anywhere]">{m.removed ? <span className="text-bad">{t('withdrawn')}</span> : m.externalId}</span></span>
                  </label>
                  <span className="tabular-nums text-muted">{m.exampleUsd === null ? t('noPrice') : t(kind === 'IMAGE' ? 'perImage' : 'perClip', { price: `$${Number(m.exampleUsd.toFixed(3))}` })}</span>
                  <span className="w-28 text-right">{m.isDefault ? <span className="font-medium text-accent">{t('default')}</span> : m.isEnabled && !m.removed && <Button variant="ghost" size="sm" disabled={change.isPending} onClick={() => change.mutate({ id: m.id, body: { isDefault: true } })}>{t('makeDefault')}</Button>}</span>
                </li>
              ))}
            </ul>
          </details>
        );
      })}
    </Card>
  );
}
