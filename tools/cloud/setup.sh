#!/usr/bin/env bash
# Prepares a CLEAN Ubuntu 24.04 machine (Claude Code cloud environment, GitHub Actions runner, any VM) to run POMS development and its test gate:
#   Node.js 24, PostgreSQL 18 SERVER BINARIES (no cluster is created or started: the tests create their own throw-away clusters), Google Chrome for the UI suites, npm dependencies.
# Synthetic data only. It never creates a database that holds data, never reads or writes a .env, never touches ports 3443 / 5432. Idempotent: running it twice is harmless.
#   bash tools/cloud/setup.sh            install what is missing         bash tools/cloud/setup.sh --check     only report (changes nothing, exit 1 if something REQUIRED is missing)
# Network needed by the install (Claude cloud environment: «Limited» + «Allow package managers» + these extra domains — see docs/CLOUD-DEV-AR.md):
#   apt.postgresql.org, www.postgresql.org (PostgreSQL 18)      nodejs.org (Node 24; falls back to the npm registry package `node` when unreachable)
set -uo pipefail
APP="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; CHECK=0; [[ "${1:-}" == "--check" ]] && CHECK=1
NODE_MAJOR=24; PG_MAJOR=18; MISSING=0; WARN=0
say() { printf '%s\n' "$*"; }; ok() { say "  ok    $*"; }; warn() { say "  WARN  $*"; WARN=$((WARN+1)); }; need() { say "  FAIL  $*"; MISSING=$((MISSING+1)); }
SUDO=""; [[ $EUID -ne 0 ]] && command -v sudo >/dev/null 2>&1 && SUDO="sudo"
have_node() { command -v node >/dev/null 2>&1 && [[ "$(node -p 'process.versions.node.split(".")[0]')" == "$NODE_MAJOR" ]]; }
pg_bin() { ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1; }
chrome_path() { for c in /opt/google/chrome/chrome /usr/bin/google-chrome "${CHROME_PATH:-}"; do [[ -n "$c" && -x "$c" ]] && { echo "$c"; return; }; done; }

# ---------------------------------------------------------------- Node.js 24
install_node() {
  have_node && return 0
  say "- installing Node.js $NODE_MAJOR"
  local arch; arch="$(uname -m)"; [[ "$arch" == x86_64 ]] && arch=x64; [[ "$arch" == aarch64 ]] && arch=arm64
  local ver; ver="$(curl -fsS --max-time 15 "https://nodejs.org/dist/latest-v$NODE_MAJOR.x/SHASUMS256.txt" 2>/dev/null | grep -o "node-v$NODE_MAJOR\.[0-9.]*-linux-$arch\.tar\.xz" | head -1 | sed -E 's/node-(v[0-9.]+)-.*/\1/')"
  if [[ -n "$ver" ]]; then   # official tarball, checksum verified against the published SHASUMS
    local tmp; tmp="$(mktemp -d)"; ( cd "$tmp" && curl -fsS --max-time 300 -O "https://nodejs.org/dist/$ver/node-$ver-linux-$arch.tar.xz" && curl -fsS --max-time 30 -o SHASUMS256.txt "https://nodejs.org/dist/$ver/SHASUMS256.txt" && grep " node-$ver-linux-$arch.tar.xz\$" SHASUMS256.txt | sha256sum -c - >/dev/null ) \
      && $SUDO mkdir -p /opt/node$NODE_MAJOR && $SUDO tar -xJf "$tmp/node-$ver-linux-$arch.tar.xz" -C /opt/node$NODE_MAJOR --strip-components=1 && $SUDO ln -sf /opt/node$NODE_MAJOR/bin/node /usr/local/bin/node && $SUDO ln -sf /opt/node$NODE_MAJOR/bin/npm /usr/local/bin/npm && $SUDO ln -sf /opt/node$NODE_MAJOR/bin/npx /usr/local/bin/npx
    rm -rf "$tmp"
  fi
  if ! have_node; then   # nodejs.org not reachable: the `node` package of the npm registry ships the same binaries
    say "  (nodejs.org unreachable or failed: using the npm registry package node@$NODE_MAJOR)"; $SUDO mkdir -p /opt/node$NODE_MAJOR && $SUDO npm install --prefix /opt/node$NODE_MAJOR --no-audit --no-fund "node@$NODE_MAJOR" >/dev/null 2>&1 \
      && $SUDO ln -sf "$(ls /opt/node$NODE_MAJOR/node_modules/node/bin/node)" /usr/local/bin/node
  fi
  hash -r; have_node
}
# ---------------------------------------------------------------- PostgreSQL 18 (server binaries only)
install_pg() {
  [[ -x /usr/lib/postgresql/$PG_MAJOR/bin/initdb ]] && return 0
  say "- installing PostgreSQL $PG_MAJOR from apt.postgresql.org (binaries only)"
  export DEBIAN_FRONTEND=noninteractive
  $SUDO apt-get update -qq >/dev/null 2>&1; $SUDO apt-get install -y -qq curl ca-certificates gnupg lsb-release postgresql-common >/dev/null 2>&1 || return 1
  $SUDO install -d /usr/share/postgresql-common/pgdg
  $SUDO curl -fsS --max-time 30 -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc || return 1
  echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $(lsb_release -cs)-pgdg main" | $SUDO tee /etc/apt/sources.list.d/pgdg.list >/dev/null
  # never create or start the packaged «main» cluster (port 5432): the test suites create their own clusters with initdb on private ports
  echo 'create_main_cluster = false' | $SUDO tee /etc/postgresql-common/createcluster.d/poms-no-main.conf >/dev/null 2>&1 || { $SUDO mkdir -p /etc/postgresql-common/createcluster.d && echo 'create_main_cluster = false' | $SUDO tee /etc/postgresql-common/createcluster.d/poms-no-main.conf >/dev/null; }
  $SUDO apt-get update -qq >/dev/null 2>&1; $SUDO apt-get install -y -qq "postgresql-$PG_MAJOR" "postgresql-client-$PG_MAJOR" >/dev/null 2>&1
  [[ -x /usr/lib/postgresql/$PG_MAJOR/bin/initdb ]]
}
# ---------------------------------------------------------------- Chrome (Playwright «channel: chrome» looks for /opt/google/chrome/chrome)
link_chrome() {
  [[ -x /opt/google/chrome/chrome ]] && return 0; local c; c="$(chrome_path)"; [[ -z "$c" ]] && return 1
  $SUDO mkdir -p /opt/google/chrome && $SUDO ln -sf "$(readlink -f "$c")" /opt/google/chrome/chrome
}
install_chrome() {
  link_chrome && return 0; say "- installing Google Chrome (stable)"
  local tmp; tmp="$(mktemp -d)"; curl -fsS --max-time 300 -o "$tmp/chrome.deb" https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb && $SUDO apt-get install -y -qq "$tmp/chrome.deb" >/dev/null 2>&1; rm -rf "$tmp"; link_chrome
}

say "POMS cloud / CI environment — $(if [[ $CHECK == 1 ]]; then echo check only; else echo setup; fi)"
if [[ $CHECK == 0 ]]; then
  [[ "$(uname -s)" == Linux ]] || { echo "Linux only (Ubuntu 24.04 / Debian)"; exit 2; }
  install_node || warn "Node.js $NODE_MAJOR could not be installed: the pre-installed $(node -v 2>/dev/null || echo 'none') is used (the gate was validated on Node $NODE_MAJOR)"
  install_pg || warn "PostgreSQL $PG_MAJOR could not be installed (apt.postgresql.org not reachable?): the highest PostgreSQL already installed is used ($(pg_bin | sed 's|.*/postgresql/||; s|/bin||' || true)) — production runs $PG_MAJOR"
  install_chrome || warn "Google Chrome is not available: the Chrome UI suites (pw-*) cannot run"
fi
# ---------------------------------------------------------------- report
v="$(node -v 2>/dev/null)"; if have_node; then ok "Node.js $v"; elif [[ -n "$v" ]] && [[ "${v#v}" =~ ^(2[2-9]|[3-9][0-9])\. ]]; then warn "Node.js $v (validated on $NODE_MAJOR)"; else need "Node.js $NODE_MAJOR (found: ${v:-none})"; fi
command -v npm >/dev/null 2>&1 && ok "npm $(npm -v)" || need "npm"
b="$(pg_bin)"; if [[ -x "$b/initdb" ]]; then [[ "$b" == *"/$PG_MAJOR/"* ]] && ok "PostgreSQL server binaries $b" || warn "PostgreSQL server binaries $b (production runs $PG_MAJOR)"; else need "PostgreSQL server binaries (initdb) — apt install postgresql-$PG_MAJOR"; fi
command -v psql >/dev/null 2>&1 && ok "psql $(psql --version | awk '{print $3}')" || need "psql (postgresql-client-$PG_MAJOR)"
c="$(chrome_path)"; [[ -n "$c" ]] && ok "Google Chrome $("$c" --version 2>/dev/null | head -1) ($c)" || warn "Google Chrome missing (the pw-* UI suites need it)"
[[ -x /opt/google/chrome/chrome || -z "$c" ]] || warn "Playwright expects /opt/google/chrome/chrome: run this script without --check to create the link"
for t in git curl openssl ss pgrep python3 unzip zip; do command -v $t >/dev/null 2>&1 && ok "$t" || { [[ $t == zip || $t == unzip || $t == python3 ]] && warn "$t missing (some suites)" || need "$t"; }; done
[[ -d "$APP/node_modules" ]] && ok "npm dependencies present" || { if [[ $CHECK == 1 ]]; then warn "npm dependencies not installed (npm ci)"; else say "- npm ci"; (cd "$APP" && npm ci --no-audit --no-fund >/dev/null 2>&1) && ok "npm ci" || need "npm ci failed"; fi; }
[[ "$(git -C "$APP" config core.hooksPath 2>/dev/null)" == .githooks ]] || { [[ $CHECK == 1 ]] || git -C "$APP" config core.hooksPath .githooks 2>/dev/null; }
say ""; say "isolation guard:"; bash "$APP/tools/cloud/guard.sh" || MISSING=$((MISSING+1))
say ""; say "result: $MISSING required item(s) missing, $WARN warning(s)"; [[ $MISSING -eq 0 ]]
