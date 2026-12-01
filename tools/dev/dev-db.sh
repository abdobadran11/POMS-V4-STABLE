#!/usr/bin/env bash
# Isolated development database: a separate PostgreSQL cluster in ~/POMS-Dev/pgdata (port 55433).
# Usage: tools/dev/dev-db.sh start|stop|status|reset
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
mkdir -p "$DEV_HOME"
init() {
  [[ -d "$DEV_PGDATA" ]] && return
  umask 077
  openssl rand -hex 16 > "$DEV_HOME/.su-pw"
  { echo "DEV_APP_PASSWORD=$(openssl rand -hex 12)"; } > "$DEV_SECRETS"
  "$DEV_PGBIN/initdb" -D "$DEV_PGDATA" -U postgres --pwfile="$DEV_HOME/.su-pw" -E UTF8 --locale=C -A scram-sha-256 >/dev/null
}
start() {
  init
  "$DEV_PGBIN/pg_ctl" -D "$DEV_PGDATA" status >/dev/null 2>&1 || \
    "$DEV_PGBIN/pg_ctl" -D "$DEV_PGDATA" -o "-p $DEV_PGPORT -k $DEV_HOME -c listen_addresses=127.0.0.1" -l "$DEV_HOME/pg.log" -w start >/dev/null
  . "$DEV_SECRETS"; export PGPASSWORD="$(cat "$DEV_HOME/.su-pw")"
  q() { psql -qw -h 127.0.0.1 -p "$DEV_PGPORT" -U postgres "$@"; }
  q -tc "SELECT 1 FROM pg_roles WHERE rolname='$DEV_USER'" | grep -q 1 || q -c "CREATE ROLE $DEV_USER LOGIN PASSWORD '$DEV_APP_PASSWORD'"
  q -tc "SELECT 1 FROM pg_database WHERE datname='$DEV_DB'" | grep -q 1 || q -c "CREATE DATABASE $DEV_DB OWNER $DEV_USER"
  q -tc "SELECT 1 FROM pg_roles WHERE rolname='poms_ro'" | grep -q 1 || q -c "CREATE ROLE poms_ro LOGIN PASSWORD '$DEV_APP_PASSWORD' IN ROLE pg_read_all_data"
  q -c "ALTER ROLE poms_ro SET default_transaction_read_only = on" >/dev/null
  (cd "$APP" && SQL_HOST=127.0.0.1 SQL_PORT=$DEV_PGPORT SQL_USER=$DEV_USER SQL_PASSWORD=$DEV_APP_PASSWORD SQL_DB_NAME=$DEV_DB npx tsx scripts/migrate.ts >/dev/null)
  echo "dev database ready: 127.0.0.1:$DEV_PGPORT/$DEV_DB (migrations applied)"
}
case "${1:-status}" in
  start) start ;;
  stop) "$DEV_PGBIN/pg_ctl" -D "$DEV_PGDATA" -m fast stop ;;
  status) "$DEV_PGBIN/pg_ctl" -D "$DEV_PGDATA" status 2>&1 | head -1 ;;
  reset) # drops ONLY the dev database; refuses to run against anything but the dev port
    [[ "$DEV_PGPORT" != 5432 ]] || die "refusing to reset port 5432"
    . "$DEV_SECRETS"; export PGPASSWORD="$(cat "$DEV_HOME/.su-pw")"
    psql -qw -h 127.0.0.1 -p "$DEV_PGPORT" -U postgres -c "DROP DATABASE IF EXISTS $DEV_DB WITH (FORCE)"
    start ;;
  *) die "usage: dev-db.sh start|stop|status|reset" ;;
esac
