import sharp from 'sharp';

/** Refuses pictures that would unpack to an unreasonable size. */
const open = (bytes: Uint8Array) => sharp(bytes, { limitInputPixels: 60_000_000, failOn: 'error' });

export interface Picture { data: Buffer; mimeType: string; extension: string; width: number; height: number; thumbnail: Buffer }

const thumbnailOf = (bytes: Uint8Array) => open(bytes).rotate().resize(640, 640, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();

/** A picture from outside: turned upright, limited in size, and stripped of hidden data such as the place it was taken. */
export async function cleanUpload(bytes: Uint8Array): Promise<Picture> {
  const { hasAlpha } = await open(bytes).metadata();
  const base = open(bytes).rotate().resize(4096, 4096, { fit: 'inside', withoutEnlargement: true });
  const { data, info } = await (hasAlpha ? base.png() : base.jpeg({ quality: 92 })).toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, ...(hasAlpha ? { mimeType: 'image/png', extension: 'png' } : { mimeType: 'image/jpeg', extension: 'jpg' }), thumbnail: await thumbnailOf(data) };
}

const KEEP: Record<string, [string, string]> = { png: ['image/png', 'png'], jpeg: ['image/jpeg', 'jpg'], webp: ['image/webp', 'webp'] };

/** A picture from a provider: kept as it is if it really is a PNG, JPEG or WebP. Anything else, such as SVG, is refused. */
export async function checkGenerated(bytes: Uint8Array): Promise<Picture> {
  const { format, width, height } = await open(bytes).metadata();
  const type = KEEP[format ?? ''];
  if (!type || !width || !height) throw new Error(`unexpected picture format: ${format}`);
  return { data: Buffer.from(bytes), mimeType: type[0], extension: type[1], width, height, thumbnail: await thumbnailOf(bytes) };
}

/** Small enough to send inside a request. */
export async function forProvider(bytes: Uint8Array): Promise<{ data: Uint8Array; mimeType: string }> {
  const { hasAlpha } = await open(bytes).metadata();
  const base = open(bytes).rotate().resize(2048, 2048, { fit: 'inside', withoutEnlargement: true });
  return hasAlpha ? { data: await base.png().toBuffer(), mimeType: 'image/png' } : { data: await base.jpeg({ quality: 90 }).toBuffer(), mimeType: 'image/jpeg' };
}

/** Real MP4 and WebM files only. */
export function videoType(bytes: Uint8Array): { mimeType: string; extension: string } | null {
  if (Buffer.from(bytes.subarray(4, 8)).toString('latin1') === 'ftyp') return { mimeType: 'video/mp4', extension: 'mp4' };
  if (Buffer.from(bytes.subarray(0, 4)).toString('hex') === '1a45dfa3') return { mimeType: 'video/webm', extension: 'webm' };
  return null;
}
