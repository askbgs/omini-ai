/**
 * Puts a backup into a new, empty database: pnpm db:restore 2026-12-29 postgres://…/new_database
 * Works without the old database: it needs only the storage and AI_ENCRYPTION_KEY.
 */
import { loadEnv, Storage } from '@omniai/shared/server';
import { restore } from './backup.js';

const [day, target] = process.argv.slice(2).filter((a) => a !== '--');
if (!/^\d{4}-\d\d-\d\d$/.test(day ?? '') || !target) { console.error('Usage: pnpm db:restore <yyyy-mm-dd> <address of an empty database>'); process.exit(1); }
const env = loadEnv(), storage = Storage.from(env);
if (!storage || !env.AI_ENCRYPTION_KEY) { console.error('File storage (S3_…) and AI_ENCRYPTION_KEY have to be set.'); process.exit(1); }
try { console.log(`Done: ${await restore(storage, `backups/${day}.dump.enc`, env.AI_ENCRYPTION_KEY, target)} tables. Now point DATABASE_URL to it.`); }
catch (e) { console.error((e as Error).message); process.exitCode = 1; }
