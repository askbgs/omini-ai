/**
 * The whole Railway project: two databases and three services.
 *   railway config plan     shows what would change
 *   railway config apply    does it, after asking
 * The file storage bucket is not described here: create it in the dashboard (docs/DEPLOYMENT.md, "File storage").
 */
import { defineRailway, github, postgres, preserve, project, redis, service } from 'railway/iac';

// The GitHub repository Railway builds from.
const REPO = 'askbgs/omini-ai';

// 'disabled' or 'resend'. For resend, also set EMAIL_PROVIDER_API_KEY and EMAIL_FROM on both
// services in the Railway dashboard: secrets do not belong in this file.
const EMAIL_TRANSPORT = 'disabled';

const source = github(REPO, { branch: 'main' });
const dockerfile = (name: string) => ({ builder: 'DOCKERFILE' as const, dockerfilePath: `infrastructure/docker/${name}.Dockerfile` });
const restart = { restartPolicyType: 'ON_FAILURE' as const, restartPolicyMaxRetries: 10 };

// Singapore: the closest region to Sri Lanka.
const replicas = { 'asia-southeast1-eqsg3a': 1 };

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
    replicas,
    env: {
      ...shared,
      PORT: '4000',
      // Set by hand in the dashboard (openssl rand -base64 32). Replacing it makes saved provider keys unreadable.
      AI_ENCRYPTION_KEY: preserve(),
    },
  });

  const worker = service('omniai-worker', {
    source,
    build: dockerfile('worker'),
    healthcheck: '/',
    healthcheckTimeout: 120,
    deploy: restart,
    replicas,
    env: { ...shared, PORT: '4001', AI_ENCRYPTION_KEY: '${{omniai-api.AI_ENCRYPTION_KEY}}' },
  });

  const web = service('omniai-web', {
    source,
    build: dockerfile('web'),
    healthcheck: '/login',
    healthcheckTimeout: 120,
    deploy: restart,
    replicas,
    env: { PORT: '3000', API_INTERNAL_URL: 'http://${{omniai-api.RAILWAY_PRIVATE_DOMAIN}}:4000' },
  });

  return project('omniai', {
    resources: [db, cache, api, worker, web],
    // Set in the dashboard, so `apply` must leave them alone.
    variables: { ignore: ['EMAIL_PROVIDER_API_KEY', 'EMAIL_FROM', 'OPENROUTER_API_KEY', 'S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_REGION', 'S3_PATH_STYLE', 'MEDIA_ORIGIN'] },
  });
});
