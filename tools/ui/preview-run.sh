#!/usr/bin/env bash
# UI preview server: THIS worktree against a separate SYNTHETIC database (poms_ui_preview) inside the dev PostgreSQL cluster.
# Never touches poms_dev, the live system (:3000) or PostgreSQL :5432. Usage: tools/ui/preview-run.sh [port, default 3110] [development|production]  (production serves the built dist/ for load-speed measurements)
set -euo pipefail
# a developer's .env must never leak into test/preview servers (dotenv would fill secrets, ADMIN_PASSCODE, FORCE_HTTPS… the script does not set): ignore it
export DOTENV_CONFIG_PATH=/dev/null
. "$(dirname "${BASH_SOURCE[0]}")/../dev/common.sh"
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PORT="${1:-3110}"; MODE="${2:-development}"; PDB="${POMS_PREVIEW_DB:-poms_ui_preview}"   # POMS_PREVIEW_DB=poms_ui_50k … for the scale databases
[[ "$PDB" =~ ^poms_ui_[a-z0-9_]+$ ]] || die "preview databases are named poms_ui_*"
[[ "$PORT" != 3000 ]] || die "port 3000 is the live system"
"$APP/tools/dev/dev-db.sh" start >/dev/null
. "$DEV_SECRETS"; export PGPASSWORD="$(cat "$DEV_HOME/.su-pw")"
psql -qw -h 127.0.0.1 -p "$DEV_PGPORT" -U postgres -tc "SELECT 1 FROM pg_database WHERE datname='$PDB'" | grep -q 1 || psql -qw -h 127.0.0.1 -p "$DEV_PGPORT" -U postgres -c "CREATE DATABASE $PDB OWNER $DEV_USER"
export SQL_HOST=127.0.0.1 SQL_PORT=$DEV_PGPORT SQL_USER=$DEV_USER SQL_PASSWORD=$DEV_APP_PASSWORD SQL_DB_NAME=$PDB
(cd "$APP" && npx tsx scripts/migrate.ts >/dev/null)
STORE=$([ "$PDB" = poms_ui_preview ] && echo ui-preview || echo "$PDB")   # the original preview keeps its storage folder name
mkdir -p "$DEV_HOME/storage/$STORE" "$DEV_HOME/storage/$STORE-production" "$DEV_HOME/ui-preview"
cd "$APP"
# the preview is hammered by capture/measure scripts: raise the (env-configurable) login limit for THESE servers only
exec env POMS_LOGIN_RATE_MAX=1000 PORT="$PORT" HOST=127.0.0.1 NODE_ENV="$MODE" APP_URL="http://localhost:$PORT" \
  POMS_TLS_DIR="$DEV_HOME/tls" OFFICE_STORAGE_DIR="$DEV_HOME/storage/$STORE$([ "$MODE" = production ] && echo -production)" POMS_DISABLE_AUTOMATED_BACKUP=true \
  SESSION_SECRET="dev-$DEV_APP_PASSWORD" BACKUP_ENCRYPTION_KEY="dev-$DEV_APP_PASSWORD" \
  npx tsx server.ts
