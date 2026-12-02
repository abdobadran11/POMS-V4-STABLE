#!/usr/bin/env bash
# Assembles the local delivery folder (copy it to a USB stick): ~/Desktop/POMS-WINDOWS-OFFICE-TRIAL
#   tools/release/assemble.sh <version> <release-url> <commit> <gate-log> <windows-results.txt> [ci-run-url]
# Inputs must already exist: windows/output/{POMS-Server-Setup,POMS-Client-Setup,POMS-Update}.exe and POMS-Update-<version>.zip (built with the production signing key).
set -euo pipefail
VER="$1"; URL="$2"; COMMIT="$3"; GATE="$4"; WIN="$5"; CIURL="${6:-}"
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; OUT="$APP/windows/output"; DEST="${POMS_DELIVERY_DIR:-$HOME/Desktop/POMS-WINDOWS-OFFICE-TRIAL}"
for f in POMS-Server-Setup.exe POMS-Client-Setup.exe POMS-Update.exe "POMS-Update-$VER.zip"; do [[ -f "$OUT/$f" ]] || { echo "missing $OUT/$f"; exit 1; }; done
rm -rf "$DEST"; mkdir -p "$DEST"
cp "$OUT"/POMS-Server-Setup.exe "$OUT"/POMS-Client-Setup.exe "$OUT"/POMS-Update.exe "$OUT/POMS-Update-$VER.zip" "$DEST/"
cd "$APP"
node tools/release/make-test-report.mjs "$DEST/.report.md" --version "$VER" --commit "$COMMIT" --gate "$GATE" --windows "$WIN" ${CIURL:+--ci-url "$CIURL"}
node tools/release/make-docs.mjs "$DEST" --var "VERSION=$VER" --md "$DEST/.report.md=تقرير الاختبارات.pdf" --md "windows/release-notes-ar.md=RELEASE-NOTES-AR.pdf"
rm -f "$DEST/.report.md"
printf '%s\n' "$URL" > "$DEST/رابط إصدار GitHub.txt"
( cd "$DEST" && sha256sum POMS-Server-Setup.exe POMS-Client-Setup.exe POMS-Update.exe "POMS-Update-$VER.zip" > SHA256SUMS.txt )
( cd "$DEST" && rm -f POMS-Release.zip && zip -q -r POMS-Release.zip . -x POMS-Release.zip && sha256sum POMS-Release.zip >> SHA256SUMS.txt )
ls -la "$DEST"; cat "$DEST/SHA256SUMS.txt"
