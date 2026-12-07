#!/usr/bin/env bash
# Backup / restore integrity suite on throw-away databases (synthetic data only):
#   1) test-backup.mjs: format v2 covers every table (incl. simulated future hr_* tables), row-by-row restore, all-or-nothing, collateral acceptance, safety backup, empty-database restore;
#   2) test-backup-v1.mjs: a backup file made by the PREVIOUS release (pinned git ref, real old code) restores with the new code.
# Usage: tests/e2e/run-backup.sh [results-dir]      Needs: PostgreSQL server binaries, node, git.
set -uo pipefail
export DOTENV_CONFIG_PATH=/dev/null
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; E2E="$APP/tests/e2e"
OUT="${1:-$(mktemp -d)}"; WORK="$(mktemp -d)"; PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"; PGPORT=55494
OLD_REF="${POMS_BACKUP_OLD_REF:-9787c20}"      # develop before this fix: its code writes format-v1 backups
mkdir -p "$OUT"; PIDS=()
killtree() { local c; for c in $(pgrep -P "$1" 2>/dev/null); do killtree "$c"; done; kill "$1" 2>/dev/null; }
kill_ports() { local p pid; for p in 3243 3244 3245 3246; do for pid in $(ss -ltnp 2>/dev/null | grep ":$p " | grep -o "pid=[0-9]*" | cut -d= -f2); do kill "$pid" 2>/dev/null; done; done; }
cleanup() { kill_ports; for p in "${PIDS[@]}"; do killtree "$p"; done; "$PGBIN/pg_ctl" -D "$WORK/pgdata" -m fast stop >/dev/null 2>&1; rm -rf "$WORK"; }
trap cleanup EXIT; kill_ports
openssl rand -hex 16 > "$WORK/su"; APPPW="$(openssl rand -hex 12)"; BKKEY="$(openssl rand -hex 16)"
"$PGBIN/initdb" -D "$WORK/pgdata" -U postgres --pwfile="$WORK/su" -E UTF8 --locale=C -A scram-sha-256 >/dev/null
"$PGBIN/pg_ctl" -D "$WORK/pgdata" -o "-p $PGPORT -k $WORK -c listen_addresses=127.0.0.1" -l "$WORK/pg.log" -w start >/dev/null
export PGPASSWORD="$(cat "$WORK/su")"; psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE ROLE poms_app LOGIN PASSWORD '$APPPW'" >/dev/null
url() { echo "postgres://poms_app:$APPPW@127.0.0.1:$PGPORT/$1"; }
migrate() { (cd "$APP" && SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$1 npx tsx scripts/migrate.ts >/dev/null 2>&1); }
start_server() { # code-dir port db office
  local dir=$1 port=$2 db=$3 office=$4
  if ! psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -tc "SELECT 1 FROM pg_database WHERE datname='$db'" | grep -q 1; then
    psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE DATABASE $db OWNER poms_app" >/dev/null 2>&1; migrate "$db" || { echo "migration failed ($db)"; return 1; }
  fi
  (cd "$dir" && exec env PORT=$port HOST=127.0.0.1 NODE_ENV=development DISABLE_HMR=true SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$db \
    OFFICE_STORAGE_DIR="$office" POMS_DISABLE_AUTOMATED_BACKUP=true APP_URL=http://localhost:$port BACKUP_ENCRYPTION_KEY="$BKKEY" SESSION_SECRET="$BKKEY-s" POMS_LOGIN_RATE_MAX=500 npx tsx server.ts >"$WORK/server-$port.log" 2>&1) &
  PIDS+=($!); for _ in $(seq 1 60); do curl -sf -o /dev/null "http://127.0.0.1:$port/api/health" && return 0; sleep 1; done
  echo "server $port did not start"; tail -20 "$WORK/server-$port.log"; return 1
}
stop_port() { local pid; for pid in $(ss -ltnp 2>/dev/null | grep ":$1 " | grep -o "pid=[0-9]*" | cut -d= -f2); do kill "$pid" 2>/dev/null; done; sleep 1; }
rc=0
# 1) current format
start_server "$APP" 3243 poms_bk_a "$WORK/office-a" || exit 1; start_server "$APP" 3244 poms_bk_b "$WORK/office-b" || exit 1
node "$E2E/test-backup.mjs" http://127.0.0.1:3243 "$(url poms_bk_a)" "$WORK/office-a" http://127.0.0.1:3244 "$(url poms_bk_b)" "$WORK/office-b" > "$OUT/backup.txt" 2>&1 || rc=1
cp "$WORK/server-3243.log" "$OUT/backup-server.log" 2>/dev/null; cp "$WORK/server-3244.log" "$OUT/backup-server-b.log" 2>/dev/null
stop_port 3243; stop_port 3244
# 2) a backup written by the previous release's own code, restored by the new code on the same database
if [[ -f "$E2E/test-backup-v1.mjs" ]]; then
  OLD="$WORK/old-code"; mkdir -p "$OLD"; (cd "$APP" && git archive "$OLD_REF") | tar -x -C "$OLD" && ln -s "$APP/node_modules" "$OLD/node_modules"
  if [[ -f "$OLD/server/backupService.ts" ]] && ! grep -q "backupCore" "$OLD/server/backupService.ts"; then
    start_server "$OLD" 3245 poms_bk_c "$WORK/office-c" || exit 1
    node "$E2E/test-backup-v1.mjs" seed http://127.0.0.1:3245 "$(url poms_bk_c)" "$WORK/office-c" "$WORK/v1-state.json" > "$OUT/backup-v1.txt" 2>&1 || rc=1
    stop_port 3245
    start_server "$APP" 3245 poms_bk_c "$WORK/office-c" || exit 1
    node "$E2E/test-backup-v1.mjs" verify http://127.0.0.1:3245 "$(url poms_bk_c)" "$WORK/office-c" "$WORK/v1-state.json" >> "$OUT/backup-v1.txt" 2>&1 || rc=1
  else echo "FAIL old ref $OLD_REF is not a v1 (hand-listed tables) release: v1 compatibility not tested" > "$OUT/backup-v1.txt"; rc=1; fi
fi
# 3) the restore dialog in real Chrome
if [[ -f "$E2E/pw-backup.mjs" ]]; then
  start_server "$APP" 3246 poms_bk_d "$WORK/office-d" || exit 1; mkdir -p "$OUT/screenshots"
  node "$E2E/pw-backup.mjs" http://127.0.0.1:3246 "$OUT/screenshots" "$(url poms_bk_d)" > "$OUT/pw-backup.txt" 2>&1 || rc=1
fi
for f in backup backup-v1 pw-backup; do [[ -f "$OUT/$f.txt" ]] && { echo "== $f"; grep -E "^FAIL|passed" "$OUT/$f.txt"; }; done
echo "results: $OUT"; exit $rc
