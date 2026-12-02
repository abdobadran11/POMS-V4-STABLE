#!/usr/bin/env bash
# Maintainer-side release: takes the artifact of the "Windows release build" workflow run (or a local windows/output + windows/staging),
# signs the update package with the PRIVATE key (never leaves this machine), builds POMS-Update.exe, creates the GitHub PRE-release with checksums, tags the exact commit.
#   tools/release/publish.sh <version> [--key <pem> --key-id <id>] [--notes <md>] [--dry-run]
# Needs a clean windows/output built by windows/build-release.sh --key ... (the normal local path) — see docs/WINDOWS-TRIAL.md.
set -euo pipefail
VER="$1"; shift; KEY="${POMS_SIGNING_KEY:-$HOME/POMS-Dev/keys/poms-trial-2026-12.private.pem}"; KEYID="poms-trial-2026-12"; NOTES=""; DRY=0
while [[ $# -gt 0 ]]; do case "$1" in --key) KEY="$2"; shift 2;; --key-id) KEYID="$2"; shift 2;; --notes) NOTES="$2"; shift 2;; --dry-run) DRY=1; shift;; *) echo "unknown $1"; exit 2;; esac; done
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; OUT="$APP/windows/output"; TAG="v$VER"; COMMIT="$(git -C "$APP" rev-parse HEAD)"
for f in POMS-Server-Setup.exe POMS-Client-Setup.exe POMS-Update.exe "POMS-Update-$VER.zip" SHA256SUMS.txt; do [[ -f "$OUT/$f" ]] || { echo "missing $OUT/$f (run windows/build-release.sh --key ...)"; exit 1; }; done
git -C "$APP" diff --quiet && git -C "$APP" diff --cached --quiet || { echo "working tree is not clean: the tag must point at the commit the binaries were built from"; exit 1; }
[[ -z "$NOTES" ]] && { NOTES="$(mktemp)"; node "$APP/tools/release/make-docs.mjs" /dev/null >/dev/null 2>&1 || true; sed "s/{{VERSION}}/$VER/g" "$APP/windows/release-notes-ar.md" > "$NOTES"; }
BODY="$(mktemp)"; { cat "$NOTES"; echo; echo '## SHA256'; echo '```'; cat "$OUT/SHA256SUMS.txt"; echo '```'; echo; echo "**Commit:** \`$COMMIT\` — **ملفات EXE غير موقّعة بشهادة Authenticode** (حزمة التحديث موقّعة Ed25519)."; echo; echo 'التثبيت: شغّل POMS-Server-Setup.exe كمسؤول (انظر الأدلة). التحديث: مركز النظام ← التحديثات أو POMS-Update.exe.'; } > "$BODY"
echo "tag $TAG -> $COMMIT"; [[ $DRY == 1 ]] && { cat "$BODY"; exit 0; }
git -C "$APP" tag -a "$TAG" "$COMMIT" -m "POMS Enterprise $VER (office trial pre-release)"; git -C "$APP" push origin "$TAG"
gh release create "$TAG" --repo "$(git -C "$APP" remote get-url origin | sed -E 's#.*github.com[:/]##; s#\.git$##')" --prerelease --title "POMS Enterprise $VER — إصدار تجريبي للمكتب" --notes-file "$BODY" \
  "$OUT/POMS-Server-Setup.exe" "$OUT/POMS-Client-Setup.exe" "$OUT/POMS-Update.exe" "$OUT/POMS-Update-$VER.zip" "$OUT/POMS-Update-$VER.zip.sha256" "$OUT/SHA256SUMS.txt"
