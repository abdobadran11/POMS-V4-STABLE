#!/usr/bin/env bash
# Installs the runtime-only packages that cannot be bundled into the single-file server (they are loaded with require() at run time,
# ship native code, worker threads or language data): PDF/OCR/Office readers. Run at BUILD time (needs network once); the installed program then
# works fully offline. Usage: windows/prepare-runtime.sh <output-dir> [--win]   (--win fetches the Windows x64 native binaries)
set -euo pipefail
OUT="$(cd "$(dirname "$1")" 2>/dev/null && pwd)/$(basename "$1")"; WIN="${2:-}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
node "$ROOT/tools/dev/verify-vendor.mjs"   # the vendored tarball must be byte-for-byte the one that was reviewed (no network involved)
mkdir -p "$OUT"; cd "$OUT"
# Exact, hash-pinned versions: windows/runtime/package-lock.json is cut from the repository lock (tools/release/make-runtime-lock.mjs), so a rebuild installs the very versions the tests ran.
node "$ROOT/tools/release/make-runtime-lock.mjs" --check || { echo "windows/runtime is out of date with package-lock.json" >&2; exit 1; }
cp "$ROOT/windows/runtime/package.json" "$ROOT/windows/runtime/package-lock.json" .
mkdir -p vendor && cp "$ROOT/vendor/xlsx-0.20.3.tgz" vendor/
FLAGS=(--omit=dev --no-audit --no-fund --loglevel=error)
if [[ "$WIN" == "--win" ]]; then FLAGS+=(--os=win32 --cpu=x64); fi
npm ci "${FLAGS[@]}"
# keep only the OCR language files that are used (best_int, gzip) and drop caches/docs to keep the installer small
for l in ara eng; do d="node_modules/@tesseract.js-data/$l"; find "$d" -mindepth 1 -maxdepth 1 ! -name '4.0.0_best_int' ! -name 'package.json' -exec rm -rf {} +; done
rm -rf node_modules/.cache node_modules/pdfjs-dist/web node_modules/pdfjs-dist/build node_modules/pdfjs-dist/types node_modules/pdfjs-dist/image_decoders; find node_modules -name '*.map' -delete 2>/dev/null || true; find node_modules -name '*.md' -not -name 'LICENSE*' -delete 2>/dev/null || true
du -sh node_modules | cut -f1 | sed 's/^/runtime node_modules: /'
