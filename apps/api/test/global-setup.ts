import pg from 'pg';
import { migrate } from '@omniai/database';

/** Recreates the test database. Refuses any name that does not end in _test. */
export default async function setup() {
  const url = new URL(process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/omniai_test');
  const name = url.pathname.slice(1);
  if (!/^\w+_test$/.test(name)) throw new Error('TEST_DATABASE_URL must point at a database whose name ends in _test');
  const admin = new URL(url);
  admin.pathname = '/postgres';
  const client = new pg.Client({ connectionString: admin.href });
  await client.connect();
  await client.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await client.query(`CREATE DATABASE ${name}`);
  await client.end();
  await migrate(url.href, undefined, () => undefined);
  // Every other test works in a workspace without limits. billing.test.ts sets its own.
  const own = new pg.Client({ connectionString: url.href });
  await own.connect();
  await own.query("UPDATE plans SET max_agents = NULL, max_workflows = NULL, max_whatsapp = NULL, video = true WHERE key = 'FREE'");
  await own.end();
}
