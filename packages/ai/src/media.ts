import type { Prisma, PrismaClient } from '@omniai/database';
import type { AiProvider, ImageCapabilities, ImagePricing, VideoCapabilities, VideoPricing } from './types.js';

const MEGAPIXELS: Record<string, number> = { '512': 0.27, '768': 0.6, '1K': 1.1, '1.5K': 2.4, '2K': 4.2, '2.5K': 6.6, '3.5K': 12.9, '4K': 16.8 };
/** Some hosts bill images by token and publish no count. These are the highest seen, so a hold is rather too large than too small. */
const imageTokens = (quality: string | undefined, hasQualities: boolean, megapixels: number) =>
  hasQualities ? ({ low: 450, medium: 1900 }[quality ?? ''] ?? 7200) * Math.max(1, megapixels / 1.1) : megapixels > 5 ? 2600 : 1500;
const TOKENS_PER_REFERENCE = 1700;

/** The most a request can be expected to cost, in dollars. Null when the provider publishes no price that fits. */
export function estimateImageCost(pricing: ImagePricing, c: ImageCapabilities, r: { count: number; resolution?: string; quality?: string; references: number }): number | null {
  const mp = MEGAPIXELS[r.resolution ?? '1K'] ?? 1.1;
  const units: Record<string, (count: number, input: boolean) => number> = {
    image: (n) => n, megapixel: (n, input) => n * (input ? 1.1 : Math.ceil(mp)), token: (n, input) => n * (input ? TOKENS_PER_REFERENCE : imageTokens(r.quality, c.qualities.length > 0, mp)),
  };
  const wanted = [r.resolution, r.quality].filter(Boolean).map((v) => v!.toLowerCase());
  const totals = pricing.flatMap((lines) => {
    const price = (billables: RegExp, count: number, input: boolean) => {
      const all = lines.filter((l) => billables.test(l.billable) && units[l.unit]);
      const matching = all.filter((l) => l.variant && wanted.some((w) => l.variant!.toLowerCase().split(/[^a-z0-9.]+/).includes(w)));
      const usable = matching.length ? matching : all;
      return usable.length ? Math.max(...usable.map((l) => l.costUsd * units[l.unit]!(count, input))) : null;
    };
    const output = price(/^output_image$/, r.count, false);
    return output === null ? [] : [output + (r.references ? (price(/^input_(image|reference)$/, r.references * r.count, true) ?? 0) : 0)];
  });
  return totals.length ? Math.max(...totals) : null;
}

export interface VideoChoice { duration: number; resolution?: string; aspectRatio?: string; audio: boolean; mode: 'text' | 'image' | 'reference'; images: number }
interface Sku { cents: boolean; per: 'second' | 'token' | 'image' | 'generation' | 'minimum'; tags: Set<string>; price: number }

/** The provider packs the conditions of a price into its name, such as duration_seconds_with_audio_1080p. */
function parseSku(key: string, value: string): Sku | null {
  const k = key.toLowerCase().replace(/-/g, '_');
  const price = Number(value);
  if (!Number.isFinite(price) || price < 0) return null;
  const per = /minimum/.test(k) ? 'minimum' : /image_input|per_image|input_image/.test(k) ? 'image' : /token/.test(k) ? 'token' : /second/.test(k) ? 'second' : /generat|per_video$/.test(k) ? 'generation' : null;
  if (!per) return null;
  const tags = new Set<string>();
  const resolution = /(?:^|_)(\d{3,4}p|[1-8]k)(?:_|$)/.exec(k)?.[1];
  if (resolution) tags.add(resolution);
  if (/without_audio|no_audio|silent/.test(k)) tags.add('silent'); else if (/with_audio|_audio/.test(k)) tags.add('audio');
  for (const mode of ['text', 'image', 'reference']) if (k.includes(`${mode}_to_video`)) tags.add(mode);
  if (/video_input|video_to_video|edit|extend|upscale/.test(k)) tags.add('other');
  return { cents: /cents/.test(k), per, tags, price: /cents/.test(k) ? price / 100 : price };
}

/** Names of two sizes that mean the same number of lines. */
const SAME: Record<string, string> = { '2160p': '4k', '1440p': '2k' };

export function estimateVideoCost(pricing: VideoPricing, c: VideoCapabilities, v: VideoChoice): number | null {
  const size = (v.resolution ?? c.resolutions[0] ?? '').toLowerCase();
  const facts = new Set([SAME[size] ?? size, v.audio ? 'audio' : 'silent', v.mode]);
  const fits = Object.entries(pricing).flatMap(([k, x]) => parseSku(k, x) ?? []).filter((s) => [...s.tags].every((t) => facts.has(SAME[t] ?? t)));
  /** A price made for exactly this case replaces the general one. Where two still apply, the higher counts. */
  const best = (per: Sku['per']) => {
    const all = fits.filter((s) => s.per === per);
    const specific = all.filter((s) => !all.some((o) => o !== s && o.tags.size > s.tags.size && [...s.tags].every((t) => o.tags.has(t))));
    return specific.length ? Math.max(...specific.map((s) => s.price)) : null;
  };
  const second = best('second'), token = best('token'), flat = best('generation');
  const main = second !== null ? second * v.duration : token !== null ? token * videoTokens(c, v) : flat;
  if (main === null) return null;
  return Math.max(main + (best('image') ?? 0) * v.images, best('minimum') ?? 0);
}

/** width x height x frames / 1024, at 24 frames a second. */
function videoTokens(c: VideoCapabilities, v: VideoChoice): number {
  const lines = { '1k': 1080, '2k': 1440, '4k': 2160 }[(v.resolution ?? '').toLowerCase()] ?? (parseInt(v.resolution ?? '', 10) || 720);
  const [w, h] = (v.aspectRatio ?? '16:9').split(':').map(Number) as [number, number];
  const areas = c.sizes.map((s) => s.split('x').map(Number) as [number, number]).filter(([a, b]) => Math.min(a, b) === lines && Math.abs(a / b - w / h) < 0.05).map(([a, b]) => a * b);
  const area = areas.length ? Math.max(...areas) : lines * lines * Math.max(w / h, h / w);
  return (area * 24 * v.duration) / 1024;
}

/** Brings the list of image and video models in line with the provider. Never changes which existing ones are switched on. */
export async function syncMediaModels(prisma: PrismaClient, provider: AiProvider) {
  const { id: providerId } = await prisma.modelProvider.findUniqueOrThrow({ where: { kind: 'OPENROUTER' } });
  const catalog = await provider.listMediaModels();
  const known = await prisma.mediaModel.findMany({ where: { providerId } });
  for (const kind of ['IMAGE', 'VIDEO'] as const) {
    const models = catalog.filter((m) => m.kind === kind);
    if (!models.length) continue; // an empty answer is an outage, not the end of all models
    const first = !known.some((k) => k.kind === kind);
    const starters = first ? pickStarters(kind, models.map((m) => m.externalId)) : [];
    await prisma.$transaction(async (tx) => {
      for (const m of models) {
        const data = { name: m.name, capabilities: m.capabilities as unknown as Prisma.InputJsonValue, pricing: m.pricing as unknown as Prisma.InputJsonValue, removedAt: null };
        await tx.mediaModel.upsert({
          where: { providerId_externalId_kind: { providerId, externalId: m.externalId, kind } }, update: data,
          create: { ...data, providerId, externalId: m.externalId, kind, isEnabled: starters.includes(m.externalId), isDefault: starters[0] === m.externalId },
        });
      }
      await tx.mediaModel.updateMany({ where: { providerId, kind, removedAt: null, externalId: { notIn: models.map((m) => m.externalId) } }, data: { removedAt: new Date(), isDefault: false } });
    }, { timeout: 60_000 });
  }
  const rows = await prisma.mediaModel.findMany({ where: { providerId, removedAt: null } });
  const price = (m: (typeof rows)[number]) => {
    if (m.kind === 'IMAGE') return estimateImageCost(m.pricing as unknown as ImagePricing, m.capabilities as unknown as ImageCapabilities, { count: 1, references: 0 });
    const c = m.capabilities as unknown as VideoCapabilities;
    return estimateVideoCost(m.pricing as unknown as VideoPricing, c, { duration: c.durations[0]!, resolution: c.resolutions.includes('720p') ? '720p' : c.resolutions[0], audio: false, mode: 'text', images: 0 });
  };
  return { total: catalog.length, withoutPrice: rows.filter((m) => price(m) === null).map((m) => m.externalId), on: rows.filter((m) => m.isEnabled).map((m) => `${m.externalId} $${price(m)?.toFixed(3) ?? '?'}`) };
}

/** First sync only. Google and OpenAI, whose services filter harmful pictures themselves. The cheapest family is the default. */
function pickStarters(kind: 'IMAGE' | 'VIDEO', ids: string[]): string[] {
  const order = kind === 'IMAGE' ? [/^google\/.*flash-lite.*image/, /^google\/.*flash.*image/, /^openai\/gpt-image-\d/, /^google\/.*pro.*image/, /^(google|openai)\//] : [/^google\/veo.*lite/, /^google\/veo.*fast/, /^google\/veo/, /^(google|openai)\//];
  return [...new Set(order.flatMap((o) => ids.filter((id) => o.test(id) && !id.includes(':')).sort().reverse().slice(0, 1)))].slice(0, 4);
}
