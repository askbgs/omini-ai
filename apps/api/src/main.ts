import 'reflect-metadata';
import type { ErrorLog } from '@omniai/database';
import { loadEnv, type Env } from '@omniai/shared/server';
import type { Logger } from 'pino';
import { createApp } from './app.js';
import { ENV, ERRORS, LOGGER } from './common/infra.module.js';

try {
  loadEnv(); // fail with a readable list before Nest starts
  const app = await createApp();
  const port = app.get<Env>(ENV).PORT ?? 4000;
  await app.listen(port); // no host: Node listens on IPv6 (Railway's private network) and falls back to IPv4
  const logger = app.get<Logger>(LOGGER);
  logger.info({ port }, 'api listening');
  // Something nobody waited for has failed. The state is unknown, so write it down and let Railway start afresh.
  for (const event of ['uncaughtException', 'unhandledRejection'] as const) process.once(event, (err: unknown) => {
    logger.fatal({ err }, event);
    void Promise.race([app.get<ErrorLog>(ERRORS).flush(), new Promise((r) => setTimeout(r, 3000))]).finally(() => process.exit(1));
  });
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
