#!/usr/bin/env bash
# Luxury identity (V4.3 phase B): tokens, contrast, sizes, copyright lines, skin switch, three browsers (Chrome, Firefox, WebKit). Own throw-away PostgreSQL cluster, real Chrome.
# Usage: tests/e2e/run-identity.sh [results-dir]      Needs: PostgreSQL server binaries, node, google-chrome.
set -uo pipefail
export DOTENV_CONFIG_PATH=/dev/null
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; E2E="$APP/tests/e2e"; OUT="${1:-$(mktemp -d)}"; WORK="$(mktemp -d)"
export POMS_KEY_DIR="${POMS_KEY_DIR:-$WORK/poms-keys}"
PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"; PGPORT=55681; PORT=3681
mkdir -p "$OUT/screenshots"; PIDS=()
killtree() { local c; for c in $(pgrep -P "$1" 2>/dev/null); do killtree "$c"; done; kill "$1" 2>/dev/null; }
kill_ports() { local pid; for pid in $(ss -ltnp 2>/dev/null | grep ":$PORT " | grep -o "pid=[0-9]*" | cut -d= -f2); do [[ "$(readlink /proc/$pid/cwd 2>/dev/null)" == "$APP"* ]] && kill "$pid" 2>/dev/null; done; }
cleanup() { kill_ports; for p in "${PIDS[@]}"; do killtree "$p"; done; "$PGBIN/pg_ctl" -D "$WORK/pgdata" -m fast stop >/dev/null 2>&1; rm -rf "$WORK"; }
trap cleanup EXIT; kill_ports
openssl rand -hex 16 > "$WORK/su"; APPPW="$(openssl rand -hex 12)"; ADMINPW="t$(openssl rand -hex 8)"
"$PGBIN/initdb" -D "$WORK/pgdata" -U postgres --pwfile="$WORK/su" -E UTF8 --locale=C -A scram-sha-256 >/dev/null
"$PGBIN/pg_ctl" -D "$WORK/pgdata" -o "-p $PGPORT -k $WORK -c listen_addresses=127.0.0.1" -l "$WORK/pg.log" -w start >/dev/null
export PGPASSWORD="$(cat "$WORK/su")"
psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE ROLE poms_app LOGIN PASSWORD '$APPPW'" >/dev/null
psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE DATABASE poms_identity OWNER poms_app" >/dev/null
export SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=poms_identity
(cd "$APP" && npx tsx scripts/migrate.ts >/dev/null 2>&1) || { echo "migration failed"; exit 1; }
curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/" && { echo "port $PORT is already in use: refusing to run"; exit 2; }
(cd "$APP" && exec env PORT=$PORT HOST=127.0.0.1 NODE_ENV=development DISABLE_HMR=true OFFICE_STORAGE_DIR="$WORK/office" POMS_DISABLE_AUTOMATED_BACKUP=true APP_URL=http://localhost:$PORT POMS_LOGIN_RATE_MAX=300 npx tsx server.ts >"$WORK/server.log" 2>&1) &
PIDS+=($!)
for _ in $(seq 1 90); do curl -sf -o /dev/null "http://127.0.0.1:$PORT/api/health" && break; sleep 1; done
curl -sf -o /dev/null "http://127.0.0.1:$PORT/api/health" || { echo "server did not start"; tail -20 "$WORK/server.log"; exit 1; }
[[ -n "${POMS_IDENTITY_PREVIEW:-}" ]] || curl -s -X POST -H 'Content-Type: application/json' -H 'X-Requested-With: XMLHttpRequest' -d "{\"username\":\"boss\",\"password\":\"$ADMINPW\",\"fullName\":\"المدير العام\"}" "http://127.0.0.1:$PORT/api/auth/setup-admin" >/dev/null
echo "{\"user\":\"boss\",\"pass\":\"$ADMINPW\"}" > "$WORK/state.json"
rc=0
if [[ -n "${POMS_IDENTITY_PREVIEW:-}" ]]; then   # preview mode: synthetic data + keep the server (and its throw-away PostgreSQL) until this script is stopped
  HOME_CRED="$HOME/POMS-Dev/ui-preview/credentials.txt"; node "$APP/tools/ui/seed-synthetic.mjs" "http://127.0.0.1:$PORT" "${POMS_IDENTITY_CITIZENS:-60}" "${POMS_IDENTITY_REQUESTS:-45}" >"$WORK/seed.log" 2>&1; tail -3 "$WORK/seed.log"
  echo "preview ready: http://127.0.0.1:$PORT  (credentials: $HOME_CRED)"; sleep "${POMS_IDENTITY_PREVIEW_SECONDS:-7200}"; exit 0
fi
node "$E2E/pw-identity.mjs" "http://127.0.0.1:$PORT" "$OUT/screenshots" "$WORK/state.json" > "$OUT/pw-identity.txt" 2>&1 || rc=1
for f in pw-identity; do [[ -f "$OUT/$f.txt" ]] && { echo "== $f"; grep -E "^FAIL|passed" "$OUT/$f.txt"; }; done
echo "results: $OUT"; exit $rc
