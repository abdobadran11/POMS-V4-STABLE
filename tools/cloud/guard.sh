#!/usr/bin/env bash
# Isolation guard for cloud / CI development: proves this environment is NOT wired to the office system. Exit 1 on any hard violation.
#   - no environment variable points at a database that is not local (SQL_HOST / DATABASE_URL / PG*), at port 5432 or 3443, or at an office storage folder
#   - no .env file with real-looking settings is present (cloud development never needs one: every test generates its own throw-away secrets)
#   - nothing of the office is reachable: the office service port 3443 and the live database port 5432 are not LISTENING on this machine (warning on a developer's own computer, failure with POMS_CLOUD=1 / CI=true)
set -uo pipefail
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; BAD=0; STRICT=0; [[ "${POMS_CLOUD:-}" == 1 || "${CI:-}" == true || "${CLAUDE_CODE_REMOTE:-}" == true ]] && STRICT=1
ok() { echo "  ok    $*"; }; bad() { echo "  FAIL  $*"; BAD=1; }; warn() { echo "  WARN  $*"; }
for v in SQL_HOST PGHOST DATABASE_URL POMS_DATABASE_URL; do val="${!v:-}"; [[ -z "$val" ]] && continue; if [[ "$val" =~ (127\.0\.0\.1|localhost|::1|/tmp|/var/run) ]]; then ok "$v is local"; else bad "$v points at a non-local host (a cloud environment must never use the office database)"; fi; done
for v in SQL_PORT PGPORT; do val="${!v:-}"; [[ -z "$val" ]] && continue; [[ "$val" == 5432 ]] && bad "$v=5432 is the live database port" || ok "$v=$val"; done
env | grep -E '^(APP_URL|POMS_[A-Z_]*URL|PORT|HTTPS_PORT|POMS_HTTPS_PORT)=' | grep -E ':3443(/|$)|=3443$' >/dev/null && bad "an environment variable uses port 3443 (the office service)"
[[ -n "${OFFICE_STORAGE_DIR:-}" && ! "${OFFICE_STORAGE_DIR}" =~ ^(/tmp/|/var/tmp/|\./|\.dev-storage) && $STRICT == 1 ]] && bad "OFFICE_STORAGE_DIR=${OFFICE_STORAGE_DIR} is not a temporary folder"
if [[ -f "$APP/.env" ]]; then if grep -qE '__generated|change-me' "$APP/.env" || ! grep -qE '^(SQL_PASSWORD|SESSION_SECRET)=.{12,}' "$APP/.env"; then warn ".env exists but holds template values"; else [[ $STRICT == 1 ]] && bad ".env with real-looking secrets exists in a cloud/CI checkout (delete it: tests never read it)" || warn ".env present (developer machine; tests ignore it: DOTENV_CONFIG_PATH=/dev/null)"; fi; else ok "no .env file"; fi
listening() { ss -ltn 2>/dev/null | awk -v p=":$1" '$4 ~ p"$" {f=1} END{exit !f}'; }
for p in 3443 5432; do if listening $p; then [[ $STRICT == 1 ]] && bad "port $p is listening on this machine (office service / live database)" || warn "port $p is listening on this machine (fine on a developer computer; tests use private ports and throw-away clusters)"; else ok "port $p not listening"; fi; done
grep -rIl --include=*.sh --include=*.mjs --include=*.mts -E 'localhost:3443|127\.0\.0\.1:3443|:5432/' "$APP/tests" "$APP/tools/cloud" 2>/dev/null | grep -v "guard.sh" | head -3 | while read -r f; do bad "test script ${f#$APP/} references the office service or live database"; done
exit $BAD
