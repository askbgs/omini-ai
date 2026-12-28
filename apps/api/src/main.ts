import 'reflect-metadata';
import { loadEnv, type Env } from '@omniai/shared/server';
import type { Logger } from 'pino';
import { createApp } from './app.js';
import { ENV, LOGGER } from './common/infra.module.js';

try {
  loadEnv(); // fail with a readable list before Nest starts
  const app = await createApp();
  const port = app.get<Env>(ENV).PORT ?? 4000;
  await app.listen(port); // no host: Node listens on IPv6 (Railway's private network) and falls back to IPv4
  app.get<Logger>(LOGGER).info({ port }, 'api listening');
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
