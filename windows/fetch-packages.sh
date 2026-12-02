#!/usr/bin/env bash
# Downloads the third-party runtimes bundled into the Windows installer (not stored in Git: ~800 MB).
# Official sources; check each file against the vendor's published checksum. Versions must match build-installer.sh.
set -euo pipefail
P="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/offline-packages"
mkdir -p "$P"/{node,postgresql,openssl,vcredist,winsw}
dl() { [[ -f "$2" ]] || curl -fL --retry 3 -o "$2" "$1"; }
dl https://nodejs.org/dist/v24.22.3/node-v24.22.3-win-x64.zip "$P/node/node-v24.22.3-win-x64.zip"
dl https://get.enterprisedb.com/postgresql/postgresql-18.4-1-windows-x64-binaries.zip "$P/postgresql/postgresql-18.4-1-windows-x64-binaries.zip"
dl https://download.firedaemon.com/FireDaemon-OpenSSL/openssl-3.5.4.zip "$P/openssl/openssl-3.5.4.zip"   # OpenSSL 3.5.4 Windows x64 binaries by FireDaemon (Apache-2.0): used by LAN mode to issue the local HTTPS certificate
dl https://aka.ms/vs/17/release/vc_redist.x64.exe "$P/vcredist/vc_redist.x64.exe"
dl https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW-x64.exe "$P/winsw/WinSW-x64.exe"
echo "WinSW license text: copy LICENSE.txt from the WinSW repository into $P/winsw/"
sha256sum "$P"/*/* 
