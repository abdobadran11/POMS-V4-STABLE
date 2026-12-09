#!/usr/bin/env bash
# Builds output/POMS-V4-Setup-<version>.exe from app-payload + offline-packages. Run on Linux: ./build-installer.sh [version]
# POMS_REPACK=1 ./build-installer.sh [version] reuses the app already in staging/ and only refreshes scripts, docs and the
# installer itself, so it never touches app-payload (use it while another agent has app-payload claimed).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP="$(cd "$ROOT/.." && pwd)"
PKG="${POMS_PKG:-$ROOT/offline-packages}"
ST="$ROOT/staging"
VERSION="${1:-4.0.$(date +%Y%m%d)}"

NODE_ZIP="$PKG/node/node-v24.24.0-win-x64.zip"
PG_ZIP="$PKG/postgresql/postgresql-18.7-2-windows-x64-binaries.zip"
CLOUDFLARED="$PKG/cloudflared/cloudflared-windows-amd64.exe"
VCREDIST="$PKG/vcredist/vc_redist.x64.exe"
WINSW="$PKG/winsw/WinSW-x64.exe"
for f in "$NODE_ZIP" "$PG_ZIP" "$CLOUDFLARED" "$VCREDIST" "$WINSW"; do
  [[ -f "$f" ]] || { echo "Missing offline package: $f" >&2; exit 1; }
done

if [[ "${POMS_REPACK:-0}" == "1" ]]; then
  [[ -f "$ST/app/server/server.js" ]] || { echo "POMS_REPACK=1 needs an existing staging/ build" >&2; exit 1; }
  echo "==> Repack: keeping staging/app and runtime, refreshing scripts and docs only"
  rm -rf "$ST/scripts"; mkdir -p "$ST/scripts"
  for s in common install online control backup-db restore-db stop-services uninstall; do
    cp "$ROOT/scripts/$s.ps1" "$ST/scripts/"
  done
  cp "$ROOT/docs/دليل_التشغيل_ويندوز.html" "$ST/"
cp "$ROOT/docs/دليل_كلمة_المرور.html" "$ST/"
  cd "$ROOT/installer"
  makensis -V2 -DVERSION="$VERSION" poms-setup.nsi
  OUT="$ROOT/output/POMS-V4-Setup-x64.exe"
  sha256sum "$OUT" | tee "$OUT.sha256"
  ls -lh "$OUT"
  exit 0
fi

echo "==> Type-checking and building the web app"
cd "$APP"
npx tsc --noEmit -p .
npm run build

echo "==> Bundling the server (no node_modules needed at runtime)"
rm -rf build-win
for entry in server.ts scripts/migrate.ts scripts/reset-admin-password.ts scripts/lan-info.ts; do
  npx esbuild "$entry" --bundle --platform=node --target=node22 --format=esm \
    --external:pg-native --external:vite --external:pdfjs-dist/legacy/build/pdf.mjs --outdir=build-win/server --log-level=warning \
    --banner:js="import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);"
done
echo "==> Runtime packages (OCR / PDF / Office readers) and fonts next to the server bundle"
"$ROOT/prepare-runtime.sh" build-win/server --win
mkdir -p build-win/server/fonts && cp server/dms/fonts/* build-win/server/fonts/

echo "==> Assembling staging/"
rm -rf "$ST"
mkdir -p "$ST"/{app,runtime/node,runtime/cloudflared,services,scripts}
cp -r build-win/server dist drizzle "$ST/app/"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
7z x -y -bd -bso0 -o"$TMP" "$NODE_ZIP"
cp "$TMP"/node-v*-win-x64/node.exe "$TMP"/node-v*-win-x64/LICENSE "$ST/runtime/node/"
7z x -y -bd -bso0 -o"$TMP" "$PG_ZIP" "pgsql/bin/*" "pgsql/lib/*" "pgsql/share/*" "pgsql/server_license.txt" "pgsql/commandlinetools_3rd_party_licenses.txt"
mv "$TMP/pgsql" "$ST/runtime/pgsql"
rm -f "$ST"/runtime/pgsql/bin/{stackbuilder.exe,testplug.dll,test_cloexec.exe} "$ST"/runtime/pgsql/bin/wx*.dll "$ST"/runtime/pgsql/bin/*.lib
rm -f "$ST"/runtime/pgsql/lib/*.lib "$ST"/runtime/pgsql/lib/*.a
cp "$CLOUDFLARED" "$ST/runtime/cloudflared/cloudflared.exe"
cp "$VCREDIST" "$ST/runtime/vc_redist.x64.exe"
cp "$WINSW" "$ST/services/poms-app.exe"
cp "$WINSW" "$ST/services/poms-tunnel.exe"
cp "$PKG/winsw/LICENSE.txt" "$ST/services/WinSW-LICENSE.txt"
for s in common install online control backup-db restore-db stop-services uninstall; do
  cp "$ROOT/scripts/$s.ps1" "$ST/scripts/"
done
cp "$ROOT/docs/دليل_التشغيل_ويندوز.html" "$ST/"
cp "$ROOT/docs/دليل_كلمة_المرور.html" "$ST/"

echo "==> Building the installer"
mkdir -p "$ROOT/output"
cd "$ROOT/installer"
makensis -V2 -DVERSION="$VERSION" poms-setup.nsi
OUT="$ROOT/output/POMS-V4-Setup-x64.exe"
sha256sum "$OUT" | tee "$OUT.sha256"
ls -lh "$OUT"
