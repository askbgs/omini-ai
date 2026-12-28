/** Runs in its own thread: a hostile file can hang or exhaust this thread, not the API. */
import { parentPort, workerData } from 'node:worker_threads';

const { kind, bytes } = workerData as { kind: 'pdf' | 'docx' | 'xlsx'; bytes: Uint8Array };

async function extract(): Promise<string> {
  if (kind === 'pdf') {
    const { extractText } = await import('unpdf');
    const { text } = await extractText(bytes, { mergePages: false });
    return text.map((page, i) => `[Page ${i + 1}]\n${page}`).filter((p) => p.split('\n').slice(1).join('').trim()).join('\n\n');
  }
  if (kind === 'docx') {
    const { default: mammoth } = await import('mammoth');
    return (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
  }
  const { default: readExcel } = await import('read-excel-file/node');
  const cell = (v: unknown) => {
    const text = v == null ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const sheets = await readExcel(Buffer.from(bytes));
  return sheets.map((s) => `[Sheet ${s.sheet}]\n${s.data.map((row) => row.map(cell).join(',')).join('\n')}`).join('\n\n');
}

parentPort!.postMessage(await extract());
