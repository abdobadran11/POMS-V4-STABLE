#!/usr/bin/env bash
# Commit (message required) and push the CURRENT feature branch. Never touches main, never force-pushes, refuses if the secrets hook would block.
set -euo pipefail
MSG="${1:?commit message}"; B="$(git rev-parse --abbrev-ref HEAD)"
[[ "$B" != main ]] || { echo "refusing to commit on main (use feature/* branches)"; exit 1; }
git add -A; git diff --cached --quiet && echo "nothing to commit" || git commit -q -m "$MSG

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
git push -u origin "$B" 2>&1 | tail -2; git log -1 --format='%h %s'
