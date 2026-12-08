#!/usr/bin/env bash
# Connectivity suite on a throwaway database: five employees on five devices at the same time (sessions, permissions, parallel writes, audit) and the Network screen's failure messages in real Chrome.
# Usage: tests/e2e/run-connectivity.sh [results-dir]      Needs: PostgreSQL server binaries, node, google-chrome. Synthetic data only; never touches port 5432 or an office database.
set -uo pipefail
export DOTENV_CONFIG_PATH=/dev/null
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
E2E="$APP/tests/e2e"
OUT="${1:-$(mktemp -d)}"
WORK="$(mktemp -d)"
export POMS_KEY_DIR="${POMS_KEY_DIR:-$WORK/poms-keys}"
PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
PGPORT=55495; PORT=3239
mkdir -p "$OUT/screenshots"
PIDS=()
killtree() { local c; for c in $(pgrep -P "$1" 2>/dev/null); do killtree "$c"; done; kill "$1" 2>/dev/null; }
# only processes started from THIS worktree are ever stopped
kill_ports() { local pid; for pid in $(ss -ltnp 2>/dev/null | grep ":$PORT " | grep -o "pid=[0-9]*" | cut -d= -f2); do [[ "$(readlink /proc/$pid/cwd 2>/dev/null)" == "$APP"* ]] && kill "$pid"; done; }
cleanup() { kill_ports; for p in "${PIDS[@]}"; do killtree "$p"; done; "$PGBIN/pg_ctl" -D "$WORK/pgdata" -m fast stop >/dev/null 2>&1; rm -rf "$WORK"; }
trap cleanup EXIT
kill_ports
curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/" && { echo "port $PORT is already in use (stale test server?): refusing to run"; exit 2; }

openssl rand -hex 16 > "$WORK/su"; APPPW="$(openssl rand -hex 12)"
"$PGBIN/initdb" -D "$WORK/pgdata" -U postgres --pwfile="$WORK/su" -E UTF8 --locale=C -A scram-sha-256 >/dev/null
"$PGBIN/pg_ctl" -D "$WORK/pgdata" -o "-p $PGPORT -k $WORK -c listen_addresses=127.0.0.1" -l "$WORK/pg.log" -w start >/dev/null
export PGPASSWORD="$(cat "$WORK/su")"
psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE ROLE poms_app LOGIN PASSWORD '$APPPW'" >/dev/null
DB=poms_conn; psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE DATABASE $DB OWNER poms_app" >/dev/null
(cd "$APP" && SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$DB npx tsx scripts/migrate.ts >/dev/null 2>&1) || { echo "migration failed"; exit 1; }
(cd "$APP" && exec env PORT=$PORT HOST=127.0.0.1 NODE_ENV=development DISABLE_HMR=true SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$DB \
  OFFICE_STORAGE_DIR="$WORK/office-$DB" POMS_DISABLE_AUTOMATED_BACKUP=true APP_URL=http://localhost:$PORT POMS_TLS_DIR="$WORK/tls" \
  npx tsx server.ts >"$WORK/server.log" 2>&1) &
PIDS+=($!)
for _ in $(seq 1 60); do curl -sf -o /dev/null "http://127.0.0.1:$PORT/api/health" && break; sleep 1; done
curl -sf -o /dev/null "http://127.0.0.1:$PORT/api/health" || { echo "server did not start"; tail -20 "$WORK/server.log"; exit 1; }
PGURL="postgres://poms_app:$APPPW@127.0.0.1:$PGPORT/$DB"

rc=0
node "$E2E/test-multiuser.mjs" "http://127.0.0.1:$PORT" "$PGURL" "$WORK/state.json" > "$OUT/multiuser.txt" 2>&1 || rc=1
node "$E2E/pw-connectivity.mjs" "http://127.0.0.1:$PORT" "$OUT/screenshots" "$WORK/state.json" > "$OUT/pw-connectivity.txt" 2>&1 || rc=1
for f in multiuser pw-connectivity; do [[ -f "$OUT/$f.txt" ]] && { echo "== $f"; grep -E "^FAIL|passed" "$OUT/$f.txt"; }; done
cp "$WORK/server.log" "$OUT/server.log" 2>/dev/null
echo "results: $OUT"
exit $rc
