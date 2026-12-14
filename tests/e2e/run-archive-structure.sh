#!/usr/bin/env bash
# Organised electronic archive (migration 0024): a folder per citizen / ministry, request files with a step log, daily archive, e-form replies, permissions, back-up / restore on another machine, real Chrome.
# Old data is created BEFORE migration 0024 (citizens, ministries, requests, scans) so the back-fill is tested on what an existing office has.
# Usage: tests/e2e/run-archive-structure.sh [results-dir]      Needs: PostgreSQL server binaries, python3, node, google-chrome.
set -uo pipefail
export DOTENV_CONFIG_PATH=/dev/null

APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
E2E="$APP/tests/e2e"
OUT="${1:-$(mktemp -d)}"
WORK="$(mktemp -d)"
export POMS_KEY_DIR="${POMS_KEY_DIR:-$WORK/poms-keys}"
PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
PGPORT=55671
mkdir -p "$OUT/screenshots"
PIDS=()
ONLY="${AS_ONLY:-all}"   # AS_ONLY=api|boot|perf|backup runs one part
want() { [[ $ONLY == all || $ONLY == $1 || ($1 == api && $ONLY == backup) ]]; }

killtree() { local c; for c in $(pgrep -P "$1" 2>/dev/null); do killtree "$c"; done; kill "$1" 2>/dev/null; }
kill_ports() { local p pid; for p in 3671 3672 3673 3674 3675; do for pid in $(ss -ltnp 2>/dev/null | grep ":$p " | grep -o "pid=[0-9]*" | cut -d= -f2); do [[ "$(readlink /proc/$pid/cwd 2>/dev/null)" == "$APP"* ]] && kill "$pid" 2>/dev/null; done; done; }
cleanup() { kill_ports; for p in "${PIDS[@]}"; do killtree "$p"; done; "$PGBIN/pg_ctl" -D "$WORK/pgdata" -m fast stop >/dev/null 2>&1; rm -rf "$WORK"; }
trap cleanup EXIT
kill_ports

openssl rand -hex 16 > "$WORK/su"
APPPW="$(openssl rand -hex 12)"; BKKEY="$(openssl rand -hex 16)"
"$PGBIN/initdb" -D "$WORK/pgdata" -U postgres --pwfile="$WORK/su" -E UTF8 --locale=C -A scram-sha-256 >/dev/null
"$PGBIN/pg_ctl" -D "$WORK/pgdata" -o "-p $PGPORT -k $WORK -c listen_addresses=127.0.0.1" -l "$WORK/pg.log" -w start >/dev/null
export PGPASSWORD="$(cat "$WORK/su")"
psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE ROLE poms_app LOGIN PASSWORD '$APPPW'" >/dev/null
url() { echo "postgres://poms_app:$APPPW@127.0.0.1:$PGPORT/$1"; }

start_server() { # port db [ENV=VALUE ...]   (office folder: $WORK/office-<db>)
  local port=$1 db=$2; shift 2
  if curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$port/"; then echo "port $port is already in use (stale test server?): refusing to run"; exit 2; fi
  psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -tc "SELECT 1 FROM pg_database WHERE datname='$db'" | grep -q 1 || psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE DATABASE $db OWNER poms_app" >/dev/null 2>&1
  migrate_db "$db" || { echo "migration failed ($db)"; return 1; }   # a legacy database gets migration 0024 (and anything newer) here, exactly like an office upgrade
  (cd "$APP" && exec env PORT=$port HOST=127.0.0.1 NODE_ENV=development DISABLE_HMR=true SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT \
    SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$db OFFICE_STORAGE_DIR="$WORK/office-$db" POMS_DISABLE_AUTOMATED_BACKUP=true BACKUP_ENCRYPTION_KEY="$BKKEY" SESSION_SECRET="$BKKEY-s" \
    APP_URL=http://localhost:$port POMS_LOGIN_RATE_MAX=500 "$@" npx tsx server.ts >>"$WORK/server-$port.log" 2>&1) &
  PIDS+=($!)
  for _ in $(seq 1 90); do curl -sf -o /dev/null "http://127.0.0.1:$port/api/health" && return 0; sleep 1; done
  echo "server $port did not start"; tail -20 "$WORK/server-$port.log"; return 1
}
stop_port() { local pid; for pid in $(ss -ltnp 2>/dev/null | grep ":$1 " | grep -o "pid=[0-9]*" | cut -d= -f2); do kill "$pid" 2>/dev/null; done; sleep 1; }
migrate_db() { (cd "$APP" && SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$1 npx tsx scripts/migrate.ts >/dev/null 2>&1); }

rc=0
legacy_schema() { # db n_cit n_min n_req: schema as it was BEFORE migration 0024 (migration folder without 0024) + synthetic legacy rows and the two scan files
  local db=$1
  psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE DATABASE $db OWNER poms_app" >/dev/null 2>&1
  local OLD="$WORK/drizzle-old-$db"; cp -r "$APP/drizzle" "$OLD"; rm -f "$OLD"/0024_*.sql
  python3 - "$OLD/meta/_journal.json" <<'PY'
import json,sys
p=sys.argv[1]; d=json.load(open(p)); d['entries']=[e for e in d['entries'] if int(e['tag'][:4]) < 24]; json.dump(d,open(p,'w'))
PY
  (cd "$APP" && POMS_MIGRATIONS_DIR="$OLD" SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$db npx tsx scripts/migrate.ts >/dev/null 2>&1) || { echo "old migration failed"; exit 1; }
  PGPASSWORD=$APPPW psql -qw -h 127.0.0.1 -p $PGPORT -U poms_app -d $db -v ON_ERROR_STOP=1 -v n_cit=$2 -v n_min=$3 -v n_req=$4 -f "$E2E/lib/archive-structure-legacy.sql" >/dev/null || { echo "legacy seed failed"; exit 1; }
  mkdir -p "$WORK/office-$db/a"; printf '%%PDF-1.4\nsynthetic paper of the citizen\n%%%%EOF\n' > "$WORK/office-$db/a/legacy-paper.pdf"; printf '%%PDF-1.4\nsynthetic reply of the ministry\n%%%%EOF\n' > "$WORK/office-$db/a/legacy-reply.pdf"
}

# ---------------------------------------------------------------- 1) API + Chrome on a legacy database (workers OFF: the suite decides when the back-fill runs)
if want api; then
DB=poms_as; FAIL="$WORK/archive-fail.txt"; NOW="$WORK/archive-now.txt"; : > "$FAIL"; : > "$NOW"
legacy_schema $DB 12 6 10
start_server 3671 $DB POMS_DISABLE_ARCHIVE_STRUCTURE_WORKER=true POMS_DISABLE_REQUEST_ARCHIVE_WORKER=true POMS_TEST_ARCHIVE_FAIL_FILE="$FAIL" POMS_TEST_ARCHIVE_NOW_FILE="$NOW" || exit 1
node "$E2E/test-archive-structure.mjs" http://127.0.0.1:3671 "$(url $DB)" "$WORK/as-state.json" "$FAIL" "$NOW" "$WORK/office-$DB" > "$OUT/archive-structure.txt" 2>&1 || rc=1
[[ -f "$E2E/pw-archive-structure.mjs" ]] && { node "$E2E/pw-archive-structure.mjs" http://127.0.0.1:3671 "$OUT/screenshots" "$WORK/as-state.json" "$(url $DB)" > "$OUT/pw-archive-structure.txt" 2>&1 || rc=1; }
# 4) back-up of this very server restored on ANOTHER machine (new database, new office folder), the file mirror moved with it
if want backup && [[ -f "$E2E/test-archive-structure-backup.mjs" ]]; then
  start_server 3673 poms_as_b POMS_DISABLE_ARCHIVE_STRUCTURE_WORKER=true POMS_DISABLE_REQUEST_ARCHIVE_WORKER=true DMS_BACKUP_DIR="$WORK/mirror-b" || exit 1
  node "$E2E/test-archive-structure-backup.mjs" http://127.0.0.1:3671 "$(url $DB)" "$WORK/office-$DB" http://127.0.0.1:3673 "$(url poms_as_b)" "$WORK/office-poms_as_b" "$WORK/as-state.json" "$WORK/mirror-b" > "$OUT/archive-structure-backup.txt" 2>&1 || rc=1
  stop_port 3673
fi
cp "$WORK/server-3671.log" "$OUT/archive-structure-server.log" 2>/dev/null
stop_port 3671
fi

# ---------------------------------------------------------------- 2) first start after the migration with the workers ON, then a restart: nothing is added twice
if want boot; then
DB2=poms_as_boot
legacy_schema $DB2 150 84 60
start_server 3672 $DB2 POMS_DISABLE_REQUEST_ARCHIVE_WORKER=true || exit 1
node "$E2E/test-archive-structure-boot.mjs" first http://127.0.0.1:3672 "$(url $DB2)" "$WORK/boot-state.json" > "$OUT/archive-structure-boot.txt" 2>&1 || rc=1
stop_port 3672
start_server 3672 $DB2 POMS_DISABLE_REQUEST_ARCHIVE_WORKER=true || exit 1
node "$E2E/test-archive-structure-boot.mjs" again http://127.0.0.1:3672 "$(url $DB2)" "$WORK/boot-state.json" >> "$OUT/archive-structure-boot.txt" 2>&1 || rc=1
stop_port 3672
fi

# ---------------------------------------------------------------- 3) thousands of synthetic records: throughput of the back-fill and the responsiveness of the server while it runs
if want perf && [[ -f "$E2E/test-archive-structure-perf.mjs" ]]; then
DB3=poms_as_perf
legacy_schema $DB3 "${AS_PERF_CITIZENS:-1200}" 84 "${AS_PERF_REQUESTS:-200}"
start_server 3674 $DB3 POMS_DISABLE_ARCHIVE_STRUCTURE_WORKER=true POMS_DISABLE_REQUEST_ARCHIVE_WORKER=true || exit 1
node "$E2E/test-archive-structure-perf.mjs" http://127.0.0.1:3674 "$(url $DB3)" > "$OUT/archive-structure-perf.txt" 2>&1 || rc=1
stop_port 3674
fi

for f in archive-structure pw-archive-structure archive-structure-backup archive-structure-boot archive-structure-perf; do [[ -f "$OUT/$f.txt" ]] && { echo "== $f"; grep -E "^FAIL|passed" "$OUT/$f.txt"; }; done
echo "results: $OUT"
exit $rc
