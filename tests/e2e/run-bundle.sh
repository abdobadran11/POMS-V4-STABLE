#!/usr/bin/env bash
# Proves the production-style bundle works: builds the single-file server with esbuild exactly like the Windows build, installs the runtime-only
# packages next to it (prepare-runtime.sh), starts THAT bundle (no source tree, no project node_modules) and runs the OCR / search / bridge suite on it.
# Usage: tests/e2e/run-bundle.sh [results-dir]      (needs network once for `npm install` of the runtime packages)
set -uo pipefail
# a developer's .env must never leak into test/preview servers (dotenv would fill secrets, ADMIN_PASSCODE, FORCE_HTTPS… the script does not set): ignore it
export DOTENV_CONFIG_PATH=/dev/null
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; E2E="$APP/tests/e2e"; OUT="${1:-$(mktemp -d)}"; WORK="$(mktemp -d)"
export POMS_KEY_DIR="${POMS_KEY_DIR:-$WORK/poms-keys}"   # test servers never write backup keys into the real home folder (~/.local/share/poms/keys)
PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"; PGPORT=55498; PID=""
cleanup() { [[ -n "$PID" ]] && { pkill -P "$PID" 2>/dev/null; kill "$PID" 2>/dev/null; }; "$PGBIN/pg_ctl" -D "$WORK/pgdata" -m fast stop >/dev/null 2>&1; rm -rf "$WORK"; }
trap cleanup EXIT
mkdir -p "$OUT"; B="$WORK/app"; mkdir -p "$B"
cd "$APP"
for entry in server.ts scripts/migrate.ts; do npx esbuild "$entry" --bundle --platform=node --target=node22 --format=esm --external:pg-native --external:vite --external:pdfjs-dist/legacy/build/pdf.mjs --outdir="$B/server" --log-level=warning \
  --banner:js="import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" || exit 1; done
"$APP/windows/prepare-runtime.sh" "$B/server" > "$OUT/runtime.txt" 2>&1 || { cat "$OUT/runtime.txt"; exit 1; }
mkdir -p "$B/server/fonts" && cp server/dms/fonts/* "$B/server/fonts/"; [[ -d dist ]] || npm run build >/dev/null 2>&1; cp -r drizzle dist "$B/"
openssl rand -hex 16 > "$WORK/su"; APPPW="$(openssl rand -hex 12)"
"$PGBIN/initdb" -D "$WORK/pgdata" -U postgres --pwfile="$WORK/su" -E UTF8 --locale=C -A scram-sha-256 >/dev/null
"$PGBIN/pg_ctl" -D "$WORK/pgdata" -o "-p $PGPORT -k $WORK -c listen_addresses=127.0.0.1" -l "$WORK/pg.log" -w start >/dev/null
export PGPASSWORD="$(cat "$WORK/su")"; psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE ROLE poms_app LOGIN PASSWORD '$APPPW'" >/dev/null; psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE DATABASE poms_bundle OWNER poms_app" >/dev/null
export SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=poms_bundle
(cd "$B" && node server/migrate.js >/dev/null 2>&1) || { echo "bundled migrate failed"; exit 1; }
(cd "$B" && exec env PORT=3232 HOST=127.0.0.1 NODE_ENV=production OFFICE_STORAGE_DIR="$WORK/office" POMS_DISABLE_AUTOMATED_BACKUP=true APP_URL=http://localhost:3232 node server/server.js >"$OUT/bundle-server.log" 2>&1) & PID=$!
for _ in $(seq 1 60); do curl -sf -o /dev/null http://127.0.0.1:3232/api/health && break; sleep 1; done
curl -sf -o /dev/null http://127.0.0.1:3232/api/health || { echo "bundled server did not start"; tail -20 "$OUT/bundle-server.log"; exit 1; }
node "$E2E/test-completion.mjs" http://127.0.0.1:3232 "$WORK/completion" "$WORK/state.json" > "$OUT/bundle-completion.txt" 2>&1; rc=$?
node "$E2E/test-bundle-xlsx.mjs" http://127.0.0.1:3232 "$WORK/state.json" > "$OUT/bundle-xlsx.txt" 2>&1 || rc=1   # hardening: the isolated spreadsheet worker works inside the single-file bundle
grep -E "^FAIL|passed" "$OUT/bundle-completion.txt" "$OUT/bundle-xlsx.txt"; echo "bundle size: $(du -sh "$B/server" | cut -f1)"; echo "results: $OUT"; exit $rc
