import { convert } from 'html-to-text';
import { safeFetch, SafeFetchError, type SafeFetchOptions } from './safe-fetch.js';

export interface WebPage { url: string; title: string; text: string }

/** The words of an HTML email. */
export const htmlToText = (html: string): string => convert(html, {
  wordwrap: false, limits: { maxDepth: 200, maxInputLength: 1_000_000 },
  selectors: [{ selector: 'a', options: { ignoreHref: true } }, { selector: 'img', format: 'skip' }, { selector: 'style', format: 'skip' }, { selector: 'script', format: 'skip' }],
}).replaceAll('\0', '').replace(/\n{3,}/g, '\n\n').trim();

/** Reads one public page as plain text. */
export async function readWebPage(address: string, options: SafeFetchOptions = {}): Promise<WebPage> {
  const page = await safeFetch(address, { ...options, headers: { accept: 'text/html,text/plain,application/json;q=0.8', 'accept-language': 'en,ta;q=0.9,si;q=0.9' } });
  if (page.status >= 400) throw new SafeFetchError('unreachable', `the page answered ${page.status}`);
  const type = page.contentType.toLowerCase();
  if (!/text\/|html|json|xml/.test(type)) throw new SafeFetchError('unsupported', `not a text page: ${type.split(';')[0]}`);
  const charset = /charset=["']?([\w-]+)/.exec(type)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(page.body.toString('latin1', 0, 2048))?.[1] ?? 'utf-8';
  let raw: string;
  try { raw = new TextDecoder(charset).decode(page.body); } catch { raw = page.body.toString('utf8'); }
  if (!/html|xml/.test(type)) return { url: page.url, title: new URL(page.url).hostname, text: raw.replaceAll('\0', '').trim() };

  const plain = (html: string, selectors: string[]) => convert(html, {
    wordwrap: false, baseElements: { selectors, returnDomByDefault: true }, limits: { maxDepth: 200, maxInputLength: 2_000_000 },
    selectors: [
      { selector: 'a', options: { ignoreHref: true } }, { selector: 'img', format: 'skip' },
      ...['script', 'style', 'noscript', 'template', 'svg', 'nav', 'footer', 'form', 'iframe', 'title'].map((selector) => ({ selector, format: 'skip' })),
      ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((selector) => ({ selector, options: { uppercase: false } })),
      { selector: 'table', format: 'dataTable', options: { uppercaseHeaderCells: false } },
    ],
  }).replaceAll('\0', '').replace(/\n{3,}/g, '\n\n').trim();
  // The main part when the page marks it, everything otherwise.
  const main = plain(raw, ['main', 'article']);
  const text = main.length > 400 ? main : plain(raw, ['body']);
  if (!text) throw new SafeFetchError('unsupported', 'the page has no text');
  const title = plain(/<title[^>]*>([\s\S]{0,500}?)<\/title>/i.exec(raw)?.[1] ?? '', ['body']).replace(/\s+/g, ' ');
  return { url: page.url, title: title || new URL(page.url).hostname, text };
}
