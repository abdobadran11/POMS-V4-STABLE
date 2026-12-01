#!/usr/bin/env bash
# Merges a feature branch into develop ONLY if its working tree is clean and the full check passes, then pushes develop.
# Usage: tools/dev/merge-feature.sh feature/<name>
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
BR="${1:?feature/<name>}"
WT="$(git -C "$DEV_HOME/develop" worktree list --porcelain | awk -v b="refs/heads/$BR" '/^worktree /{p=$2} $0=="branch " b {print p}')"
[[ -n "$WT" ]] || die "no worktree has $BR checked out"
[[ -z "$(git -C "$WT" status --porcelain)" ]] || die "uncommitted changes in $WT"
"$WT/tools/dev/check.sh"
cd "$DEV_HOME/develop"
[[ -z "$(git status --porcelain)" ]] || die "develop worktree is not clean"
git pull -q --ff-only origin develop
git merge --no-ff -m "Merge $BR into develop" "$BR"
git push origin develop
echo "merged and pushed. Remove the worktree when done: git worktree remove $WT"
