import { readFileSync } from 'node:fs';
import { PERMISSIONS, ROLE_KEYS } from '@omniai/shared';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startApp } from './helpers.js';

let t: Awaited<ReturnType<typeof startApp>>;
beforeAll(async () => { t = await startApp(); });
afterAll(() => t.stop());

/** Migrations are SQL files, so check that they and schema.prisma still describe the same tables. */
it('migrations match schema.prisma', async () => {
  const schema = readFileSync(new URL('../../../packages/database/prisma/schema.prisma', import.meta.url), 'utf8');
  const blocks = [...schema.matchAll(/^model (\w+) \{(.*?)^\}/gms)];
  const models = new Set(blocks.map((b) => b[1]!));
  const expected = blocks.flatMap(([, , body]) => {
    const table = /@@map\("(\w+)"\)/.exec(body!)![1];
    return body!.split('\n').map((l) => /^\s+(\w+)\s+(\w+)(\??)(\[\])?(.*)$/.exec(l)).filter((m) => m && !models.has(m[2]!))
      .map((m) => `${table}.${/(?<!@)@map\("(\w+)"\)/.exec(m![5]!)?.[1] ?? m![1]}${m![3] ? ' null' : ''}`);
  });
  const columns = await t.prisma.$queryRaw<{ c: string }[]>`
    SELECT table_name || '.' || column_name || CASE is_nullable WHEN 'YES' THEN ' null' ELSE '' END AS c
    FROM information_schema.columns WHERE table_schema = 'public' AND table_name <> '_prisma_migrations'`;
  expect(columns.map((r) => r.c).sort()).toEqual(expected.sort());
});

it('seeded roles and permissions match the code', async () => {
  expect((await t.prisma.permission.findMany()).map((p) => p.key).sort()).toEqual([...PERMISSIONS].sort());
  expect((await t.prisma.role.findMany({ where: { organizationId: null } })).map((r) => r.key).sort()).toEqual([...ROLE_KEYS].sort());
});

it('health reports its dependencies and unknown routes return a clean 404', async () => {
  const request = (await import('supertest')).default;
  await request(t.app.getHttpServer()).get('/health/ready').expect(200, { status: 'ok', database: true, redis: true });
  expect((await t.api('get', '/nope')).body.error).toMatchObject({ code: 'NOT_FOUND' });
});
