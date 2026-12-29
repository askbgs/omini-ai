import { AwsClient } from 'aws4fetch';
import type { Env } from './server.js';

/** Private object storage that speaks S3: Railway buckets, Cloudflare R2, MinIO. */
export class Storage {
  private readonly aws: AwsClient;
  private readonly base: string;

  constructor(private readonly o: { endpoint: string; bucket: string; accessKeyId: string; secretAccessKey: string; region: string; pathStyle: boolean }) {
    this.aws = new AwsClient({ accessKeyId: o.accessKeyId, secretAccessKey: o.secretAccessKey, region: o.region, service: 's3', retries: 3 });
    const url = new URL(o.endpoint);
    this.base = o.pathStyle ? `${url.origin}${url.pathname.replace(/\/$/, '')}/${o.bucket}` : `${url.protocol}//${o.bucket}.${url.host}`;
  }

  static from(env: Env): Storage | null {
    if (!env.S3_ENDPOINT || !env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) return null;
    return new Storage({ endpoint: env.S3_ENDPOINT, bucket: env.S3_BUCKET, accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY, region: env.S3_REGION, pathStyle: env.S3_PATH_STYLE });
  }

  private url = (key: string) => `${this.base}/${key.split('/').map(encodeURIComponent).join('/')}`;

  async put(key: string, body: Uint8Array, contentType: string): Promise<void> {
    const res = await this.aws.fetch(this.url(key), { method: 'PUT', body: body as Uint8Array<ArrayBuffer>, headers: { 'content-type': contentType, 'content-length': String(body.length) }, signal: AbortSignal.timeout(180_000) });
    if (!res.ok) throw new Error(`storage refused the file: ${res.status}`);
    await res.body?.cancel();
  }

  async get(key: string): Promise<Buffer> {
    const res = await this.aws.fetch(this.url(key), { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`storage could not read the file: ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }

  /** For files of any size: sent in parts, so only one part is ever in memory. Nothing is kept unless all of it arrived. */
  async putStream(key: string, body: AsyncIterable<Uint8Array>, contentType: string, partBytes = 16 * 1024 * 1024): Promise<number> {
    const url = this.url(key), ask = async (query: string, init: RequestInit) => {
      const res = await this.aws.fetch(`${url}?${query}`, { ...init, signal: AbortSignal.timeout(180_000) });
      if (!res.ok) throw new Error(`storage refused a part: ${res.status}`);
      return res;
    };
    const id = /<UploadId>([^<]+)</.exec(await (await ask('uploads=', { method: 'POST', headers: { 'content-type': contentType } })).text())?.[1];
    if (!id) throw new Error('storage did not begin the upload');
    const upload = `uploadId=${encodeURIComponent(id)}`, tags: string[] = [];
    let waiting: Uint8Array[] = [], size = 0, total = 0;
    const send = async () => {
      const part = Buffer.concat(waiting), res = await ask(`partNumber=${tags.length + 1}&${upload}`, { method: 'PUT', body: part, headers: { 'content-length': String(part.length) } });
      await res.body?.cancel();
      tags.push(res.headers.get('etag') ?? '');
      waiting = []; size = 0;
    };
    try {
      for await (const chunk of body) { waiting.push(chunk); size += chunk.length; total += chunk.length; if (size >= partBytes) await send(); }
      if (size || !tags.length) await send();
      const done = await (await ask(upload, { method: 'POST', body: `<CompleteMultipartUpload>${tags.map((t, i) => `<Part><PartNumber>${i + 1}</PartNumber><ETag>${t}</ETag></Part>`).join('')}</CompleteMultipartUpload>` })).text();
      if (done.includes('<Error>')) throw new Error('storage could not finish the upload'); // S3 may answer 200 and still fail
      return total;
    } catch (error) {
      await ask(upload, { method: 'DELETE' }).then((r) => r.body?.cancel()).catch(() => undefined);
      throw error;
    }
  }
  async getStream(key: string): Promise<AsyncIterable<Uint8Array>> {
    const res = await this.aws.fetch(this.url(key));
    if (!res.ok || !res.body) throw new Error(`storage could not read the file: ${res.status}`);
    return res.body as unknown as AsyncIterable<Uint8Array>;
  }

  /** Writes, reads through a signed link without any login, and removes a tiny file. Proves that keys, address style and links are right. */
  async check(): Promise<{ origin: string; link: boolean; open: boolean }> {
    const key = `check/${crypto.randomUUID()}.txt`;
    await this.put(key, Buffer.from('ok'), 'text/plain');
    try {
      const signed = await fetch(await this.link(key, 'text/plain'), { signal: AbortSignal.timeout(20_000) });
      const bare = await fetch(this.url(key), { signal: AbortSignal.timeout(20_000) });
      await bare.body?.cancel();
      return { origin: new URL(this.url(key)).origin, link: signed.ok && (await signed.text()) === 'ok', open: bare.ok };
    } finally {
      await this.remove(key);
    }
  }

  /** A file that is already gone counts as removed. */
  async remove(key: string): Promise<void> {
    const res = await this.aws.fetch(this.url(key), { method: 'DELETE', signal: AbortSignal.timeout(30_000) });
    await res.body?.cancel();
    if (!res.ok && res.status !== 404) throw new Error(`storage could not remove the file: ${res.status}`);
  }

  /**
   * A link that works for one to two hours without any other login. The signing time is rounded to the
   * hour, so the address stays the same for a while and the browser can keep the picture.
   */
  async link(key: string, type: string, downloadName?: string): Promise<string> {
    const url = new URL(this.url(key));
    url.searchParams.set('X-Amz-Expires', '7200');
    url.searchParams.set('response-content-type', type);
    if (downloadName) url.searchParams.set('response-content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`);
    const hour = new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000);
    return (await this.aws.sign(url.href, { aws: { signQuery: true, datetime: hour.toISOString().replace(/[:-]|\.\d{3}/g, '') } })).url;
  }
}
