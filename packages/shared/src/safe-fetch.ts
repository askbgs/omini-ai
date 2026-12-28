import { lookup as dnsLookup, promises as dnsPromises } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';

export type FetchProblem = 'blocked' | 'unreachable' | 'too_large' | 'unsupported';
export class SafeFetchError extends Error {
  override readonly name = 'SafeFetchError';
  constructor(readonly problem: FetchProblem, message: string) { super(message); }
}

/** Everything that is not the public internet, including Railway's private network and cloud metadata addresses. */
const forbidden = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) forbidden.addSubnet(net, bits, 'ipv4');
// Public IPv6 is 2000::/3. The exceptions inside it can carry a private IPv4 address.
const publicV6 = new BlockList();
publicV6.addSubnet('2000::', 3, 'ipv6');
const forbiddenV6 = new BlockList();
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) forbiddenV6.addSubnet(net, bits, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !forbidden.check(address, 'ipv4');
  return family === 6 && publicV6.check(address, 'ipv6') && !forbiddenV6.check(address, 'ipv6');
}

/** The public address behind a name, for connections that are not web requests. Connect to this address, not to the name. */
export async function publicAddress(host: string): Promise<string> {
  const found = isIP(host) ? [host] : (await dnsPromises.lookup(host, { all: true }).catch(() => { throw new SafeFetchError('unreachable', 'name not found'); })).map((a) => a.address);
  const usable = found.find(isPublicAddress);
  if (!usable) throw new SafeFetchError('blocked', 'private address');
  return usable;
}

export interface SafeFetchOptions {
  method?: string; headers?: Record<string, string>; body?: string;
  maxBytes?: number; timeoutMs?: number; signal?: AbortSignal;
  /** Decides about each address, redirects included. */
  allow?: (url: URL) => boolean;
  /** Tests only: hosts that may be private. Refused in production by loadEnv. */
  privateHosts?: string[];
}
export interface SafeResponse { url: string; status: number; contentType: string; body: Buffer }

/**
 * Fetches an address chosen by a user or a model. The connection itself is checked, not just the name,
 * so a DNS answer that changes between check and use cannot reach a private address.
 */
export async function safeFetch(address: string, options: SafeFetchOptions = {}): Promise<SafeResponse> {
  const signal = AbortSignal.any([AbortSignal.timeout(options.timeoutMs ?? 15_000), ...(options.signal ? [options.signal] : [])]);
  let url = parse(address);
  let method = options.method ?? 'GET';
  for (let hop = 0; hop <= 4; hop++) {
    if (options.allow && !options.allow(url)) throw new SafeFetchError('blocked', `not allowed: ${url.host}`);
    const response = await send(url, { ...options, method, ...(method === 'GET' && { body: undefined }) }, signal);
    const { statusCode = 0, headers } = response;
    if (statusCode < 300 || statusCode >= 400 || !headers.location) {
      return { url: url.href, status: statusCode, contentType: headers['content-type'] ?? '', body: await read(response, options.maxBytes ?? 2_000_000, signal) };
    }
    response.destroy();
    // Never repeat a write somewhere else because a server said so.
    if (method !== 'GET' && method !== 'HEAD') { if (statusCode === 307 || statusCode === 308) throw new SafeFetchError('blocked', 'redirect of a write'); method = 'GET'; }
    url = parse(headers.location, url);
  }
  throw new SafeFetchError('unreachable', 'too many redirects');
}

function parse(address: string, base?: URL): URL {
  let url: URL;
  try { url = new URL(address, base); } catch { throw new SafeFetchError('blocked', 'not a web address'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new SafeFetchError('blocked', 'not a plain web address');
  return url;
}

function send(url: URL, o: SafeFetchOptions, signal: AbortSignal): Promise<IncomingMessage> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const trusted = o.privateHosts?.includes(url.host) ?? false;
  if (!trusted) {
    if (url.port && !['80', '443'].includes(url.port)) throw new SafeFetchError('blocked', 'port not allowed');
    // Node does not look up a literal address, so it is checked here.
    if (isIP(host) && !isPublicAddress(host)) throw new SafeFetchError('blocked', 'private address');
  }
  const lookup: LookupFunction = (name, opts, callback) => dnsLookup(name, { ...opts, all: true }, (error, found) => {
    if (error) return callback(error, '', 0);
    const list = found as unknown as { address: string; family: number }[];
    const usable = trusted ? list : list.filter((a) => isPublicAddress(a.address));
    if (!usable.length) return callback(new SafeFetchError('blocked', 'private address') as NodeJS.ErrnoException, '', 0);
    if (opts.all) return callback(null, usable as never, 0);
    callback(null, usable[0]!.address, usable[0]!.family);
  });
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, {
      method: o.method, lookup, signal, agent: false,
      headers: { 'user-agent': 'OmniAI/1.0', accept: '*/*', 'accept-encoding': 'gzip, deflate, br', ...o.headers, ...(o.body !== undefined && { 'content-length': Buffer.byteLength(o.body) }) },
    }, resolve);
    req.on('error', (e) => reject(e instanceof SafeFetchError ? e : new SafeFetchError('unreachable', e.message)));
    req.end(o.body);
  });
}

async function read(response: IncomingMessage, maxBytes: number, signal: AbortSignal): Promise<Buffer> {
  const encoding = response.headers['content-encoding'];
  const decoder = encoding === 'gzip' ? createGunzip() : encoding === 'br' ? createBrotliDecompress() : encoding === 'deflate' ? createInflate() : null;
  const stream = decoder ? response.on('error', (e) => decoder.destroy(e)).pipe(decoder) : response;
  const parts: Buffer[] = [];
  let size = 0;
  try {
    // Counts bytes after unpacking, so a small archive cannot grow without limit.
    for await (const part of stream) {
      size += (part as Buffer).length;
      if (size > maxBytes) throw new SafeFetchError('too_large', 'response too large');
      parts.push(part as Buffer);
    }
  } catch (error) {
    throw error instanceof SafeFetchError ? error : new SafeFetchError('unreachable', signal.aborted ? 'timed out' : (error as Error).message);
  } finally {
    response.destroy();
  }
  return Buffer.concat(parts);
}
