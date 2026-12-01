#!/usr/bin/env bash
# Starts the dev preview (port 3100 by default, isolated dev DB/storage) and opens it in Google Chrome. Never touches the live system on 3000.
set -euo pipefail
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; PORT="${1:-3100}"
[[ "$PORT" != 3000 ]] || { echo "port 3000 is the live system"; exit 1; }
if ! curl -sf -o /dev/null "http://127.0.0.1:$PORT/api/health"; then nohup "$APP/tools/dev/dev-run.sh" "$PORT" "preview-$PORT" > "/tmp/poms-preview-$PORT.log" 2>&1 & for _ in $(seq 1 40); do curl -sf -o /dev/null "http://127.0.0.1:$PORT/api/health" && break; sleep 1; done; fi
URL="http://localhost:$PORT"
CHROME="$(command -v google-chrome || command -v google-chrome-stable || true)"
if [[ -z "$CHROME" ]]; then echo "Google Chrome غير مثبت (المتصفح المعتمد لـPOMS). افتح $URL يدوياً في أي متصفح."; else nohup "$CHROME" --app="$URL" >/dev/null 2>&1 & fi
echo "preview: $URL"
