#!/usr/bin/env bash
# Builds the office-trial release on Linux: POMS-Setup.exe, POMS-Client-Setup.exe, POMS-Update.exe and the signed update package POMS-Update-<version>.zip (+ SHA256 files) in windows/output/.
#   windows/build-release.sh [--version 4.1.0-trial.1] [--key <private.pem> --key-id <id>] [--extra-trusted <public-keys.json>]
# The update package is signed with the PRIVATE key (kept outside the repository); without --key an UNSIGNED build is refused unless --no-sign is given (CI test builds).
# Needs: node, npm, makensis, 7z, zip and the offline packages (windows/fetch-packages.sh). Network is only needed here (npm install of the runtime readers), never on the installed PC.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; APP="$(cd "$ROOT/.." && pwd)"
PKG="${POMS_PKG:-$HOME/Desktop/POMS-WINDOWS-INSTALLER/offline-packages}"; [[ -d "$PKG" ]] || PKG="$ROOT/offline-packages"
VERSION="$(node -p "require('$APP/package.json').version")"; KEY=""; KEYID=""; NOSIGN=0; EXTRA=""
while [[ $# -gt 0 ]]; do case "$1" in --version) VERSION="$2"; shift 2;; --key) KEY="$2"; shift 2;; --key-id) KEYID="$2"; shift 2;; --no-sign) NOSIGN=1; shift;; --extra-trusted) EXTRA="$2"; shift 2;; *) echo "unknown option $1"; exit 2;; esac; done
[[ -n "$KEY" || $NOSIGN == 1 ]] || { echo "refusing to build without a signing key (use --key, or --no-sign for CI test builds)"; exit 2; }
COMMIT="$(git -C "$APP" rev-parse --short=12 HEAD)"; ST="$ROOT/staging"; OUT="$ROOT/output"; BW="$APP/build-win"
NODE_ZIP="$PKG/node/node-v24.24.0-win-x64.zip"; PG_ZIP="$PKG/postgresql/postgresql-18.7-2-windows-x64-binaries.zip"; OSSL_ZIP="$PKG/openssl/openssl-3.5.10.zip"; VCREDIST="$PKG/vcredist/vc_redist.x64.exe"; WINSW="$PKG/winsw/WinSW-x64.exe"
# The third-party runtimes that go into the installer must be the pinned ones (windows/offline-packages.SHA256); POMS_ALLOW_UNPINNED=1 only for experiments, never for a release.
if [[ -z "${POMS_ALLOW_UNPINNED:-}" ]]; then ( cd "$PKG" && sha256sum -c --quiet "$ROOT/offline-packages.SHA256" ) || { echo "refusing to build: the runtimes in $PKG do not match windows/offline-packages.SHA256" >&2; exit 1; }; fi
for f in "$NODE_ZIP" "$PG_ZIP" "$OSSL_ZIP" "$VCREDIST" "$WINSW" "$PKG/winsw/LICENSE.txt"; do [[ -f "$f" ]] || { echo "Missing offline package: $f" >&2; exit 1; }; done
NUMERIC="${VERSION%%-*}"
mkdir -p "$OUT"; rm -rf "$ST" "$BW"
cd "$APP"
echo "==> $VERSION ($COMMIT): type-check and web build"; npx tsc --noEmit -p .; npm run build >/dev/null
EXTRA_ARGS=(); BANNER='import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);'
if [[ -n "$EXTRA" ]]; then cp server/system/trusted-keys.json "$BW.trusted.bak" 2>/dev/null || { mkdir -p "$BW"; cp server/system/trusted-keys.json "$BW.trusted.bak"; }; node -e '
const fs=require("fs");const a=JSON.parse(fs.readFileSync("server/system/trusted-keys.json","utf8")),b=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));fs.writeFileSync("server/system/trusted-keys.json",JSON.stringify({keys:[...a.keys,...b.keys]},null,2));' "$EXTRA"; trap 'mv -f "$BW.trusted.bak" "$APP/server/system/trusted-keys.json" 2>/dev/null || true' EXIT; fi
echo "==> bundling the server and the updater (no node_modules needed at runtime)"
for entry in server.ts scripts/migrate.ts scripts/reset-admin-password.ts scripts/lan-info.ts; do
  npx esbuild "$entry" --bundle --platform=node --target=node22 --format=esm --external:pg-native --external:vite --external:pdfjs-dist/legacy/build/pdf.mjs --external:@napi-rs/canvas --outdir="$BW/server" --log-level=warning --banner:js="$BANNER"
done
npx esbuild tools/update/apply-update.ts --bundle --platform=node --target=node22 --format=esm --outfile="$BW/scripts/apply-update.mjs" --log-level=warning --banner:js="$BANNER"
echo "==> runtime readers (OCR / PDF / Office) for Windows x64"
if [[ -n "${POMS_RUNTIME_FROM_UPDATE:-}" ]]; then
  node --import tsx "$APP/tools/release/reuse-runtime.ts" "$POMS_RUNTIME_FROM_UPDATE" "$BW/server"
else
  "$ROOT/prepare-runtime.sh" "$BW/server" --win >/dev/null
fi
mkdir -p "$BW/server/fonts" && cp server/dms/fonts/* "$BW/server/fonts/"
echo "==> assembling the install tree"
mkdir -p "$ST"/{app,runtime/node,runtime/openssl,services,scripts,downloads}
cp -r "$BW/server" dist drizzle "$ST/app/"
printf '{"version":"%s","commit":"%s","builtAt":"%s","channel":"prerelease","minClient":"4.1.0"}\n' "$VERSION" "$COMMIT" "$(date -u +%FT%TZ)" > "$ST/app/version.json"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"; mv -f "$BW.trusted.bak" "$APP/server/system/trusted-keys.json" 2>/dev/null || true' EXIT
7z x -y -bd -bso0 -o"$TMP" "$NODE_ZIP"; cp "$TMP"/node-v*-win-x64/node.exe "$TMP"/node-v*-win-x64/LICENSE "$ST/runtime/node/"
7z x -y -bd -bso0 -o"$TMP" "$PG_ZIP" "pgsql/bin/*" "pgsql/lib/*" "pgsql/share/*" "pgsql/server_license.txt" "pgsql/commandlinetools_3rd_party_licenses.txt"; mv "$TMP/pgsql" "$ST/runtime/pgsql"
rm -f "$ST"/runtime/pgsql/bin/{stackbuilder.exe,testplug.dll,test_cloexec.exe} "$ST"/runtime/pgsql/bin/wx*.dll "$ST"/runtime/pgsql/bin/*.lib "$ST"/runtime/pgsql/lib/*.lib "$ST"/runtime/pgsql/lib/*.a
7z x -y -bd -bso0 -o"$TMP/ossl" "$OSSL_ZIP" "x64/bin/openssl.exe" "x64/bin/libcrypto-3-x64.dll" "x64/bin/libssl-3-x64.dll" "ssl/openssl.cnf" "LICENSE.txt"
cp "$TMP"/ossl/x64/bin/* "$ST/runtime/openssl/"; cp "$TMP/ossl/ssl/openssl.cnf" "$ST/runtime/openssl/openssl.cnf"; cp "$TMP/ossl/LICENSE.txt" "$ST/runtime/openssl/LICENSE-OpenSSL.txt"
cp "$VCREDIST" "$ST/runtime/vc_redist.x64.exe"; cp "$WINSW" "$ST/services/poms-app.exe"; cp "$PKG/winsw/LICENSE.txt" "$ST/services/WinSW-LICENSE.txt"
for s in common install control backup-db backup-policy keys-vault restore-db stop-services uninstall post-test preflight open-poms; do cp "$ROOT/scripts/$s.ps1" "$ST/scripts/"; done
cp "$BW/scripts/apply-update.mjs" "$ST/scripts/"
# Windows PowerShell 5.1 reads a script WITHOUT a byte-order mark as ANSI: any script with Arabic text must start with the UTF-8 BOM, or the text is corrupted / the parser fails.
for f in "$ST"/scripts/*.ps1 "$ROOT"/installer/*.ps1 "$ROOT"/scripts/client-*.ps1 "$ROOT"/scripts/preflight.ps1 "$ROOT"/scripts/open-poms.ps1; do if LC_ALL=C grep -q -P '[\x80-\xFF]' "$f" && ! [ "$(head -c3 "$f" | od -An -tx1 | tr -d ' \n')" = efbbbf ]; then echo "ERROR: $f has non-ASCII text but no UTF-8 BOM (Windows PowerShell 5.1 would misread it)" >&2; exit 1; fi; done
cp "$ROOT/docs/دليل_التشغيل_ويندوز.html" "$ST/"
# integrity manifest (program files only: server bundle, web app, migrations) used by the diagnostics screen
( cd "$ST/app" && node -e '
const fs=require("fs"),path=require("path"),crypto=require("crypto");const files=[];
const walk=(d)=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);const rel=path.relative(".",p).split(path.sep).join("/");if(rel.startsWith("server/node_modules")||rel.startsWith("server/fonts"))continue;if(e.isDirectory())walk(p);else if(e.isFile()&&rel!=="integrity.json")files.push({path:rel,sha256:crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex")});}};
walk(".");fs.writeFileSync("integrity.json",JSON.stringify({version:process.argv[1],files},null,0));' "$VERSION" )
echo "==> license page text (repository LICENSE as UTF-16LE with BOM, which the Unicode NSIS license page reads)"
LICTXT="$TMP/POMS-LICENSE.txt"; { printf '\xff\xfe'; sed 's/$/\r/' "$APP/LICENSE" | iconv -f UTF-8 -t UTF-16LE; } > "$LICTXT"
echo "==> Client installer"
( cd "$ROOT/installer" && makensis -V2 -DVERSION="$VERSION" -DNUMVER="$NUMERIC.0" -DLICENSE_FILE="$LICTXT" -DOUTFILE="$OUT/POMS-Client-Setup.exe" poms-client-setup.nsi ); cp "$OUT/POMS-Client-Setup.exe" "$ST/downloads/"
node "$APP/tools/release/audit-installer.mjs" "$ST"
echo "==> Server installer"
( cd "$ROOT/installer" && makensis -V2 -DVERSION="$VERSION" -DNUMVER="$NUMERIC.0" -DLICENSE_FILE="$LICTXT" -DOUTFILE="$OUT/POMS-Setup.exe" poms-server-setup.nsi )
echo "==> signed update package"
UPD="$OUT/POMS-Update-$VERSION.zip"; UST="$TMP/upd"; mkdir -p "$UST"; cp -r "$ST/app" "$ST/scripts" "$UST/"; mkdir -p "$UST/docs" "$UST/app/downloads"; cp "$OUT/POMS-Client-Setup.exe" "$UST/app/downloads/"; cp "$ST/دليل_التشغيل_ويندوز.html" "$UST/docs/"
NOTES="$ROOT/release-notes-ar.txt"; [[ -f "$NOTES" ]] || echo "" > "$TMP/notes.txt"; [[ -f "$NOTES" ]] && cp "$NOTES" "$TMP/notes.txt"
if [[ -n "$KEY" ]]; then node "$APP/tools/release/make-update.mjs" --stage "$UST" --version "$VERSION" --out "$UPD" --key "$KEY" --key-id "$KEYID" --min-from 4.0.0 --commit "$COMMIT" --notes-file "$TMP/notes.txt" --min-client 4.1.0
else echo "(no signing key: update package not produced)"; fi
cp "$BW/scripts/apply-update.mjs" "$ROOT/installer/apply-update.mjs"
if [[ -f "$UPD" ]]; then ( cd "$ROOT/installer" && makensis -V2 -DVERSION="$VERSION" -DNUMVER="$NUMERIC.0" -DOUTFILE="$OUT/POMS-Update.exe" -DPACKAGE="$UPD" poms-update.nsi ); fi
rm -f "$ROOT/installer/apply-update.mjs"
( cd "$OUT" && sha256sum POMS-*.exe POMS-Update-*.zip 2>/dev/null | sed 's#  \./#  #' > SHA256SUMS.txt ); ls -la "$OUT"; cat "$OUT/SHA256SUMS.txt"
