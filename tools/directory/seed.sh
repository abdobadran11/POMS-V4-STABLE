#!/usr/bin/env bash
# Seeds/updates the DEV directory (port 55433) from data/directory/*.json. Refuses the live database port. Safe to re-run.
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/../dev/common.sh"; [[ "$DEV_PGPORT" != 5432 ]] || die "refusing port 5432"; . "$DEV_SECRETS"
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; cd "$APP"
SQL_HOST=127.0.0.1 SQL_PORT=$DEV_PGPORT SQL_USER=$DEV_USER SQL_PASSWORD=$DEV_APP_PASSWORD SQL_DB_NAME=$DEV_DB npx tsx scripts/migrate.ts >/dev/null
SQL_HOST=127.0.0.1 SQL_PORT=$DEV_PGPORT SQL_USER=$DEV_USER SQL_PASSWORD=$DEV_APP_PASSWORD SQL_DB_NAME=$DEV_DB npx tsx tools/directory/seed.mts "${1:-data/directory/hawamdeya-abunomros.json}"
