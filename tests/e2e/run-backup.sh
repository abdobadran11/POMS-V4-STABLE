#!/usr/bin/env bash
# Backup / restore integrity suite on throw-away databases (synthetic data only):
#   1) test-backup.mjs: format v2 covers every table (incl. simulated future hr_* tables), row-by-row restore, all-or-nothing, collateral acceptance, safety backup, empty-database restore;
#   2) test-backup-v1.mjs: a backup file made by the PREVIOUS release (pinned git ref, real old code) restores with the new code.
# Usage: tests/e2e/run-backup.sh [results-dir]      Needs: PostgreSQL server binaries, node, git.
set -uo pipefail
export DOTENV_CONFIG_PATH=/dev/null
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; E2E="$APP/tests/e2e"
OUT="${1:-$(mktemp -d)}"; WORK="$(mktemp -d)"; PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"; PGPORT=55494
OLD_REF="${POMS_BACKUP_OLD_REF:-9787c20eeb05d19d3396bfaf5c1978401cb0f77a}"      # develop before this fix: its code writes format-v1 backups
mkdir -p "$OUT"; PIDS=()
killtree() { local c; for c in $(pgrep -P "$1" 2>/dev/null); do killtree "$c"; done; kill "$1" 2>/dev/null; }
kill_ports() { local p pid; for p in 3243 3244 3245 3246 3247 3248 3249 3250; do for pid in $(ss -ltnp 2>/dev/null | grep ":$p " | grep -o "pid=[0-9]*" | cut -d= -f2); do kill "$pid" 2>/dev/null; done; done; }
cleanup() { kill_ports; for p in "${PIDS[@]}"; do killtree "$p"; done; "$PGBIN/pg_ctl" -D "$WORK/pgdata" -m fast stop >/dev/null 2>&1; rm -rf "$WORK"; }
trap cleanup EXIT; kill_ports
openssl rand -hex 16 > "$WORK/su"; APPPW="$(openssl rand -hex 12)"; BKKEY="$(openssl rand -hex 16)"
"$PGBIN/initdb" -D "$WORK/pgdata" -U postgres --pwfile="$WORK/su" -E UTF8 --locale=C -A scram-sha-256 >/dev/null
"$PGBIN/pg_ctl" -D "$WORK/pgdata" -o "-p $PGPORT -k $WORK -c listen_addresses=127.0.0.1" -l "$WORK/pg.log" -w start >/dev/null
export PGPASSWORD="$(cat "$WORK/su")"; psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE ROLE poms_app LOGIN PASSWORD '$APPPW'" >/dev/null
url() { echo "postgres://poms_app:$APPPW@127.0.0.1:$PGPORT/$1"; }
migrate() { (cd "$APP" && SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$1 npx tsx scripts/migrate.ts >/dev/null 2>&1); }
start_server() { # code-dir port db office [ENV=VALUE ...]   (NOKEY=1 starts it WITHOUT BACKUP_ENCRYPTION_KEY: keys come from POMS_KEY_DIR / the legacy file)
  local dir=$1 port=$2 db=$3 office=$4; shift 4; local keyenv=(BACKUP_ENCRYPTION_KEY="$BKKEY"); [[ "${NOKEY:-}" == 1 ]] && keyenv=()
  if ! psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -tc "SELECT 1 FROM pg_database WHERE datname='$db'" | grep -q 1; then
    psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE DATABASE $db OWNER poms_app" >/dev/null 2>&1; migrate "$db" || { echo "migration failed ($db)"; return 1; }
  fi
  (cd "$dir" && exec env PORT=$port HOST=127.0.0.1 NODE_ENV=development DISABLE_HMR=true SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$db \
    OFFICE_STORAGE_DIR="$office" POMS_DISABLE_AUTOMATED_BACKUP=true POMS_DISABLE_REQUEST_ARCHIVE_WORKER=true POMS_DISABLE_ARCHIVE_STRUCTURE_WORKER=true APP_URL=http://localhost:$port "${keyenv[@]}" SESSION_SECRET="$BKKEY-s" POMS_LOGIN_RATE_MAX=500 "$@" npx tsx server.ts >"$WORK/server-$port.log" 2>&1) &
  PIDS+=($!); for _ in $(seq 1 60); do curl -sf -o /dev/null "http://127.0.0.1:$port/api/health" && return 0; sleep 1; done
  echo "server $port did not start"; tail -20 "$WORK/server-$port.log"; return 1
}
stop_port() { local pid; for pid in $(ss -ltnp 2>/dev/null | grep ":$1 " | grep -o "pid=[0-9]*" | cut -d= -f2); do kill "$pid" 2>/dev/null; done; sleep 1; }
rc=0; ONLY="${BK_ONLY:-all}"   # BK_ONLY=core|v1|hardening|policy|keys|creds|pw runs one stage
want() { [[ $ONLY == all || $ONLY == $1 ]]; }
# 1) current format
if want core; then start_server "$APP" 3243 poms_bk_a "$WORK/office-a" || exit 1; start_server "$APP" 3244 poms_bk_b "$WORK/office-b" || exit 1
node "$E2E/test-backup.mjs" http://127.0.0.1:3243 "$(url poms_bk_a)" "$WORK/office-a" http://127.0.0.1:3244 "$(url poms_bk_b)" "$WORK/office-b" > "$OUT/backup.txt" 2>&1 || rc=1
cp "$WORK/server-3243.log" "$OUT/backup-server.log" 2>/dev/null; cp "$WORK/server-3244.log" "$OUT/backup-server-b.log" 2>/dev/null
stop_port 3243; stop_port 3244; fi
# 2) a backup written by the previous release's own code, restored by the new code on the same database
if want v1 && [[ -f "$E2E/test-backup-v1.mjs" ]]; then
  OLD="$WORK/old-code"; mkdir -p "$OLD"; (cd "$APP" && git archive "$OLD_REF") | tar -x -C "$OLD" && ln -s "$APP/node_modules" "$OLD/node_modules"
  if [[ -f "$OLD/server/backupService.ts" ]] && ! grep -q "backupCore" "$OLD/server/backupService.ts"; then
    start_server "$OLD" 3245 poms_bk_c "$WORK/office-c" || exit 1
    node "$E2E/test-backup-v1.mjs" seed http://127.0.0.1:3245 "$(url poms_bk_c)" "$WORK/office-c" "$WORK/v1-state.json" > "$OUT/backup-v1.txt" 2>&1 || rc=1
    stop_port 3245
    start_server "$APP" 3245 poms_bk_c "$WORK/office-c" || exit 1
    node "$E2E/test-backup-v1.mjs" verify http://127.0.0.1:3245 "$(url poms_bk_c)" "$WORK/office-c" "$WORK/v1-state.json" >> "$OUT/backup-v1.txt" 2>&1 || rc=1
  else echo "FAIL old ref $OLD_REF is not a v1 (hand-listed tables) release: v1 compatibility not tested" > "$OUT/backup-v1.txt"; rc=1; fi
fi
# 3) hardening: precision, office files (> 25 MB), plan binding, table classification
if want hardening && [[ -f "$E2E/test-backup-hardening.mjs" ]]; then
  start_server "$APP" 3247 poms_bk_f "$WORK/office-f" POMS_BACKUP_MAX_FILE_MB=64 || exit 1
  node "$E2E/test-backup-hardening.mjs" http://127.0.0.1:3247 "$(url poms_bk_f)" "$WORK/office-f" > "$OUT/backup-hardening.txt" 2>&1 || rc=1
  stop_port 3247
fi
# 3b) the policy of every real table (no secret-looking table without a declared policy) — migrated schema only
if want policy && [[ -f "$E2E/test-backup-policy.mts" ]]; then
  psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE DATABASE poms_bk_p OWNER poms_app" >/dev/null 2>&1; migrate poms_bk_p
  (cd "$APP" && SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=poms_bk_p npx tsx "$E2E/test-backup-policy.mts" > "$OUT/backup-policy.txt" 2>&1) || rc=1
fi
# 3b2) default key directory (~/.local/share/poms/keys, 0700/0600, POMS_KEY_DIR, safe fallback) — in-process, temporary HOME
if want keys && [[ -f "$E2E/test-backup-keydir.mts" ]]; then (cd "$APP" && env -u POMS_KEY_DIR npx tsx "$E2E/test-backup-keydir.mts" > "$OUT/backup-keydir.txt" 2>&1) || rc=1; fi
# 3c) encryption key kept apart from the backups; keys of older releases still open their files
if want keys && [[ -f "$E2E/test-backup-keys.mjs" ]]; then
  OLDK="$WORK/old-code-k"; mkdir -p "$OLDK"; (cd "$APP" && git archive "$OLD_REF") | tar -x -C "$OLDK" && ln -s "$APP/node_modules" "$OLDK/node_modules"
  NOKEY=1 start_server "$OLDK" 3248 poms_bk_k "$WORK/office-k" || exit 1      # the PREVIOUS release without a key in the environment: it creates .system_db/.backup_key next to its backups
  node "$E2E/test-backup-keys.mjs" seed http://127.0.0.1:3248 "$(url poms_bk_k)" "$WORK/office-k" "$WORK/keys-state.json" "$WORK/keys-k" > "$OUT/backup-keys.txt" 2>&1 || rc=1
  stop_port 3248
  NOKEY=1 start_server "$APP" 3248 poms_bk_k "$WORK/office-k" POMS_KEY_DIR="$WORK/keys-k" || exit 1
  node "$E2E/test-backup-keys.mjs" verify http://127.0.0.1:3248 "$(url poms_bk_k)" "$WORK/office-k" "$WORK/keys-state.json" "$WORK/keys-k" >> "$OUT/backup-keys.txt" 2>&1 || rc=1
  stop_port 3248
fi
# 3d) Google credentials (ef_credentials: insert-missing policy): master key present / absent, rotated / revoked / lost / same-e-mail accounts — local Google mock only
if want creds && [[ -f "$E2E/test-backup-credentials.mjs" ]]; then
  node "$E2E/lib/google-mock.mjs" 3250 > "$WORK/mock.log" 2>&1 & PIDS+=($!); for _ in $(seq 1 20); do curl -s -o /dev/null "http://127.0.0.1:3250/" && break; sleep 0.3; done
  GENV=(POMS_GOOGLE_TOKEN_URL="http://127.0.0.1:3250/token" POMS_GOOGLE_SHEETS_BASE="http://127.0.0.1:3250/v4"); VK1="$(openssl rand -hex 32)"; VK2="$(openssl rand -hex 32)"
  start_server "$APP" 3249 poms_bk_g "$WORK/office-g" EFORMS_VAULT_KEY="$VK1" "${GENV[@]}" || exit 1
  POMS_TEST_OFFICE="$WORK/office-g" node "$E2E/test-backup-credentials.mjs" a http://127.0.0.1:3249 "$(url poms_bk_g)" http://127.0.0.1:3250 "$WORK/cred-state.json" > "$OUT/backup-credentials.txt" 2>&1 || rc=1
  stop_port 3249
  start_server "$APP" 3249 poms_bk_g "$WORK/office-g" EFORMS_VAULT_KEY="$VK2" "${GENV[@]}" || exit 1       # the SAME database and backups, another vault key = «master key absent»
  POMS_TEST_OFFICE="$WORK/office-g" node "$E2E/test-backup-credentials.mjs" b http://127.0.0.1:3249 "$(url poms_bk_g)" http://127.0.0.1:3250 "$WORK/cred-state.json" >> "$OUT/backup-credentials.txt" 2>&1 || rc=1
  stop_port 3249
fi
# 4) the restore dialog in real Chrome
if want pw && [[ -f "$E2E/pw-backup.mjs" ]]; then
  start_server "$APP" 3246 poms_bk_d "$WORK/office-d" POMS_BACKUP_MAX_FILE_MB=8 POMS_BACKUP_INLINE_FILE_MB=1 || exit 1; mkdir -p "$OUT/screenshots"
  node "$E2E/pw-backup.mjs" http://127.0.0.1:3246 "$OUT/screenshots" "$(url poms_bk_d)" "$WORK/office-d" > "$OUT/pw-backup.txt" 2>&1 || rc=1; cp "$WORK/server-3246.log" "$OUT/pw-backup-server.log" 2>/dev/null
fi
for f in backup backup-v1 backup-hardening backup-policy backup-keydir backup-keys backup-credentials pw-backup; do [[ -f "$OUT/$f.txt" ]] && { echo "== $f"; grep -E "^FAIL|passed" "$OUT/$f.txt"; }; done
echo "results: $OUT"; exit $rc
