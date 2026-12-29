import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createPrisma, migrate, type PrismaClient } from '@omniai/database';
import { BACKUP_SETTING, type BackupState } from '@omniai/shared';
import { Storage, type Env } from '@omniai/shared/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript, shared with the browser tests
import { handleStorage, S3 } from '../../../tests/fake-storage.mjs';
import { backUp, decrypt, encrypt, pgEnv, restore } from './backup.js';

const all = async (x: AsyncIterable<Uint8Array>) => { const out: Uint8Array[] = []; for await (const c of x) out.push(c); return Buffer.concat(out); };
async function* pieces(b: Buffer, size: number) { for (let i = 0; i < b.length; i += size) yield b.subarray(i, i + size); }
const master = randomBytes(32).toString('base64');

describe('the encrypted file', () => {
  it('comes back the same, however it is cut into pieces', async () => {
    for (const length of [0, 1, 15, 16, 17, 100_000]) for (const size of [1, 16, 999, 200_000]) {
      if (length / size > 5000) continue;
      const plain = randomBytes(length), file = await all(encrypt(pieces(plain, 777), master));
      expect(file.length).toBe(length + 32);
      expect((await all(decrypt(pieces(file, size), master))).equals(plain)).toBe(true);
    }
  });
  it('is refused when it was cut, changed, or made with another key', async () => {
    const file = await all(encrypt(pieces(randomBytes(5000), 100), master)), changed = Buffer.from(file);
    changed[2000]! ^= 1;
    await expect(all(decrypt(pieces(changed, 64), master))).rejects.toThrow('changed');
    await expect(all(decrypt(pieces(file.subarray(0, 4000), 64), master))).rejects.toThrow('changed');
    await expect(all(decrypt(pieces(file, 64), randomBytes(32).toString('base64')))).rejects.toThrow('AI_ENCRYPTION_KEY');
    await expect(all(decrypt(pieces(randomBytes(500), 64), master))).rejects.toThrow('not an OmniAI backup');
  });
  it('keeps the password out of the command line', () => {
    expect(pgEnv('postgresql://me:p%40ss@db.internal:5433/shop?sslmode=require')).toMatchObject({ PGHOST: 'db.internal', PGPORT: '5433', PGUSER: 'me', PGPASSWORD: 'p@ss', PGDATABASE: 'shop', PGSSLMODE: 'require' });
  });
});

describe('backup and restore of a real database', () => {
  const base = new URL(process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/omniai_test');
  const at = (name: string) => { const u = new URL(base); u.pathname = `/${name}`; return u.href; };
  const files = new Map<string, { body: Buffer; type: string }>();
  let server: Server, storage: Storage, root: PrismaClient, prisma: PrismaClient, env: Env;
  beforeAll(async () => {
    root = createPrisma(at('postgres'), 1);
    for (const n of ['backup_from_test', 'backup_to_test']) { await root.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${n} WITH (FORCE)`); await root.$executeRawUnsafe(`CREATE DATABASE ${n}`); }
    await migrate(at('backup_from_test'), undefined, () => undefined);
    prisma = createPrisma(at('backup_from_test'), 2);
    server = createServer((req, res) => void handleStorage(req, res, new URL(req.url!, 'http://x'), files)).listen(0);
    storage = new Storage({ endpoint: `http://localhost:${(server.address() as AddressInfo).port}/s3`, bucket: S3.bucket, accessKeyId: S3.keyId, secretAccessKey: S3.secret, region: 'auto', pathStyle: true });
    env = { AI_ENCRYPTION_KEY: master, DATABASE_URL: at('backup_from_test') } as Env;
    const user = await prisma.user.create({ data: { email: 'nila@example.lk', name: 'நிலா', passwordHash: 'x' } });
    await prisma.auditLog.create({ data: { action: 'org.created', actorId: user.id, metadata: { text: 'සිංහල' } } });
  }, 60_000);
  afterAll(async () => { await prisma.$disconnect(); for (const n of ['backup_from_test', 'backup_to_test']) await root.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${n} WITH (FORCE)`); await root.$disconnect(); server.close(); });
  const state = async () => (await prisma.systemSetting.findUnique({ where: { key: BACKUP_SETTING } }))!.value as unknown as BackupState;

  it('saves everything, unreadable for the storage, and brings it back into an empty database', async () => {
    const made = await backUp(prisma, storage, env, new Date('2026-12-29T20:30:00Z'));
    expect(made).toMatchObject({ key: 'backups/2026-12-29.dump.enc' });
    expect(made.tables).toBeGreaterThan(50);
    expect(files.get(made.key)!.body.includes('PGDMP')).toBe(false);
    expect(await restore(storage, made.key, master, at('backup_to_test'))).toBe(made.tables);
    const copy = createPrisma(at('backup_to_test'), 1);
    expect(await copy.user.findMany({ select: { name: true, email: true } })).toEqual([{ name: 'நிலா', email: 'nila@example.lk' }]);
    // The protections come back, too: the log cannot be changed, and workspaces stay apart.
    await expect(copy.auditLog.deleteMany()).rejects.toThrow();
    const [rls] = await copy.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM pg_policies`, [before] = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM pg_policies`;
    expect(rls).toEqual(before);
    await copy.$disconnect();
    await expect(restore(storage, made.key, master, at('backup_to_test'))).rejects.toThrow('not empty');
  }, 60_000);

  it('keeps two weeks of days and the first of each month, and removes the rest', async () => {
    const real = backUp; // each run is a true backup of the small database
    for (const day of ['2026-10-01', '2026-10-02', '2026-11-05', '2026-11-20', '2026-12-10', '2026-12-28', '2026-12-29']) await real(prisma, storage, env, new Date(`${day}T20:30:00Z`));
    const kept = (await state()).items.map((i) => i.key.slice(8, 18));
    expect(kept).toEqual(['2026-12-29', '2026-12-28', '2026-12-10', '2026-11-05', '2026-10-01']);
    expect([...files.keys()].map((k) => k.slice(8, 18)).sort()).toEqual([...kept].sort());
  }, 60_000);

  it('says so when it fails, and leaves nothing that looks like a backup', async () => {
    const before = await state(), count = files.size;
    await expect(backUp(prisma, storage, { ...env, DATABASE_URL: at('no_such_database_test') } as Env, new Date('2026-12-30T20:30:00Z'))).rejects.toThrow('pg_dump failed');
    expect(files.size).toBe(count);
    expect(await state()).toMatchObject({ items: before.items, error: { message: expect.stringContaining('pg_dump failed') } });
  });
});
