#!/usr/bin/env bash
# Functional integration suite on a throwaway database: citizens, requests, ministries, trash, employees, permissions, audit, letters, settings, dashboard, WhatsApp, backup - all through the real API with synthetic data.
# Usage: tests/e2e/run-connectivity.sh [results-dir]      Needs: PostgreSQL server binaries, node, google-chrome. Synthetic data only; never touches port 5432 or an office database.
set -uo pipefail
export DOTENV_CONFIG_PATH=/dev/null
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
E2E="$APP/tests/e2e"
OUT="${1:-$(mktemp -d)}"
WORK="$(mktemp -d)"
export POMS_KEY_DIR="${POMS_KEY_DIR:-$WORK/poms-keys}"
PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
PGPORT=55493; PORT=3241; PORT2=3242; PORT3=3243
mkdir -p "$OUT/screenshots"
PIDS=()
killtree() { local c; for c in $(pgrep -P "$1" 2>/dev/null); do killtree "$c"; done; kill "$1" 2>/dev/null; }
# only processes started from THIS worktree are ever stopped
kill_ports() { local pid; for pid in $(ss -ltnp 2>/dev/null | grep -E ":($PORT|$PORT2|$PORT3) " | grep -o "pid=[0-9]*" | cut -d= -f2); do [[ "$(readlink /proc/$pid/cwd 2>/dev/null)" == "$APP"* ]] && kill "$pid"; done; }
cleanup() { kill_ports; for p in "${PIDS[@]}"; do killtree "$p"; done; "$PGBIN/pg_ctl" -D "$WORK/pgdata" -m fast stop >/dev/null 2>&1; rm -rf "$WORK"; }
trap cleanup EXIT
kill_ports
curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/" && { echo "port $PORT is already in use (stale test server?): refusing to run"; exit 2; }

openssl rand -hex 16 > "$WORK/su"; APPPW="$(openssl rand -hex 12)"
"$PGBIN/initdb" -D "$WORK/pgdata" -U postgres --pwfile="$WORK/su" -E UTF8 --locale=C -A scram-sha-256 >/dev/null
"$PGBIN/pg_ctl" -D "$WORK/pgdata" -o "-p $PGPORT -k $WORK -c listen_addresses=127.0.0.1" -l "$WORK/pg.log" -w start >/dev/null
export PGPASSWORD="$(cat "$WORK/su")"
psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE ROLE poms_app LOGIN PASSWORD '$APPPW'" >/dev/null
DB=poms_func; psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE DATABASE $DB OWNER poms_app" >/dev/null
(cd "$APP" && SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$DB npx tsx scripts/migrate.ts >/dev/null 2>&1) || { echo "migration failed"; exit 1; }
(cd "$APP" && exec env PORT=$PORT HOST=127.0.0.1 NODE_ENV=development DISABLE_HMR=true SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$DB \
  OFFICE_STORAGE_DIR="$WORK/office-$DB" POMS_DISABLE_AUTOMATED_BACKUP=true APP_URL=http://localhost:$PORT POMS_TLS_DIR="$WORK/tls" \
  npx tsx server.ts >"$WORK/server.log" 2>&1) &
PIDS+=($!)
for _ in $(seq 1 60); do curl -sf -o /dev/null "http://127.0.0.1:$PORT/api/health" && break; sleep 1; done
curl -sf -o /dev/null "http://127.0.0.1:$PORT/api/health" || { echo "server did not start"; tail -20 "$WORK/server.log"; exit 1; }
# second server on its own database for the WebSocket suite (it creates its own administrator)
DB2=poms_ws; psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE DATABASE $DB2 OWNER poms_app" >/dev/null
(cd "$APP" && SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$DB2 npx tsx scripts/migrate.ts >/dev/null 2>&1) || { echo "migration 2 failed"; exit 1; }
(cd "$APP" && exec env PORT=$PORT2 HOST=127.0.0.1 NODE_ENV=development DISABLE_HMR=true SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$DB2 \
  OFFICE_STORAGE_DIR="$WORK/office-$DB2" POMS_DISABLE_AUTOMATED_BACKUP=true APP_URL=http://localhost:$PORT2 POMS_TLS_DIR="$WORK/tls2" \
  npx tsx server.ts >"$WORK/server2.log" 2>&1) &
PIDS+=($!)
for _ in $(seq 1 60); do curl -sf -o /dev/null "http://127.0.0.1:$PORT2/api/health" && break; sleep 1; done
curl -sf -o /dev/null "http://127.0.0.1:$PORT2/api/health" || { echo "server 2 did not start"; tail -20 "$WORK/server2.log"; exit 1; }
PGURL="postgres://poms_app:$APPPW@127.0.0.1:$PGPORT/$DB"
# third server on its own database for the T03 missions, T04 presence and T05 report suites (the sign-in limit is raised for this throw-away server only; the first server keeps the real 20): its own administrator and its own sign-in rate limiter (the first server's 20-per-window limit is nearly used up by the functional suite)
DB3=poms_missions; psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE DATABASE $DB3 OWNER poms_app" >/dev/null
(cd "$APP" && SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$DB3 npx tsx scripts/migrate.ts >/dev/null 2>&1) || { echo "migration 3 failed"; exit 1; }
(cd "$APP" && exec env PORT=$PORT3 HOST=127.0.0.1 NODE_ENV=development DISABLE_HMR=true SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$DB3 POMS_LOGIN_RATE_MAX=500 \
  OFFICE_STORAGE_DIR="$WORK/office-$DB3" POMS_DISABLE_AUTOMATED_BACKUP=true APP_URL=http://localhost:$PORT3 POMS_TLS_DIR="$WORK/tls3" \
  npx tsx server.ts >"$WORK/server3.log" 2>&1) &
PIDS+=($!)
for _ in $(seq 1 60); do curl -sf -o /dev/null "http://127.0.0.1:$PORT3/api/health" && break; sleep 1; done
curl -sf -o /dev/null "http://127.0.0.1:$PORT3/api/health" || { echo "server 3 did not start"; tail -20 "$WORK/server3.log"; exit 1; }
MPW="m$(openssl rand -hex 10)"
curl -s -X POST -H 'Content-Type: application/json' -H 'X-Requested-With: XMLHttpRequest' -d "{\"username\":\"boss\",\"password\":\"$MPW\",\"fullName\":\"المدير العام\"}" "http://127.0.0.1:$PORT3/api/auth/setup-admin" >/dev/null
echo "{\"user\":\"boss\",\"pass\":\"$MPW\"}" > "$WORK/state-missions.json"
PGURL3="postgres://poms_app:$APPPW@127.0.0.1:$PGPORT/$DB3"

rc=0
node "$E2E/test-functional.mjs" "http://127.0.0.1:$PORT" "$PGURL" "$WORK/state.json" > "$OUT/functional.txt" 2>&1 || rc=1
node "$E2E/test-missions.mjs" "http://127.0.0.1:$PORT3" "$PGURL3" "$WORK/state-missions.json" > "$OUT/missions.txt" 2>&1 || rc=1
node "$E2E/pw-functional.mjs" "http://127.0.0.1:$PORT" "$OUT/screenshots" "$WORK/state.json" > "$OUT/pw-functional.txt" 2>&1 || rc=1
node "$E2E/pw-missions.mjs" "http://127.0.0.1:$PORT3" "$OUT/screenshots" "$WORK/state-missions.json" > "$OUT/pw-missions.txt" 2>&1 || rc=1
node "$E2E/test-presence.mjs" "http://127.0.0.1:$PORT3" "$PGURL3" "$WORK/state-missions.json" > "$OUT/presence.txt" 2>&1 || rc=1
node "$E2E/pw-presence.mjs" "http://127.0.0.1:$PORT3" "$OUT/screenshots" "$WORK/state-missions.json" > "$OUT/pw-presence.txt" 2>&1 || rc=1
node "$E2E/test-report.mjs" "http://127.0.0.1:$PORT3" "$PGURL3" "$WORK/state-missions.json" > "$OUT/report.txt" 2>&1 || rc=1
node "$E2E/pw-report.mjs" "http://127.0.0.1:$PORT3" "$OUT/screenshots" "$WORK/state-missions.json" "$PGURL3" > "$OUT/pw-report.txt" 2>&1 || rc=1
node "$E2E/test-report-history.mjs" "http://127.0.0.1:$PORT3" "$PGURL3" "$WORK/state-missions.json" > "$OUT/report-history.txt" 2>&1 || rc=1
node "$E2E/test-demo-seed.mjs" "http://127.0.0.1:$PORT3" "$PGURL3" "$WORK/state-missions.json" > "$OUT/demo-seed.txt" 2>&1 || rc=1
node "$E2E/pw-bootguard.mjs" "http://127.0.0.1:$PORT" "$OUT/screenshots" > "$OUT/pw-bootguard.txt" 2>&1 || rc=1
node "$E2E/test-ws-five.mjs" "http://127.0.0.1:$PORT2" "postgres://poms_app:$APPPW@127.0.0.1:$PGPORT/$DB2" > "$OUT/ws-five.txt" 2>&1 || rc=1
bash "$E2E/run-activity-restart.sh" > "$OUT/activity-restart.txt" 2>&1 || rc=1
for f in functional missions pw-functional pw-missions presence pw-presence report pw-report report-history demo-seed pw-bootguard ws-five activity-restart; do [[ -f "$OUT/$f.txt" ]] && { echo "== $f"; grep -E "^FAIL|passed" "$OUT/$f.txt"; }; done
cp "$WORK/server.log" "$OUT/server.log" 2>/dev/null
echo "results: $OUT"
exit $rc
