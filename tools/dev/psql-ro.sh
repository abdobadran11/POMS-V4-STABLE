#!/usr/bin/env bash
# Read-only SQL against the DEV database only (port 55433, role poms_ro: read-all-data + read-only transactions). Refuses anything else.
# Usage: tools/dev/psql-ro.sh "select count(*) from dms_documents"       (no third-party MCP server: the official Postgres MCP is archived/unmaintained)
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"; [[ "$DEV_PGPORT" != 5432 ]] || die "refusing port 5432"
. "$DEV_SECRETS"; PGPASSWORD="$DEV_APP_PASSWORD" psql -qw -h 127.0.0.1 -p "$DEV_PGPORT" -U poms_ro -d "$DEV_DB" -c "${1:?SQL}"
