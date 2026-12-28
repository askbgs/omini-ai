'use client';
import type { GenerationItem } from '@omniai/shared';
import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ErrorNote, Field, TextArea } from '@/components/ui';
import { useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useMediaReload, useSetup } from './data';
import { History } from './history';
import { ImproveButton, PictureField, StartButton, Studio, VideoHeader } from './parts';
import { resolveVideo, VIDEO_DEFAULTS, videoEstimate, VideoSettings, type VideoChoices, type VideoModel } from './video-settings';

interface Draft extends VideoChoices { prompt: string; avoid: string; first: string | null; last: string | null; referenceIds: string[] }
const EMPTY: Draft = { ...VIDEO_DEFAULTS, prompt: '', avoid: '', first: null, last: null, referenceIds: [] };

export function VideoStudio({ first }: { first?: string }) {
  return <Studio kind="VIDEO" title={<VideoHeader />}><Workbench key={first} first={first ?? null} /></Studio>;
}

function Workbench({ first: startWith }: { first: string | null }) {
  const t = useTranslations('media');
  const { org } = useWorkspace();
  const reload = useMediaReload();
  const { data: setup } = useSetup();
  const models = setup!.models.filter((m): m is VideoModel => m.kind === 'VIDEO');
  const [draft, setDraft] = useState<Draft>({ ...EMPTY, first: startWith });
  const set = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }));
  const { model, body } = resolveVideo(draft, models);
  const first = model.options.firstFrame ? draft.first : null;
  const last = first && model.options.lastFrame ? draft.last : null;
  const referenceIds = first ? [] : draft.referenceIds;
  const make = useMutation({
    mutationFn: () => api<GenerationItem>('/videos/generate', { method: 'POST', org: org.id, body: { ...body, prompt: draft.prompt, avoid: draft.avoid, firstFrameId: first, lastFrameId: last, referenceIds } }), onSuccess: reload,
  });
  const reuse = (g: GenerationItem) => {
    const p = g.params as Partial<Draft> & { firstFrameId?: string | null; lastFrameId?: string | null };
    setDraft({ ...EMPTY, prompt: g.prompt, modelId: g.modelId ?? '', avoid: p.avoid ?? '', style: p.style ?? null, duration: p.duration ?? 0, aspectRatio: p.aspectRatio ?? '', resolution: p.resolution ?? '', audio: p.audio ?? false, first: p.firstFrameId ?? null, last: p.lastFrameId ?? null, referenceIds: p.referenceIds ?? [] });
    scrollTo({ top: 0 });
  };
  const one = (id: string | null) => (id ? [id] : []);
  return (
    <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[22rem_minmax(0,1fr)] lg:gap-10">
      <div className="space-y-5 rounded-3xl bg-panel p-5 pb-0 lg:sticky lg:top-24 lg:max-h-[calc(100dvh-7rem)] lg:overflow-y-auto">
        <div>
          <TextArea label={t('prompt')} rows={4} maxLength={4000} className="max-h-60 min-h-24" placeholder={t('videoPlaceholder')} value={draft.prompt} onChange={(e) => set({ prompt: e.target.value })} />
          <ImproveButton prompt={draft.prompt} kind="VIDEO" onImproved={(prompt) => set({ prompt })} />
        </div>
        {model.options.firstFrame && (
          <div className="flex flex-wrap gap-6">
            <PictureField label={t('firstFrame')} ids={one(first)} max={1} onChange={(ids) => set({ first: ids[0] ?? null })} />
            {first && model.options.lastFrame && <PictureField label={t('lastFrame')} ids={one(last)} max={1} onChange={(ids) => set({ last: ids[0] ?? null })} />}
          </div>
        )}
        {!first && <PictureField label={t('references')} hint={t('videoReferencesHint')} ids={referenceIds} max={4} onChange={(ids) => set({ referenceIds: ids })} />}
        <VideoSettings value={draft} models={models} onChange={set} />
        <Field label={t('avoid')} placeholder={t('avoidPlaceholder')} maxLength={500} value={draft.avoid} onChange={(e) => set({ avoid: e.target.value })} />
        <div className="-mx-5 space-y-2 rounded-b-3xl border-t bg-panel p-5 pt-4 lg:sticky lg:bottom-0">
          {make.error && <ErrorNote error={make.error} />}
          <StartButton label={t('makeVideo')} busy={make.isPending} disabled={!draft.prompt.trim()} onStart={() => make.mutate()} estimate={videoEstimate(body, one(first).length + one(last).length, referenceIds.length)} />
          <p className="text-sm text-muted">{t('videoTime')}</p>
        </div>
      </div>
      <History kind="VIDEO" onReuse={reuse} />
    </div>
  );
}
