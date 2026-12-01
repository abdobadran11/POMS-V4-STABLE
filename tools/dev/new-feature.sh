#!/usr/bin/env bash
# Creates an isolated Git worktree + branch for one feature.
# Usage: tools/dev/new-feature.sh <agent: claude|codex> <feature-name> [base: develop]
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
AGENT="${1:?agent (claude|codex)}"; NAME="${2:?feature name}"; BASE="${3:-develop}"
DIR="$DEV_HOME/wt/$AGENT-$NAME"; BR="feature/$NAME"
git -C "$DEV_HOME/develop" worktree add -b "$BR" "$DIR" "$BASE"
(cd "$DIR" && npm ci --silent)
# Project-only Claude Code settings (Auto Mode rules approved by the user). Worktrees do not inherit each other's .claude, so copy the approved file.
# The file lives outside Git ($DEV_HOME/claude-project-settings.json), is copied only if valid JSON with "$defaults" kept first in soft_deny, and is never overwritten or committed.
SRC="$DEV_HOME/claude-project-settings.json"; DST="$DIR/.claude/settings.local.json"
if [[ -f "$SRC" && ! -e "$DST" ]]; then
  if python3 -c 'import json,sys; d=json.load(open(sys.argv[1])); a=d["autoMode"]; assert a["soft_deny"][0]=="$defaults"' "$SRC" 2>/dev/null; then
    mkdir -p "$DIR/.claude" && cp "$SRC" "$DST" && chmod 600 "$DST" && echo "Auto Mode project rules applied: $DST"
  else echo "WARNING: $SRC is not a valid POMS Auto Mode file; not copied" >&2; fi
fi
echo "worktree: $DIR  branch: $BR"
echo "Add a claim row in COORDINATION.md (agent, paths, purpose). Run it with: $DIR/tools/dev/dev-run.sh 310X"
