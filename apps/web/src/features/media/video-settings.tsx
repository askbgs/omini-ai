'use client';
import type { MediaModelItem, MediaStyle } from '@omniai/shared';
import { useTranslations } from 'next-intl';
import { CheckRow, SelectField } from '@/components/ui';
import { Choice, ShapeChoice, StyleSelect } from './parts';

export type VideoModel = Extract<MediaModelItem, { kind: 'VIDEO' }>;
export interface VideoChoices { modelId: string; duration: number; aspectRatio: string; resolution: string; audio: boolean; style: MediaStyle | null }
export const VIDEO_DEFAULTS: VideoChoices = { modelId: '', duration: 0, aspectRatio: '', resolution: '', audio: false, style: null };

/** What will really be sent: only settings that the chosen model offers. */
export function resolveVideo(c: VideoChoices, models: VideoModel[]) {
  const model = models.find((m) => m.id === c.modelId) ?? models[0]!;
  const o = model.options;
  const keep = (v: string, list: string[]) => (list.includes(v) ? v : undefined);
  return {
    model, body: {
      modelId: model.id, duration: o.durations.includes(c.duration) ? c.duration : o.durations[0]!, aspectRatio: keep(c.aspectRatio, o.aspectRatios), audio: o.audio && c.audio, style: c.style,
      resolution: keep(c.resolution, o.resolutions) ?? keep('720p', o.resolutions) ?? o.resolutions[0],
    },
  };
}
export const videoEstimate = ({ style: _, ...body }: ReturnType<typeof resolveVideo>['body'], frames: number, references: number) => ({ kind: 'VIDEO', ...body, frames, references });

export function VideoSettings({ value, models, onChange }: { value: VideoChoices; models: VideoModel[]; onChange: (change: Partial<VideoChoices>) => void }) {
  const t = useTranslations('media');
  const { model, body } = resolveVideo(value, models);
  const o = model.options;
  return (
    <>
      <SelectField label={t('model')} value={model.id} onChange={(e) => onChange({ modelId: e.target.value })}>{models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</SelectField>
      <Choice label={t('duration')} value={body.duration} options={o.durations} onChange={(duration) => onChange({ duration })} render={(n) => t('seconds', { n })} />
      <ShapeChoice value={body.aspectRatio ?? ''} options={o.aspectRatios} onChange={(aspectRatio) => onChange({ aspectRatio })} />
      {o.resolutions.length > 1 && <Choice label={t('quality')} value={body.resolution!} options={o.resolutions} onChange={(resolution) => onChange({ resolution })} />}
      <StyleSelect value={value.style} onChange={(style) => onChange({ style })} />
      {o.audio && <CheckRow className="-mx-3" title={t('audio')} body={t('audioHint')} checked={value.audio} onChange={(e) => onChange({ audio: e.target.checked })} />}
    </>
  );
}
