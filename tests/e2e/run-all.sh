#!/usr/bin/env bash
# Runs every automated end-to-end suite against throwaway databases (never the live one):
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
kill_ports() { local p pid; for p in 3227 3228 3229 3230 3231 3232 3233 3234 3235 3236 3238 3239 3240 3241 3242 3243 3244 3245 3246 3247 3248 3249 3250 3251 3399 3443 $TEST_HTTPS_PORT 3578; do for pid in $(ss -ltnp 2>/dev/null | grep ":$p " | grep -o "pid=[0-9]*" | cut -d= -f2); do [[ "$(readlink /proc/$pid/cwd 2>/dev/null)" == "$APP"* ]] && kill "$pid" 2>/dev/null; done; done; }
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
start_server 3227 poms_chat 0.0.0.0
start_server 3228 poms_wa 127.0.0.1
start_server 3229 poms_auth 0.0.0.0 POMS_SETUP_LOCAL_ONLY=true
start_server 3230 poms_dms 127.0.0.1
start_server 3231 poms_pw 127.0.0.1
start_server 3233 poms_search 127.0.0.1
TLS="$WORK/tls"; "$APP/tools/https/make-cert.sh" "$TLS" >/dev/null 2>&1
SPKI="$(openssl x509 -in "$TLS/server.crt" -pubkey -noout | openssl pkey -pubin -outform der | openssl dgst -sha256 -binary | base64)"
LAN_IP="${LAN_IP:-$(hostname -I 2>/dev/null | awk '{print $1}')}"
start_server 3234 poms_search 0.0.0.0 POMS_HTTPS_PORT=$TEST_HTTPS_PORT POMS_TLS_CERT="$TLS/server.crt" POMS_TLS_KEY="$TLS/server.key"
export HTTPS_BASE="https://$LAN_IP:$TEST_HTTPS_PORT" HTTP_LAN_BASE="http://$LAN_IP:3234" TLS_SPKI="$SPKI" TLS_CA="$TLS/ca.crt"

python3 -I "$E2E/test-whatsapp.py" http://127.0.0.1:3228 > "$OUT/whatsapp.txt" 2>&1 & W=$!
python3 -I "$E2E/test-auth.py" http://127.0.0.1:3229 "${LAN_IP:+http://$LAN_IP:3229}" > "$OUT/auth.txt" 2>&1 & A=$!
node "$E2E/test-chat.mjs" http://127.0.0.1:3227 "$WORK/chat-state.json" main "$WORK/office-poms_chat" > "$OUT/chat.txt" 2>&1 || rc=1
node "$E2E/test-completion.mjs" http://127.0.0.1:3231 "$WORK/completion" "$WORK/completion-state.json" > "$OUT/completion.txt" 2>&1 || rc=1
if command -v google-chrome >/dev/null; then node "$E2E/pw-archive.mjs" http://127.0.0.1:3231 "$OUT/screenshots" "$WORK/completion-state.json" "$WORK/completion" > "$OUT/pw-archive.txt" 2>&1 || rc=1; fi
if command -v google-chrome >/dev/null; then node "$E2E/pw-classic.mjs" http://127.0.0.1:3231 "$OUT/screenshots" "$WORK/completion-state.json" > "$OUT/pw-classic.txt" 2>&1 || rc=1; fi
npx tsx "$E2E/test-nlu.mts" > "$OUT/nlu.txt" 2>&1 || rc=1
npx tsx "$E2E/test-static-compress.mts" > "$OUT/static-compress.txt" 2>&1 || rc=1
node "$E2E/test-bundle-budget.mjs" > "$OUT/bundle-budget.txt" 2>&1 || rc=1                # production bundle: heavy libraries stay out of the start-up chunk
# The timing suite (search) runs ALONE: wait for the background suites first, so nothing else competes for the CPU while the 1.5 s limit is measured.
# (The same suite runs again UNDER LOAD further down, as its own gate item: search-stress.)
wait $W || rc=1
wait $A || rc=1
node "$E2E/test-search.mjs" http://127.0.0.1:3233 "$WORK/search-state.json" "${POMS_VOICE_SAMPLES:-$HOME/POMS-Dev/voice/samples}" "postgres://poms_app:$APPPW@127.0.0.1:$PGPORT/poms_search" > "$OUT/search.txt" 2>&1 || rc=1
if [[ "${POMS_SKIP_VOICE:-}" == 1 ]]; then echo "SKIP pw-search: no local speech engine / audio samples in this environment (cloud, CI: POMS_SKIP_VOICE=1). The typed-search suites and the search-stress suites still ran." > "$OUT/pw-search.txt"
elif command -v google-chrome >/dev/null && [[ -f "$E2E/pw-search.mjs" ]]; then node "$E2E/pw-search.mjs" http://127.0.0.1:3233 "$OUT/screenshots" "$WORK/search-state.json" "${POMS_VOICE_SAMPLES:-$HOME/POMS-Dev/voice/samples}" > "$OUT/pw-search.txt" 2>&1 || rc=1; fi
node "$E2E/test-archive.mjs" http://127.0.0.1:3230 "$WORK/office-poms_dms" "$WORK/archive-fixtures" "$WORK/archive-state.json" > "$OUT/archive.txt" 2>&1 || rc=1
if command -v google-chrome >/dev/null && [[ -f "$WORK/archive-state.json" ]]; then node "$E2E/ui-archive.mjs" http://localhost:3230 "$OUT/screenshots" "$WORK/archive-state.json" > "$OUT/ui-archive.txt" 2>&1 || rc=1; fi

# search-stress: the same search suite (same assertions, same 1.5 s limit) on fresh servers and databases WHILE the whatsapp and auth suites run again, so contention is measured too.
# A failure here is a failure of the gate (rc=1); the timings and the wall time are written into its output file.
start_server 3235 poms_search_stress 127.0.0.1
start_server 3232 poms_wa_stress 127.0.0.1
start_server 3239 poms_auth_stress 0.0.0.0 POMS_SETUP_LOCAL_ONLY=true
STRESS_PIDS=("${PIDS[@]: -3}")
python3 -I "$E2E/test-whatsapp.py" http://127.0.0.1:3232 > "$OUT/search-stress-whatsapp.txt" 2>&1 & W2=$!
python3 -I "$E2E/test-auth.py" http://127.0.0.1:3239 "${LAN_IP:+http://$LAN_IP:3239}" > "$OUT/search-stress-auth.txt" 2>&1 & A2=$!
S0=$(date +%s)
node "$E2E/test-search.mjs" http://127.0.0.1:3235 "$WORK/search-stress-state.json" "$WORK/no-voice-samples" "postgres://poms_app:$APPPW@127.0.0.1:$PGPORT/poms_search_stress" > "$OUT/search-stress.txt" 2>&1 || rc=1   # voice recordings are covered by the base run
echo "search-stress: wall time $(( $(date +%s) - S0 )) s, running beside the whatsapp and auth suites" >> "$OUT/search-stress.txt"
wait $W2 || rc=1
wait $A2 || rc=1
for p in "${STRESS_PIDS[@]}"; do killtree "$p"; done

# Restart the chat server: messages must survive, then restore a backup on this test database.
killtree "${PIDS[0]}"; sleep 2
(cd "$APP" && exec env PORT=3227 HOST=0.0.0.0 NODE_ENV=development DISABLE_HMR=true SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT \
  SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=poms_chat OFFICE_STORAGE_DIR="$WORK/office-poms_chat" POMS_DISABLE_AUTOMATED_BACKUP=true \
  APP_URL=http://localhost:3227 npx tsx server.ts >"$WORK/server-3227b.log" 2>&1) &
PIDS+=($!)
for _ in $(seq 1 60); do curl -sf -o /dev/null http://127.0.0.1:3227/api/health && break; sleep 1; done
node "$E2E/test-chat.mjs" http://127.0.0.1:3227 "$WORK/chat-state.json" after-restart > "$OUT/chat-restart.txt" 2>&1 || rc=1
if command -v google-chrome >/dev/null; then
  node "$E2E/ui-test.mjs" http://localhost:3227 "$OUT/screenshots" "$WORK/chat-state.json" > "$OUT/ui.txt" 2>&1 || rc=1
  # phase 6: chat (quick panel + messenger), chat review, letters/printing in real Chrome on the same throw-away database (nothing leaves the machine)
  node -e 'const fs=require("fs");const s=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));fs.writeFileSync(process.argv[2],JSON.stringify({user:"boss",pass:s.admin}))' "$WORK/chat-state.json" "$WORK/comms-state.json"
  node "$E2E/pw-comms.mjs" http://127.0.0.1:3227 "$OUT/screenshots" "$WORK/comms-state.json" "postgres://poms_app:$APPPW@127.0.0.1:$PGPORT/poms_chat" "$OUT/print" > "$OUT/pw-comms.txt" 2>&1 || rc=1
fi

npx tsx "$E2E/test-post.mts" > "$OUT/post.txt" 2>&1 || rc=1                      # voice text clean-up (numbers, ministries, names untouched)
bash "$E2E/run-network.sh" "$OUT/network-run" > "$OUT/network-run.log" 2>&1 || rc=1 # LAN mode API + Chrome (own throwaway cluster)
bash "$E2E/run-connectivity.sh" "$OUT/connectivity-run" > "$OUT/connectivity-run.log" 2>&1 || rc=1 # five employees at once + connection failure messages (own throwaway cluster)
bash "$E2E/run-monitor.sh" "$OUT/monitor-run" > "$OUT/monitor-run.log" 2>&1 || rc=1   # T06 Monitor publisher: unit, PostgreSQL with the real consumer, HTTP, Chrome (own throwaway cluster)
bash "$E2E/run-functional.sh" "$OUT/functional-run" > "$OUT/functional-run.log" 2>&1 || rc=1 # phase 3: numbering, validation, permissions, audit, dashboard, imports, five-user WebSocket (own throwaway cluster)
cp -f "$OUT/network-run/network.txt" "$OUT/network.txt" 2>/dev/null; cp -f "$OUT/network-run/pw-network.txt" "$OUT/pw-network.txt" 2>/dev/null

bash "$E2E/run-c360.sh" "$OUT/c360-run" > "$OUT/c360-run.log" 2>&1 || rc=1 # Citizen 360 / directory / health / correspondence: API + real Chrome (own throwaway cluster, legacy rows migrated)
bash "$E2E/run-lifecycle.sh" "$OUT/lifecycle-run" > "$OUT/lifecycle-run.log" 2>&1 || rc=1 # request lifecycle: registration → log / tabs / archive PDF, legacy back-fill, retry, permissions, Chrome (own throwaway cluster)
cp -f "$OUT/c360-run/c360.txt" "$OUT/c360.txt" 2>/dev/null; cp -f "$OUT/c360-run/pw-c360.txt" "$OUT/pw-c360.txt" 2>/dev/null; cp -f "$OUT/c360-run/route-auth.txt" "$OUT/route-auth.txt" 2>/dev/null; cp -f "$OUT/c360-run/pw-portal.txt" "$OUT/pw-portal.txt" 2>/dev/null; cp -f "$OUT/c360-run/portal-security.txt" "$OUT/portal-security.txt" 2>/dev/null; cp -f "$OUT/c360-run/pw-register.txt" "$OUT/pw-register.txt" 2>/dev/null; cp -f "$OUT/c360-run/pw-ui.txt" "$OUT/pw-ui.txt" 2>/dev/null; cp -f "$OUT/c360-run/lists.txt" "$OUT/lists.txt" 2>/dev/null; cp -f "$OUT/c360-run/pw-admin.txt" "$OUT/pw-admin.txt" 2>/dev/null; cp -f "$OUT/c360-run/pw-shell.txt" "$OUT/pw-shell.txt" 2>/dev/null; cp -f "$OUT/c360-run/pw-perf.txt" "$OUT/pw-perf.txt" 2>/dev/null; cp -f "$OUT/c360-run/pw-lists.txt" "$OUT/pw-lists.txt" 2>/dev/null; cp -f "$OUT/c360-run/pw-theme.txt" "$OUT/pw-theme.txt" 2>/dev/null; cp -f "$OUT/c360-run/pw-a11y.txt" "$OUT/pw-a11y.txt" 2>/dev/null
bash "$E2E/run-archive-structure.sh" "$OUT/archive-structure-run" > "$OUT/archive-structure-run.log" 2>&1 || rc=1 # organised archive: legacy back-fill, step logs, daily archive, e-form replies, permissions, backup on another machine, Chrome (own throwaway cluster)
for f in archive-structure pw-archive-structure archive-structure-backup archive-structure-boot archive-structure-perf; do cp -f "$OUT/archive-structure-run/$f.txt" "$OUT/$f.txt" 2>/dev/null; done
bash "$E2E/run-print.sh" "$OUT/print-run" > "$OUT/print-run.log" 2>&1 || rc=1 # print centre: units, API + PostgreSQL, real Chrome, editor on Firefox and WebKit (own throwaway cluster)
for f in print-units print-api pw-print pw-print-browsers; do cp -f "$OUT/print-run/$f.txt" "$OUT/$f.txt" 2>/dev/null; done
cp -f "$OUT/lifecycle-run/lifecycle.txt" "$OUT/lifecycle.txt" 2>/dev/null; cp -f "$OUT/lifecycle-run/pw-lifecycle.txt" "$OUT/pw-lifecycle.txt" 2>/dev/null; cp -f "$OUT/lifecycle-run/lifecycle-boot.txt" "$OUT/lifecycle-boot.txt" 2>/dev/null

bash "$E2E/run-eforms.sh" "$OUT/eforms-run" > "$OUT/eforms-run.log" 2>&1 || rc=1 # Electronic forms (Google Sheets, local mock): API, real Chrome UI, performance at 100 / 1,000 / 10,000 rows (own throwaway cluster)
for f in eforms pw-eforms pw-eforms-perf; do cp -f "$OUT/eforms-run/$f.txt" "$OUT/$f.txt" 2>/dev/null; done
cp -f "$OUT/eforms-run/screenshots/eforms-perf.json" "$OUT/eforms-perf.json" 2>/dev/null

bash "$E2E/run-dashboard.sh" "$OUT/dashboard-run" > "$OUT/dashboard-run.log" 2>&1 || rc=1 # professional home screen: role API + rules + every role in Chrome and Firefox + click count for a new user (own throwaway cluster)
for f in home-math home pw-dashboard; do cp -f "$OUT/dashboard-run/$f.txt" "$OUT/$f.txt" 2>/dev/null; done

bash "$E2E/run-backup.sh" "$OUT/backup-run" > "$OUT/backup-run.log" 2>&1 || rc=1 # Backup / restore integrity: every table, row-by-row restore, all-or-nothing, previous-release (v1) file, restore dialog in Chrome (own throwaway cluster)
for f in backup backup-v1 backup-hardening backup-policy backup-keydir backup-keys backup-credentials pw-backup; do cp -f "$OUT/backup-run/$f.txt" "$OUT/$f.txt" 2>/dev/null; done

bash "$E2E/run-security.sh" "$OUT/security-run" > "$OUT/security-run.log" 2>&1 || rc=1 # Security hardening: vault key location, hostile spreadsheets, strict CSP + permissions + hostile uploads on a PRODUCTION-mode server, every screen in Chrome under the policy (own throwaway cluster)
for f in eforms-vault-keys xlsx-safe crash-guards sec-completion security-api pw-csp pw-csp-archive pw-csp-classic pw-bootguard-prod; do cp -f "$OUT/security-run/$f.txt" "$OUT/$f.txt" 2>/dev/null; done

bash "$E2E/run-system.sh" "$OUT/system-run" > "$OUT/system-run.log" 2>&1 || rc=1 # System center: units, API (control center, devices, remote access, 2FA, idempotency, Update Center), real Chrome, updater with rollback (own throwaway cluster)
for f in system-units system pw-system updater; do cp -f "$OUT/system-run/$f.txt" "$OUT/$f.txt" 2>/dev/null; done

for f in whatsapp auth chat chat-restart ui pw-comms lifecycle pw-lifecycle lifecycle-boot pw-simplify pw-identity home-math home pw-dashboard archive-structure pw-archive-structure archive-structure-backup archive-structure-boot archive-structure-perf print-units print-api pw-print pw-print-browsers archive ui-archive completion pw-archive pw-classic nlu static-compress bundle-budget search pw-search search-stress search-stress-whatsapp search-stress-auth post network pw-network c360 eforms pw-eforms pw-eforms-perf route-auth pw-portal portal-security pw-c360 pw-register pw-theme backup backup-v1 backup-hardening backup-policy backup-keydir backup-keys backup-credentials pw-backup eforms-vault-keys xlsx-safe security-api pw-csp pw-csp-archive pw-csp-classic pw-a11y pw-ui pw-shell pw-perf lists pw-admin pw-lists system-units system pw-system updater; do
  [[ -f "$OUT/$f.txt" ]] && printf '%-14s %s\n' "$f" "$(grep -E 'passed|all passed' "$OUT/$f.txt" | tail -1)" && grep '^FAIL' "$OUT/$f.txt"
done
echo "-- search timings (limit 1500 ms) --"
for f in search search-stress; do [[ -f "$OUT/$f.txt" ]] && { printf '%-14s ' "$f"; grep -hE 'exact search under' "$OUT/$f.txt" | sed -E 's/^(PASS|FAIL) //' | head -1; grep -hE '^INFO search timings|^search-stress: wall' "$OUT/$f.txt" | sed 's/^/               /'; }; done
if [[ $rc -ne 0 ]]; then echo "-- failing checks (every result file and runner log) --"; grep -rHE '^FAIL|[1-9][0-9]* failed|Error:|✘' "$OUT" --include='*.txt' --include='*.log' 2>/dev/null | cut -c1-320 | head -60; fi
echo "results: $OUT"
exit $rc
