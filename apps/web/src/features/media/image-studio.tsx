'use client';
import { IMAGE_OPERATIONS, MAX_IMAGES, type GenerationItem, type ImageOperation, type MediaModelItem, type MediaStyle } from '@omniai/shared';
import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { CheckRow, ErrorNote, Field, PageTitle, SelectField, TextArea } from '@/components/ui';
import { useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { useMediaReload, useSetup } from './data';
import { History } from './history';
import { Choice, ImproveButton, PictureField, ShapeChoice, StartButton, Studio, StyleSelect } from './parts';

type Model = Extract<MediaModelItem, { kind: 'IMAGE' }>;
interface Draft { operation: ImageOperation; prompt: string; avoid: string; style: MediaStyle | null; count: number; aspectRatio: string; resolution: string; quality: string; transparent: boolean; referenceIds: string[]; modelId: string }
const EMPTY: Draft = { operation: 'CREATE', prompt: '', avoid: '', style: null, count: 1, aspectRatio: '', resolution: '', quality: '', transparent: false, referenceIds: [], modelId: '' };
const isOperation = (v: unknown): v is ImageOperation => IMAGE_OPERATIONS.includes(v as ImageOperation);

export function ImageStudio({ op, reference }: { op?: string; reference?: string }) {
  const t = useTranslations();
  return <Studio kind="IMAGE" title={<PageTitle>{t('nav.images')}</PageTitle>}><Workbench key={`${op}${reference}`} start={{ ...(isOperation(op) && { operation: op }), ...(reference && { referenceIds: [reference] }) }} /></Studio>;
}

function Workbench({ start }: { start: Partial<Draft> }) {
  const t = useTranslations('media');
  const { org } = useWorkspace();
  const reload = useMediaReload();
  const { data: setup } = useSetup();
  const models = setup!.models.filter((m): m is Model => m.kind === 'IMAGE');
  const [draft, setDraft] = useState<Draft>({ ...EMPTY, ...start });
  const set = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }));
  const model = models.find((m) => m.id === draft.modelId) ?? models[0]!;
  const o = model.options;
  const { operation } = draft;
  // Settings another model offered are not carried over to one that lacks them.
  const keep = (value: string, list: string[]) => (list.includes(value) ? value : undefined);
  const free = operation === 'CREATE' || operation === 'EDIT';
  const single = operation === 'BACKGROUND' || operation === 'ENLARGE';
  const count = single ? 1 : draft.count;
  const resolution = operation === 'ENLARGE' ? o.resolutions.at(-1) : keep(draft.resolution, o.resolutions);
  const quality = keep(draft.quality, o.qualities);
  const referenceIds = draft.referenceIds.slice(0, single || operation === 'VARIATION' ? 1 : o.maxReferences);
  const needsPicture = operation !== 'CREATE' && !referenceIds.length;
  const ready = !needsPicture && (free ? !!draft.prompt.trim() : true) && !(operation !== 'CREATE' && !o.maxReferences);
  const make = useMutation({
    mutationFn: () => api<GenerationItem>(operation === 'CREATE' ? '/images/generate' : '/images/edit', {
      method: 'POST', org: org.id, body: { modelId: model.id, operation, prompt: draft.prompt, avoid: draft.avoid, style: draft.style, count, aspectRatio: free ? keep(draft.aspectRatio, o.aspectRatios) : undefined, resolution, quality, transparent: o.transparent && draft.transparent, referenceIds },
    }), onSuccess: reload,
  });
  const reuse = (g: GenerationItem) => {
    const p = g.params as Partial<Draft>;
    setDraft({ ...EMPTY, prompt: g.prompt, modelId: g.modelId ?? '', operation: isOperation(p.operation) ? p.operation : 'CREATE', avoid: p.avoid ?? '', style: p.style ?? null, count: p.count ?? 1, aspectRatio: p.aspectRatio ?? '', resolution: p.resolution ?? '', quality: p.quality ?? '', transparent: p.transparent ?? false, referenceIds: p.referenceIds ?? [] });
    scrollTo({ top: 0 });
  };
  const pictures = (o.maxReferences > 0 || operation !== 'CREATE') && (o.maxReferences
      ? <PictureField label={t(operation === 'CREATE' ? 'references' : 'picture')} hint={operation === 'CREATE' ? t('referencesHint') : undefined} ids={referenceIds} max={single || operation === 'VARIATION' ? 1 : o.maxReferences} onChange={(ids) => set({ referenceIds: ids })} />
      : <p className="text-sm text-bad">{t('modelNoPictures')}</p>);
  return (
    <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[22rem_minmax(0,1fr)] lg:gap-10">
      <div className="space-y-5 rounded-3xl bg-panel p-5 pb-0 lg:sticky lg:top-24 lg:max-h-[calc(100dvh-7rem)] lg:overflow-y-auto">
        <SelectField label={t('whatToDo')} hint={t(`opHints.${operation}`)} value={operation} onChange={(e) => set({ operation: e.target.value as ImageOperation })}>
          {IMAGE_OPERATIONS.map((v) => <option key={v} value={v}>{t(`ops.${v}`)}</option>)}
        </SelectField>
        {operation !== 'CREATE' && pictures}
        <div>
          <TextArea label={t(free ? 'prompt' : 'promptOptional')} rows={4} maxLength={4000} className="max-h-60 min-h-24" placeholder={t(operation === 'CREATE' ? 'imagePlaceholder' : operation === 'EDIT' ? 'editPlaceholder' : 'optionalPlaceholder')} value={draft.prompt} onChange={(e) => set({ prompt: e.target.value })} />
          {operation === 'CREATE' && <ImproveButton prompt={draft.prompt} kind="IMAGE" onImproved={(prompt) => set({ prompt })} />}
        </div>
        {operation === 'CREATE' && pictures}
        <SelectField label={t('model')} value={model.id} onChange={(e) => set({ modelId: e.target.value })}>{models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</SelectField>
        {free && <ShapeChoice value={keep(draft.aspectRatio, o.aspectRatios) ?? ''} options={o.aspectRatios} onChange={(aspectRatio) => set({ aspectRatio })} />}
        {!single && <Choice label={t('count')} value={count} options={Array.from({ length: MAX_IMAGES }, (_, i) => i + 1)} onChange={(n) => set({ count: n })} />}
        <details className="group">
          <summary className="cursor-pointer text-sm font-medium text-muted hover:text-ink">{t('more')}</summary>
          <div className="mt-4 space-y-4">
            {free && <StyleSelect value={draft.style} onChange={(style) => set({ style })} />}
            {free && <Field label={t('avoid')} placeholder={t('avoidPlaceholder')} maxLength={500} value={draft.avoid} onChange={(e) => set({ avoid: e.target.value })} />}
            {o.resolutions.length > 1 && operation !== 'ENLARGE' && <SelectField label={t('size')} value={resolution ?? ''} onChange={(e) => set({ resolution: e.target.value })}><option value="">{t('automatic')}</option>{o.resolutions.map((r) => <option key={r}>{r}</option>)}</SelectField>}
            {o.qualities.length > 1 && <SelectField label={t('quality')} value={quality ?? ''} onChange={(e) => set({ quality: e.target.value })}><option value="">{t('automatic')}</option>{o.qualities.map((q) => <option key={q} value={q}>{t.has(`qualities.${q}` as 'qualities.low') ? t(`qualities.${q}` as 'qualities.low') : q}</option>)}</SelectField>}
            {o.transparent && operation === 'CREATE' && <CheckRow className="-mx-3" title={t('transparent')} checked={draft.transparent} onChange={(e) => set({ transparent: e.target.checked })} />}
          </div>
        </details>
        {operation === 'BACKGROUND' && <p className="text-sm text-muted">{t(o.transparent ? 'backgroundClear' : 'backgroundWhite')}</p>}
        <div className="-mx-5 space-y-2 rounded-b-3xl border-t bg-panel p-5 pt-4 lg:sticky lg:bottom-0">
          {make.error && <ErrorNote error={make.error} />}
          <StartButton label={t('make')} busy={make.isPending} disabled={!ready} onStart={() => make.mutate()} estimate={{ kind: 'IMAGE', modelId: model.id, count, resolution, quality, references: referenceIds.length }} />
        </div>
      </div>
      <History kind="IMAGE" onReuse={reuse} />
    </div>
  );
}
