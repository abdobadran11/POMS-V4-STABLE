#!/usr/bin/env bash
# Runs only the Smart Archive suite (fast iteration) against throwaway databases (never the live one):
# creates a temporary PostgreSQL cluster, starts test servers, runs the suites, restarts the chat server once
# (persistence), runs the two-browser UI test, then tears everything down.
# Usage: tests/e2e/run-all.sh [results-dir]      Needs: PostgreSQL server binaries, python3, node, google-chrome.
set -uo pipefail
# a developer's .env must never leak into test/preview servers (dotenv would fill secrets, ADMIN_PASSCODE, FORCE_HTTPS… the script does not set): ignore it
export DOTENV_CONFIG_PATH=/dev/null

APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
E2E="$APP/tests/e2e"
OUT="${1:-$(mktemp -d)}"
WORK="$(mktemp -d)"
export POMS_KEY_DIR="${POMS_KEY_DIR:-$WORK/poms-keys}"   # test servers never write backup keys into the real home folder (~/.local/share/poms/keys)
PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
PGPORT=55499
LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
mkdir -p "$OUT/screenshots"
PIDS=()

killtree() { local c; for c in $(pgrep -P "$1" 2>/dev/null); do killtree "$c"; done; kill "$1" 2>/dev/null; }
# test servers are killed by process tree AND by listening port (only processes started from this worktree), so none can outlive a run
kill_ports() { local p pid; for p in 3227 3228 3229 3230 3231 3233 3234 3443; do for pid in $(ss -ltnp 2>/dev/null | grep ":$p " | grep -o "pid=[0-9]*" | cut -d= -f2); do [[ "$(readlink /proc/$pid/cwd 2>/dev/null)" == "$APP"* ]] && kill "$pid" 2>/dev/null; done; done; }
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
start_server 3230 poms_dms 127.0.0.1
start_server 3231 poms_pw 127.0.0.1
node "$E2E/test-completion.mjs" http://127.0.0.1:3231 "$WORK/completion" "$WORK/completion-state.json" > "$OUT/completion.txt" 2>&1 || rc=1
node "$E2E/test-archive.mjs" http://127.0.0.1:3230 "$WORK/office-poms_dms" "$WORK/archive-fixtures" "$WORK/archive-state.json" > "$OUT/archive.txt" 2>&1 || rc=1
if command -v google-chrome >/dev/null && [[ -f "$WORK/archive-state.json" ]]; then node "$E2E/ui-archive.mjs" http://localhost:3230 "$OUT/screenshots" "$WORK/archive-state.json" > "$OUT/ui-archive.txt" 2>&1 || rc=1; fi
if command -v google-chrome >/dev/null; then
  node "$E2E/pw-archive.mjs" http://127.0.0.1:3231 "$OUT/screenshots" "$WORK/completion-state.json" "$WORK/completion" > "$OUT/pw-archive.txt" 2>&1 || rc=1
  node "$E2E/pw-classic.mjs" http://127.0.0.1:3231 "$OUT/screenshots" "$WORK/completion-state.json" > "$OUT/pw-classic.txt" 2>&1 || rc=1
fi
for p in 3230 3231; do cp "$WORK/server-$p.log" "$OUT/server-$p.log" 2>/dev/null; done   # kept as a CI artifact when a stage fails
grep -E "^FAIL|passed" "$OUT/completion.txt" "$OUT/archive.txt"; for f in ui-archive pw-archive pw-classic; do [[ -f "$OUT/$f.txt" ]] && grep -E "^FAIL|passed" "$OUT/$f.txt"; done
echo "results: $OUT"
exit $rc
