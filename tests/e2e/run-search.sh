#!/usr/bin/env bash
# Runs only the global search + voice suites (API, NLU, local speech-to-text, Chrome) against throwaway databases (never the live one):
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
TEST_HTTPS_PORT="${POMS_TEST_HTTPS_PORT:-3443}"   # set POMS_TEST_HTTPS_PORT=3445 to run beside a dev server whose LAN mode already holds 3443

killtree() { local c; for c in $(pgrep -P "$1" 2>/dev/null); do killtree "$c"; done; kill "$1" 2>/dev/null; }
# test servers are killed by process tree AND by listening port (only processes started from this worktree), so none can outlive a run
kill_ports() { local p pid; for p in 3227 3228 3229 3230 3231 3233 3234 3443 $TEST_HTTPS_PORT; do for pid in $(ss -ltnp 2>/dev/null | grep ":$p " | grep -o "pid=[0-9]*" | cut -d= -f2); do [[ "$(readlink /proc/$pid/cwd 2>/dev/null)" == "$APP"* ]] && kill "$pid" 2>/dev/null; done; done; }
cleanup() {
  kill_ports
  for p in "${PIDS[@]}"; do killtree "$p"; done
  "$PGBIN/pg_ctl" -D "$WORK/pgdata" -m fast stop >/dev/null 2>&1
  [[ -n "${PG_EXTRA:-}" ]] && cp -f "$WORK/pg.log" "$OUT/pg-auto-explain.log" 2>/dev/null
  rm -rf "$WORK"
}
trap cleanup EXIT
kill_ports

openssl rand -hex 16 > "$WORK/su"
APPPW="$(openssl rand -hex 12)"
"$PGBIN/initdb" -D "$WORK/pgdata" -U postgres --pwfile="$WORK/su" -E UTF8 --locale=C -A scram-sha-256 >/dev/null
# opt-in diagnosis (default OFF, changes nothing): POMS_TEST_AUTO_EXPLAIN=1 makes PostgreSQL log EXPLAIN (ANALYZE, BUFFERS) of every statement slower than 250 ms to $OUT/pg-auto-explain.log (see docs/ui/20)
PG_EXTRA=""; [[ "${POMS_TEST_AUTO_EXPLAIN:-}" == 1 ]] && PG_EXTRA="-c session_preload_libraries=auto_explain -c auto_explain.log_min_duration=250 -c auto_explain.log_analyze=on -c auto_explain.log_buffers=on"
"$PGBIN/pg_ctl" -D "$WORK/pgdata" -o "-p $PGPORT -k $WORK -c listen_addresses=127.0.0.1 $PG_EXTRA" -l "$WORK/pg.log" -w start >/dev/null
export PGPASSWORD="$(cat "$WORK/su")"
psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE ROLE poms_app LOGIN PASSWORD '$APPPW'" >/dev/null

start_server() { # port db host extra-env...
  local port=$1 db=$2 host=$3; shift 3
  if curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$port/"; then echo "port $port is already in use (stale test server?): refusing to run"; exit 2; fi
  psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE DATABASE $db OWNER poms_app" >/dev/null 2>&1
  (cd "$APP" && SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$db npx tsx scripts/migrate.ts >/dev/null 2>&1)
  # opt-in experiment (default OFF, test cluster only; docs/ui/25): POMS_TEST_STATS_TARGET=<n> raises the statistics target of the requests search index expression after the migrations
  if [[ "${POMS_TEST_STATS_TARGET:-}" =~ ^[0-9]+$ ]]; then psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -d $db -c "ALTER INDEX requests_search_trgm_idx ALTER COLUMN 1 SET STATISTICS $POMS_TEST_STATS_TARGET" >/dev/null || echo "STATS_TARGET hook failed on $db"; fi
  (cd "$APP" && exec env PORT=$port HOST=$host NODE_ENV=development DISABLE_HMR=true SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT \
    SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$db OFFICE_STORAGE_DIR="$WORK/office-$db" POMS_DISABLE_AUTOMATED_BACKUP=true \
    APP_URL=http://localhost:$port "$@" npx tsx server.ts >"$WORK/server-$port.log" 2>&1) &
  PIDS+=($!)
  for _ in $(seq 1 60); do curl -sf -o /dev/null "http://127.0.0.1:$port/api/health" && return 0; sleep 1; done
  echo "server $port did not start"; tail -20 "$WORK/server-$port.log"; return 1
}

rc=0
npx tsx "$E2E/test-nlu.mts" > "$OUT/nlu.txt" 2>&1 || rc=1
start_server 3233 poms_search 127.0.0.1
TLS="$WORK/tls"; "$APP/tools/https/make-cert.sh" "$TLS" >/dev/null 2>&1
SPKI="$(openssl x509 -in "$TLS/server.crt" -pubkey -noout | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64)"
LAN_IP="${LAN_IP:-$(hostname -I 2>/dev/null | awk '{print $1}')}"
start_server 3234 poms_search 0.0.0.0 POMS_HTTPS_PORT=$TEST_HTTPS_PORT POMS_TLS_CERT="$TLS/server.crt" POMS_TLS_KEY="$TLS/server.key"
export HTTPS_BASE="https://$LAN_IP:$TEST_HTTPS_PORT" HTTP_LAN_BASE="http://$LAN_IP:3234" TLS_SPKI="$SPKI" TLS_CA="$TLS/ca.crt"
node "$E2E/test-search.mjs" http://127.0.0.1:3233 "$WORK/search-state.json" "${POMS_VOICE_SAMPLES:-$HOME/POMS-Dev/voice/samples}" "postgres://poms_app:$APPPW@127.0.0.1:$PGPORT/poms_search" > "$OUT/search.txt" 2>&1 || rc=1
if [[ "${POMS_SKIP_VOICE:-}" == 1 ]]; then echo "SKIP pw-search: no local speech engine / audio samples in this environment (POMS_SKIP_VOICE=1)" > "$OUT/pw-search.txt"; else [[ -f "$E2E/pw-search.mjs" ]] && { node "$E2E/pw-search.mjs" http://127.0.0.1:3233 "$OUT/screenshots" "$WORK/search-state.json" "${POMS_VOICE_SAMPLES:-$HOME/POMS-Dev/voice/samples}" > "$OUT/pw-search.txt" 2>&1 || rc=1; }; fi
for f in nlu search pw-search; do [[ -f "$OUT/$f.txt" ]] && { echo "== $f"; grep -E "^FAIL|passed" "$OUT/$f.txt"; }; done
echo "results: $OUT"
exit $rc
