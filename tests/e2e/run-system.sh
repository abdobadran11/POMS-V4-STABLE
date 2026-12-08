#!/usr/bin/env bash
# System center suites on a throwaway database: units (version / TOTP / package verification), API (control center, diagnostics, devices, remote access, 2FA, idempotency, Update Center)
# and the stand-alone updater (swap, migrate, health check, rollback). A fake `tailscale` and a fake GitHub are used; nothing leaves this machine.
# Usage: tests/e2e/run-system.sh [results-dir]      Needs: PostgreSQL server binaries, node.
set -uo pipefail
# a developer's .env must never leak into test/preview servers (dotenv would fill secrets, ADMIN_PASSCODE, FORCE_HTTPS… the script does not set): ignore it
export DOTENV_CONFIG_PATH=/dev/null
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
E2E="$APP/tests/e2e"; OUT="${1:-$(mktemp -d)}"; WORK="$(mktemp -d)"
export POMS_KEY_DIR="${POMS_KEY_DIR:-$WORK/poms-keys}"   # test servers never write backup keys into the real home folder (~/.local/share/poms/keys)
PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"; PGPORT=55496; PORT=3238; GHPORT=4599
export POMS_FILE_BACKUP_DIR="/dev/shm/poms-sys-backup-$$"   # a backup folder on another filesystem, so the backup-disk watch is exercised end to end
export POMS_REMOTE_PORT=$((PORT + 400))   # loopback-only port `tailscale serve` forwards to; the suite sends its simulated remote requests there
mkdir -p "$OUT"; PIDS=()
killtree() { local c; for c in $(pgrep -P "$1" 2>/dev/null); do killtree "$c"; done; kill "$1" 2>/dev/null; }
kill_ports() { local p pid; for p in $PORT $GHPORT $POMS_REMOTE_PORT; do for pid in $(ss -ltnp 2>/dev/null | grep ":$p " | grep -o "pid=[0-9]*" | cut -d= -f2); do [[ "$(readlink /proc/$pid/cwd 2>/dev/null)" == "$APP"* ]] && kill "$pid"; done; done; for p in 4601 4602 4603 4604 4605 4606; do for pid in $(ss -ltnp 2>/dev/null | grep ":$p " | grep -o "pid=[0-9]*" | cut -d= -f2); do [[ "$(readlink /proc/$pid/cwd 2>/dev/null)" == /tmp/* ]] && kill "$pid"; done; done; }
cleanup() { rm -rf "/dev/shm/poms-sys-backup-$$" 2>/dev/null; kill_ports; for p in "${PIDS[@]}"; do killtree "$p"; done; "$PGBIN/pg_ctl" -D "$WORK/pgdata" -m fast stop >/dev/null 2>&1; rm -rf "$WORK"; }
trap cleanup EXIT; kill_ports
curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/" && { echo "port $PORT in use"; exit 2; }
rc=0
echo "== units"; npx tsx "$E2E/test-system-units.mts" > "$OUT/system-units.txt" 2>&1 || rc=1; grep -E "^FAIL|passed" "$OUT/system-units.txt"
echo "== disk watch"; npx tsx "$E2E/test-disk-watch.mts" > "$OUT/disk-watch.txt" 2>&1 || rc=1; grep -E "^FAIL|passed" "$OUT/disk-watch.txt"
openssl rand -hex 16 > "$WORK/su"; APPPW="$(openssl rand -hex 12)"
"$PGBIN/initdb" -D "$WORK/pgdata" -U postgres --pwfile="$WORK/su" -E UTF8 --locale=C -A scram-sha-256 >/dev/null
"$PGBIN/pg_ctl" -D "$WORK/pgdata" -o "-p $PGPORT -k $WORK -c listen_addresses=127.0.0.1" -l "$WORK/pg.log" -w start >/dev/null
export PGPASSWORD="$(cat "$WORK/su")"; psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE ROLE poms_app LOGIN PASSWORD '$APPPW'" >/dev/null
DB=poms_sys; psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE DATABASE $DB OWNER poms_app" >/dev/null
# throw-away signing key (trusted ONLY through POMS_TEST_TRUSTED_KEYS, which production builds ignore) and a fake tailscale
node -e '
const c=require("crypto"),fs=require("fs");const k=c.generateKeyPairSync("ed25519");
fs.writeFileSync(process.argv[1]+"/testkey.pem",k.privateKey.export({type:"pkcs8",format:"pem"}),{mode:0o600});
fs.writeFileSync(process.argv[1]+"/trusted-test.json",JSON.stringify({keys:[{id:"test",publicKeyPem:k.publicKey.export({type:"spki",format:"pem"}).toString()}]}));' "$WORK"
cat > "$WORK/fake-tailscale.sh" <<EOF
#!/bin/sh
echo "\$@" >> "$WORK/ts.log"
case "\$1 \$2" in
  "status --json") echo '{"BackendState":"Running","Self":{"DNSName":"poms-office.tail1234.ts.net.","TailscaleIPs":["100.101.102.103"]},"CertDomains":["poms-office.tail1234.ts.net"]}';;
  "serve status") if [ -f "$WORK/serving" ]; then if [ -f "$WORK/legacy-serve" ]; then T=$PORT; else T=$POMS_REMOTE_PORT; fi; echo "{\"Web\":{\"poms-office.tail1234.ts.net:443\":{\"Handlers\":{\"/\":{\"Proxy\":\"http://127.0.0.1:\$T\"}}}}}"; else echo '{}'; fi;;
  "serve --bg") touch "$WORK/serving";;
  "serve reset") rm -f "$WORK/serving";;
esac
EOF
chmod +x "$WORK/fake-tailscale.sh"; echo "test-session-secret-$(openssl rand -hex 24)" > "$WORK/sessionsecret"
cat > "$WORK/updater-cmd.sh" <<EOF
#!/bin/sh
echo "\$POMS_UPDATE_PACKAGE|\$POMS_UPDATE_BACKUP" > "$WORK/updater-called.txt"
EOF
chmod +x "$WORK/updater-cmd.sh"
(cd "$APP" && SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$DB npx tsx scripts/migrate.ts >/dev/null 2>&1) || { echo "migration failed"; exit 1; }
(cd "$APP" && exec env PORT=$PORT HOST=127.0.0.1 NODE_ENV=development DISABLE_HMR=true SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=$DB \
  OFFICE_STORAGE_DIR="$WORK/office-$DB" POMS_DISABLE_AUTOMATED_BACKUP=true APP_URL=http://localhost:$PORT SESSION_SECRET="$(cat "$WORK/sessionsecret")" \
  POMS_SUPPORT_EXPIRY_MS=1000 POMS_LOGIN_RATE_MAX=500 POMS_TEST_TRUSTED_KEYS="$WORK/trusted-test.json" POMS_TAILSCALE_EXE="$WORK/fake-tailscale.sh" POMS_GITHUB_API="http://127.0.0.1:$GHPORT" POMS_UPDATER_CMD="$WORK/updater-cmd.sh" \
  npx tsx server.ts >"$WORK/server.log" 2>&1) &
PIDS+=($!)
for _ in $(seq 1 60); do curl -sf -o /dev/null "http://127.0.0.1:$PORT/api/health" && break; sleep 1; done
curl -sf -o /dev/null "http://127.0.0.1:$PORT/api/health" || { echo "server did not start"; tail -20 "$WORK/server.log"; exit 1; }
PGURL="postgres://poms_app:$APPPW@127.0.0.1:$PGPORT/$DB"
echo "== api"; POMS_GITHUB_API="http://127.0.0.1:$GHPORT" node "$E2E/test-system.mjs" "http://127.0.0.1:$PORT" "$PGURL" "$WORK/state.json" "$WORK" > "$OUT/system.txt" 2>&1 || rc=1; grep -E "^FAIL|passed" "$OUT/system.txt"
echo "== chrome"; mkdir -p "$OUT/screenshots"; node "$E2E/pw-system.mjs" "http://127.0.0.1:$PORT" "$OUT/screenshots" "$WORK/state.json" "$WORK" "$PGURL" > "$OUT/pw-system.txt" 2>&1 || rc=1; grep -E "^FAIL|passed" "$OUT/pw-system.txt"
echo "== remote origin"; node "$E2E/test-remote-origin.mjs" "http://127.0.0.1:$PORT" "$WORK/state.json" "$WORK" > "$OUT/remote-origin.txt" 2>&1 || rc=1; grep -E "^FAIL|passed" "$OUT/remote-origin.txt"
if [[ -f "$E2E/test-updater.mjs" ]]; then echo "== updater"; node "$E2E/test-updater.mjs" "$PGURL" "$WORK" "$PGBIN" "$APPPW" "$PGPORT" > "$OUT/updater.txt" 2>&1 || rc=1; grep -E "^FAIL|passed" "$OUT/updater.txt"; fi
echo "results: $OUT"; exit $rc
