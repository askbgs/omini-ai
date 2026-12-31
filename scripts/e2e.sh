#!/usr/bin/env bash
# All browser tests, against a fresh database and stand-ins for every outside service. Run after `pnpm build`.
#   bash scripts/e2e.sh              everything, about 15 minutes
#   bash scripts/e2e.sh "admin"      one round
#   DATABASE_ADMIN_URL  a server on which the database "omniai_e2e" may be dropped and made (default: the local one)
# In rounds with an empty Redis, because sign-ups from one address are limited, for tests as well.
set -euo pipefail
cd "$(dirname "$0")/.."
admin="${DATABASE_ADMIN_URL:-postgresql://postgres:postgres@localhost:5432}"
redis="${E2E_REDIS_URL:-redis://localhost:6379/0}"
logs="$(mktemp -d)"
export DATABASE_URL="$admin/omniai_e2e" REDIS_URL="$redis" APP_URL=http://localhost:3000 EMAIL_TRANSPORT=file EMAIL_OUTBOX_DIR="$logs/outbox" PRIVATE_FETCH_HOSTS=localhost:4555 \
  OPENROUTER_API_KEY=sk-test AI_ENCRYPTION_KEY="$(printf 'k%.0s' {1..32} | base64)" OPENROUTER_BASE_URL=http://localhost:4555/api/v1 RESEND_BASE_URL=http://localhost:4555/resend \
  S3_ENDPOINT=http://localhost:4555/s3 S3_BUCKET=test-media S3_ACCESS_KEY_ID=test-key S3_SECRET_ACCESS_KEY=test-secret S3_PATH_STYLE=true MEDIA_ORIGIN=http://localhost:4555 \
  SPEECH_DIR="$PWD/.speech" INTEGRATIONS_TEST_URL=http://localhost:4555 META_GRAPH_URL=http://localhost:4555/graph
node scripts/fetch-speech.mjs .speech # speech is recognised for real, by the engine that everybody gets
pids=()
stop() { [ ${#pids[@]} -gt 0 ] && kill "${pids[@]}" 2>/dev/null; wait 2>/dev/null; pids=(); }
trap 'stop || true' EXIT
rm -rf apps/web/.next/standalone/apps/web/.next/static && cp -r apps/web/.next/static apps/web/.next/standalone/apps/web/.next/static
failed=0
rounds=("$@")
[ $# -gt 0 ] || rounds=("chat email foundation" "knowledge media whatsapp" "visitors workflows" "assistant billing" "admin" "site" "production")
for round in "${rounds[@]}"; do
  stop || true
  psql "$admin/postgres" -qc 'DROP DATABASE IF EXISTS omniai_e2e WITH (FORCE)' -c 'CREATE DATABASE omniai_e2e'
  node packages/database/dist/migrate-cli.js >/dev/null
  (cd apps/worker && node --input-type=module -e "import { Redis } from 'ioredis'; const r = new Redis(process.env.REDIS_URL); await r.flushdb(); r.disconnect();")
  mkdir -p "$EMAIL_OUTBOX_DIR"
  PORT=4555 FAKE_DELAY=15 node tests/fake-openrouter.mjs >"$logs/fake.log" 2>&1 & pids+=($!)
  PORT=4000 node apps/api/dist/main.js >"$logs/api.log" 2>&1 & pids+=($!)
  PORT=4001 node apps/worker/dist/main.js >"$logs/worker.log" 2>&1 & pids+=($!)
  PORT=3000 HOSTNAME=0.0.0.0 API_INTERNAL_URL=http://localhost:4000 node apps/web/.next/standalone/apps/web/server.js >"$logs/web.log" 2>&1 & pids+=($!)
  for _ in {1..60}; do curl -sf localhost:3000/api/v1/status >/dev/null && break; sleep 1; done
  echo "== $round"
  # shellcheck disable=SC2086
  pnpm exec playwright test $round || { failed=1; tail -n 40 "$logs/api.log" "$logs/web.log"; }
done
exit $failed
