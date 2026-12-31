/** Server-only helpers. Never import this from browser code. */
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';

export * from './emails.js';
export * from './mailer.js';
export * from './pictures.js';
export * from './queues.js';
export * from './safe-fetch.js';
export * from './storage.js';
export * from './web-page.js';

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export const randomToken = () => randomBytes(32).toString('base64url');

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().min(1),
    APP_URL: z.url().transform((u) => u.replace(/\/$/, '')),
    PORT: z.coerce.number().int().positive().optional(),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'silent']).default('info'),
    /** How many proxies sit in front of the API; client IPs are only trusted that far. */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
    EMAIL_TRANSPORT: z.enum(['resend', 'file', 'disabled']),
    EMAIL_PROVIDER_API_KEY: z.string().optional(),
    EMAIL_FROM: z.string().optional(),
    RESEND_BASE_URL: z.url().optional(),
    EMAIL_OUTBOX_DIR: z.string().default('.outbox'),
    API_DOCS_ENABLED: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
    AI_ENCRYPTION_KEY: z.string().refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 random bytes in base64 (openssl rand -base64 32)').optional(),
    OPENROUTER_API_KEY: z.string().optional(),
    OPENROUTER_BASE_URL: z.url().optional(),
    /** Folder with TinyASR, made by scripts/fetch-speech.mjs. Without it, only OpenRouter can turn speech into text. */
    SPEECH_DIR: z.string().optional(),
    /** Tests only: comma-separated host:port pairs that agents and knowledge bases may read although they are private. */
    PRIVATE_FETCH_HOSTS: z.string().default('').transform((v) => v.split(',').filter(Boolean)),
    /** Where pictures and videos are kept. Without all four, the studios say that storage is not set up. */
    S3_ENDPOINT: z.url().optional(),
    S3_BUCKET: z.string().optional(),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    S3_REGION: z.string().default('auto'),
    S3_PATH_STYLE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
    /** Tests only: address of a stand-in for Meta's Graph API. */
    META_GRAPH_URL: z.url().default('https://graph.facebook.com/v26.0'),
    /** Tests only: address of a stand-in for Google, Microsoft and Telegram. */
    INTEGRATIONS_TEST_URL: z.url().optional(),
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(5),
  })
  .superRefine((env, ctx) => {
    const fail = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
    if (env.EMAIL_TRANSPORT === 'resend') {
      if (!env.EMAIL_PROVIDER_API_KEY) fail('EMAIL_PROVIDER_API_KEY', 'required when EMAIL_TRANSPORT=resend');
      if (!env.EMAIL_FROM) fail('EMAIL_FROM', 'required when EMAIL_TRANSPORT=resend');
    }
    if (env.NODE_ENV === 'production') {
      if (env.PRIVATE_FETCH_HOSTS.length) fail('PRIVATE_FETCH_HOSTS', 'is for tests only');
      if (env.INTEGRATIONS_TEST_URL) fail('INTEGRATIONS_TEST_URL', 'is for tests only');
      if (env.EMAIL_TRANSPORT === 'file') fail('EMAIL_TRANSPORT', 'file writes sign-in links to disk and is for development only');
      if (!env.APP_URL.startsWith('https://') && !env.APP_URL.startsWith('http://localhost')) fail('APP_URL', 'must use https in production');
    }
  });

export type Env = z.infer<typeof envSchema>;

export const aiConfig = (env: Env) => ({
  encryptionKey: env.AI_ENCRYPTION_KEY, openRouterKey: env.OPENROUTER_API_KEY, openRouterBaseUrl: env.OPENROUTER_BASE_URL, appUrl: env.APP_URL,
});

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  // An empty value in a .env file means "not set".
  const present = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== ''));
  const result = envSchema.safeParse(present);
  if (result.success) return result.data;
  // Names and reasons only, never the values.
  const lines = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
  throw new Error(`Invalid configuration:\n${lines.join('\n')}`);
}
