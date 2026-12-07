#!/usr/bin/env bash
# LAN mode suite (API + real Chrome) on a throwaway database and TLS directory. Usage: tests/e2e/run-network.sh [results-dir]      Needs: PostgreSQL server binaries, python3, node, google-chrome.
set -uo pipefail
# a developer's .env must never leak into test/preview servers (dotenv would fill secrets, ADMIN_PASSCODE, FORCE_HTTPS… the script does not set): ignore it
export DOTENV_CONFIG_PATH=/dev/null

APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
E2E="$APP/tests/e2e"
OUT="${1:-$(mktemp -d)}"
WORK="$(mktemp -d)"
export POMS_KEY_DIR="${POMS_KEY_DIR:-$WORK/poms-keys}"   # test servers never write backup keys into the real home folder (~/.local/share/poms/keys)
PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
PGPORT=55498
LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
mkdir -p "$OUT/screenshots"
PIDS=()

killtree() { local c; for c in $(pgrep -P "$1" 2>/dev/null); do killtree "$c"; done; kill "$1" 2>/dev/null; }
# test servers are killed by process tree AND by listening port (only processes started from this worktree), so none can outlive a run
kill_ports() { local p pid; for p in 3227 3228 3229 3230 3231 3233 3234 3235 3236 3443 3578; do for pid in $(ss -ltnp 2>/dev/null | grep ":$p " | grep -o "pid=[0-9]*" | cut -d= -f2); do [[ "$(readlink /proc/$pid/cwd 2>/dev/null)" == "$APP"* ]] && kill "$pid" 2>/dev/null; done; done; }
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
LAN_IP=""; for ip in $(hostname -I 2>/dev/null); do case "$ip" in 10.*|192.168.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*) LAN_IP="$ip"; break;; esac; done
[[ -n "$LAN_IP" ]] || { echo "SKIP: no private LAN address on this machine"; exit 0; }
TLS="$WORK/tls"
start_server 3235 poms_net 127.0.0.1 POMS_TLS_DIR="$TLS"
npx tsx "$E2E/test-network.mjs" http://127.0.0.1:3235 "$LAN_IP" "$TLS" 3578 $PGPORT "$WORK/net-state.json" > "$OUT/network.txt" 2>&1 || rc=1
[[ -f "$E2E/pw-network.mjs" ]] && { node "$E2E/pw-network.mjs" http://127.0.0.1:3235 "$OUT/screenshots" "$LAN_IP" "$TLS" "$WORK/net-state.json" > "$OUT/pw-network.txt" 2>&1 || rc=1; }
for f in network pw-network; do [[ -f "$OUT/$f.txt" ]] && { echo "== $f"; grep -E "^FAIL|passed" "$OUT/$f.txt"; }; done
echo "results: $OUT"
exit $rc
