import { spawn, type ChildProcess } from 'node:child_process';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { PrismaClient } from '@omniai/database';
import { BACKUP_SETTING, type BackupItem, type BackupState } from '@omniai/shared';
import type { Env, Storage } from '@omniai/shared/server';

/** File: these four letters, 12 random bytes, the encrypted pg_dump archive (AES-256-GCM), 16 bytes that prove it is whole. */
const MAGIC = Buffer.from('OAB1'), DAYS = 14, MONTHS = 6;
const keyOf = (master: string) => Buffer.from(hkdfSync('sha256', Buffer.from(master, 'base64'), '', 'omniai-backup', 32));

export async function* encrypt(input: AsyncIterable<Uint8Array>, master: string) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', keyOf(master), iv);
  yield Buffer.concat([MAGIC, iv]);
  for await (const chunk of input) yield cipher.update(chunk);
  yield cipher.final();
  yield cipher.getAuthTag();
}
/** Throws at the end if the file was cut, changed or made with another key. So nothing may be believed before the end. */
export async function* decrypt(input: AsyncIterable<Uint8Array>, master: string) {
  let held: Buffer = Buffer.alloc(0), decipher: ReturnType<typeof createDecipheriv> | undefined;
  for await (const chunk of input) {
    held = Buffer.concat([held, chunk]);
    if (!decipher) {
      if (held.length < 16) continue;
      if (!held.subarray(0, 4).equals(MAGIC)) throw new Error('this is not an OmniAI backup');
      decipher = createDecipheriv('aes-256-gcm', keyOf(master), held.subarray(4, 16));
      held = held.subarray(16);
    }
    if (held.length > 16) { yield decipher.update(held.subarray(0, held.length - 16)); held = held.subarray(held.length - 16); }
  }
  if (!decipher || held.length !== 16) throw new Error('the backup is cut off');
  (decipher as unknown as { setAuthTag(t: Buffer): void }).setAuthTag(held);
  try { yield decipher.final(); } catch { throw new Error('the backup was changed, or AI_ENCRYPTION_KEY is not the one it was made with'); }
}

/** The address goes through the environment, because everyone on the machine can read command lines. */
export function pgEnv(url: string): NodeJS.ProcessEnv {
  const u = new URL(url), mode = u.searchParams.get('sslmode');
  return { PATH: process.env.PATH, PGHOST: u.hostname, PGPORT: u.port || '5432', PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: decodeURIComponent(u.pathname.slice(1)), PGCONNECT_TIMEOUT: '15', ...(mode && { PGSSLMODE: mode }) };
}
/** Waits for the end and tells what the program said, without the data that Postgres may quote. */
export function finished(child: ChildProcess, name: string): Promise<void> {
  let said = '';
  child.stderr?.on('data', (d: Buffer) => { if (said.length < 2000) said += d.toString(); });
  return new Promise((ok, no) => {
    child.once('error', (e) => no(new Error(`${name} could not start: ${e.message}`)));
    child.once('close', (code) => (code === 0 ? ok() : no(new Error(`${name} failed: ${said.split('\n').find((l) => /error|fatal/i.test(l))?.slice(0, 300) ?? `code ${code}`}`))));
  });
}

/** Saves the database to the storage, encrypted, then reads it back and counts what is in it. A backup that nobody could read is none. */
export async function backUp(prisma: PrismaClient, storage: Storage, env: Env, now = new Date()): Promise<BackupItem> {
  const master = env.AI_ENCRYPTION_KEY!, row = await prisma.systemSetting.findUnique({ where: { key: BACKUP_SETTING } }), state: BackupState = (row?.value as unknown as BackupState | undefined) ?? { items: [], error: null };
  const save = (value: BackupState) => prisma.systemSetting.upsert({ where: { key: BACKUP_SETTING }, create: { key: BACKUP_SETTING, value: value as object }, update: { value: value as object } });
  try {
    const day = now.toISOString().slice(0, 10), key = `backups/${day}.dump.enc`;
    const dump = spawn('pg_dump', ['--format=custom', '--no-owner'], { env: pgEnv(env.DATABASE_URL), stdio: ['ignore', 'pipe', 'pipe'] }), end = finished(dump, 'pg_dump');
    end.catch(() => undefined);
    // The end mark is written only when pg_dump was content, so half a dump can never look whole.
    async function* whole() { yield* dump.stdout!; await end; }
    const bytes = await storage.putStream(key, encrypt(whole(), master), 'application/octet-stream');
    const item: BackupItem = { key, at: now.toISOString(), bytes, tables: await countTables(storage, key, master) };
    if (!item.tables) throw new Error('the backup holds no tables');

    const all = [item, ...state.items.filter((i) => i.key !== key)], months = new Set<string>();
    const keep = all.filter((i) => {
      const month = i.at.slice(0, 7), age = now.getTime() - new Date(i.at).getTime();
      if (age < DAYS * 86_400_000) return true;
      const first = !months.has(month) && !all.some((x) => x.at < i.at && x.at.startsWith(month)); // the oldest of its month
      if (first) months.add(month);
      return first && age < MONTHS * 31 * 86_400_000;
    });
    for (const old of all.filter((i) => !keep.includes(i))) await storage.remove(old.key).catch(() => keep.push(old)); // tried again tomorrow
    await save({ items: keep, error: null });
    return item;
  } catch (error) {
    await save({ ...state, error: { at: now.toISOString(), message: (error as Error).message.slice(0, 300) } });
    throw error;
  }
}
async function countTables(storage: Storage, key: string, master: string): Promise<number> {
  const list = spawn('pg_restore', ['--list'], { env: { PATH: process.env.PATH }, stdio: ['pipe', 'pipe', 'pipe'] }), end = finished(list, 'pg_restore');
  end.catch(() => undefined);
  let text = '';
  list.stdout!.on('data', (d: Buffer) => { text += d.toString(); });
  // pg_restore stops reading after the table of contents, but we read on: the proof that the file is whole comes last.
  list.stdin!.on('error', () => undefined);
  for await (const chunk of decrypt(await storage.getStream(key), master)) if (list.stdin!.writable && !list.stdin!.write(chunk)) await new Promise<void>((on) => { list.stdin!.once('drain', on).once('close', on).once('error', () => on()); });
  list.stdin!.end();
  await end;
  return text.split('\n').filter((l) => / TABLE DATA public /.test(l)).length;
}

/** Puts a backup into an empty database. Never into one that already holds something. */
export async function restore(storage: Storage, key: string, master: string, target: string) {
  const env = pgEnv(target), ask = async (sql: string) => { const p = spawn('psql', ['-qAtX', '-v', 'ON_ERROR_STOP=1', '-c', sql], { env, stdio: ['ignore', 'pipe', 'pipe'] }), end = finished(p, 'psql'); let out = ''; p.stdout!.on('data', (d: Buffer) => { out += d.toString(); }); await end; return out.trim(); };
  if (Number(await ask("SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")) > 0) throw new Error('that database is not empty. Create a new one and restore into it');
  // Read to the end once before anything is written, because only the end proves the file.
  for await (const _ of decrypt(await storage.getStream(key), master)); // eslint-disable-line @typescript-eslint/no-unused-vars
  await ask("DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'omniai_tenant') THEN CREATE ROLE omniai_tenant NOLOGIN; END IF; EXECUTE format('GRANT omniai_tenant TO %I', current_user); END $$");
  const p = spawn('pg_restore', ['--no-owner', '--exit-on-error', '--single-transaction', '--dbname', env.PGDATABASE!], { env, stdio: ['pipe', 'ignore', 'pipe'] }), end = finished(p, 'pg_restore');
  // When pg_restore gives up, writing to it fails as well. Its own words are the useful ones.
  const [wrote, read] = await Promise.allSettled([pipeline(Readable.from(decrypt(await storage.getStream(key), master)), p.stdin!), end]);
  if (read.status === 'rejected') throw read.reason;
  if (wrote.status === 'rejected') throw wrote.reason;
  return Number(await ask("SELECT count(*) FROM pg_tables WHERE schemaname = 'public'"));
}
