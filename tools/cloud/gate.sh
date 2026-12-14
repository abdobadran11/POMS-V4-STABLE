#!/usr/bin/env bash
# Runs the POMS test gate in STAGES, so each command finishes in minutes (a Claude Code cloud session can run a foreground command ~10 min and a background one ~30 more; the whole
# gate, tests/e2e/run-all.sh, takes about an hour and belongs to GitHub Actions). Synthetic data only; every stage creates and removes its own PostgreSQL cluster.
#   bash tools/cloud/gate.sh list                 stages and typical duration (on a 4-vCPU machine)
#   bash tools/cloud/gate.sh static               type-check, RTL / UI-token checks, secret scan of what is about to be pushed   (~2 min)
#   bash tools/cloud/gate.sh <stage> [<stage>…]   security | backup | eforms | c360 | lifecycle | simplify | identity | dashboard | archive-structure | print | archive | completion | network | connectivity | functional | monitor | system | search | bundle
#   bash tools/cloud/gate.sh all                  EVERYTHING in one go (run-all.sh, ~1 h): for CI / a machine that stays on
# Results: $POMS_GATE_OUT (default ~/poms-gate/<stage>); the last lines printed are the pass/fail summary, exit code 1 on any failure.
set -uo pipefail
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; cd "$APP"; E2E="$APP/tests/e2e"; OUT_BASE="${POMS_GATE_OUT:-$HOME/poms-gate}"
declare -A SCRIPT=( [security]=run-security.sh [backup]=run-backup.sh [eforms]=run-eforms.sh [c360]=run-c360.sh [lifecycle]=run-lifecycle.sh [simplify]=run-simplify.sh [identity]=run-identity.sh [dashboard]=run-dashboard.sh [archive-structure]=run-archive-structure.sh [print]=run-print.sh [archive]=run-archive.sh [completion]=run-completion.sh [network]=run-network.sh [connectivity]=run-connectivity.sh [functional]=run-functional.sh [monitor]=run-monitor.sh [system]=run-system.sh [search]=run-search.sh [bundle]=run-bundle.sh )
declare -A TIME=( [static]="~2 min" [security]="~8 min" [backup]="~10 min" [eforms]="~12 min" [c360]="~15 min" [lifecycle]="~6 min" [simplify]="~4 min" [identity]="~8 min (Chrome + Firefox + WebKit; needs npx playwright-core install firefox webkit)" [dashboard]="~6 min (role API + rules unit + home screen of every role in Chrome and Firefox; needs npx playwright-core install firefox)" [archive-structure]="~25 min (legacy back-fill, 1,200 citizens, daily archive, backup elsewhere, Chrome)" [print]="~10 min (units, API + PostgreSQL, Chrome, Firefox + WebKit editor)" [archive]="~10 min" [completion]="~6 min" [network]="~5 min" [connectivity]="~3 min" [functional]="~5 min" [monitor]="~8 min (publisher unit + PostgreSQL + HTTP + Chrome)" [system]="~6 min" [search]="~8 min (voice suites skipped without a speech engine)" [bundle]="~6 min (needs the npm registry)" [all]="~60-90 min" )
# the voice suites need whisper.cpp + models + recordings that live outside the repository: skip them (reported as SKIP) when they are not there
[[ -z "${POMS_SKIP_VOICE:-}" && ! -d "${POMS_VOICE_SAMPLES:-$HOME/POMS-Dev/voice/samples}" ]] && export POMS_SKIP_VOICE=1
export DOTENV_CONFIG_PATH=/dev/null   # a .env must never leak into a test server
rc=0
# the backup suite restores a backup written by the PREVIOUS release's own code (git archive of a pinned commit): a shallow clone (CI, cloud sessions) lacks it, so fetch exactly that one commit
ensure_old_ref() { local ref; ref="$(sed -n 's/.*POMS_BACKUP_OLD_REF:-\([0-9a-f]\{40\}\)}.*/\1/p' "$E2E/run-backup.sh" | head -1)"; [[ -z "$ref" ]] && return 0; git cat-file -e "${ref}^{commit}" 2>/dev/null || git fetch --quiet --no-tags --depth=1 origin "$ref" || echo "WARN could not fetch the previous-release commit $ref: the backup v1 / key suites will fail"; }
guard() { bash "$APP/tools/cloud/guard.sh" >/dev/null || { echo "isolation guard FAILED — refusing to run tests (bash tools/cloud/guard.sh shows why)"; exit 2; }; }
stage_static() {
  echo "== static"; [[ -d node_modules ]] || npm ci --no-audit --no-fund >/dev/null
  npm run lint --silent && echo "PASS type-check" || { echo "FAIL type-check"; return 1; }
  node --import tsx tests/e2e/test-activity-math.mts || { echo "FAIL activity math"; return 1; }
  node --import tsx tests/e2e/test-missions-math.mts | tail -1 | grep -q "passed" && echo "PASS missions state machine / Cairo time (unit)" || { echo "FAIL missions math"; return 1; }
  node --import tsx tests/e2e/test-presence-math.mts | tail -1 | grep -q "passed" && echo "PASS live presence status and visibility rules (unit)" || { echo "FAIL presence math"; return 1; }
  node --import tsx tests/e2e/test-report-math.mts | tail -1 | grep -q "passed" && echo "PASS report periods (half-open Cairo days, unit)" || { echo "FAIL report math"; return 1; }
  node --import tsx tests/e2e/test-monitor-math.mts | tail -1 | grep -q "passed" && echo "PASS Monitor publisher: privacy k>=5 / Cairo days / key custody / vendored HPKE / no network code (unit)" || { echo "FAIL monitor unit tests"; return 1; }
  node --import tsx tests/e2e/test-print-units.mts | tail -1 | grep -q "passed$" && echo "PASS print centre: document sanitiser (XSS), numbering, fields, bidi, PDF layout (unit)" || { echo "FAIL print centre unit tests (npx tsx tests/e2e/test-print-units.mts)"; return 1; }
  node --import tsx tests/e2e/test-csv.mts | tail -1 | grep -q "passed" && echo "PASS CSV export keeps text as text (formula guard, unit)" || { echo "FAIL csv unit"; return 1; }
  node tools/dev/verify-vendor.mjs >/dev/null && echo "PASS vendored packages are the reviewed bytes (xlsx, HPKE, TipTap editor bundle: no eval / no network code)" || { echo "FAIL vendored package check (node tools/dev/verify-vendor.mjs shows why)"; return 1; }
  node tools/release/make-runtime-lock.mjs --check >/dev/null && echo "PASS Windows runtime lock matches package-lock.json (pinned versions)" || { echo "FAIL Windows runtime lock (node tools/release/make-runtime-lock.mjs --check shows why)"; return 1; }
  if command -v pwsh >/dev/null; then
    pwsh -NoProfile -File windows/ci/test-backup-policy.ps1 | tail -1 | grep -q ' 0 failed' && echo "PASS backup retention policy never deletes (pwsh unit test)" || { echo "FAIL backup policy unit test"; return 1; }
    pwsh -NoProfile -File windows/ci/test-keys-vault.ps1 | tail -1 | grep -q ' 0 failed' && echo "PASS office secrets vault round trip (pwsh unit test)" || { echo "FAIL keys vault unit test"; return 1; }
  else echo "SKIP pwsh not installed: backup policy and keys vault unit tests"; fi
  bash tests/e2e/test-keys-custody.sh | tail -1 | grep -q ' 0 failed' && echo "PASS signing-key custody (throw-away key)" || { echo "FAIL key custody test"; return 1; }
  npx tsx tools/dev/gen-v5-docs.mts --check >/dev/null 2>&1 && echo "PASS V5-readiness documents match the code (generated)" || { echo "FAIL docs/v5-readiness out of date (npx tsx tools/dev/gen-v5-docs.mts)"; return 1; }
  node tools/dev/check-ui-rtl.mjs >/dev/null && echo "PASS RTL check" || { echo "FAIL RTL check"; return 1; }
  node tests/e2e/test-ui-tokens.mjs >/dev/null && echo "PASS UI tokens" || { echo "FAIL UI tokens"; return 1; }
  local base; base="$(git rev-parse --verify -q origin/develop || git rev-parse --verify -q develop || echo HEAD~1)"
  node tools/dev/scan-secrets.mjs range "HEAD --not $base" >/dev/null && echo "PASS secret scan of the commits since develop" || { echo "FAIL secret scan (node tools/dev/scan-secrets.mjs range \"HEAD --not $base\")"; return 1; }
  node tools/dev/scan-secrets.mjs tree HEAD >/dev/null && echo "PASS secret scan of the tree" || { echo "FAIL secret scan of the tree"; return 1; }
  git diff --quiet 2>/dev/null || echo "NOTE uncommitted changes present"
}
[[ $# -eq 0 || "$1" == list ]] && { for s in static security backup eforms c360 lifecycle simplify identity dashboard archive-structure print archive completion network connectivity functional monitor system search bundle all; do printf '  %-11s %s\n' "$s" "${TIME[$s]}"; done; exit 0; }
guard
for s in "$@"; do
  case "$s" in
    static) stage_static || rc=1 ;;
    all) echo "== all (run-all.sh)"; ensure_old_ref; mkdir -p "$OUT_BASE/all"; POMS_TEST_HTTPS_PORT="${POMS_TEST_HTTPS_PORT:-3445}" bash "$E2E/run-all.sh" "$OUT_BASE/all" || rc=1 ;;
    *) [[ -n "${SCRIPT[$s]:-}" ]] || { echo "unknown stage: $s (bash tools/cloud/gate.sh list)"; exit 2; }
       [[ "$s" == backup ]] && ensure_old_ref; echo "== $s (${TIME[$s]})"; mkdir -p "$OUT_BASE/$s"; bash "$E2E/${SCRIPT[$s]}" "$OUT_BASE/$s" 2>&1 | tail -40 | cut -c1-220; [[ ${PIPESTATUS[0]} -eq 0 ]] || rc=1 ;;
  esac
done
[[ $rc -eq 0 ]] && echo "GATE OK ($*)" || echo "GATE FAILED ($*)"; exit $rc
