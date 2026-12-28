#!/usr/bin/env bash
# Installs a service the way its Docker image does, without test tools, and loads it.
# Finds packages that work here only because they are listed for tests. Run after `pnpm build`, before a push that adds packages.
set -euo pipefail
cd "$(dirname "$0")/.."
for app in api worker; do
  out="$(mktemp -d)/$app"
  pnpm --filter "@omniai/$app" deploy --prod --legacy "$out" >/dev/null
  missing=$(cd "$out" && find dist -name '*.js' -print0 | xargs -0 grep -hoE "(^|[ ;}])(from|import) ?'[@a-z][@a-zA-Z0-9_./:-]*'" | sed -E "s/.*'([^']+)'/\1/" | sort -u | while read -r name; do
    node --input-type=module -e "import.meta.resolve('$name')" 2>/dev/null && [[ "$name" == node:* || -d "node_modules/$(echo "$name" | awk -F/ '/^@/{print $1"/"$2;next}{print $1}')" ]] || echo "$name"
  done)
  if [ -n "$missing" ]; then echo "$app: missing in production: $missing"; exit 1; fi
  echo "$app: ok"
  rm -rf "$out"
done
