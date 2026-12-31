import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Tests run against the compiled app (`pnpm build` first), a real Postgres and a real Redis.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: './test/global-setup.ts',
    fileParallelism: false,
    hookTimeout: 30_000,
    testTimeout: 20_000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/omniai_test',
      REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/15',
      APP_URL: 'http://localhost:3000',
      EMAIL_TRANSPORT: 'file',
      LOG_LEVEL: 'silent',
      // Made by scripts/fetch-speech.mjs. The tests that need it are left out when it is not there.
      SPEECH_DIR: fileURLToPath(new URL('../../.speech', import.meta.url)),
      TRUST_PROXY_HOPS: '1',
      AI_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      RESEND_BASE_URL: 'http://localhost:4556/resend',
      PRIVATE_FETCH_HOSTS: 'localhost:4556',
      S3_ENDPOINT: 'http://localhost:4556/s3', S3_BUCKET: 'test-media', S3_ACCESS_KEY_ID: 'test-key', S3_SECRET_ACCESS_KEY: 'test-secret', S3_PATH_STYLE: 'true',
      INTEGRATIONS_TEST_URL: 'http://localhost:4556',
      META_GRAPH_URL: 'http://localhost:4556/graph',
      OPENROUTER_BASE_URL: 'http://localhost:4556/api/v1',
    },
  },
});
