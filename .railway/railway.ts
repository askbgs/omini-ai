/**
 * The whole Railway project: two databases and three services.
 *   railway config plan     shows what would change
 *   railway config apply    does it, after asking
 */
import { defineRailway, github, postgres, project, redis, service } from 'railway/iac';

// Change this to your GitHub repository.
const REPO = 'YOUR_GITHUB_NAME/omni-ai';

// 'disabled' or 'resend'. For resend, also set EMAIL_PROVIDER_API_KEY and EMAIL_FROM on both
// services in the Railway dashboard: secrets do not belong in this file.
const EMAIL_TRANSPORT = 'disabled';

const source = github(REPO, { branch: 'main' });
const dockerfile = (name: string) => ({ builder: 'DOCKERFILE' as const, dockerfilePath: `infrastructure/docker/${name}.Dockerfile` });
const restart = { restartPolicyType: 'ON_FAILURE' as const, restartPolicyMaxRetries: 10 };

export default defineRailway(() => {
  const db = postgres('Postgres');
  const cache = redis('Redis');

  const shared = {
    DATABASE_URL: db.env.DATABASE_URL,
    REDIS_URL: cache.env.REDIS_URL,
    // Resolves once omniai-web has a public domain.
    APP_URL: 'https://${{omniai-web.RAILWAY_PUBLIC_DOMAIN}}',
    EMAIL_TRANSPORT,
  };

  const api = service('omniai-api', {
    source,
    build: dockerfile('api'),
    preDeploy: 'node node_modules/@omniai/database/dist/migrate-cli.js',
    healthcheck: '/health/ready',
    healthcheckTimeout: 120,
    deploy: restart,
    env: {
      ...shared,
      PORT: '4000',
      // Made once by Railway, the same as `openssl rand -base64 32`.
      AI_ENCRYPTION_KEY: { generator: '${{secret(43, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/")}}=' },
    },
  });

  const worker = service('omniai-worker', {
    source,
    build: dockerfile('worker'),
    healthcheck: '/',
    healthcheckTimeout: 120,
    deploy: restart,
    env: { ...shared, PORT: '4001', AI_ENCRYPTION_KEY: api.env.AI_ENCRYPTION_KEY! },
  });

  const web = service('omniai-web', {
    source,
    build: dockerfile('web'),
    healthcheck: '/login',
    healthcheckTimeout: 120,
    deploy: restart,
    env: { PORT: '3000', API_INTERNAL_URL: 'http://${{omniai-api.RAILWAY_PRIVATE_DOMAIN}}:4000' },
  });

  return project('omniai', {
    resources: [db, cache, api, worker, web],
    // Set in the dashboard, so `apply` must leave them alone.
    variables: { ignore: ['EMAIL_PROVIDER_API_KEY', 'EMAIL_FROM', 'OPENROUTER_API_KEY'] },
  });
});
