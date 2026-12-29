/** Makes a backup now: pnpm db:backup */
import { createPrisma } from '@omniai/database';
import { loadEnv, Storage } from '@omniai/shared/server';
import { backUp } from './backup.js';

const env = loadEnv(), storage = Storage.from(env);
if (!storage || !env.AI_ENCRYPTION_KEY) { console.error('File storage (S3_…) and AI_ENCRYPTION_KEY have to be set.'); process.exit(1); }
const prisma = createPrisma(env.DATABASE_URL, 1);
try { const b = await backUp(prisma, storage, env); console.log(`${b.key}: ${b.tables} tables, ${(b.bytes / 1e6).toFixed(1)} MB. Read back and whole.`); }
catch (e) { console.error((e as Error).message); process.exitCode = 1; }
await prisma.$disconnect();
