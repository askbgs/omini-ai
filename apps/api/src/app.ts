import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { Env } from '@omniai/shared/server';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { AppModule } from './app.module.js';
import { contextMiddleware } from './common/http.js';
import { ENV, LOGGER } from './common/infra.module.js';
import { Metrics } from './common/metrics.js';
import { NestLogger } from './common/logger.js';

export function buildOpenApi(app: INestApplication) {
  const config = new DocumentBuilder().setTitle('OmniAI API').setVersion('0.1.0').addCookieAuth('omniai_session').build();
  return SwaggerModule.createDocument(app, config);
}

export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true, abortOnError: false, rawBody: true });
  const env = app.get<Env>(ENV);
  const logger = app.get<Logger>(LOGGER);
  app.useLogger(new NestLogger(logger));
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.disable('x-powered-by');
  app.use(contextMiddleware(logger, app.get(Metrics)));
  app.use(helmet());
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '3mb' }); // the most Meta sends in one webhook call
  // No CORS: the browser only ever talks to the web app, which forwards /api to this service.
  app.setGlobalPrefix('api/v1', { exclude: ['health', 'health/live', 'health/ready'] });
  app.enableShutdownHooks();
  if (env.API_DOCS_ENABLED) SwaggerModule.setup('api/docs', app, () => buildOpenApi(app));
  return app;
}
