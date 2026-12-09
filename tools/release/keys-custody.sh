#!/usr/bin/env bash
# Safe custody of the release SIGNING private key(s) (default folder ~/POMS-Dev/keys). The key never goes to Git or GitHub: it is packed into ONE passphrase-encrypted file
# (GnuPG symmetric, AES-256, iterated+salted key derivation) that you copy to an offline medium (USB stick kept elsewhere, printed-and-sealed passphrase in a different place).
#   tools/release/keys-custody.sh backup  <output-dir> [keys-dir]      write poms-keys-<date>.tar.gpg + .sha256 (asks for a passphrase twice)
#   tools/release/keys-custody.sh verify  <file.tar.gpg>               decrypt in memory-backed temp space and prove every private key matches a trusted public key (nothing is kept)
#   tools/release/keys-custody.sh restore <file.tar.gpg> <target-dir>  decrypt into a new empty folder (mode 0700), then verify it
# Automation / tests: POMS_KEYS_PASSPHRASE_FILE=<file> supplies the passphrase non-interactively (never use it with a real key on a shared machine); POMS_TRUSTED_KEYS=<json> overrides the trusted public keys.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; cmd="${1:-}"; umask 077
GPG=(gpg --batch --yes --quiet --pinentry-mode loopback)
pass_args() { if [[ -n "${POMS_KEYS_PASSPHRASE_FILE:-}" ]]; then echo "--passphrase-file $POMS_KEYS_PASSPHRASE_FILE"; fi; }
interactive_check() { [[ -n "${POMS_KEYS_PASSPHRASE_FILE:-}" || -t 0 ]] || { echo "needs a terminal to ask for the passphrase (or POMS_KEYS_PASSPHRASE_FILE for tests)" >&2; exit 2; }; }
scratch() { local base="${XDG_RUNTIME_DIR:-/dev/shm}"; [[ -d "$base" && -w "$base" ]] || base=/tmp; mktemp -d "$base/poms-keys.XXXXXX"; }
# every *.private.pem must derive a public key listed in server/system/trusted-keys.json, and sign/verify a test message
prove_keys() { # $1 = dir
  node --input-type=module - "$1" "${POMS_TRUSTED_KEYS:-$ROOT/server/system/trusted-keys.json}" <<'JS'
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
const [dir, trustedFile] = process.argv.slice(2); const trusted = JSON.parse(fs.readFileSync(trustedFile, 'utf8')).keys;
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.private.pem')); if (!files.length) { console.error('no *.private.pem in the archive'); process.exit(1); }
let bad = 0;
for (const f of files) {
  const id = f.replace(/\.private\.pem$/, ''); const priv = crypto.createPrivateKey(fs.readFileSync(path.join(dir, f))); const pub = crypto.createPublicKey(priv).export({ type: 'spki', format: 'pem' }).toString();
  const t = trusted.find((k) => k.id === id); const msg = Buffer.from('poms-custody-check'); const sig = crypto.sign(null, msg, priv); const ok = !!t && t.publicKeyPem.trim() === pub.trim() && crypto.verify(null, msg, crypto.createPublicKey(t.publicKeyPem), sig);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${id}: ${ok ? 'matches the trusted public key and signs/verifies' : (t ? 'does NOT match the trusted public key' : 'id not in trusted-keys.json (a retired key?)')}`); if (!ok) bad++;
}
process.exit(bad ? 1 : 0);
JS
}
case "$cmd" in
  backup)
    out="${2:?output dir}"; keys="${3:-$HOME/POMS-Dev/keys}"; [[ -d "$keys" ]] || { echo "no keys folder: $keys" >&2; exit 1; }
    case "$(cd "$out" 2>/dev/null && pwd || true)" in "$ROOT"*) echo "refusing to write the encrypted keys inside the repository" >&2; exit 1;; esac
    mkdir -p "$out"; interactive_check; stamp="$(date +%Y%m%d)"; file="$out/poms-keys-$stamp.tar.gpg"; [[ ! -e "$file" ]] || { echo "refusing to overwrite $file" >&2; exit 1; }
    prove_keys "$keys"
    tar -C "$keys" -cf - . | "${GPG[@]}" --symmetric --cipher-algo AES256 --s2k-mode 3 --s2k-digest-algo SHA512 --s2k-count 65011712 $(pass_args) -o "$file"
    ( cd "$out" && sha256sum "$(basename "$file")" > "$(basename "$file").sha256" ); echo "written: $file"; cat "$file.sha256"
    echo "Now: (1) run '$0 verify $file' to prove you can open it, (2) copy it to an offline medium kept away from this computer, (3) store the passphrase separately. Do not upload it anywhere."
    ;;
  verify)
    f="${2:?file}"; [[ -f "$f" ]] || { echo "no such file" >&2; exit 1; }; interactive_check; d="$(scratch)"; trap 'rm -rf "$d"' EXIT
    "${GPG[@]}" --decrypt $(pass_args) "$f" | tar -C "$d" -xf -; prove_keys "$d"; echo "verified: the backup opens and every key in it is valid (nothing was kept on disk)"
    ;;
  restore)
    f="${2:?file}"; target="${3:?target dir}"; [[ ! -e "$target" || -z "$(ls -A "$target" 2>/dev/null)" ]] || { echo "refusing: $target is not empty" >&2; exit 1; }
    interactive_check; mkdir -p "$target"; chmod 700 "$target"; "${GPG[@]}" --decrypt $(pass_args) "$f" | tar -C "$target" -xf -; chmod 600 "$target"/*.pem 2>/dev/null || true
    prove_keys "$target"; echo "restored into $target (mode 0700). Point POMS_SIGNING_KEY / build-release.sh --key at the .private.pem file."
    ;;
  *) sed -n 2,8p "$0" | sed 's/^# \{0,1\}//'; exit 2;;
esac
