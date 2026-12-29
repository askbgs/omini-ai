import { Inject, Injectable } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { REDIS } from './tokens.js';

/** Upper ends of the classes, in milliseconds. The last one is open. */
const CLASSES = [25, 50, 100, 200, 400, 800, 1600, 3200, 6400, 30_000];
const HOUR = 3_600_000, FIVE = 300_000;
export interface Tally { requests: number; failed: number; classes: number[] }
const empty = (): Tally => ({ requests: 0, failed: 0, classes: CLASSES.map(() => 0) });
export const add = (a: Tally, b: Tally): Tally => ({ requests: a.requests + b.requests, failed: a.failed + b.failed, classes: a.classes.map((n, i) => n + b.classes[i]!) });
/** "95 of 100 were at least this fast." */
export function within(t: Tally, share: number): number | null {
  const total = t.classes.reduce((n, x) => n + x, 0);
  let left = Math.ceil(total * share);
  for (const [i, n] of t.classes.entries()) { left -= n; if (total && left <= 0) return CLASSES[i]!; }
  return null;
}

/** Counts answers by route and speed. Added up in memory and sent to Redis every ten seconds, so measuring costs nothing that could be measured. */
@Injectable()
export class Metrics {
  private readonly counts = new Map<string, number>();
  private readonly timer = setInterval(() => void this.flush(), 10_000).unref();
  constructor(@Inject(REDIS) private readonly redis: Redis) {}
  /** Called by the module before it closes Redis. */
  async close() { clearInterval(this.timer); await this.flush(); }

  /** `ms` is null for answers that are written word by word: how long they take says nothing about the server. */
  hit(route: string, status: number, ms: number | null) {
    const up = (f: string) => this.counts.set(`${route}|${f}`, (this.counts.get(`${route}|${f}`) ?? 0) + 1);
    up('n');
    if (status >= 500) up('e');
    if (ms !== null) up(String(CLASSES.findIndex((c, i) => ms <= c || i === CLASSES.length - 1)));
  }
  async flush(now = Date.now()) {
    if (!this.counts.size) return;
    const batch = [...this.counts], hour = `m:h:${Math.floor(now / HOUR)}`, five = `m:5:${Math.floor(now / FIVE)}`;
    this.counts.clear();
    const p = this.redis.pipeline();
    for (const [f, n] of batch) p.hincrby(hour, f, n);
    let n = 0, e = 0;
    for (const [f, x] of batch) { if (f.endsWith('|n')) n += x; if (f.endsWith('|e')) e += x; }
    p.hincrby(five, 'n', n).hincrby(five, 'e', e).expire(hour, 8 * 86_400).expire(five, 3600);
    await p.exec().catch(() => undefined); // a lost ten seconds of figures is better than trouble because of figures
  }

  /** The last ten to fifteen minutes. */
  async lately(now = Date.now()): Promise<{ requests: number; failed: number }> {
    const at = Math.floor(now / FIVE), rows = await Promise.all([at, at - 1, at - 2].map((k) => this.redis.hgetall(`m:5:${k}`)));
    return { requests: rows.reduce((n, r) => n + Number(r.n ?? 0), 0), failed: rows.reduce((n, r) => n + Number(r.e ?? 0), 0) };
  }
  async hours(count: number, now = Date.now()): Promise<{ at: string; total: Tally; routes: Map<string, Tally> }[]> {
    const last = Math.floor(now / HOUR), p = this.redis.pipeline(), keys = Array.from({ length: count }, (_, i) => last - count + 1 + i);
    for (const k of keys) p.hgetall(`m:h:${k}`);
    const rows = (await p.exec()) ?? [];
    return keys.map((k, i) => {
      const routes = new Map<string, Tally>();
      for (const [f, v] of Object.entries((rows[i]?.[1] ?? {}) as Record<string, string>)) {
        const cut = f.lastIndexOf('|'), route = f.slice(0, cut), what = f.slice(cut + 1), t = routes.get(route) ?? empty();
        if (what === 'n') t.requests = Number(v); else if (what === 'e') t.failed = Number(v); else t.classes[Number(what)] = Number(v);
        routes.set(route, t);
      }
      return { at: new Date(k * HOUR).toISOString(), total: [...routes.values()].reduce(add, empty()), routes };
    });
  }
}
