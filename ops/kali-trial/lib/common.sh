# مشترك بين سكربتات النسخة التجريبية. لا يلمس أي شيء خارج هذا المجلد.
set -euo pipefail
T="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck disable=SC1091
. "$T/trial.conf"
SRC="$T/src"; DATA="$T/data"; RUN="$T/run"; LOGS="$T/logs"; SNAP="$T/snapshots"; CONF="$T/config"
PGDATA="$DATA/pg"; PGSOCK="$DATA/pg-sock"; OFFICE="$DATA/office"; TLS="$DATA/tls"; KEYS="$DATA/keys"; MONOUT="$DATA/monitor-out"; MIRROR="$DATA/dms-mirror"; DBBK="$DATA/db-backups"; CHROME="$DATA/chrome-profile"
HTTPS_PORT=$((APP_PORT + 343)); REMOTE_PORT=$((APP_PORT + 400)); DB=poms_trial; DBUSER=poms_app
PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1 || true)"
say() { printf '%s\n' "$*"; }
die() { printf '✖ %s\n' "$*" >&2; exit 1; }
# منافذ الأنظمة الأخرى على هذا الجهاز (مكتب حقيقي، تطوير قديم، V5): ترفض هذه النسخة استعمالها مهما كُتب في trial.conf
for p in "$APP_PORT" "$PG_PORT" "$HTTPS_PORT" "$REMOTE_PORT"; do case "$p" in 3000|3100|3343|3400|3443|5432|5433|55433|55494|55495) die "المنفذ $p محجوز لنظام آخر؛ غيّر trial.conf";; esac; done
mkdir -p "$RUN" "$LOGS" "$SNAP" "$CONF" "$DATA"
secrets() { [[ -f "$CONF/secrets.env" ]] || { umask 077; { echo "APP_DB_PASSWORD=$(openssl rand -hex 12)"; echo "SU_PASSWORD=$(openssl rand -hex 16)"; echo "SESSION_SECRET=$(openssl rand -hex 24)"; echo "BACKUP_ENCRYPTION_KEY=$(openssl rand -hex 24)"; } > "$CONF/secrets.env"; }; . "$CONF/secrets.env"; }
port_busy() { ss -ltn 2>/dev/null | awk -v p=":$1" '$4 ~ p"$" {f=1} END{exit !f}'; }
free_gb() { df -Pk "$T" | awk 'NR==2{printf "%d", $4/1048576}'; }
# عملية تخص هذه النسخة فقط: ملف pid + مجلد عملها داخل مجلدنا
mine() { local f="$1" pid; [[ -f "$f" ]] || return 1; pid="$(cat "$f")"; [[ -n "$pid" && -d "/proc/$pid" ]] || return 1; [[ "$(readlink "/proc/$pid/cwd" 2>/dev/null)" == "$T"* ]]; }
pg_running() { [[ -n "$PGBIN" && -d "$PGDATA" ]] && "$PGBIN/pg_ctl" -D "$PGDATA" status >/dev/null 2>&1; }
app_running() { mine "$RUN/app.pid"; }
psql_app() { PGPASSWORD="$APP_DB_PASSWORD" psql -qtAw -h 127.0.0.1 -p "$PG_PORT" -U "$DBUSER" -d "$DB" "$@"; }
psql_su() { PGPASSWORD="$SU_PASSWORD" psql -qtAw -h 127.0.0.1 -p "$PG_PORT" -U postgres "$@"; }
health() { curl -sf -o /dev/null --max-time 3 "http://127.0.0.1:$APP_PORT/api/health"; }
wait_health() { for _ in $(seq 1 "${1:-120}"); do health && return 0; sleep 1; done; return 1; }
app_env() { # بيئة الخادم: كل المسارات والأسرار داخل هذا المجلد، ولا ملف .env
  secrets
  echo "DOTENV_CONFIG_PATH=/dev/null PORT=$APP_PORT HOST=127.0.0.1 NODE_ENV=development DISABLE_HMR=true APP_URL=http://localhost:$APP_PORT SQL_HOST=127.0.0.1 SQL_PORT=$PG_PORT SQL_USER=$DBUSER SQL_PASSWORD=$APP_DB_PASSWORD SQL_DB_NAME=$DB OFFICE_STORAGE_DIR=$OFFICE POMS_TLS_DIR=$TLS POMS_KEY_DIR=$KEYS POMS_MONITOR_OUT_DIR=$MONOUT DMS_BACKUP_DIR=$MIRROR POMS_DISABLE_AUTOMATED_BACKUP=true POMS_LOGIN_RATE_MAX=300 SESSION_SECRET=$SESSION_SECRET BACKUP_ENCRYPTION_KEY=$BACKUP_ENCRYPTION_KEY"
}
run_in_src() { (cd "$SRC" && env $(app_env) "$@"); }
