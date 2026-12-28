import { Worker } from 'node:worker_threads';
import { MAX_FILE_BYTES } from '@omniai/shared';
import { AppError } from '../../common/errors.js';

const CHAT_TEXT = 200_000;
const TIMEOUT_MS = 20_000;

export type ReadFile =
  | { kind: 'IMAGE'; mimeType: string; data: Uint8Array<ArrayBuffer> }
  | { kind: 'DOCUMENT'; mimeType: string; text: string; truncated: boolean };

const IMAGES: [string, (b: Buffer) => boolean][] = [
  ['image/png', (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
  ['image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['image/gif', (b) => /^GIF8[79]a/.test(b.toString('latin1', 0, 6))],
  ['image/webp', (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP'],
];
const TEXT_TYPES: Record<string, string> = { txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json' };

/** Decides by content, not by the name or type the browser claims. */
export async function readFile(name: string, bytes: Buffer, maxText = CHAT_TEXT): Promise<ReadFile> {
  if (bytes.length > MAX_FILE_BYTES) throw new AppError(413, 'FILE_TOO_LARGE');
  const image = IMAGES.find(([, test]) => test(bytes));
  if (image) return { kind: 'IMAGE', mimeType: image[0], data: new Uint8Array(bytes) };

  const extension = name.split('.').pop()?.toLowerCase() ?? '';
  let text: string, mimeType: string;
  if (bytes.toString('latin1', 0, 1024).includes('%PDF-')) {
    [text, mimeType] = [await extract('pdf', bytes), 'application/pdf'];
  } else if (bytes.toString('latin1', 0, 2) === 'PK' && (extension === 'docx' || extension === 'xlsx')) {
    [text, mimeType] = [await extract(extension, bytes), `application/vnd.openxmlformats-officedocument.${extension === 'docx' ? 'wordprocessingml.document' : 'spreadsheetml.sheet'}`];
  } else if (TEXT_TYPES[extension]) {
    mimeType = TEXT_TYPES[extension];
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new AppError(422, 'FILE_UNREADABLE'); }
  } else {
    throw new AppError(415, 'FILE_UNSUPPORTED');
  }
  text = text.replaceAll('\0', '').trim();
  // Typical for a scanned PDF: pages of pictures with no text in them.
  if (!text) throw new AppError(422, 'FILE_UNREADABLE');
  return { kind: 'DOCUMENT', mimeType, text: text.slice(0, maxText), truncated: text.length > maxText };
}

function extract(kind: 'pdf' | 'docx' | 'xlsx', bytes: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./extract-worker.js', import.meta.url), {
      workerData: { kind, bytes: new Uint8Array(bytes) }, resourceLimits: { maxOldGenerationSizeMb: 256 }, stdout: true, stderr: true,
    });
    const fail = () => { reject(new AppError(422, 'FILE_UNREADABLE')); void worker.terminate(); };
    const timer = setTimeout(fail, TIMEOUT_MS);
    worker.once('message', (text: string) => { resolve(text); void worker.terminate(); });
    worker.once('error', fail);
    worker.once('exit', () => { clearTimeout(timer); fail(); }); // no effect once resolved
  });
}
