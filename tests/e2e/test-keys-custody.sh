#!/usr/bin/env bash
# Tests tools/release/keys-custody.sh with a THROW-AWAY key pair (the real signing key is never read): backup, verify, restore, wrong passphrase, mismatching public key, refusal to write into the repo.
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"; KC="$ROOT/tools/release/keys-custody.sh"; T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
command -v gpg >/dev/null || { echo "SKIP gpg not installed"; exit 0; }
p=0; f=0; check() { if [[ "$2" == 0 ]]; then p=$((p+1)); echo "PASS $1"; else f=$((f+1)); echo "FAIL $1"; fi; }
mkdir -p "$T/keys" "$T/out"; node -e 'const c=require("crypto"),fs=require("fs");const k=c.generateKeyPairSync("ed25519");const d=process.argv[1];
fs.writeFileSync(d+"/keys/test-key-1.private.pem",k.privateKey.export({type:"pkcs8",format:"pem"}),{mode:0o600});
fs.writeFileSync(d+"/trusted.json",JSON.stringify({keys:[{id:"test-key-1",publicKeyPem:k.publicKey.export({type:"spki",format:"pem"}).toString()}]}));
const o=c.generateKeyPairSync("ed25519");fs.writeFileSync(d+"/trusted-other.json",JSON.stringify({keys:[{id:"test-key-1",publicKeyPem:o.publicKey.export({type:"spki",format:"pem"}).toString()}]}));' "$T"
echo "test-passphrase-only" > "$T/pp"; echo "wrong-passphrase" > "$T/pp-bad"
export POMS_TRUSTED_KEYS="$T/trusted.json" POMS_KEYS_PASSPHRASE_FILE="$T/pp"
bash "$KC" backup "$T/out" "$T/keys" >/dev/null 2>&1; check "backup writes an encrypted archive and a checksum" $(A=$(ls "$T"/out/poms-keys-*.tar.gpg 2>/dev/null | head -1); [[ -n "$A" && -s "$A" && -s "$A.sha256" ]]; echo $?)
F="$(ls "$T"/out/*.tar.gpg 2>/dev/null | head -1)"
check "the archive does not contain the key in clear text" $(grep -q "BEGIN PRIVATE KEY" "$F"; [[ $? -ne 0 ]]; echo $?)
( cd "$T/out" && sha256sum -c --quiet ./*.sha256 ) >/dev/null 2>&1; check "the checksum file matches" $?
bash "$KC" verify "$F" >/dev/null 2>&1; check "verify opens it and proves the key matches the trusted public key" $?
POMS_KEYS_PASSPHRASE_FILE="$T/pp-bad" bash "$KC" verify "$F" >/dev/null 2>&1; check "a wrong passphrase is refused" $([[ $? -ne 0 ]]; echo $?)
bash "$KC" restore "$F" "$T/restored" >/dev/null 2>&1; check "restore into a new folder works" $?
cmp -s "$T/keys/test-key-1.private.pem" "$T/restored/test-key-1.private.pem"; check "the restored key is byte-identical" $?
check "restored folder is private (0700) and key is 0600" $([[ "$(stat -c %a "$T/restored")" == 700 && "$(stat -c %a "$T/restored/test-key-1.private.pem")" == 600 ]]; echo $?)
bash "$KC" restore "$F" "$T/restored" >/dev/null 2>&1; check "restore refuses a non-empty target" $([[ $? -ne 0 ]]; echo $?)
bash "$KC" backup "$T/out" "$T/keys" >/dev/null 2>&1; check "backup refuses to overwrite an existing archive" $([[ $? -ne 0 ]]; echo $?)
POMS_TRUSTED_KEYS="$T/trusted-other.json" bash "$KC" verify "$F" >/dev/null 2>&1; check "a key that does not match the trusted public key fails verification" $([[ $? -ne 0 ]]; echo $?)
bash "$KC" backup "$ROOT/docs" "$T/keys" >/dev/null 2>&1; check "backup refuses to write inside the repository" $([[ $? -ne 0 && ! -e "$ROOT"/docs/poms-keys-*.tar.gpg ]]; echo $?)
echo; echo "$p passed, $f failed"; exit $f
