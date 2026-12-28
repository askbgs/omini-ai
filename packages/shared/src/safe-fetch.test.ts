import { createServer, type Server } from 'node:http';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isPublicAddress, safeFetch } from './safe-fetch.js';
import { readWebPage } from './web-page.js';

let server: Server, host: string;
beforeAll(async () => {
  server = createServer((req, res) => {
    if (req.url === '/to-private') return void res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' }).end();
    if (req.url === '/bomb') return void res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' }).end(gzipSync(Buffer.alloc(5_000_000, 97)));
    if (req.url === '/pdf') return void res.writeHead(200, { 'content-type': 'application/pdf' }).end('%PDF');
    if (req.url === '/moved') return void res.writeHead(307, { location: '/' }).end();
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<html><head><title>திருகோணமலை &amp; கடல்</title><script>steal()</script></head><body><nav>Menu</nav><h1>Beach</h1><p>Open <a href="/x">daily</a>.</p><style>.a{}</style></body></html>');
  }).listen(0);
  await new Promise((r) => server.once('listening', r));
  host = `localhost:${(server.address() as { port: number }).port}`;
});
afterAll(() => server.close());

describe('safeFetch', () => {
  it('knows public addresses from private ones', () => {
    for (const a of ['8.8.8.8', '104.18.2.1', '2606:4700::1111']) expect(isPublicAddress(a), a).toBe(true);
    for (const a of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '255.255.255.255', '::1', '::', 'fe80::1', 'fd12:2528::1', '::ffff:127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', 'nonsense']) expect(isPublicAddress(a), a).toBe(false);
  });
  it.each(['http://127.0.0.1/', 'http://2130706433/', 'http://0x7f.1/', 'http://[::1]/', 'http://[::ffff:7f00:1]/', 'http://localhost/', 'http://169.254.169.254/latest', 'https://example.com:5432/', 'file:///etc/passwd', 'ftp://example.com/', 'http://user:pass@example.com/', 'not an address'])('refuses %s', async (url) => {
    await expect(safeFetch(url)).rejects.toMatchObject({ problem: 'blocked' });
  });
  it('checks redirects, sizes after unpacking, and never repeats a write elsewhere', async () => {
    const o = { privateHosts: [host] };
    await expect(safeFetch(`http://${host}/to-private`, o)).rejects.toMatchObject({ problem: 'blocked' });
    await expect(safeFetch(`http://${host}/bomb`, o)).rejects.toMatchObject({ problem: 'too_large' });
    await expect(safeFetch(`http://${host}/moved`, { ...o, method: 'POST', body: '{}' })).rejects.toMatchObject({ problem: 'blocked' });
    await expect(safeFetch(`http://${host}/`, { ...o, allow: () => false })).rejects.toMatchObject({ problem: 'blocked' });
  });
  it('reads a page as text, without scripts, styles or menus', async () => {
    const page = await readWebPage(`http://${host}/`, { privateHosts: [host] });
    expect(page.title).toBe('திருகோணமலை & கடல்');
    expect(page.text).toBe('Beach\n\nOpen daily.');
    await expect(readWebPage(`http://${host}/pdf`, { privateHosts: [host] })).rejects.toMatchObject({ problem: 'unsupported' });
  });
});
