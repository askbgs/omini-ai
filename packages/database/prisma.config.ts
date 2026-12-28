import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Only needed by Prisma CLI commands that connect; `generate` works without it.
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
