#!/usr/bin/env bash
# Print centre (migration 0026): unit tests (sanitiser, numbering, fields, bidi, PDF layout), API + PostgreSQL (permissions, audit, one archive copy, copies, numbering under concurrency),
# real Chrome (typing, formatting, fields, autosave, preview + print PDF content, Word export, archive link, tour) and the editor on Firefox and WebKit (Playwright).
# Usage: tests/e2e/run-print.sh [results-dir]      Needs: PostgreSQL server binaries, node, google-chrome; Firefox + WebKit through `npx playwright install firefox webkit` (skipped with a note when absent unless PRINT_REQUIRE_BROWSERS=1).
set -uo pipefail
export DOTENV_CONFIG_PATH=/dev/null

APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
E2E="$APP/tests/e2e"
OUT="${1:-$(mktemp -d)}"
WORK="$(mktemp -d)"
export POMS_KEY_DIR="${POMS_KEY_DIR:-$WORK/poms-keys}"
PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
PGPORT=55691; PORT=3691
mkdir -p "$OUT/screenshots"
PIDS=()
ONLY="${PRINT_ONLY:-all}"   # PRINT_ONLY=units|api|chrome|browsers runs one part
want() { [[ $ONLY == all || $ONLY == $1 ]]; }

killtree() { local c; for c in $(pgrep -P "$1" 2>/dev/null); do killtree "$c"; done; kill "$1" 2>/dev/null; }
kill_ports() { local p pid; for p in $PORT; do for pid in $(ss -ltnp 2>/dev/null | grep ":$p " | grep -o "pid=[0-9]*" | cut -d= -f2); do [[ "$(readlink /proc/$pid/cwd 2>/dev/null)" == "$APP"* ]] && kill "$pid" 2>/dev/null; done; done; }
cleanup() { kill_ports; for p in "${PIDS[@]}"; do killtree "$p"; done; "$PGBIN/pg_ctl" -D "$WORK/pgdata" -m fast stop >/dev/null 2>&1; rm -rf "$WORK"; }
trap cleanup EXIT
kill_ports
rc=0

# ---------------------------------------------------------------- 1) unit tests (no database)
if want units; then
  (cd "$APP" && npx tsx "$E2E/test-print-units.mts") > "$OUT/print-units.txt" 2>&1 || rc=1
fi

if want api || want chrome || want browsers; then
openssl rand -hex 16 > "$WORK/su"
APPPW="$(openssl rand -hex 12)"; BKKEY="$(openssl rand -hex 16)"
"$PGBIN/initdb" -D "$WORK/pgdata" -U postgres --pwfile="$WORK/su" -E UTF8 --locale=C -A scram-sha-256 >/dev/null
"$PGBIN/pg_ctl" -D "$WORK/pgdata" -o "-p $PGPORT -k $WORK -c listen_addresses=127.0.0.1" -l "$WORK/pg.log" -w start >/dev/null
export PGPASSWORD="$(cat "$WORK/su")"
psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE ROLE poms_app LOGIN PASSWORD '$APPPW'" >/dev/null
url() { echo "postgres://poms_app:$APPPW@127.0.0.1:$PGPORT/$1"; }
start_server() { # db [ENV=VALUE ...]
  local db=$1; shift
  if curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/"; then echo "port $PORT is already in use (stale test server?): refusing to run"; exit 2; fi
  psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE DATABASE $db OWNER poms_app" >/dev/null 2>&1
  (cd "$APP" && SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$db npx tsx scripts/migrate.ts >/dev/null 2>&1) || { echo "migration failed"; return 1; }
  (cd "$APP" && exec env PORT=$PORT HOST=127.0.0.1 NODE_ENV=development DISABLE_HMR=true SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT \
    SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$db OFFICE_STORAGE_DIR="$WORK/office-$db" POMS_DISABLE_AUTOMATED_BACKUP=true BACKUP_ENCRYPTION_KEY="$BKKEY" SESSION_SECRET="$BKKEY-s" \
    APP_URL=http://localhost:$PORT POMS_LOGIN_RATE_MAX=500 POMS_DISABLE_ARCHIVE_STRUCTURE_WORKER=true POMS_DISABLE_REQUEST_ARCHIVE_WORKER=true "$@" npx tsx server.ts >>"$WORK/server-$PORT.log" 2>&1) &
  PIDS+=($!)
  for _ in $(seq 1 90); do curl -sf -o /dev/null "http://127.0.0.1:$PORT/api/health" && return 0; sleep 1; done
  echo "server did not start"; tail -20 "$WORK/server-$PORT.log"; return 1
}
stop_port() { local pid; for pid in $(ss -ltnp 2>/dev/null | grep ":$1 " | grep -o "pid=[0-9]*" | cut -d= -f2); do kill "$pid" 2>/dev/null; done; sleep 1; }

# ---------------------------------------------------------------- 2) API + PostgreSQL
if want api; then
  start_server poms_print_api || exit 1
  node "$E2E/test-print.mjs" http://127.0.0.1:$PORT "$(url poms_print_api)" "$WORK/api-state.json" > "$OUT/print-api.txt" 2>&1 || rc=1
  cp "$WORK/server-$PORT.log" "$OUT/print-api-server.log" 2>/dev/null
  stop_port $PORT
fi

# ---------------------------------------------------------------- 3) real Chrome, then Firefox / WebKit (editor), on a fresh database
if want chrome || want browsers; then
  if want chrome && [[ -f "$E2E/pw-print.mjs" ]]; then
    start_server poms_print_ui || exit 1
    node "$E2E/pw-print.mjs" http://127.0.0.1:$PORT "$OUT/screenshots" "$(url poms_print_ui)" > "$OUT/pw-print.txt" 2>&1 || rc=1
    cp "$WORK/server-$PORT.log" "$OUT/print-ui-server.log" 2>/dev/null
    stop_port $PORT
  fi
  # Firefox / WebKit get their own fresh database (the suite creates its own administrator)
  if want browsers && [[ -f "$E2E/pw-print-browsers.mjs" ]]; then
    start_server poms_print_br || exit 1
    node "$E2E/pw-print-browsers.mjs" http://127.0.0.1:$PORT "$OUT/screenshots" "$(url poms_print_br)" > "$OUT/pw-print-browsers.txt" 2>&1 || rc=1
    cp "$WORK/server-$PORT.log" "$OUT/print-br-server.log" 2>/dev/null
    stop_port $PORT
  fi
fi
fi

for f in print-units print-api pw-print pw-print-browsers; do [[ -f "$OUT/$f.txt" ]] && { echo "== $f"; grep -E "^FAIL|passed|SKIP" "$OUT/$f.txt"; }; done
echo "results: $OUT"
exit $rc
