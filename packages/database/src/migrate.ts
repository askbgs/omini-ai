/**
 * Applies prisma/migrations in order. Uses Prisma's own folder layout and
 * _prisma_migrations table, so `prisma migrate deploy` is interchangeable with it.
 * Forward-only: it never resets, drops or re-creates anything on its own.
 */
import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const DEFAULT_DIR = join(dirname(fileURLToPath(import.meta.url)), '../prisma/migrations');
const LOCK_KEY = 72707369; // the advisory lock key Prisma Migrate uses

export async function migrate(connectionString: string, dir = DEFAULT_DIR, log: (m: string) => void = console.log) {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    await client.query(`CREATE TABLE IF NOT EXISTS _prisma_migrations (
      id VARCHAR(36) PRIMARY KEY NOT NULL, checksum VARCHAR(64) NOT NULL, finished_at TIMESTAMPTZ,
      migration_name VARCHAR(255) NOT NULL, logs TEXT, rolled_back_at TIMESTAMPTZ,
      started_at TIMESTAMPTZ NOT NULL DEFAULT now(), applied_steps_count INTEGER NOT NULL DEFAULT 0)`);
    const { rows } = await client.query<{ migration_name: string; checksum: string; finished_at: Date | null }>(
      'SELECT migration_name, checksum, finished_at FROM _prisma_migrations WHERE rolled_back_at IS NULL',
    );
    const done = new Map(rows.map((r) => [r.migration_name, r]));
    const entries = await readdir(dir, { withFileTypes: true });
    const names = entries.filter((e) => e.isDirectory()).map((e) => e.name).sort();

    let applied = 0;
    for (const name of names) {
      const sql = await readFile(join(dir, name, 'migration.sql'), 'utf8');
      const checksum = createHash('sha256').update(sql).digest('hex');
      const previous = done.get(name);
      if (previous) {
        if (!previous.finished_at) throw new Error(`Migration ${name} started earlier but never finished. Resolve it by hand.`);
        if (previous.checksum !== checksum) throw new Error(`Migration ${name} was edited after it was applied. Add a new migration instead.`);
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          `INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, applied_steps_count) VALUES ($1, $2, now(), $3, 1)`,
          [randomUUID(), checksum, name],
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
      applied += 1;
      log(`applied ${name}`);
    }
    log(applied ? `${applied} migration(s) applied` : 'database is up to date');
    return applied;
  } finally {
    await client.end(); // also releases the advisory lock
  }
}

/** The worker is deployed together with the API, which runs the migrations. This waits until they are in. */
export async function waitForMigrations(connectionString: string, { timeoutMs = 180_000, everyMs = 2000 } = {}) {
  const wanted = (await readdir(DEFAULT_DIR, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
  for (const end = Date.now() + timeoutMs; ; await new Promise((r) => setTimeout(r, everyMs))) {
    const client = new pg.Client({ connectionString });
    let missing = wanted;
    try {
      await client.connect();
      const { rows } = await client.query<{ migration_name: string }>('SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL');
      missing = wanted.filter((name) => !rows.some((r) => r.migration_name === name));
    } catch { /* not reachable, or never migrated: the same as missing */ } finally { await client.end().catch(() => undefined); }
    if (!missing.length) return;
    if (Date.now() > end) throw new Error(`The database is missing migrations: ${missing.join(', ')}`);
  }
}
