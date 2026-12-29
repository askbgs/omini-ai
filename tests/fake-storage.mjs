/** A small private S3 store for tests. Checks AWS signatures by itself, so a wrong or expired link is refused as in real life. */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const S3 = { bucket: 'test-media', keyId: 'test-key', secret: 'test-secret' };
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();

function verify(req, url, payloadHash) {
  const q = url.searchParams;
  const inUrl = q.has('X-Amz-Signature');
  const auth = /Credential=([^,]+), *SignedHeaders=([^,]+), *Signature=(\w+)/.exec(req.headers.authorization ?? '');
  if (!inUrl && !auth) return 'AccessDenied';
  const [credential, signed, signature] = inUrl ? [q.get('X-Amz-Credential'), q.get('X-Amz-SignedHeaders'), q.get('X-Amz-Signature')] : auth.slice(1);
  const date = inUrl ? q.get('X-Amz-Date') : req.headers['x-amz-date'];
  const [keyId, ...scope] = credential.split('/');
  if (keyId !== S3.keyId) return 'InvalidAccessKeyId';
  const time = Date.parse(date.replace(/(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z/, '$1-$2-$3T$4:$5:$6Z'));
  if (inUrl ? Date.now() > time + Number(q.get('X-Amz-Expires')) * 1000 : Math.abs(Date.now() - time) > 900_000) return 'ExpiredToken';
  const query = [...q].filter(([k]) => k !== 'X-Amz-Signature').map(([k, v]) => `${enc(k)}=${enc(v)}`).sort().join('&');
  const path = url.pathname.split('/').map((p) => enc(decodeURIComponent(p))).join('/');
  const canonical = [req.method, path, query, ...signed.split(';').map((h) => `${h}:${String(req.headers[h] ?? '').trim()}`), '', signed, inUrl ? 'UNSIGNED-PAYLOAD' : (req.headers['x-amz-content-sha256'] ?? payloadHash)].join('\n');
  const text = ['AWS4-HMAC-SHA256', date, scope.join('/'), createHash('sha256').update(canonical).digest('hex')].join('\n');
  const key = scope.reduce((k, part) => hmac(k, part), `AWS4${S3.secret}`);
  const expected = hmac(key, text).toString('hex');
  return expected.length === signature.length && timingSafeEqual(Buffer.from(expected), Buffer.from(signature)) ? null : 'SignatureDoesNotMatch';
}

const uploads = new Map();

/** Answers /s3/<bucket>/<key>. `files` maps keys to { body, type }. */
export async function handleStorage(req, res, url, files) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks);
  const problem = verify(req, url, createHash('sha256').update(body).digest('hex'));
  const refuse = (status, code) => res.writeHead(status, { 'content-type': 'application/xml' }).end(`<Error><Code>${code}</Code></Error>`);
  if (problem) return refuse(403, problem);
  const key = decodeURIComponent(url.pathname.slice(`/s3/${S3.bucket}/`.length));
  // Uploads in parts: begin, parts, then all together or not at all.
  const upload = url.searchParams.get('uploadId');
  if (req.method === 'POST' && url.searchParams.has('uploads')) { const id = `up-${uploads.size + 1}`; uploads.set(id, []); return res.writeHead(200).end(`<InitiateMultipartUploadResult><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`); }
  if (upload && !uploads.has(upload)) return refuse(404, 'NoSuchUpload');
  if (upload && req.method === 'PUT') { uploads.get(upload)[Number(url.searchParams.get('partNumber')) - 1] = body; return res.writeHead(200, { etag: `"${createHash('md5').update(body).digest('hex')}"` }).end(); }
  if (upload && req.method === 'DELETE') { uploads.delete(upload); return res.writeHead(204).end(); }
  if (upload && req.method === 'POST') {
    const parts = uploads.get(upload), named = [...body.toString().matchAll(/<ETag>"?(\w+)"?<\/ETag>/g)].map((m) => m[1]);
    if (named.length !== parts.length || parts.some((x, i) => createHash('md5').update(x).digest('hex') !== named[i])) return refuse(400, 'InvalidPart');
    files.set(key, { body: Buffer.concat(parts), type: 'application/octet-stream' }); uploads.delete(upload);
    return res.writeHead(200).end('<CompleteMultipartUploadResult/>');
  }
  if (req.method === 'PUT') { files.set(key, { body, type: req.headers['content-type'] }); return res.writeHead(200).end(); }
  if (req.method === 'DELETE') { files.delete(key); return res.writeHead(204).end(); }
  const file = files.get(key);
  if (!file) return refuse(404, 'NoSuchKey');
  const headers = { 'content-type': url.searchParams.get('response-content-type') ?? file.type, 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=3600' };
  const disposition = url.searchParams.get('response-content-disposition');
  if (disposition) headers['content-disposition'] = disposition;
  const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
  if (range) {
    const from = Number(range[1]), to = range[2] ? Math.min(Number(range[2]), file.body.length - 1) : file.body.length - 1;
    return res.writeHead(206, { ...headers, 'content-range': `bytes ${from}-${to}/${file.body.length}`, 'content-length': to - from + 1 }).end(file.body.subarray(from, to + 1));
  }
  return res.writeHead(200, { ...headers, 'content-length': file.body.length }).end(file.body);
}
