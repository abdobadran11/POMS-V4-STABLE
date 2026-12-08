#!/usr/bin/env bash
# Installs the runtime-only packages that cannot be bundled into the single-file server (they are loaded with require() at run time,
# ship native code, worker threads or language data): PDF/OCR/Office readers. Run at BUILD time (needs network once); the installed program then
# works fully offline. Usage: windows/prepare-runtime.sh <output-dir> [--win]   (--win fetches the Windows x64 native binaries)
set -euo pipefail
OUT="$(cd "$(dirname "$1")" 2>/dev/null && pwd)/$(basename "$1")"; WIN="${2:-}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
node "$ROOT/tools/dev/verify-vendor.mjs"   # the vendored tarball must be byte-for-byte the one that was reviewed (no network involved)
mkdir -p "$OUT"; cd "$OUT"
node -e '
const deps = require(process.argv[1] + "/package.json").dependencies;
const need = ["pdfjs-dist","tesseract.js","@tesseract.js-data/ara","@tesseract.js-data/eng","@napi-rs/canvas","utif","mammoth","mailparser","word-extractor","@kenjiuno/msgreader","xlsx"];
const pick = {}; for (const n of need) { if (!deps[n]) throw new Error("missing dependency " + n); pick[n] = /^file:/.test(deps[n]) ? "file:" + require("path").resolve(process.argv[1], deps[n].slice(5)) : deps[n]; }   // a vendored tarball (xlsx) is referenced by its absolute path from here
require("fs").writeFileSync("package.json", JSON.stringify({ name: "poms-runtime", private: true, dependencies: pick }, null, 2));' "$ROOT"
FLAGS=(--omit=dev --no-audit --no-fund --loglevel=error)
if [[ "$WIN" == "--win" ]]; then FLAGS+=(--os=win32 --cpu=x64); fi
npm install "${FLAGS[@]}"
# keep only the OCR language files that are used (best_int, gzip) and drop caches/docs to keep the installer small
for l in ara eng; do d="node_modules/@tesseract.js-data/$l"; find "$d" -mindepth 1 -maxdepth 1 ! -name '4.0.0_best_int' ! -name 'package.json' -exec rm -rf {} +; done
rm -rf node_modules/.cache node_modules/pdfjs-dist/web node_modules/pdfjs-dist/build node_modules/pdfjs-dist/types node_modules/pdfjs-dist/image_decoders; find node_modules -name '*.map' -delete 2>/dev/null || true; find node_modules -name '*.md' -not -name 'LICENSE*' -delete 2>/dev/null || true
du -sh node_modules | cut -f1 | sed 's/^/runtime node_modules: /'
