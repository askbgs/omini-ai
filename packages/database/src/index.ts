import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Prisma } from './generated/client.js';

export * from './generated/client.js';
export * from './credits.js';
export * from './errors.js';
export { migrate, waitForMigrations } from './migrate.js';

export type Tx = Prisma.TransactionClient;

export function createPrisma(connectionString: string, max = 10): PrismaClient {
  // Prisma sends dates without an offset, so a database set to Asia/Colombo would store them 5.5 hours off.
  return new PrismaClient({ adapter: new PrismaPg({ connectionString, max, options: '-c TimeZone=UTC' }) });
}

/**
 * The only way workspace-scoped code should reach the database. Inside `fn`, Postgres itself
 * hides every other tenant's rows, so a forgotten `where` cannot leak data.
 */
export function withTenant<T>(prisma: PrismaClient, organizationId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.org_id', ${organizationId}, true)`;
    await tx.$executeRawUnsafe('SET LOCAL ROLE omniai_tenant');
    return fn(tx);
  }, { timeout: 15_000, maxWait: 5_000 });
}
