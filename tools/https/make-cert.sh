#!/usr/bin/env bash
# Creates a small LOCAL certificate authority and a server certificate for the POMS server (LAN IPs, localhost, host name), so Chrome on phones and
# office PCs can open https://<server>:3443 and allow the microphone WITHOUT disabling any Chrome protection: install ca.crt once on each device.
# The CA is name-constrained to private IP ranges + localhost, so it cannot vouch for internet sites. (LAN mode in the app does this by itself: Settings > Network.)
# Usage: tools/https/make-cert.sh [output-dir] [extra-host-or-ip ...]      Output: ca.crt (install on devices) · server.crt / server.key (server only)
set -euo pipefail
OUT="${1:-$HOME/POMS-Dev/tls}"; shift || true; mkdir -p "$OUT"; chmod 700 "$OUT"; cd "$OUT"
SAN="DNS:localhost,IP:127.0.0.1"
for ip in $(hostname -I 2>/dev/null) "$@"; do [[ "$ip" =~ ^[0-9.]+$ ]] && SAN+=",IP:$ip"; done
[[ -f ca.key ]] || { openssl genrsa -out ca.key 3072 2>/dev/null; openssl req -x509 -new -key ca.key -sha256 -days 3650 -subj "/CN=POMS Local CA/O=POMS" -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign" -addext "nameConstraints=critical,permitted;IP:10.0.0.0/255.0.0.0,permitted;IP:172.16.0.0/255.240.0.0,permitted;IP:192.168.0.0/255.255.0.0,permitted;IP:127.0.0.0/255.0.0.0,permitted;DNS:localhost" -out ca.crt; }
openssl genrsa -out server.key 2048 2>/dev/null
openssl req -new -key server.key -subj "/CN=POMS Server/O=POMS" -out server.csr
printf "subjectAltName=%s\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n" "$SAN" > ext.cnf
openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out server.crt -days 397 -sha256 -extfile ext.cnf 2>/dev/null
rm -f server.csr ext.cnf; chmod 600 ca.key server.key
echo "created in $OUT  (SAN: $SAN)"
echo "server env:  POMS_HTTPS_PORT=3443 POMS_TLS_CERT=$OUT/server.crt POMS_TLS_KEY=$OUT/server.key"
echo "install ca.crt on each device: Windows  certutil -addstore -f Root ca.crt   |  Android: Settings > Security > Install certificate (CA)  |  iPhone: open ca.crt, then Settings > General > About > Certificate Trust Settings"
echo "keep ca.key private (never commit it)."
