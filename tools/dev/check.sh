#!/usr/bin/env bash
# The gate every change must pass before merging: type-check, build, full end-to-end suite (temporary database).
set -euo pipefail
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; cd "$APP"
[[ -d node_modules ]] || npm ci --silent
npm run lint
npm run build >/dev/null
bash tests/e2e/run-all.sh
