#!/usr/bin/env bash
# Isolated synthetic process-restart test; distinct loopback ports, no office files or DB.
set -euo pipefail
export DOTENV_CONFIG_PATH=/dev/null
APP="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="$(mktemp -d)"
PGPORT=55529
PORT=3258
PGBIN="$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)"
PID=
stop_app() {
  [[ -n "$PID" ]] || return 0
  kill "$PID" 2>/dev/null || true
  for _ in $(seq 1 5); do kill -0 "$PID" 2>/dev/null || break; sleep 1; done
  # The dev-server's Vite handles may keep its process alive after HTTP/DB close.
  # Only the child started by this isolated test may be terminated.
  if kill -0 "$PID" 2>/dev/null; then echo 'INFO forcing shutdown of isolated test child after grace'; kill -KILL "$PID" 2>/dev/null || true; fi
  wait "$PID" 2>/dev/null || true
  PID=
}
cleanup() { stop_app; "$PGBIN/pg_ctl" -D "$WORK/pgdata" -m fast stop >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT
bash "$APP/tools/cloud/guard.sh" >/dev/null
if curl -sf --max-time 2 "http://127.0.0.1:$PORT/api/health" >/dev/null; then echo 'test port in use; refusing'; exit 2; fi
openssl rand -hex 16 > "$WORK/su"
DBPASS="$(openssl rand -hex 16)"
"$PGBIN/initdb" -D "$WORK/pgdata" -U postgres --pwfile="$WORK/su" -E UTF8 --locale=C -A scram-sha-256 >/dev/null
"$PGBIN/pg_ctl" -D "$WORK/pgdata" -o "-p $PGPORT -c unix_socket_directories= -c listen_addresses=127.0.0.1" -l "$WORK/pg.log" -w start >/dev/null
PGPASSWORD="$(cat "$WORK/su")" psql -qw -h 127.0.0.1 -p "$PGPORT" -U postgres -c "CREATE ROLE poms_app LOGIN PASSWORD '$DBPASS'" >/dev/null
PGPASSWORD="$(cat "$WORK/su")" psql -qw -h 127.0.0.1 -p "$PGPORT" -U postgres -c 'CREATE DATABASE poms_activity_lab OWNER poms_app' >/dev/null
export SQL_HOST=127.0.0.1 SQL_PORT="$PGPORT" SQL_USER=poms_app SQL_PASSWORD="$DBPASS" SQL_DB_NAME=poms_activity_lab
export PORT HOST=127.0.0.1 NODE_ENV=development DISABLE_HMR=true OFFICE_STORAGE_DIR="$WORK/office" POMS_DISABLE_AUTOMATED_BACKUP=true APP_URL="http://localhost:$PORT" POMS_TLS_DIR="$WORK/tls" POMS_KEY_DIR="$WORK/keys"
export SESSION_SECRET="$(openssl rand -hex 32)"
cd "$APP"
node --import tsx scripts/migrate.ts >/dev/null
start() {
  node --import tsx server.ts >"$WORK/server.log" 2>&1 & PID=$!
  for _ in $(seq 1 60); do if curl -sf "http://127.0.0.1:$PORT/api/health" >/dev/null; then return; fi; kill -0 "$PID" 2>/dev/null || { tail -20 "$WORK/server.log"; exit 1; }; sleep 1; done
  echo 'isolated service not ready'; exit 1
}
start
node tests/e2e/test-activity-restart.mjs "http://127.0.0.1:$PORT" before "$WORK/state.json"
stop_app
start
node tests/e2e/test-activity-restart.mjs "http://127.0.0.1:$PORT" after "$WORK/state.json"
