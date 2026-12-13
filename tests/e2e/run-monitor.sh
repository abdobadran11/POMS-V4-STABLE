#!/usr/bin/env bash
# T06 Monitor publisher on throw-away databases, synthetic data only: unit tests (privacy, Cairo days, key custody, vendored HPKE, no network code), the publisher against PostgreSQL with the REAL consumer opening every envelope
# (enrolment, revoke, hold, terminal reissue, single writer, rollback), the owner's HTTP API, and the owner's panel in Chrome.
# Usage: tests/e2e/run-monitor.sh [results-dir]      Needs: PostgreSQL server binaries, node, google-chrome. Never touches port 5432 or an office database.
set -uo pipefail
export DOTENV_CONFIG_PATH=/dev/null
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
E2E="$APP/tests/e2e"
OUT="${1:-$(mktemp -d)}"
WORK="$(mktemp -d)"
export POMS_KEY_DIR="$WORK/poms-keys"
PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
PGPORT=55494; PORT=3251
mkdir -p "$OUT/screenshots"
PIDS=()
killtree() { local c; for c in $(pgrep -P "$1" 2>/dev/null); do killtree "$c"; done; kill "$1" 2>/dev/null; }
kill_ports() { local pid; for pid in $(ss -ltnp 2>/dev/null | grep -E ":($PORT) " | grep -o "pid=[0-9]*" | cut -d= -f2); do [[ "$(readlink /proc/$pid/cwd 2>/dev/null)" == "$APP"* ]] && kill "$pid"; done; }
cleanup() { kill_ports; for p in "${PIDS[@]}"; do killtree "$p"; done; "$PGBIN/pg_ctl" -D "$WORK/pgdata" -m fast stop >/dev/null 2>&1; rm -rf "$WORK"; }
trap cleanup EXIT
kill_ports
curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/" && { echo "port $PORT is already in use (stale test server?): refusing to run"; exit 2; }

openssl rand -hex 16 > "$WORK/su"; APPPW="$(openssl rand -hex 12)"
"$PGBIN/initdb" -D "$WORK/pgdata" -U postgres --pwfile="$WORK/su" -E UTF8 --locale=C -A scram-sha-256 >/dev/null
"$PGBIN/pg_ctl" -D "$WORK/pgdata" -o "-p $PGPORT -k $WORK -c listen_addresses=127.0.0.1" -l "$WORK/pg.log" -w start >/dev/null
export PGPASSWORD="$(cat "$WORK/su")"
psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE ROLE poms_app LOGIN PASSWORD '$APPPW'" >/dev/null
migrate() { psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE DATABASE $1 OWNER poms_app" >/dev/null && (cd "$APP" && SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$1 npx tsx scripts/migrate.ts >/dev/null 2>&1) || { echo "migration of $1 failed"; exit 1; }; }
migrate poms_mon_pub; migrate poms_mon_api
(cd "$APP" && exec env PORT=$PORT HOST=127.0.0.1 NODE_ENV=development DISABLE_HMR=true SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=poms_mon_api POMS_LOGIN_RATE_MAX=500 \
  OFFICE_STORAGE_DIR="$WORK/office" POMS_DISABLE_AUTOMATED_BACKUP=true APP_URL=http://localhost:$PORT POMS_TLS_DIR="$WORK/tls" POMS_MONITOR_OUT_DIR="$WORK/monitor-out" POMS_MONITOR_TICK_MS=1000 \
  npx tsx server.ts >"$WORK/server.log" 2>&1) &
PIDS+=($!)
for _ in $(seq 1 60); do curl -sf -o /dev/null "http://127.0.0.1:$PORT/api/health" && break; sleep 1; done
curl -sf -o /dev/null "http://127.0.0.1:$PORT/api/health" || { echo "server did not start"; tail -20 "$WORK/server.log"; exit 1; }
MPW="m$(openssl rand -hex 10)"
curl -s -X POST -H 'Content-Type: application/json' -H 'X-Requested-With: XMLHttpRequest' -d "{\"username\":\"boss\",\"password\":\"$MPW\",\"fullName\":\"المدير العام\"}" "http://127.0.0.1:$PORT/api/auth/setup-admin" >/dev/null
echo "{\"user\":\"boss\",\"pass\":\"$MPW\"}" > "$WORK/state.json"
PGURL_PUB="postgres://poms_app:$APPPW@127.0.0.1:$PGPORT/poms_mon_pub"; PGURL_API="postgres://poms_app:$APPPW@127.0.0.1:$PGPORT/poms_mon_api"

rc=0
node --import tsx "$E2E/test-monitor-math.mts" > "$OUT/monitor-math.txt" 2>&1 || rc=1
(cd "$APP" && node --import tsx "$E2E/test-monitor-publisher.mts" "$PGURL_PUB") > "$OUT/monitor-publisher.txt" 2>&1 || rc=1
node "$E2E/test-monitor.mjs" "http://127.0.0.1:$PORT" "$PGURL_API" "$WORK/state.json" "$WORK/monitor-out" "$POMS_KEY_DIR" > "$OUT/monitor-api.txt" 2>&1 || rc=1
node "$E2E/pw-monitor.mjs" "http://127.0.0.1:$PORT" "$OUT/screenshots" "$WORK/state.json" "$PGURL_API" "$WORK/monitor-out" "$POMS_KEY_DIR" > "$OUT/pw-monitor.txt" 2>&1 || rc=1
for f in monitor-math monitor-publisher monitor-api pw-monitor; do [[ -f "$OUT/$f.txt" ]] && { echo "== $f"; grep -E "^FAIL|passed" "$OUT/$f.txt"; }; done
cp "$WORK/server.log" "$OUT/server.log" 2>/dev/null
echo "results: $OUT"
exit $rc
