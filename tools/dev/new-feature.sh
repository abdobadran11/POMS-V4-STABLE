#!/usr/bin/env bash
# Creates an isolated Git worktree + branch for one feature.
# Usage: tools/dev/new-feature.sh <agent: claude|codex> <feature-name> [base: develop]
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
AGENT="${1:?agent (claude|codex)}"; NAME="${2:?feature name}"; BASE="${3:-develop}"
DIR="$DEV_HOME/wt/$AGENT-$NAME"; BR="feature/$NAME"
git -C "$DEV_HOME/develop" worktree add -b "$BR" "$DIR" "$BASE"
(cd "$DIR" && npm ci --silent)
echo "worktree: $DIR  branch: $BR"
echo "Add a claim row in COORDINATION.md (agent, paths, purpose). Run it with: $DIR/tools/dev/dev-run.sh 310X"
