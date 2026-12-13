#!/usr/bin/env bash
# One-command manual trial of V4.3 (live presence, activity reports, missions) on a THROW-AWAY database with SYNTHETIC data: nothing of the office, nothing of the dev database.
#   tools/dev/try-v43.sh            starts PostgreSQL (port 55495) + the app on http://localhost:3251, creates demo accounts, prints the passwords, waits; Ctrl+C removes everything.
set -uo pipefail
export DOTENV_CONFIG_PATH=/dev/null
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; cd "$APP"
PORT="${TRY_PORT:-3251}"; PGPORT=55495; [[ "$PORT" != 3000 && "$PORT" != 3443 ]] || { echo "refusing: that is the office port"; exit 2; }
PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"; [[ -n "$PGBIN" ]] || { echo "PostgreSQL server binaries not found (see docs/DEV-SETUP-AR.md)"; exit 1; }
curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/" && { echo "port $PORT is already in use"; exit 2; }
WORK="$(mktemp -d)"; PID=""
cleanup() { [[ -n "$PID" ]] && kill "$PID" 2>/dev/null; pkill -P "$$" 2>/dev/null; "$PGBIN/pg_ctl" -D "$WORK/pgdata" -m fast stop >/dev/null 2>&1; rm -rf "$WORK"; echo "removed the trial database and its files"; }
trap cleanup EXIT INT TERM
openssl rand -hex 16 > "$WORK/su"; APPPW="$(openssl rand -hex 12)"; ADMINPW="t$(openssl rand -hex 8)"
"$PGBIN/initdb" -D "$WORK/pgdata" -U postgres --pwfile="$WORK/su" -E UTF8 --locale=C -A scram-sha-256 >/dev/null
"$PGBIN/pg_ctl" -D "$WORK/pgdata" -o "-p $PGPORT -k $WORK -c listen_addresses=127.0.0.1" -l "$WORK/pg.log" -w start >/dev/null
export PGPASSWORD="$(cat "$WORK/su")"
psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE ROLE poms_app LOGIN PASSWORD '$APPPW'" >/dev/null
psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE DATABASE poms_try OWNER poms_app" >/dev/null
export SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=poms_try
npx tsx scripts/migrate.ts >/dev/null 2>&1 || { echo "migration failed"; exit 1; }
env PORT=$PORT HOST=127.0.0.1 NODE_ENV=development DISABLE_HMR=true OFFICE_STORAGE_DIR="$WORK/office" POMS_DISABLE_AUTOMATED_BACKUP=true APP_URL=http://localhost:$PORT POMS_TLS_DIR="$WORK/tls" npx tsx server.ts >"$WORK/server.log" 2>&1 &
PID=$!
for _ in $(seq 1 90); do curl -sf -o /dev/null "http://127.0.0.1:$PORT/api/health" && break; sleep 1; done
curl -sf -o /dev/null "http://127.0.0.1:$PORT/api/health" || { echo "the app did not start"; tail -20 "$WORK/server.log"; exit 1; }
curl -s -X POST -H 'Content-Type: application/json' -H 'X-Requested-With: XMLHttpRequest' -d "{\"username\":\"trial_admin\",\"password\":\"$ADMINPW\",\"fullName\":\"مدير التجربة\"}" "http://127.0.0.1:$PORT/api/auth/setup-admin" >/dev/null
DEMO_ADMIN_USER=trial_admin DEMO_ADMIN_PASS="$ADMINPW" node tools/dev/seed-demo-v43.mjs --base "http://127.0.0.1:$PORT" --pg "postgres://poms_app:$APPPW@127.0.0.1:$PGPORT/poms_try" || exit 1
echo; echo "  trial_admin    $ADMINPW   (system administrator of this throw-away trial)"
echo; echo "Open  http://localhost:$PORT  in Google Chrome. Press Ctrl+C here when you are done: everything is deleted."
wait "$PID"
