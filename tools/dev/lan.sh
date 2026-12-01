#!/usr/bin/env bash
# Turns LAN mode of the DEV preview on/off (default: off = isolated) and shows the addresses. Dev database only (55433). The running server notices within ~5 s.
# Usage: tools/dev/lan.sh on|off|status|qr [port]      "on" = LAN + HTTPS (certificate made automatically); "http" = LAN without HTTPS (no microphone on phones)
set -euo pipefail
. "$(dirname "${BASH_SOURCE[0]}")/common.sh"; [[ "$DEV_PGPORT" != 5432 ]] || die "refusing port 5432"; . "$DEV_SECRETS"
CMD="${1:-status}"; PORT="${2:-3100}"; HP=$((PORT + 343)); TLS="$DEV_HOME/tls"
sql() { PGPASSWORD="$DEV_APP_PASSWORD" psql -qtAw -h 127.0.0.1 -p "$DEV_PGPORT" -U "$DEV_USER" -d "$DEV_DB" -c "$1"; }
case "$CMD" in
  on)   sql "UPDATE network_settings SET lan_enabled=true, https_enabled=true, updated_by='cli', updated_at=now() WHERE id=1" >/dev/null ;;
  http) sql "UPDATE network_settings SET lan_enabled=true, https_enabled=false, updated_by='cli', updated_at=now() WHERE id=1" >/dev/null ;;
  off)  sql "UPDATE network_settings SET lan_enabled=false, updated_by='cli', updated_at=now() WHERE id=1" >/dev/null ;;
  status|qr) ;;
  *) die "usage: lan.sh on|off|http|status|qr [port]" ;;
esac
[[ "$CMD" == on || "$CMD" == http ]] && { for _ in $(seq 1 12); do sleep 1; ss -ltn 2>/dev/null | grep -q ":$PORT " && [[ "$(ss -ltn | grep -c ":$PORT ")" -gt 1 ]] && break; done; }
echo "setting: $(sql 'SELECT CASE WHEN lan_enabled THEN $$LAN on$$ ELSE $$isolated (LAN off)$$ END || $$, https=$$ || https_enabled FROM network_settings WHERE id=1')"
echo "listening on port $PORT / $HP:"; ss -ltn 2>/dev/null | awk -v a=":$PORT" -v b=":$HP" '$4 ~ a"$" || $4 ~ b"$" {print "  " $4}'
if [[ "$CMD" == on || "$CMD" == status || "$CMD" == qr ]]; then
  for ip in $(hostname -I 2>/dev/null); do
    case "$ip" in 10.*|192.168.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*) ss -ltn | grep -q "$ip:$HP " && echo "open (HTTPS): https://$ip:$HP   · first time on a phone: http://$ip:$PORT/lan-setup" || { ss -ltn | grep -q "$ip:$PORT " && echo "open (HTTP):  http://$ip:$PORT"; } ;; esac
  done
  [[ "$CMD" == qr ]] && command -v qrencode >/dev/null && for ip in $(hostname -I); do ss -ltn | grep -q "$ip:$HP " && qrencode -t ANSIUTF8 "https://$ip:$HP"; done
  [[ -f "$TLS/ca.crt" ]] && echo "CA fingerprint: $(openssl x509 -in "$TLS/ca.crt" -noout -fingerprint -sha256 | cut -d= -f2)"
fi
