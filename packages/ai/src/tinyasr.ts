import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { AiError } from './types.js';

/** Speech to text on our own server: no recording leaves it, and nobody pays for it. https://huggingface.co/TelegramMessenger/TinyASR */
export const TINYASR = 'telegram/tinyasr';
export const TINYASR_NAME = 'TinyASR';
export type SpeechLanguage = 'en' | 'ta' | 'si';
/**
 * `sound`: one channel, 16,000 samples a second, -1 to 1, or an Ogg file with Opus, which is unpacked in the thread. Without a language it finds out
 * itself; `fallback` decides when it is not sure. `patient`: nobody sits in front of it, so it lets others go first and may wait longer.
 */
export interface SpeechJob { sound: Float32Array | { ogg: Uint8Array }; language: SpeechLanguage | null; fallback: SpeechLanguage; patient?: boolean }
export interface Heard { text: string; language: SpeechLanguage | null }

/** Longer voice notes are not turned into text: somebody else may be waiting. */
export const MAX_VOICE_SECONDS = 180;
const WAITING = 8, PATIENT = 50, PATIENCE = 90_000, REST = 10 * 60_000;
type Job = SpeechJob & { id: number; done: (h: Heard) => void; failed: (e: Error) => void };

/** One recording at a time. The thread and its memory (up to 400 MB with all three languages) go away after ten quiet minutes. */
export class TinyAsr {
  private worker: Worker | null = null;
  private jobs: Job[] = [];
  private busy = false;
  private timer: NodeJS.Timeout | undefined;
  private count = 0;
  constructor(private readonly dir: string | undefined, private readonly log: (error: Error) => void = () => undefined) {}

  get installed() { return !!this.dir && existsSync(join(this.dir, 'tinyasr-relaxed.wasm')); }

  hear(job: SpeechJob): Promise<Heard> {
    if (!this.installed) return Promise.reject(new AiError('MODEL_UNAVAILABLE', 'TinyASR is not installed'));
    const inFront = this.jobs.filter((j) => !j.patient).length;
    if (job.patient ? this.jobs.length >= PATIENT : inFront >= WAITING) return Promise.reject(new AiError('AI_BUSY', 'too many recordings at once'));
    return new Promise((done, failed) => {
      // Before the patient ones, but never before the one it is working on.
      let place = this.jobs.length;
      if (!job.patient) while (place > (this.busy ? 1 : 0) && this.jobs[place - 1]!.patient) place--;
      this.jobs.splice(place, 0, { ...job, id: ++this.count, done, failed });
      this.next();
    });
  }
  async close() { clearTimeout(this.timer); const w = this.worker; this.worker = null; await w?.terminate(); }

  private next() {
    const job = this.jobs[0];
    if (this.busy || !job) return;
    clearTimeout(this.timer);
    this.busy = true;
    const worker = (this.worker ??= this.start());
    this.timer = setTimeout(() => this.lost(worker, new Error('TinyASR took too long')), PATIENCE);
    worker.postMessage({ id: job.id, sound: job.sound, language: job.language, fallback: job.fallback });
  }
  private start() {
    const worker = new Worker(new URL('./tinyasr-worker.js', import.meta.url), { workerData: { dir: this.dir } });
    worker.unref();
    worker.on('message', (m: { id: number; text: string; language: SpeechLanguage | null; error?: string }) => {
      if (this.worker !== worker || this.jobs[0]?.id !== m.id) return;
      if (m.error) return this.lost(worker, new Error(m.error)); // whatever state it is in now, a fresh one is better
      this.finish()!.done({ text: m.text, language: m.language });
      this.next();
    });
    worker.on('error', (e) => this.lost(worker, e));
    worker.on('exit', (code) => this.lost(worker, new Error(`TinyASR ended with ${code}`)));
    return worker;
  }
  private finish(): Job | undefined {
    clearTimeout(this.timer);
    this.busy = false;
    this.timer = setTimeout(() => void this.close(), REST);
    this.timer.unref();
    return this.jobs.shift();
  }
  /** Only the recording it was working on fails. The others go to a new thread. */
  private lost(worker: Worker, error: Error) {
    if (this.worker !== worker) return;
    this.worker = null;
    void worker.terminate();
    this.log(error);
    if (this.busy) this.finish()!.failed(new AiError('AI_UNAVAILABLE', error.message));
    this.next();
  }
}

/** Reads what the browser sends: WAV, 16 bit, one channel, 16 kHz. Null for anything else. */
export function readSpeech(wav: Buffer): Float32Array | null {
  if (wav.length < 44 || wav.toString('latin1', 0, 4) !== 'RIFF' || wav.toString('latin1', 8, 12) !== 'WAVE') return null;
  let fits = false;
  for (let at = 12; at + 8 <= wav.length;) {
    const name = wav.toString('latin1', at, at + 4), size = wav.readUInt32LE(at + 4), from = at + 8;
    if (name === 'fmt ' && from + 16 <= wav.length) fits = wav.readUInt16LE(from) === 1 && wav.readUInt16LE(from + 2) === 1 && wav.readUInt32LE(from + 4) === 16_000 && wav.readUInt16LE(from + 14) === 16;
    if (name === 'data') return fits ? Float32Array.from({ length: Math.min(size, wav.length - from) >> 1 }, (_, i) => wav.readInt16LE(from + i * 2) / 32_768) : null;
    at = from + size + (size % 2);
  }
  return null;
}
