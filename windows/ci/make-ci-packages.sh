#!/usr/bin/env bash
# CI only: builds the installers with a THROW-AWAY signing key (trusted only by this CI build) and derives the update scenarios the Windows job needs:
#   ci2 = good update (applied from the app through the Update Center),  ci3 = good update (applied with POMS-Update.exe),
#   ci4 = new version that does not start (must roll back),  ci5 = migration failure (must roll back),  tampered / untrusted-key packages (must be refused).
# The production build (windows/build-release.sh --key <real key>) is made separately and trusts only the real public key.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"; APP="$(cd "$ROOT/.." && pwd)"; OUT="$ROOT/output"; CI="$ROOT/output/ci"; mkdir -p "$CI"
node -e '
const c=require("crypto"),fs=require("fs");
for (const [n,id] of [["ci","ci-test"],["stranger","stranger"]]) { const k=c.generateKeyPairSync("ed25519"); fs.writeFileSync(process.argv[1]+"/"+n+".pem",k.privateKey.export({type:"pkcs8",format:"pem"})); fs.writeFileSync(process.argv[1]+"/"+n+"-trusted.json",JSON.stringify({keys:[{id,publicKeyPem:k.publicKey.export({type:"spki",format:"pem"}).toString()}]})); }' "$CI"
"$ROOT/build-release.sh" --key "$CI/ci.pem" --key-id ci-test --extra-trusted "$CI/ci-trusted.json"
ST="$ROOT/staging"; BASE="$(node -p "require('$APP/package.json').version")"
mkpkg() { # name version [mutation]
  local n="$1" v="$2" mut="${3:-}"; local d; d="$(mktemp -d)"; cp -r "$ST/app" "$ST/scripts" "$d/"; mkdir -p "$d/docs"; cp "$ST"/*.html "$d/docs/" 2>/dev/null || true
  printf '{"version":"%s","commit":"ci","builtAt":"%s","channel":"prerelease","minClient":"4.1.0"}\n' "$v" "$(date -u +%FT%TZ)" > "$d/app/version.json"
  case "$mut" in crash) echo 'process.exit(1);' > "$d/app/server/server.js";; migrate) echo 'process.exit(1);' > "$d/app/server/migrate.js";; esac
  rm -f "$d/app/integrity.json"
  node "$APP/tools/release/make-update.mjs" --stage "$d" --version "$v" --out "$CI/$n.zip" --key "${KEYFILE:-$CI/ci.pem}" --key-id "${KEYID:-ci-test}" --min-from 4.0.0 --commit ci >/dev/null; rm -rf "$d"
}
mkpkg ci2 "$BASE.ci2"; mkpkg ci3 "$BASE.ci3"; mkpkg ci4-crash "$BASE.ci4" crash; mkpkg ci5-migrate "$BASE.ci5" migrate
KEYFILE="$CI/stranger.pem" KEYID=ci-test mkpkg untrusted "$BASE.ci6"
python3 - "$CI/ci2.zip" "$CI/tampered.zip" <<'PY'
import sys,zipfile
src,dst=sys.argv[1:3]; zin=zipfile.ZipFile(src); zout=zipfile.ZipFile(dst,'w',zipfile.ZIP_DEFLATED)
for i in zin.infolist():
    b=zin.read(i.filename)
    if i.filename=='app/server/server.js': b=b+b'\n// tampered after signing\n'
    zout.writestr(i,b)
zout.close()
PY
# POMS-Update.exe for ci3 (the EXE path of the Update test)
cp "$ST/scripts/apply-update.mjs" "$ROOT/installer/apply-update.mjs"; ( cd "$ROOT/installer" && makensis -V2 -DVERSION="$BASE.ci3" -DOUTFILE="$CI/POMS-Update-ci3.exe" -DPACKAGE="$CI/ci3.zip" poms-update.nsi ); rm -f "$ROOT/installer/apply-update.mjs"
rm -f "$CI/ci.pem" "$CI/stranger.pem" 2>/dev/null || true   # private keys are not uploaded (the packages are already signed)
ls -la "$CI" "$OUT"
