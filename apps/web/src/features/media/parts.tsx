'use client';
import { MEDIA_STYLES, type MediaAssetItem, type MediaKind, type MediaStyle, type Page } from '@omniai/shared';
import { useMutation } from '@tanstack/react-query';
import { ImagePlus, Play, Sparkles, Upload, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Button, Dialog, ErrorNote, PageTitle, SelectField, Skeleton, useErrorText } from '@/components/ui';
import { useToast } from '@/components/ui/toast';
import { useOrgQuery, useWorkspace } from '@/features/shell/workspace';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { uploadPicture, useEstimate, useMediaReload, usePrice, useSetup } from './data';

/** Shows the studio only when it can really work, and says what is missing otherwise. */
export function Studio({ kind, title, children }: { kind?: MediaKind; title: ReactNode; children: ReactNode }) {
  const t = useTranslations('media');
  const { can, me } = useWorkspace();
  const allowed = can('media.use');
  const { data, error, refetch } = useSetup();
  const missing = data && (!data.storageReady ? 'noStorage' : kind && !data.models.some((m) => m.kind === kind) ? 'noModels' : null);
  return (
    <>
      {title}
      {!allowed ? <p className="text-muted">{t('viewerOnly')}</p>
        : error ? <ErrorNote error={error} onRetry={() => void refetch()} />
        : !data ? <Skeleton className="h-80 rounded-3xl" />
        : missing ? (
          <div className="max-w-xl"><p className="text-lg">{t(missing)}</p>
            {me.user.platformRole === 'ADMIN' && missing === 'noModels' && <Button asChild className="mt-6"><Link href="/admin/ai">{t('openAdmin')}</Link></Button>}
          </div>
        ) : children}
    </>
  );
}

export function VideoHeader() {
  const t = useTranslations();
  const path = usePathname();
  return (
    <>
      <PageTitle>{t('nav.videos')}</PageTitle>
      <nav aria-label={t('nav.videos')} className="-mt-3 mb-7 flex gap-1 overflow-x-auto border-b [scrollbar-width:none]">
        {([['clips', '/videos'], ['storyboards', '/videos/storyboards'], ['characters', '/videos/characters']] as const).map(([key, href]) => (
          <Link key={key} href={href} aria-current={path === href ? 'page' : undefined} className={cn('whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium', path === href ? 'border-fill text-ink' : 'border-transparent text-muted hover:text-ink')}>{t(`media.${key}`)}</Link>
        ))}
      </nav>
    </>
  );
}

/** A row of choices where one is picked. */
export function Choice<T extends string | number>({ label, value, options, onChange, render }: { label: string; value: T; options: readonly T[]; onChange: (v: T) => void; render?: (v: T) => ReactNode }) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">{label}</legend>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <label key={o} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-xl bg-raised px-3.5 text-sm font-medium hover:bg-line has-checked:bg-fill has-checked:text-on-fill has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent">
            <input type="radio" className="sr-only" name={label} checked={o === value} onChange={() => onChange(o)} />{render ? render(o) : o}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The frame itself, drawn small, says more than "16:9". */
export function ShapeChoice({ value, options, onChange }: { value: string; options: string[]; onChange: (v: string) => void }) {
  const t = useTranslations('media');
  if (!options.length) return null;
  const common = ['1:1', '16:9', '9:16', '4:3', '3:4', '4:5', '3:2', '2:3'].filter((o) => options.includes(o));
  return (
    <Choice label={t('shape')} value={value} options={['', ...(common.length ? common : options)]} onChange={onChange} render={(o) => {
      if (!o) return t('automatic');
      const [w, h] = o.split(':').map(Number) as [number, number];
      const size = 16 / Math.max(w, h);
      return <><span aria-hidden className="rounded-[2px] border-2 border-current" style={{ width: w * size, height: h * size }} />{o}</>;
    }} />
  );
}

export function StyleSelect({ value, onChange }: { value: MediaStyle | null; onChange: (v: MediaStyle | null) => void }) {
  const t = useTranslations('media');
  return (
    <SelectField label={t('style')} value={value ?? ''} onChange={(e) => onChange((e.target.value || null) as MediaStyle | null)}>
      <option value="">{t('noStyle')}</option>
      {(Object.keys(MEDIA_STYLES) as MediaStyle[]).map((s) => <option key={s} value={s}>{t(`styles.${s}`)}</option>)}
    </SelectField>
  );
}

export function ImproveButton({ prompt, kind, onImproved }: { prompt: string; kind: MediaKind; onImproved: (p: string) => void }) {
  const t = useTranslations('media');
  const toast = useToast();
  const errorText = useErrorText();
  const { org } = useWorkspace();
  const reload = useMediaReload();
  const improve = useMutation({
    mutationFn: () => api<{ prompt: string }>('/media/enhance', { method: 'POST', body: { prompt, kind }, org: org.id }),
    onSuccess: (r) => { onImproved(r.prompt); void reload(); }, onError: (e) => toast(errorText(e), true),
  });
  return <Button variant="ghost" size="sm" className="-ml-3 text-accent" title={t('improveHint')} busy={improve.isPending} disabled={!prompt.trim()} onClick={() => improve.mutate()}>{!improve.isPending && <Sparkles />}{t('improve')}</Button>;
}

/** Nothing starts before its price is on the screen, in credits and in dollars. */
export function StartButton({ label, estimate, disabled, busy, onStart, size }: { label: string; estimate: object | null; disabled: boolean; busy: boolean; onStart: () => void; size?: 'sm' }) {
  const t = useTranslations('media');
  const price = usePrice();
  const { data, error, current } = useEstimate(estimate);
  const known = data?.credits != null;
  const text = known ? price(data.credits!, true) : null;
  const off = disabled || !known || !current;
  if (size) return <Button size={size} className="min-h-10" busy={busy} disabled={off} onClick={onStart}>{text ? t('startFor', { label, ...text }) : label}</Button>;
  return (
    <div className="space-y-2.5">
      {text && (
        <p className={cn('flex flex-wrap items-baseline justify-between gap-x-3', !current && 'opacity-50')}>
          <span className="text-sm text-muted">{t('priceMost')}</span>
          <span className="tabular-nums"><strong className="text-lg text-accent">{t('spent', { amount: text.amount })}</strong> <span className="text-sm text-muted">({text.usd})</span></span>
        </p>
      )}
      <Button className="w-full" busy={busy} disabled={off} onClick={onStart}>{label}</Button>
      <p className="text-sm text-muted">{t(error || (data && !known) ? 'priceUnknown' : 'priceNote')}</p>
    </div>
  );
}

/** The lengths a model offers, on one bar. Steps are the offered values, so it can never stop in between. */
export function LengthSlider({ value, options, onChange }: { value: number; options: number[]; onChange: (seconds: number) => void }) {
  const t = useTranslations('media');
  const id = useId();
  const last = options.length - 1;
  const at = Math.max(0, options.indexOf(value));
  const place = (i: number) => `calc(${THUMB / 2}px + ${last ? i / last : 0} * (100% - ${THUMB}px))`;
  const gap = Math.max(1, last * 0.09);
  const marks = options.map((o, i) => ({ o, i })).filter(({ o, i }) => i === 0 || i === last || options.length <= 8 || (o % 5 === 0 && i >= gap && last - i >= gap));
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between"><label htmlFor={id} className="text-sm font-medium">{t('duration')}</label><output htmlFor={id} className="text-xl font-bold tabular-nums">{t('seconds', { n: value })}</output></div>
      {last > 0 && <>
        <input id={id} type="range" className="length-slider" min={0} max={last} step={1} value={at} aria-valuetext={t('seconds', { n: value })} style={{ '--at': place(at) } as CSSProperties} onChange={(e) => onChange(options[Number(e.target.value)]!)} />
        <div aria-hidden className="relative mt-1.5 h-5 text-xs tabular-nums text-muted">{marks.map(({ o, i }) => <span key={o} className="absolute -translate-x-1/2" style={{ left: place(i) }}>{o}</span>)}</div>
      </>}
    </div>
  );
}
const THUMB = 20;

const thumb = 'bg-raised object-cover';
/** A picture, or the first moment of a video. */
export function Preview({ asset, className, alt }: { asset: MediaAssetItem; className?: string; alt?: string }) {
  const text = alt ?? asset.prompt ?? asset.name;
  // Signed links change every hour, which rules out the framework's image service.
  return asset.kind === 'IMAGE'
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={asset.thumbnailUrl ?? asset.url} alt={text} loading="lazy" className={cn(thumb, className)} />
    : <span className={cn('relative block', className)}><video src={`${asset.url}#t=0.1`} preload="metadata" muted playsInline aria-label={text} className={cn(thumb, 'size-full')} /><span className="absolute bottom-2 left-2 grid size-8 place-items-center rounded-full bg-black/70 text-white"><Play className="size-4 fill-current" /></span></span>;
}

function Chosen({ id, onRemove }: { id: string; onRemove: () => void }) {
  const t = useTranslations('media');
  const { data, error } = useOrgQuery<MediaAssetItem>(`/media/assets/${id}`, { staleTime: 30 * 60_000, retry: false });
  return (
    <li className="relative">
      {data ? <Preview asset={data} className="size-20 rounded-xl" /> : <span className={cn('block size-20 rounded-xl bg-raised', error && 'border border-bad')} />}
      <button type="button" onClick={onRemove} aria-label={t('removePicture', { name: data?.name ?? '' })} className="absolute -right-2 -top-2 grid size-7 place-items-center rounded-full border bg-panel hover:bg-raised"><X className="size-3.5" /></button>
    </li>
  );
}

/** Pictures given to the model: from this device, or from the library. */
export function PictureField({ label, hint, ids, max, onChange }: { label: string; hint?: string; ids: string[]; max: number; onChange: (ids: string[]) => void }) {
  const t = useTranslations('media');
  const [open, setOpen] = useState(false);
  return (
    <div role="group" aria-label={label}>
      <p className="mb-1.5 text-sm font-medium">{label}</p>
      <ul className="flex flex-wrap gap-3">
        {ids.map((id) => <Chosen key={id} id={id} onRemove={() => onChange(ids.filter((x) => x !== id))} />)}
        {ids.length < max && <li><button type="button" onClick={() => setOpen(true)} aria-label={t('addPicture', { label })} className="grid size-20 place-items-center rounded-xl border border-dashed text-muted hover:border-accent hover:text-accent"><ImagePlus className="size-6" /></button></li>}
      </ul>
      {hint && <p className="mt-1.5 text-sm text-muted">{hint}</p>}
      <PictureDialog open={open} onOpenChange={setOpen} onPick={(a) => { if (!ids.includes(a.id)) onChange([...ids, a.id].slice(0, max)); setOpen(false); }} />
    </div>
  );
}

export function UploadButton({ onUploaded, variant }: { onUploaded?: (a: MediaAssetItem) => void; variant?: 'secondary' }) {
  const t = useTranslations('media');
  const toast = useToast();
  const errorText = useErrorText();
  const { org } = useWorkspace();
  const reload = useMediaReload();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const send = async (files: File[]) => {
    setBusy(true);
    for (const file of files) await uploadPicture(org.id, file).then((a) => onUploaded?.(a)).catch((e: unknown) => toast(`${file.name}: ${errorText(e)}`, true));
    setBusy(false);
    void reload();
  };
  return (
    <>
      <input ref={input} type="file" hidden multiple={!onUploaded} accept="image/png,image/jpeg,image/webp" onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; if (files.length) void send(files); }} />
      <Button variant={variant} busy={busy} onClick={() => input.current?.click()}>{!busy && <Upload />}{t('upload')}</Button>
    </>
  );
}

function PictureDialog({ open, onOpenChange, onPick }: { open: boolean; onOpenChange: (o: boolean) => void; onPick: (a: MediaAssetItem) => void }) {
  const t = useTranslations('media');
  const { data, error } = useOrgQuery<Page<MediaAssetItem>>('/media/assets?kind=IMAGE&limit=50', { enabled: open });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('choosePicture')} wide>
      <UploadButton onUploaded={onPick} />
      <p className="mt-2 text-sm text-muted">{t('uploadHint')}</p>
      <h3 className="mb-3 mt-6 font-semibold">{t('fromLibrary')}</h3>
      {error && <ErrorNote error={error} />}
      {data?.items.length === 0 && <p className="text-sm text-muted">{t('libraryEmpty')}</p>}
      <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {data?.items.map((a) => <li key={a.id}><button type="button" onClick={() => onPick(a)} aria-label={a.name} className="block w-full overflow-hidden rounded-xl hover:opacity-80"><Preview asset={a} alt="" className="aspect-square w-full" /></button></li>)}
      </ul>
    </Dialog>
  );
}
