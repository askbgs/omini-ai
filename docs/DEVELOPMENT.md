# Development

## Commands

| | |
|---|---|
| `pnpm dev` | Web on 3000, API on 4000, worker on 4001 |
| `pnpm build`, `pnpm typecheck` | Everything |
| `pnpm test` | Unit and integration tests. Run `pnpm build` first |
| `pnpm test:e2e:all` | All browser tests, with a fresh database and everything started for them. Needs `psql`. About 15 minutes |
| `pnpm test:e2e` | Browser tests against a running stack |
| `pnpm db:backup`, `pnpm db:restore` | See [OPERATIONS](OPERATIONS.md) |
| `node tests/load/run.mjs` | How fast it is with a year of data |
| `pnpm docs:api` | Regenerates docs/API.md. Needs the same settings as the API |

Integration tests use a real Postgres and Redis. They **delete and recreate** the database in `TEST_DATABASE_URL`
(default `omniai_test` on localhost:5432; the name must end in `_test`) and clear the Redis database in `TEST_REDIS_URL`
(default `localhost:6379/15`).

Speech is recognised for real in tests: `node scripts/fetch-speech.mjs .speech` once (120 MB); without it the server tests of it are left out.
`tests/files/speech.wav` is a public domain recording (John F. Kennedy, 1961). To speak in development, set `SPEECH_DIR`.
Tests never call OpenRouter: `tests/fake-openrouter.mjs` speaks the same protocol, including errors, stops and missing costs.
The API tests start it themselves. For the browser tests, run it and start the stack with
`OPENROUTER_BASE_URL=http://localhost:4555/api/v1`, an `AI_ENCRYPTION_KEY`, and an empty database; `DATABASE_URL` and the `psql` command must
be available too.

`tests/fake-media.mjs` and `tests/fake-storage.mjs` stand in for the image and video services and for S3; the second checks AWS signatures by itself.
For the studios, start the API and worker with `S3_ENDPOINT=http://localhost:4555/s3 S3_BUCKET=test-media S3_ACCESS_KEY_ID=test-key
S3_SECRET_ACCESS_KEY=test-secret S3_PATH_STYLE=true` and the web app with `MEDIA_ORIGIN=http://localhost:4555`.

`tests/fake-meta.mjs` stands in for Meta; start the API with `META_GRAPH_URL=http://localhost:4555/graph`. `POST http://localhost:4555/customer` with
`{"from":"94771234567","text":"Hi"}` lets a customer write to the connected number.

The whole browser suite signs up more accounts than one address may in a short time, so `scripts/e2e.sh` runs it in rounds. GitHub runs the same script at every push.

`tests/fake-integrations.mjs` stands in for Google, Microsoft, Telegram and n8n; start the API with `INTEGRATIONS_TEST_URL=http://localhost:4555`. Production refuses this
variable.

After adding a package to the API or worker, run `pnpm build && pnpm check:production`. It installs each service without test tools, as Railway does.

Browser tests need `PRIVATE_FETCH_HOSTS=localhost:4555`, `EMAIL_TRANSPORT=file` and find emails through `EMAIL_OUTBOX_DIR` (default `.outbox`). Install a browser
once with `npx playwright install chromium`, or set `CHROME_PATH`. Repeated runs can hit the sign-up rate limit; clear it with
`docker compose exec redis redis-cli flushdb`.

## Adding a module

1. Tables and policies (see [DATABASE](DATABASE.md)).
2. Zod schemas and response types in `packages/shared`.
3. A folder in `apps/api/src/modules` with a controller and service. Put `@RequirePermission` on workspace routes.
4. Slow or paid work goes to a queue in `apps/worker`, wrapped in `reserve` and `settle`.
5. A route in `apps/web/src/app/(app)`. In `apps/web/src/lib/nav.ts`, remove the module's `phase` and point its link at the route.
6. Text in all three message files.
7. Tests, including one where another tenant tries to reach the data.
