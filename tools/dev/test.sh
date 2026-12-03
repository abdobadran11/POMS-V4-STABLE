#!/usr/bin/env bash
# Runs the right tests. Usage: tools/dev/test.sh [quick|archive|completion|bundle|full]
#   quick = type-check + UI RTL/token checks (seconds) · archive = Smart Archive API+UI · completion = OCR/search/bridge/Chrome · bundle = production-style bundle · full = everything (tools/dev/check.sh)
set -euo pipefail
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; cd "$APP"; . "$APP/tools/dev/common.sh"
case "${1:-quick}" in
  quick) npm run lint && node tools/dev/check-ui-rtl.mjs && node tests/e2e/test-ui-tokens.mjs ;;
  archive) bash tests/e2e/run-archive.sh ;;
  completion) bash tests/e2e/run-completion.sh ;;
  bundle) bash tests/e2e/run-bundle.sh ;;
  full) tools/dev/check.sh 2>&1 | tee "$DEV_HOME/last-check.log" | tail -25; echo "$(date '+%F %T') $(git rev-parse --short HEAD) $(grep -cE 'passed' "$DEV_HOME/last-check.log" || true) suites reported" > "$DEV_HOME/last-check.txt" ;;
  *) echo "usage: test.sh quick|archive|completion|bundle|full"; exit 2 ;;
esac
