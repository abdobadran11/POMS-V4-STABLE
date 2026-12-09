#!/usr/bin/env bash
# Downloads the third-party runtimes bundled into the Windows installer (not stored in Git: ~800 MB) from their OFFICIAL sources and checks every file against the SHA-256
# pinned in windows/offline-packages.SHA256. A file that does not match stops the build: it means the vendor re-published the file or something tampered with the download.
# Provenance of the pins (verified 2026-12-09): Node.js = identical to nodejs.org/dist/v24.22.3/SHASUMS256.txt; WinSW = the v2.12.0 release asset of github.com/winsw/winsw;
# PostgreSQL = EnterpriseDB binaries (same 22,043 files, CRC for CRC, as the zip used for rc.1); OpenSSL = FireDaemon build; VC++ = Microsoft's rolling aka.ms link (its hash changes when Microsoft
# publishes a new redistributable: re-check it, update the pin in a reviewed commit, never bypass). Versions must match build-installer.sh / build-release.sh.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; P="$HERE/offline-packages"; SUMS="$HERE/offline-packages.SHA256"
mkdir -p "$P"/{node,postgresql,openssl,vcredist,winsw}
dl() { [[ -f "$2" ]] || curl -fL --retry 3 -o "$2" "$1"; }
dl https://nodejs.org/dist/v24.22.3/node-v24.22.3-win-x64.zip "$P/node/node-v24.22.3-win-x64.zip"
dl https://get.enterprisedb.com/postgresql/postgresql-18.4-1-windows-x64-binaries.zip "$P/postgresql/postgresql-18.4-1-windows-x64-binaries.zip"
dl https://download.firedaemon.com/FireDaemon-OpenSSL/openssl-3.5.4.zip "$P/openssl/openssl-3.5.4.zip"   # OpenSSL 3.5.4 Windows x64 binaries by FireDaemon (Apache-2.0): used by LAN mode to issue the local HTTPS certificate
dl https://aka.ms/vs/17/release/vc_redist.x64.exe "$P/vcredist/vc_redist.x64.exe"
dl https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW-x64.exe "$P/winsw/WinSW-x64.exe"
cp "$HERE/WinSW-LICENSE.txt" "$P/winsw/LICENSE.txt"   # the licence text kept in the repository (identical to the one in winsw/winsw v2.12.0)
if ! ( cd "$P" && sha256sum -c "$SUMS" ); then
  echo "ERROR: a downloaded runtime does not match windows/offline-packages.SHA256. Do not build with it. See the header of this script." >&2; exit 1
fi
echo "All third-party runtimes match their pinned SHA-256."
