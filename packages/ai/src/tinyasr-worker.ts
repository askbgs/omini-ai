/**
 * Runs TinyASR in a thread of its own: recognising is pure computing, and everybody else would wait meanwhile.
 * The engine is WebAssembly, so it sees nothing of the server but the sound it is given and a clock.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
import type { SpeechJob, SpeechLanguage } from './tinyasr.js';

interface Engine {
  memory: { buffer: ArrayBuffer };
  tinyasr_alloc(bytes: number): number; tinyasr_dealloc(at: number, bytes: number): void;
  tinyasr_load(model: number, size: number, vad: number, vadSize: number, error: number, errorSize: number): number;
  tinyasr_file_new(model: number, language: number, beam: number, error: number, errorSize: number): number;
  tinyasr_file_push(file: number, sound: number, samples: number): void; tinyasr_file_finish(file: number): void; tinyasr_file_next(file: number): number; tinyasr_file_free(file: number): void;
  tinylid_load(model: number, size: number): number; tinylid_set_vad(lid: number, vad: number, size: number): number;
  tinylid_detect(lid: number, sound: number, samples: number, candidates: number, language: number, size: number, sure: number): number;
}
interface Wasm { instantiate(bytes: Uint8Array, imports: object): Promise<{ instance: { exports: unknown } }> }

const { dir } = workerData as { dir: string };
const PACKS: Record<SpeechLanguage, string> = { en: 'en-ru-uk.tzf.gz', ta: 'ta-te-kn-ml.tzf.gz', si: 'gu-bn-pa-si-or-as.tzf.gz' };
const RATE = 16_000, PIECE = 5 * RATE, ERROR = 512;
/** Below this the language is a guess, as with a single word. Then the language of the person counts. */
const SURE = 0.3;

const wasm = (globalThis as unknown as { WebAssembly: Wasm }).WebAssembly;
const x = (await wasm.instantiate(readFileSync(join(dir, 'tinyasr-relaxed.wasm')), { env: { now: () => performance.now() / 1000 } })).instance.exports as Engine;
const unpack = (file: string) => gunzipSync(readFileSync(join(dir, file)));
const vad = unpack('silero_vad.onnx.gz');

/** Lends bytes to the engine. Its memory moves when it grows, so nobody keeps a view of it. */
function lend<T>(bytes: Uint8Array, use: (at: number, size: number) => T): T {
  const at = x.tinyasr_alloc(bytes.length);
  try { new Uint8Array(x.memory.buffer).set(bytes, at); return use(at, bytes.length); } finally { x.tinyasr_dealloc(at, bytes.length); }
}
const text = (at: number) => { const all = new Uint8Array(x.memory.buffer); return at ? new TextDecoder().decode(all.slice(at, all.indexOf(0, at))) : ''; };
const zero = (s: string) => new TextEncoder().encode(`${s}\0`);
const bytesOf = (a: Float32Array) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

const models = new Map<SpeechLanguage, number>();
function model(language: SpeechLanguage): number {
  let m = models.get(language);
  if (m) return m;
  m = lend(unpack(PACKS[language]), (at, size) => lend(vad, (v, vSize) => lend(new Uint8Array(ERROR), (error) => {
    const made = x.tinyasr_load(at, size, v, vSize, error, ERROR);
    if (!made) throw new Error(`TinyASR: ${text(error)}`);
    return made;
  })));
  models.set(language, m);
  return m;
}

let lid = 0;
/** Null when nobody speaks. */
function listen(sound: Float32Array, fallback: SpeechLanguage): SpeechLanguage | null {
  if (!lid) { lid = lend(unpack('tinylid.bin.gz'), (at, size) => x.tinylid_load(at, size)); if (!lid || lend(vad, (at, size) => x.tinylid_set_vad(lid, at, size)) !== 0) throw new Error('TinyASR: no language model'); }
  return lend(bytesOf(sound.subarray(0, 60 * RATE)), (at, size) => lend(zero('en,ta,si'), (langs) => lend(new Uint8Array(64), (out) => {
    if (x.tinylid_detect(lid, at, size / 4, langs, out, 32, out + 32) !== 1) return null;
    return new Float32Array(x.memory.buffer, out + 32, 1)[0]! < SURE ? fallback : (text(out) as SpeechLanguage);
  })));
}

function recognise(sound: Float32Array, language: SpeechLanguage): string {
  const m = model(language), words: string[] = [];
  const file = lend(zero(language), (l) => lend(new Uint8Array(ERROR), (error) => { const f = x.tinyasr_file_new(m, l, 0, error, ERROR); if (!f) throw new Error(`TinyASR: ${text(error)}`); return f; }));
  const drain = () => { for (let at; (at = x.tinyasr_file_next(file));) for (const w of JSON.parse(text(at)) as { text: string; join?: boolean }[]) words.push(w.join ? w.text : ` ${w.text}`); };
  try {
    for (let from = 0; from < sound.length; from += PIECE) { const piece = sound.subarray(from, from + PIECE); lend(bytesOf(piece), (at) => x.tinyasr_file_push(file, at, piece.length)); drain(); }
    x.tinyasr_file_finish(file); drain();
  } finally { x.tinyasr_file_free(file); }
  return words.join('').trim();
}

parentPort!.on('message', ({ id, sound, language, fallback }: SpeechJob & { id: number }) => {
  try {
    const spoken = language ?? listen(sound, fallback);
    parentPort!.postMessage({ id, language: spoken, text: spoken ? recognise(sound, spoken) : '' });
  } catch (error) { parentPort!.postMessage({ id, error: (error as Error).message }); }
});
