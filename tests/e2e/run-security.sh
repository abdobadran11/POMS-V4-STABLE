#!/usr/bin/env bash
# Security hardening suites (throw-away databases, synthetic data only, Google never contacted):
#   1) in-process: test-eforms-vault-keys.mts (where the e-forms vault key lives, legacy key untouched) and test-xlsx-safe.mts (hostile spreadsheets, isolated parser);
#   2) a PRODUCTION-mode server (NODE_ENV=production, the built client from dist/, exactly what the Windows build serves): test-completion (seed + admin), test-security-api (headers, permissions of sensitive
#      APIs, hostile uploads), pw-csp (every screen in real Chrome under the strict Content-Security-Policy, zero violations) and the archive / classic-archive Chrome suites under the same policy.
# Usage: tests/e2e/run-security.sh [results-dir]      SEC_SKIP_BUILD=1 reuses an existing dist/.      Needs: PostgreSQL server binaries, node, Google Chrome.
set -uo pipefail
export DOTENV_CONFIG_PATH=/dev/null
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; E2E="$APP/tests/e2e"
OUT="${1:-$(mktemp -d)}"; WORK="$(mktemp -d)"; PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"; PGPORT=55500; PORT=3251
export POMS_KEY_DIR="${POMS_KEY_DIR:-$WORK/poms-keys}"   # test servers never write keys into the real home folder
mkdir -p "$OUT"; PIDS=()
killtree() { local c; for c in $(pgrep -P "$1" 2>/dev/null); do killtree "$c"; done; kill "$1" 2>/dev/null; }
kill_ports() { local pid; for pid in $(ss -ltnp 2>/dev/null | grep ":$PORT " | grep -o "pid=[0-9]*" | cut -d= -f2); do kill "$pid" 2>/dev/null; done; }
cleanup() { kill_ports; for p in "${PIDS[@]}"; do killtree "$p"; done; "$PGBIN/pg_ctl" -D "$WORK/pgdata" -m fast stop >/dev/null 2>&1; rm -rf "$WORK"; }
trap cleanup EXIT; kill_ports
rc=0
# 1) in-process suites
(cd "$APP" && env -u POMS_KEY_DIR npx tsx "$E2E/test-eforms-vault-keys.mts" > "$OUT/eforms-vault-keys.txt" 2>&1) || rc=1
(cd "$APP" && npx tsx "$E2E/test-xlsx-safe.mts" > "$OUT/xlsx-safe.txt" 2>&1) || rc=1
(cd "$APP" && npx tsx "$E2E/test-crash-guards.mts" > "$OUT/crash-guards.txt" 2>&1) || rc=1
# 2) production-mode server
if [[ "${SEC_SKIP_BUILD:-}" != 1 || ! -f "$APP/dist/index.html" ]]; then (cd "$APP" && npm run build > "$OUT/build.log" 2>&1) || { echo "build failed"; tail -20 "$OUT/build.log"; exit 1; }; fi
openssl rand -hex 16 > "$WORK/su"; APPPW="$(openssl rand -hex 12)"; KEY="$(openssl rand -hex 16)"
"$PGBIN/initdb" -D "$WORK/pgdata" -U postgres --pwfile="$WORK/su" -E UTF8 --locale=C -A scram-sha-256 >/dev/null
"$PGBIN/pg_ctl" -D "$WORK/pgdata" -o "-p $PGPORT -k $WORK -c listen_addresses=127.0.0.1" -l "$WORK/pg.log" -w start >/dev/null
export PGPASSWORD="$(cat "$WORK/su")"; psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE ROLE poms_app LOGIN PASSWORD '$APPPW'" >/dev/null; psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE DATABASE poms_sec OWNER poms_app" >/dev/null
(cd "$APP" && SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=poms_sec npx tsx scripts/migrate.ts >/dev/null 2>&1) || { echo "migration failed"; exit 1; }
(cd "$APP" && exec env PORT=$PORT HOST=127.0.0.1 NODE_ENV=production SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=poms_sec \
  OFFICE_STORAGE_DIR="$WORK/office" POMS_DISABLE_AUTOMATED_BACKUP=true APP_URL=http://localhost:$PORT BACKUP_ENCRYPTION_KEY="$KEY" EFORMS_VAULT_KEY="$KEY-v" SESSION_SECRET="$KEY-s" POMS_LOGIN_RATE_MAX=500 npx tsx server.ts >"$WORK/server.log" 2>&1) &
PIDS+=($!); for _ in $(seq 1 90); do curl -sf -o /dev/null "http://127.0.0.1:$PORT/api/health" && break; sleep 1; done
curl -sf -o /dev/null "http://127.0.0.1:$PORT/api/health" || { echo "server did not start"; tail -20 "$WORK/server.log"; exit 1; }
B="http://127.0.0.1:$PORT"; mkdir -p "$OUT/screenshots"
node "$E2E/test-completion.mjs" "$B" "$WORK/completion" "$WORK/state.json" > "$OUT/sec-completion.txt" 2>&1 || rc=1
node "$E2E/test-security-api.mjs" "$B" "$WORK/state.json" "$WORK/office" "$APP/dist" > "$OUT/security-api.txt" 2>&1 || rc=1
node "$E2E/pw-csp.mjs" "$B" "$OUT/screenshots" "$WORK/state.json" > "$OUT/pw-csp.txt" 2>&1 || rc=1
node "$E2E/pw-archive.mjs" "$B" "$OUT/screenshots" "$WORK/state.json" "$WORK/completion" > "$OUT/pw-csp-archive.txt" 2>&1 || rc=1
node "$E2E/pw-classic.mjs" "$B" "$OUT/screenshots" "$WORK/state.json" > "$OUT/pw-csp-classic.txt" 2>&1 || rc=1
node "$E2E/pw-bootguard.mjs" "$B" "$OUT/screenshots" > "$OUT/pw-bootguard-prod.txt" 2>&1 || rc=1   # the white-screen guard against the PRODUCTION build and its strict CSP
cp "$WORK/server.log" "$OUT/security-server.log" 2>/dev/null
for f in eforms-vault-keys xlsx-safe crash-guards sec-completion security-api pw-csp pw-csp-archive pw-csp-classic pw-bootguard-prod; do [[ -f "$OUT/$f.txt" ]] && { echo "== $f"; grep -E "^FAIL|passed" "$OUT/$f.txt"; }; done
echo "results: $OUT"; exit $rc
