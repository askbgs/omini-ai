import { createHash } from 'node:crypto';
import type { PrismaClient } from './generated/client.js';

export interface ErrorReport { name: string; message: string; stack?: string | null; place?: string | null; requestId?: string | null }
type Found = ErrorReport & { fingerprint: string; count: number };

/** Takes out what could belong to a person or open a door. Error texts often repeat what somebody typed. */
export function clean(text: string): string {
  return text
    .replace(/(file:\/\/)?[^\s(]*node_modules\/(\.pnpm\/[^/\s]+\/node_modules\/)?/g, 'node_modules/')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/(https?:\/\/[^\s?#"')]+)[?#][^\s"')]*/g, '$1')
    .replace(/(\w+:\/\/)[^\s/@]+@/g, '$1')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '[id]')
    .replace(/[\w-]{24,}/g, (w) => (/\d/.test(w) && /[a-z]/i.test(w) ? '[token]' : w))
    .replace(/\+?\d[\d ]{6,}\d/g, '[number]')
    .replace(/"[^"\n]{16,}"/g, '"[text]"');
}
/** Prisma prints the whole input before it says what is wrong. Only the last line says something. */
const essence = (name: string, message: string) => (name.startsWith('Prisma') ? (message.trim().split('\n').at(-1) ?? '') : message);
const frames = (stack: string) => stack.split('\n').filter((l) => /^\s*at |@/.test(l));

/** For log lines: the same cleaning. */
export const safeError = (e: unknown) => (e instanceof Error ? { type: e.name, message: clean(essence(e.name, e.message)), stack: frames(clean(e.stack ?? '')).join('\n') } : typeof e === 'string' ? clean(e) : e);

/**
 * Collects errors and writes them every few seconds, so a flood of them makes a number go up instead of the database go down.
 * While the database is away they wait here.
 */
export class ErrorLog {
  private readonly waiting = new Map<string, Found>();
  private prisma?: PrismaClient;
  private timer?: NodeJS.Timeout;
  constructor(private readonly service: string) {}

  start(prisma: PrismaClient) {
    this.prisma = prisma;
    this.timer = setInterval(() => void this.flush(), 5000);
    this.timer.unref();
  }
  async stop() { clearInterval(this.timer); await this.flush(); }

  /** For pino: whatever is logged as an error is kept, wherever in the code that happens. */
  readonly hooks = {
    logMethod: (() => { const log = this; return function (this: unknown, args: unknown[], method: (...a: never[]) => void, level: number) { // eslint-disable-line @typescript-eslint/no-this-alias
      if (level >= 50) try { log.fromLog(args); } catch { /* a log line must never do harm */ }
      method.apply(this as never, args as never);
    }; })(),
  };
  private fromLog([fields, text]: unknown[]) {
    const f = (typeof fields === 'object' && fields ? fields : {}) as Record<string, unknown>, said = String((typeof fields === 'string' ? fields : text) ?? ''), err = f.err ?? f.error;
    const place = [f.place, f.queue, f.job, f.path].filter((x) => typeof x === 'string').join(' ') || null;
    this.record({
      name: err instanceof Error ? err.name : 'Error', message: err instanceof Error ? (err.message || said) : err ? `${said}: ${String(err)}` : said,
      stack: err instanceof Error ? err.stack : null, place, requestId: typeof f.requestId === 'string' ? f.requestId : null,
    });
  }

  record(e: ErrorReport, service = this.service) {
    const message = clean(essence(e.name, e.message)).slice(0, 500) || e.name, stack = e.stack ? frames(clean(e.stack)).slice(0, 25).join('\n').slice(0, 4000) : null;
    const origin = (stack ?? '').split('\n').find((l) => !l.includes('node_modules') && !l.includes('node:'))?.replace(/[:?]\d[\d:]*/g, '') ?? '';
    const fingerprint = createHash('sha256').update([service, e.name, message.replace(/\d+/g, '0'), origin].join('|')).digest('hex').slice(0, 32);
    const seen = this.waiting.get(fingerprint);
    if (seen) { seen.count++; seen.requestId = e.requestId ?? seen.requestId; return; }
    if (this.waiting.size < 200) this.waiting.set(fingerprint, { fingerprint: `${service}:${fingerprint}`, name: e.name.slice(0, 80), message, stack, place: e.place ? clean(e.place).slice(0, 200) : null, requestId: e.requestId?.slice(0, 64) ?? null, count: 1 });
  }

  async flush() {
    if (!this.prisma || !this.waiting.size) return;
    const batch = [...this.waiting];
    this.waiting.clear();
    for (const [key, e] of batch) {
      const service = e.fingerprint.split(':')[0]!;
      try {
        // Anyone can send errors from a browser, so their kinds are limited. An error that comes back after it was solved is open again.
        await this.prisma.$executeRaw`
          INSERT INTO error_groups (fingerprint, service, name, message, stack, place, request_id, count)
          SELECT ${e.fingerprint}, ${service}, ${e.name}, ${e.message}, ${e.stack}, ${e.place}, ${e.requestId}, ${e.count}::int
          WHERE ${service} <> 'browser' OR EXISTS (SELECT 1 FROM error_groups WHERE fingerprint = ${e.fingerprint}) OR (SELECT count(*) FROM error_groups WHERE service = 'browser') < 300
          ON CONFLICT (fingerprint) DO UPDATE SET count = error_groups.count + excluded.count, last_seen = now(), request_id = coalesce(excluded.request_id, error_groups.request_id), stack = coalesce(excluded.stack, error_groups.stack), place = coalesce(excluded.place, error_groups.place),
            notified_at = CASE WHEN error_groups.resolved_at IS NULL THEN error_groups.notified_at END, resolved_at = NULL`;
      } catch { if (this.waiting.size < 200) this.waiting.set(key, e); }
    }
  }
}
