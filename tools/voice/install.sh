#!/usr/bin/env bash
# Installs the LOCAL speech engine on the POMS server (Linux): builds whisper.cpp (CPU only) and downloads ONE quantised model.
# Nothing is downloaded automatically by POMS; run this once, on purpose.   Usage: tools/voice/install.sh [base|small|tiny] [dest-dir]
# Models (multilingual, q5_1): tiny 32 MB (poor Arabic) · base 60 MB (recommended default) · small 190 MB (better Arabic, needs a stronger CPU).
# Windows: use the official whisper.cpp release binary (whisper-bin-x64.zip) + the same model file, and set POMS_WHISPER_BIN / POMS_WHISPER_MODELS.
set -euo pipefail
M="${1:-base}"; D="${2:-$HOME/POMS-Dev/voice}"; mkdir -p "$D/models"; cd "$D"
if [[ ! -x src/build/bin/whisper-cli ]]; then
  command -v cmake >/dev/null || { python3 -m venv venv && ./venv/bin/pip -q install cmake && export PATH="$PWD/venv/bin:$PATH"; }
  [[ -d src ]] || git clone -q --depth 1 https://github.com/ggml-org/whisper.cpp.git src
  (cd src && cmake -B build -DCMAKE_BUILD_TYPE=Release -DWHISPER_BUILD_TESTS=OFF >/dev/null && cmake --build build -j"$(nproc)" --target whisper-cli)
fi
F="ggml-$M-q5_1.bin"; [[ -f "models/$F" ]] || curl -fL -o "models/$F" "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/$F"
sha256sum "models/$F" | cut -c1-16; ls -la "models/$F" | awk '{print "model size:", $5/1048576 " MB"}'
echo "engine: $D/src/build/bin/whisper-cli   models: $D/models   (env: POMS_WHISPER_BIN, POMS_WHISPER_MODELS)"
echo "then enable voice search in Settings > Global search."
