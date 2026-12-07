#!/usr/bin/env bash
# Electronic forms (Google Sheets) suites on throwaway databases: API (permissions, sync, idempotency, offline, conversion, audit), real Chrome UI (desktop + phone, light + dark), performance at 100 / 1,000 / 10,000 rows.
# Google is NEVER contacted: tests/e2e/lib/google-mock.mjs plays Token + Sheets API on 127.0.0.1:3399 (the server is pointed at it through POMS_GOOGLE_TOKEN_URL / POMS_GOOGLE_SHEETS_BASE).
# Usage: tests/e2e/run-eforms.sh [results-dir]      Needs: PostgreSQL server binaries, node, google-chrome.
set -uo pipefail
export DOTENV_CONFIG_PATH=/dev/null
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; E2E="$APP/tests/e2e"
OUT="${1:-$(mktemp -d)}"; WORK="$(mktemp -d)"; PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"; PGPORT=55495; MOCK=3399
mkdir -p "$OUT/screenshots"; PIDS=()
killtree() { local c; for c in $(pgrep -P "$1" 2>/dev/null); do killtree "$c"; done; kill "$1" 2>/dev/null; }
kill_ports() { local p pid; for p in 3240 3241 3242 $MOCK; do for pid in $(ss -ltnp 2>/dev/null | grep ":$p " | grep -o "pid=[0-9]*" | cut -d= -f2); do [[ "$(readlink /proc/$pid/cwd 2>/dev/null)" == "$APP"* ]] && kill "$pid" 2>/dev/null; done; done; }
cleanup() { kill_ports; for p in "${PIDS[@]}"; do killtree "$p"; done; "$PGBIN/pg_ctl" -D "$WORK/pgdata" -m fast stop >/dev/null 2>&1; rm -rf "$WORK"; }
trap cleanup EXIT; kill_ports

openssl rand -hex 16 > "$WORK/su"; APPPW="$(openssl rand -hex 12)"
"$PGBIN/initdb" -D "$WORK/pgdata" -U postgres --pwfile="$WORK/su" -E UTF8 --locale=C -A scram-sha-256 >/dev/null
"$PGBIN/pg_ctl" -D "$WORK/pgdata" -o "-p $PGPORT -k $WORK -c listen_addresses=127.0.0.1" -l "$WORK/pg.log" -w start >/dev/null
export PGPASSWORD="$(cat "$WORK/su")"; psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE ROLE poms_app LOGIN PASSWORD '$APPPW'" >/dev/null

if curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$MOCK/"; then echo "port $MOCK is already in use: refusing to run"; exit 2; fi
node "$E2E/lib/google-mock.mjs" $MOCK > "$WORK/mock.log" 2>&1 & PIDS+=($!)
for _ in $(seq 1 20); do curl -s -o /dev/null "http://127.0.0.1:$MOCK/" && break; sleep 0.3; done

start_server() { # port db extra-env...
  local port=$1 db=$2; shift 2
  if curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$port/"; then echo "port $port is already in use (stale test server?): refusing to run"; exit 2; fi
  psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE DATABASE $db OWNER poms_app" >/dev/null 2>&1
  (cd "$APP" && SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$db npx tsx scripts/migrate.ts >/dev/null 2>&1) || { echo "migration failed ($db)"; return 1; }
  (cd "$APP" && exec env PORT=$port HOST=127.0.0.1 NODE_ENV=development DISABLE_HMR=true SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$db \
    OFFICE_STORAGE_DIR="$WORK/office-$db" POMS_DISABLE_AUTOMATED_BACKUP=true APP_URL=http://localhost:$port EFORMS_VAULT_KEY="$(openssl rand -hex 32)" \
    POMS_GOOGLE_TOKEN_URL="http://127.0.0.1:$MOCK/token" POMS_GOOGLE_SHEETS_BASE="http://127.0.0.1:$MOCK/v4" POMS_LOGIN_RATE_MAX=300 "$@" npx tsx server.ts >"$WORK/server-$port.log" 2>&1) &
  PIDS+=($!)
  for _ in $(seq 1 60); do curl -sf -o /dev/null "http://127.0.0.1:$port/api/health" && return 0; sleep 1; done
  echo "server $port did not start"; tail -20 "$WORK/server-$port.log"; return 1
}
url() { echo "postgres://poms_app:$APPPW@127.0.0.1:$PGPORT/$1"; }
rc=0
# 1) API: a fast scheduler tick so the periodic sync and its back-off can be observed in seconds
ONLY="${EF_ONLY:-all}"   # EF_ONLY=api|ui|perf runs one suite
if [[ $ONLY == all || $ONLY == api ]]; then start_server 3240 poms_ef_api POMS_EFORMS_TICK_MS=1500 || exit 1
node "$E2E/test-eforms.mjs" http://127.0.0.1:3240 "$(url poms_ef_api)" "http://127.0.0.1:$MOCK" "$WORK/server-3240.log" > "$OUT/eforms.txt" 2>&1 || rc=1
cp "$WORK/server-3240.log" "$OUT/eforms-server.log" 2>/dev/null; fi
# 2) real Chrome (desktop + phone, light + dark)
if [[ -f "$E2E/pw-eforms.mjs" && ( $ONLY == all || $ONLY == ui ) ]]; then start_server 3241 poms_ef_ui POMS_EFORMS_SCHEDULER=off || exit 1
  node "$E2E/pw-eforms.mjs" http://127.0.0.1:3241 "$OUT/screenshots" "$(url poms_ef_ui)" "http://127.0.0.1:$MOCK" > "$OUT/pw-eforms.txt" 2>&1 || rc=1; fi
# 3) performance (synthetic 100 / 1,000 / 10,000 rows)
if [[ -f "$E2E/pw-eforms-perf.mjs" && ( $ONLY == all || $ONLY == perf ) ]]; then start_server 3242 poms_ef_perf POMS_EFORMS_SCHEDULER=off || exit 1
  node "$E2E/pw-eforms-perf.mjs" http://127.0.0.1:3242 "$OUT/screenshots" "$(url poms_ef_perf)" "http://127.0.0.1:$MOCK" > "$OUT/pw-eforms-perf.txt" 2>&1 || rc=1; fi
for f in eforms pw-eforms pw-eforms-perf; do [[ -f "$OUT/$f.txt" ]] && { echo "== $f"; grep -E "^FAIL|passed" "$OUT/$f.txt"; }; done
echo "results: $OUT"; exit $rc
