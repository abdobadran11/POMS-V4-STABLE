#!/usr/bin/env bash
# Citizen 360 + Service Directory + health + correspondence suites on a throwaway database (legacy rows are created BEFORE migration 0009 to prove they survive).
# Usage: tests/e2e/run-c360.sh [results-dir]      Needs: PostgreSQL server binaries, python3, node, google-chrome.
set -uo pipefail
# a developer's .env must never leak into test/preview servers (dotenv would fill secrets, ADMIN_PASSCODE, FORCE_HTTPS… the script does not set): ignore it
export DOTENV_CONFIG_PATH=/dev/null

APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
E2E="$APP/tests/e2e"
OUT="${1:-$(mktemp -d)}"
WORK="$(mktemp -d)"
export POMS_KEY_DIR="${POMS_KEY_DIR:-$WORK/poms-keys}"   # test servers never write backup keys into the real home folder (~/.local/share/poms/keys)
PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
PGPORT=55497
LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
mkdir -p "$OUT/screenshots"
PIDS=()

killtree() { local c; for c in $(pgrep -P "$1" 2>/dev/null); do killtree "$c"; done; kill "$1" 2>/dev/null; }
# test servers are killed by process tree AND by listening port (only processes started from this worktree), so none can outlive a run
kill_ports() { local p pid; for p in 3227 3228 3229 3230 3231 3233 3234 3236 3237 3443 3578; do for pid in $(ss -ltnp 2>/dev/null | grep ":$p " | grep -o "pid=[0-9]*" | cut -d= -f2); do [[ "$(readlink /proc/$pid/cwd 2>/dev/null)" == "$APP"* ]] && kill "$pid" 2>/dev/null; done; done; }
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
DB=poms_c360
psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE DATABASE $DB OWNER poms_app" >/dev/null 2>&1
# 1) schema as it was BEFORE this feature (migration folder without 0009) + legacy rows
OLD="$WORK/drizzle-old"; cp -r "$APP/drizzle" "$OLD"; rm -f "$OLD"/0009_*.sql "$OLD"/001[0-9]_*.sql   # drizzle only applies migrations NEWER than the last applied one: the old set must stop at 0008
python3 - "$OLD/meta/_journal.json" <<'PY'
import json,sys
p=sys.argv[1]; d=json.load(open(p)); d['entries']=[e for e in d['entries'] if int(e['tag'][:4]) < 9]; json.dump(d,open(p,'w'))
PY
(cd "$APP" && POMS_MIGRATIONS_DIR="$OLD" SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$DB npx tsx scripts/migrate.ts >/dev/null 2>&1) || { echo "old migration failed"; exit 1; }
PGPASSWORD=$APPPW psql -qw -h 127.0.0.1 -p $PGPORT -U poms_app -d $DB -v ON_ERROR_STOP=1 <<'SQL' || { echo "legacy seed failed"; exit 1; }
INSERT INTO citizens (id, seq_number, registration_number, full_name, national_id, phone, governorate, center, detailed_address, review_status, registration_source, registered_by_uid, registered_by_name)
 VALUES ('legacy-c1', 9001, 'LEG-0001', 'مواطن قديم', '29001011234567', '01000000001', 'الجيزة', 'الحوامدية', 'عنوان قديم', 'معتمد', 'office', 'u0', 'قديم');
INSERT INTO requests (id, request_number, direction, request_type, title, description, citizen_id, citizen_name, status, priority, created_by_uid, created_by_name, submission_date)
 VALUES ('legacy-r1', 'LEG-REQ-1', 'وارد', 'علاج', 'طلب علاج قديم', 'وصف', 'legacy-c1', 'مواطن قديم', 'جديد', 'عادي', 'u0', 'قديم', '2026-01-05');
SQL
# 2) the real migration set, then the server
# the request-archive worker is OFF here: this suite counts letters / audit rows exactly and its legacy request must stay un-archived (the request lifecycle has its own suite, run-lifecycle.sh)
start_server 3236 $DB 127.0.0.1 POMS_LOGIN_RATE_MAX=300 POMS_DISABLE_REQUEST_ARCHIVE_WORKER=true POMS_DISABLE_ARCHIVE_STRUCTURE_WORKER=true   # the UI suites sign in many times from one address
PGURL="postgres://poms_app:$APPPW@127.0.0.1:$PGPORT/$DB"
node "$E2E/test-c360.mjs" http://127.0.0.1:3236 "$PGURL" "$WORK/c360-state.json" > "$OUT/c360.txt" 2>&1 || rc=1
[[ -f "$E2E/test-route-auth.mjs" ]] && { node "$E2E/test-route-auth.mjs" http://127.0.0.1:3236 > "$OUT/route-auth.txt" 2>&1 || rc=1; }   # phase 8: every API route refuses anonymous requests except the documented public list
# phase 9: citizen portal security on its OWN fresh database/server (the test creates registrations; POMS_TRUST_TUNNEL lets it present many visitor addresses from loopback)
start_server 3237 poms_portal 127.0.0.1 POMS_TRUST_TUNNEL=true
PORTALURL="postgres://poms_app:$APPPW@127.0.0.1:$PGPORT/poms_portal"
[[ -f "$E2E/pw-portal.mjs" ]] && { node "$E2E/pw-portal.mjs" http://127.0.0.1:3237 "$OUT/screenshots" "$WORK/portal-state.json" "$PORTALURL" > "$OUT/pw-portal.txt" 2>&1 || rc=1; }   # Chrome first: it creates the administrator
[[ -f "$E2E/test-portal-security.mjs" ]] && { node "$E2E/test-portal-security.mjs" http://127.0.0.1:3237 "$PORTALURL" "$WORK/server-3237.log" "$WORK/portal-state.json" > "$OUT/portal-security.txt" 2>&1 || rc=1; }   # last: it exhausts the portal rate limit on purpose
[[ -f "$E2E/pw-c360.mjs" ]] && { node "$E2E/pw-c360.mjs" http://127.0.0.1:3236 "$OUT/screenshots" "$WORK/c360-state.json" > "$OUT/pw-c360.txt" 2>&1 || rc=1; }
[[ -f "$E2E/pw-register.mjs" ]] && { node "$E2E/pw-register.mjs" http://127.0.0.1:3236 "$OUT/screenshots" "$WORK/c360-state.json" > "$OUT/pw-register.txt" 2>&1 || rc=1; }
[[ -f "$E2E/pw-theme.mjs" ]] && { node "$E2E/pw-theme.mjs" http://127.0.0.1:3236 "$OUT/screenshots" "$WORK/c360-state.json" > "$OUT/pw-theme.txt" 2>&1 || rc=1; }
[[ -f "$E2E/pw-a11y.mjs" ]] && { node "$E2E/pw-a11y.mjs" http://127.0.0.1:3236 "$OUT/screenshots" "$WORK/c360-state.json" > "$OUT/pw-a11y.txt" 2>&1 || rc=1; }   # phase 7 polish: reduced motion, 44 px touch targets, mechanical a11y rules, keyboard-only flows
[[ -f "$E2E/pw-ui.mjs" ]] && { node "$E2E/pw-ui.mjs" http://127.0.0.1:3236 "$OUT/screenshots" "$WORK/c360-state.json" > "$OUT/pw-ui.txt" 2>&1 || rc=1; }
[[ -f "$E2E/pw-shell.mjs" ]] && { node "$E2E/pw-shell.mjs" http://127.0.0.1:3236 "$OUT/screenshots" "$WORK/c360-state.json" > "$OUT/pw-shell.txt" 2>&1 || rc=1; }
[[ -f "$E2E/pw-perf.mjs" ]] && { node "$E2E/pw-perf.mjs" http://127.0.0.1:3236 "$OUT/screenshots" "$WORK/c360-state.json" > "$OUT/pw-perf.txt" 2>&1 || rc=1; }
[[ -f "$E2E/test-lists.mjs" ]] && { node "$E2E/test-lists.mjs" http://127.0.0.1:3236 "$PGURL" "$WORK/c360-state.json" > "$OUT/lists.txt" 2>&1 || rc=1; }   # server-side lists API (phase 3.5): totals, search, permissions, injection
[[ -f "$E2E/pw-admin.mjs" ]] && { node "$E2E/pw-admin.mjs" http://127.0.0.1:3236 "$OUT/screenshots" "$WORK/c360-state.json" "$PGURL" > "$OUT/pw-admin.txt" 2>&1 || rc=1; }   # phase 5b: WhatsApp, employees/sessions, settings (real Chrome, nothing is sent)
[[ -f "$E2E/pw-lists.mjs" ]] && { node "$E2E/pw-lists.mjs" http://127.0.0.1:3236 "$OUT/screenshots" "$WORK/c360-state.json" "$PGURL" > "$OUT/pw-lists.txt" 2>&1 || rc=1; }   # last: it adds thousands of synthetic rows
for f in c360 route-auth pw-portal portal-security pw-c360 pw-register pw-theme pw-a11y pw-ui pw-shell pw-perf lists pw-admin pw-lists; do [[ -f "$OUT/$f.txt" ]] && { echo "== $f"; grep -E "^FAIL|passed" "$OUT/$f.txt"; }; done
echo "results: $OUT"
exit $rc
