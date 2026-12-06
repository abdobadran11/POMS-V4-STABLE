#!/usr/bin/env bash
# ISOLATED experiment: does PostgreSQL's COST of public.poms_key / public.poms_norm change the search plans (Seq Scan vs Bitmap) — see docs/ui/23 and docs/ui/24.
# Throw-away cluster (port 55496) + synthetic data (30k requests, 20k citizens, 10k directory orgs) migrated with THIS worktree's drizzle files.
# Nothing here touches the search engine, the tests, the 1500 ms limit, the dev cluster, the live system or the LAN service. usage: tools/ui/search-cost-experiment.sh [out-dir] [stages]
set -uo pipefail
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; OUT="${1:-$HOME/POMS-Dev/ui-preview/search-cost}"; STAGES="${2:-all}"
WORK="$(mktemp -d)"; PGBIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"; PGPORT=55496; mkdir -p "$OUT"
cleanup() { "$PGBIN/pg_ctl" -D "$WORK/pgdata" -m fast stop >/dev/null 2>&1; rm -rf "$WORK"; }; trap cleanup EXIT
openssl rand -hex 16 > "$WORK/su"; APPPW="$(openssl rand -hex 12)"
"$PGBIN/initdb" -D "$WORK/pgdata" -U postgres --pwfile="$WORK/su" -E UTF8 --locale=C -A scram-sha-256 >/dev/null
"$PGBIN/pg_ctl" -D "$WORK/pgdata" -o "-p $PGPORT -k $WORK -c listen_addresses=127.0.0.1" -l "$WORK/pg.log" -w start >/dev/null
export PGPASSWORD="$(cat "$WORK/su")"
psql -qw -h 127.0.0.1 -p $PGPORT -U postgres -c "CREATE ROLE poms_app LOGIN PASSWORD '$APPPW'" -c "CREATE DATABASE poms_cost OWNER poms_app" >/dev/null
(cd "$APP" && SQL_HOST=127.0.0.1 SQL_PORT=$PGPORT SQL_USER=poms_app SQL_PASSWORD=$APPPW SQL_DB_NAME=poms_cost npx tsx scripts/migrate.ts >/dev/null 2>&1)
SU_URL="postgres://postgres:$PGPASSWORD@127.0.0.1:$PGPORT/poms_cost" APP_URL="postgres://poms_app:$APPPW@127.0.0.1:$PGPORT/poms_cost" OUTDIR="$OUT" STAGES="$STAGES" PGPORT=$PGPORT PGBIN="$PGBIN" PGDATA="$WORK/pgdata" PGSOCK="$WORK" \
  node "$APP/tools/ui/search-cost-experiment.mjs"
echo "results: $OUT"
