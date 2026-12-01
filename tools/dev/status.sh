#!/usr/bin/env bash
# One-screen project status: branches, worktrees, ports, dev DB, last test results, auto-runner. Cheap to run, no side effects.
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
D="$DEV_HOME/develop"
echo "== Git"; git -C "$D" fetch -q origin 2>/dev/null; for b in main develop; do printf '%-8s %s\n' "$b" "$(git -C "$D" log -1 --format='%h %s' "origin/$b" 2>/dev/null)"; done
echo "ahead of main: $(git -C "$D" rev-list --count origin/main..origin/develop 2>/dev/null) commits"
echo "== Worktrees"; git -C "$D" worktree list | sed 's|^/home/[^/]*/||'
echo "== Ports"; for p in 3000 3100 3101 3102 55433 5432; do ss -ltn 2>/dev/null | grep -q ":$p " && echo "$p listening" || echo "$p free"; done | tr '\n' ' '; echo
echo "== Dev DB: $("$D/tools/dev/dev-db.sh" status 2>&1 | head -1)"
[[ -f "$DEV_HOME/last-check.txt" ]] && { echo "== Last full check"; cat "$DEV_HOME/last-check.txt"; }
[[ -x "$D/tools/auto/auto.sh" ]] && { echo "== Auto-runner"; "$D/tools/auto/auto.sh" status 2>&1 | head -8; }
