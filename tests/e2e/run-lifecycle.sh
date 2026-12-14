#!/usr/bin/env bash
# Request lifecycle: registration → request log + direction tab + Smart Archive PDF, legacy back-fill, retry after a failed PDF, permissions, real Chrome. Legacy rows are created BEFORE migration 0022.
# Usage: tests/e2e/run-lifecycle.sh [results-dir]      Needs: PostgreSQL server binaries, python3, node, google-chrome.
set -uo pipefail
# a developer's .env must never leak into test/preview servers (dotenv would fill secrets, ADMIN_PASSCODE, FORCE_HTTPS… the script does not set): ignore it
export DOTENV_CONFIG_PATH=/dev/null

APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
E2E="$APP/tests/e2e"
OUT="${1:-$(mktemp -d)}"
WORK="$(mktemp -d)"
export POMS_KEY_DIR="${POMS_KEY_DIR:-$WORK/poms-keys}"   # test servers never write backup keys into the real home folder (~/.local/share/poms/keys)
PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
PGPORT=55661
LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
mkdir -p "$OUT/screenshots"
PIDS=()

killtree() { local c; for c in $(pgrep -P "$1" 2>/dev/null); do killtree "$c"; done; kill "$1" 2>/dev/null; }
# test servers are killed by process tree AND by listening port (only processes started from this worktree), so none can outlive a run
kill_ports() { local p pid; for p in 3661 3662; do for pid in $(ss -ltnp 2>/dev/null | grep ":$p " | grep -o "pid=[0-9]*" | cut -d= -f2); do [[ "$(readlink /proc/$pid/cwd 2>/dev/null)" == "$APP"* ]] && kill "$pid" 2>/dev/null; done; done; }
cleanup() {
  kill_ports
  for p in "${PIDS[@]}"; do killtree "$p"; done
  "$PGBIN/pg_ctl" -D "$WORK/pgdata" -m fast stop >/dev/null 2>&1
  rm -rf "$WORK"
}
trap cleanup EXIT
kill_ports

openssl rand -hex 16 > "$WORK/su"
APPPW="$(openssl rand -hex 12)"
"$PGBIN/initdb" -D "$WORK/pgdata" -U postgres --pwfile="$WORK/su" -E UTF8 --locale=C -A scram-sha-256 >/dev/null
"$PGBIN/pg_ctl" -D "$WORK/pgdata" -o "-p $PGPORT -k $WORK -c listen_addresses=127.0.0.1" -l "$WORK/pg.log" -w start >/dev/null
export PGPASSWORD="$(cat "$WORK/su")"
psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE ROLE poms_app LOGIN PASSWORD '$APPPW'" >/dev/null

start_server() { # port db host extra-env...
  local port=$1 db=$2 host=$3; shift 3
  if curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$port/"; then echo "port $port is already in use (stale test server?): refusing to run"; exit 2; fi
  psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE DATABASE $db OWNER poms_app" >/dev/null 2>&1
  (cd "$APP" && SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$db npx tsx scripts/migrate.ts >/dev/null 2>&1)
  (cd "$APP" && exec env PORT=$port HOST=$host NODE_ENV=development DISABLE_HMR=true SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT \
    SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$db OFFICE_STORAGE_DIR="$WORK/office-$db" POMS_DISABLE_AUTOMATED_BACKUP=true \
    APP_URL=http://localhost:$port "$@" npx tsx server.ts >"$WORK/server-$port.log" 2>&1) &
  PIDS+=($!)
  for _ in $(seq 1 60); do curl -sf -o /dev/null "http://127.0.0.1:$port/api/health" && return 0; sleep 1; done
  echo "server $port did not start"; tail -20 "$WORK/server-$port.log"; return 1
}

rc=0
FAILFILE="$WORK/archive-fail.txt"
legacy_schema() { # $1 db: schema as it was BEFORE migration 0022 (migration folder without 0022) + synthetic legacy requests
  psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE DATABASE $1 OWNER poms_app" >/dev/null 2>&1
  local OLD="$WORK/drizzle-old-$1"; cp -r "$APP/drizzle" "$OLD"; rm -f "$OLD"/0022_*.sql
  python3 - "$OLD/meta/_journal.json" <<'PY'
import json,sys
p=sys.argv[1]; d=json.load(open(p)); d['entries']=[e for e in d['entries'] if int(e['tag'][:4]) < 22]; json.dump(d,open(p,'w'))
PY
  (cd "$APP" && POMS_MIGRATIONS_DIR="$OLD" SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$1 npx tsx scripts/migrate.ts >/dev/null 2>&1) || { echo "old migration failed"; exit 1; }
  PGPASSWORD=$APPPW psql -qw -h 127.0.0.1 -p $PGPORT -U poms_app -d $1 -v ON_ERROR_STOP=1 -f "$E2E/lib/lifecycle-legacy.sql" >/dev/null || { echo "legacy seed failed"; exit 1; }
}
DB=poms_life
legacy_schema $DB
PGURL="postgres://poms_app:$APPPW@127.0.0.1:$PGPORT/$DB"
# phase 1: the background worker is OFF so the suite decides when the back-fill runs; the failure file lets the suite break PDF creation / saving on purpose (non-production only)
start_server 3661 $DB 127.0.0.1 POMS_DISABLE_REQUEST_ARCHIVE_WORKER=true POMS_DISABLE_ARCHIVE_STRUCTURE_WORKER=true POMS_TEST_REQUEST_ARCHIVE_FAIL_FILE="$FAILFILE" POMS_LOGIN_RATE_MAX=300
node "$E2E/test-request-lifecycle.mjs" http://127.0.0.1:3661 "$PGURL" "$WORK/life-state.json" "$FAILFILE" > "$OUT/lifecycle.txt" 2>&1 || rc=1
[[ -f "$E2E/pw-request-lifecycle.mjs" ]] && { node "$E2E/pw-request-lifecycle.mjs" http://127.0.0.1:3661 "$OUT/screenshots" "$WORK/life-state.json" "$PGURL" > "$OUT/pw-lifecycle.txt" 2>&1 || rc=1; }
# phase 2: a second legacy database with the worker ON: the start-up back-fill archives the old requests by itself, exactly once
if [[ -z "${LIFE_SKIP_BOOT:-}" ]]; then
DB2=poms_life_boot
legacy_schema $DB2
start_server 3662 $DB2 127.0.0.1 POMS_LOGIN_RATE_MAX=300 POMS_DISABLE_ARCHIVE_STRUCTURE_WORKER=true
PGURL2="postgres://poms_app:$APPPW@127.0.0.1:$PGPORT/$DB2"
node "$E2E/test-request-lifecycle-boot.mjs" http://127.0.0.1:3662 "$PGURL2" > "$OUT/lifecycle-boot.txt" 2>&1 || rc=1
fi
for f in lifecycle pw-lifecycle lifecycle-boot; do [[ -f "$OUT/$f.txt" ]] && { echo "== $f"; grep -E "^FAIL|passed" "$OUT/$f.txt"; }; done
echo "results: $OUT"
exit $rc
