#!/usr/bin/env bash
# ISOLATED diagnosis of the "first search query is sometimes ~1230 ms instead of ~780 ms" variance seen in test-search / test-search-stress.
# Builds its own throw-away PostgreSQL cluster (port 55498) with the same synthetic data as tests/e2e/test-search.mjs (30k requests + 20k citizens), starts a
# test server (port 3241) from THIS worktree, and runs the three timed queries of the test for several rounds while PostgreSQL's auto_explain logs
# EXPLAIN (ANALYZE, BUFFERS) of every statement slower than 250 ms (JIT included). It changes NOTHING in the search engine, the tests or the 1500 ms limit,
# and never touches the dev cluster, the live system or the LAN service.
# usage: tools/ui/search-diagnose.sh [out-dir] [rounds=6]          output: <out-dir>/summary.md, rounds.json, auto_explain.log
set -uo pipefail
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; OUT="${1:-$HOME/POMS-Dev/ui-preview/search-diagnose}"; ROUNDS="${2:-6}"
WORK="$(mktemp -d)"; PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"; PGPORT=55498; APPPORT=3241; PIDS=()
mkdir -p "$OUT"
killtree() { local c; for c in $(pgrep -P "$1" 2>/dev/null); do killtree "$c"; done; kill "$1" 2>/dev/null; }
cleanup() { for p in "${PIDS[@]}"; do killtree "$p"; done; for pid in $(ss -ltnp 2>/dev/null | grep ":$APPPORT " | grep -o "pid=[0-9]*" | cut -d= -f2); do [[ "$(readlink /proc/$pid/cwd 2>/dev/null)" == "$APP"* ]] && kill "$pid" 2>/dev/null; done; "$PGBIN/pg_ctl" -D "$WORK/pgdata" -m fast stop >/dev/null 2>&1; rm -rf "$WORK"; }
trap cleanup EXIT
curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$APPPORT/" && { echo "port $APPPORT busy"; exit 2; }
openssl rand -hex 16 > "$WORK/su"; APPPW="$(openssl rand -hex 12)"
"$PGBIN/initdb" -D "$WORK/pgdata" -U postgres --pwfile="$WORK/su" -E UTF8 --locale=C -A scram-sha-256 >/dev/null
"$PGBIN/pg_ctl" -D "$WORK/pgdata" -o "-p $PGPORT -k $WORK -c listen_addresses=127.0.0.1" -l "$WORK/pg.log" -w start >/dev/null
export PGPASSWORD="$(cat "$WORK/su")"
psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE ROLE poms_app LOGIN PASSWORD '$APPPW'" -c "CREATE DATABASE poms_diag OWNER poms_app" >/dev/null
(cd "$APP" && SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=poms_diag npx tsx scripts/migrate.ts >/dev/null 2>&1)
# auto_explain for every NEW connection of this database (the app pool): plans + buffers + JIT of statements slower than 250 ms
psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -d poms_diag <<'SQL' >/dev/null
ALTER DATABASE poms_diag SET session_preload_libraries = 'auto_explain';
ALTER DATABASE poms_diag SET auto_explain.log_min_duration = 250;
ALTER DATABASE poms_diag SET auto_explain.log_analyze = on;
ALTER DATABASE poms_diag SET auto_explain.log_buffers = on;
ALTER DATABASE poms_diag SET auto_explain.log_timing = on;
ALTER DATABASE poms_diag SET auto_explain.log_format = text;
SQL
(cd "$APP" && exec env PORT=$APPPORT HOST=127.0.0.1 NODE_ENV=development DISABLE_HMR=true SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=poms_diag OFFICE_STORAGE_DIR="$WORK/office" POMS_DISABLE_AUTOMATED_BACKUP=true APP_URL=http://localhost:$APPPORT npx tsx server.ts >"$WORK/server.log" 2>&1) &
PIDS+=($!)
for _ in $(seq 1 60); do curl -sf -o /dev/null "http://127.0.0.1:$APPPORT/api/health" && break; sleep 1; done
POSTGRES_SU="$WORK/su" PGPORT=$PGPORT PGBIN="$PGBIN" PGDATA="$WORK/pgdata" PGLOG="$WORK/pg.log" PGSOCK="$WORK" APPPW="$APPPW" BASE="http://127.0.0.1:$APPPORT" OUTDIR="$OUT" ROUNDS="$ROUNDS" node "$APP/tools/ui/search-diagnose.mjs"
cp -f "$WORK/pg.log" "$OUT/pg.log" 2>/dev/null; echo "results: $OUT"
