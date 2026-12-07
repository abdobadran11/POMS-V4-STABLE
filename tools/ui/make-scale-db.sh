#!/usr/bin/env bash
# Builds a SYNTHETIC database of a given size inside the dev PostgreSQL cluster: poms_ui_<label> with N citizens, N requests, N archive index rows, 300 ministries, 30 employees.
# usage: tools/ui/make-scale-db.sh <label> <N> [port=3150]     e.g. tools/ui/make-scale-db.sh 50k 50000
# It starts a temporary preview server on that database (to create the administrator and run every rule), fills it, and stops the server. Never touches poms_dev or :5432.
set -euo pipefail
LABEL="${1:?label (3k, 10k, 50k)}"; N="${2:?records}"; PORT="${3:-3150}"
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; export POMS_PREVIEW_DB="poms_ui_$LABEL"
"$APP/tools/ui/preview-run.sh" "$PORT" > "$HOME/POMS-Dev/ui-preview/scale-$LABEL-server.log" 2>&1 &
SERVER=$!; trap 'pkill -P $SERVER 2>/dev/null; kill $SERVER 2>/dev/null || true; for p in $(ss -ltnp 2>/dev/null | grep ":$PORT " | grep -o "pid=[0-9]*" | cut -d= -f2); do kill $p 2>/dev/null; done' EXIT
for _ in $(seq 1 90); do curl -sf -o /dev/null "http://127.0.0.1:$PORT/api/health" && break; sleep 1; done
node "$APP/tools/ui/seed-synthetic.mjs" "http://127.0.0.1:$PORT" 60 45 > /dev/null
node "$APP/tools/ui/seed-large.mjs" "http://127.0.0.1:$PORT" "$N" "$N" 300 "$N" 30
