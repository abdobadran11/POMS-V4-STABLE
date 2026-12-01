#!/usr/bin/env bash
# Cuts a stable release: merges develop into main in a TEMPORARY worktree (the live folder is never touched),
# runs the full check, tags vX.Y.Z and builds the Windows installer. Nothing is pushed or published without flags.
# Usage: tools/dev/release.sh X.Y.Z [--dry-run] [--no-build] [--push]
#   --dry-run  merge + check only, then discard everything (no tag, no push)
#   --push     push main and the tag to GitHub (private repo)
# Updating the LIVE system is a separate, manual step: see docs/DEVELOPMENT.md (backup first, explicit approval).
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"
V="${1:?version X.Y.Z}"; shift || true
DRY=0; BUILD=1; PUSH=0
for a in "$@"; do case "$a" in --dry-run) DRY=1;; --no-build) BUILD=0;; --push) PUSH=1;; *) die "unknown flag $a";; esac; done
[[ "$V" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "version must look like 4.2.0"
G="git -C $DEV_HOME/develop"
$G fetch -q origin
[[ -z "$($G status --porcelain)" ]] || die "develop worktree is not clean"
[[ "$($G rev-parse develop)" == "$($G rev-parse origin/develop)" ]] || die "develop and origin/develop differ: push or pull first"
! $G rev-parse -q --verify "refs/tags/v$V" >/dev/null || die "tag v$V already exists"
TMP="$DEV_HOME/wt/release-$V"
$G worktree add -q --detach "$TMP" main
trap '$G worktree remove --force "$TMP" >/dev/null 2>&1 || true' EXIT
cd "$TMP"
git merge --no-ff -q -m "Release v$V" origin/develop
tools/dev/check.sh
if [[ $BUILD -eq 1 && $DRY -eq 0 ]]; then
  export POMS_PKG="${POMS_PKG:-$HOME/Desktop/POMS-WINDOWS-INSTALLER/offline-packages}"
  [[ -d "$POMS_PKG" ]] || (cd windows && ./fetch-packages.sh)
  (cd windows && ./build-installer.sh "$V")
  OUT="$HOME/POMS-Releases/v$V"; mkdir -p "$OUT"
  cp windows/output/POMS-V4-Setup-x64.exe "$OUT/"; (cd "$OUT" && sha256sum POMS-V4-Setup-x64.exe > SHA256SUMS)
  echo "installer: $OUT/POMS-V4-Setup-x64.exe"
fi
if [[ $DRY -eq 1 ]]; then echo "dry run OK: develop merges into main cleanly and all checks pass (nothing changed)"; exit 0; fi
git tag -a "v$V" -m "POMS v$V"
if [[ $PUSH -eq 1 ]]; then git push origin HEAD:main "v$V"; else echo "tagged v$V locally (local main untouched). Publish later with: git push origin \"v$V^{commit}:main\" v$V"; fi
