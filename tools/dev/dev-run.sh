#!/usr/bin/env bash
# Runs THIS worktree as a development server against the isolated dev database and storage.
# Usage: tools/dev/dev-run.sh [port] [name]     (default port 3100; extra worktrees need their own port, e.g. 3101)
set -euo pipefail
# a developer's .env must never leak into test/preview servers (dotenv would fill secrets, ADMIN_PASSCODE, FORCE_HTTPS… the script does not set): ignore it
export DOTENV_CONFIG_PATH=/dev/null
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PORT="${1:-3100}"; NAME="${2:-$(basename "$APP")}"
[[ "$PORT" != 3000 ]] || die "port 3000 is the live system"
"$APP/tools/dev/dev-db.sh" start
. "$DEV_SECRETS"
[[ -d "$APP/node_modules" ]] || (cd "$APP" && npm ci --silent)
mkdir -p "$DEV_HOME/storage/$NAME"
cd "$APP"
exec env PORT="$PORT" HOST=127.0.0.1 NODE_ENV=development APP_URL="http://localhost:$PORT" \
  SQL_HOST=127.0.0.1 SQL_PORT=$DEV_PGPORT SQL_USER=$DEV_USER SQL_PASSWORD=$DEV_APP_PASSWORD SQL_DB_NAME=$DEV_DB \
  POMS_TLS_DIR="$DEV_HOME/tls" OFFICE_STORAGE_DIR="$DEV_HOME/storage/$NAME" POMS_DISABLE_AUTOMATED_BACKUP=true \
  SESSION_SECRET="dev-$DEV_APP_PASSWORD" BACKUP_ENCRYPTION_KEY="dev-$DEV_APP_PASSWORD" \
  npx tsx server.ts
