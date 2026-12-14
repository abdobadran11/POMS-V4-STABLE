#!/usr/bin/env bash
# الوصول من الهاتف عبر الشبكة المحلية بصورة آمنة: HTTPS بشهادة محلية خاصة بهذه النسخة، على عناوين الشبكة الخاصة فقط (لا إنترنت ولا Tailscale).
#   ./lan.sh on | off | status
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"; secrets
pg_running || die "شغّل النسخة أولًا: ./start.sh"
case "${1:-status}" in
  on)  psql_app -c "UPDATE network_settings SET lan_enabled=true, https_enabled=true, updated_by='trial-cli', updated_at=now() WHERE id=1" >/dev/null ;;
  off) psql_app -c "UPDATE network_settings SET lan_enabled=false, updated_by='trial-cli', updated_at=now() WHERE id=1" >/dev/null ;;
  status) ;; *) die "الاستعمال: ./lan.sh on|off|status" ;;
esac
[[ "${1:-}" == on ]] && for _ in $(seq 1 15); do sleep 1; ss -ltn | grep -q ":$HTTPS_PORT " && break; done
say "الإعداد: $(psql_app -c "SELECT CASE WHEN lan_enabled THEN 'الشبكة المحلية مفعّلة (HTTPS='||https_enabled||')' ELSE 'معزولة (الشبكة مغلقة)' END FROM network_settings WHERE id=1")"
for ip in $(hostname -I 2>/dev/null); do case "$ip" in 10.*|192.168.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*)
  ss -ltn | grep -q "$ip:$HTTPS_PORT " && { say "أول مرة على الهاتف (تثبيت شهادة هذه النسخة): http://$ip:$APP_PORT/lan-setup"; say "بعدها افتح:                                 https://$ip:$HTTPS_PORT"; } ;; esac; done
[[ -f "$TLS/ca.crt" ]] && say "بصمة الشهادة (قارنها على الهاتف): $(openssl x509 -in "$TLS/ca.crt" -noout -fingerprint -sha256 | cut -d= -f2)"
say "ملاحظة: على Kali قد تحتاج السماح بالمنفذين $APP_PORT و$HTTPS_PORT في جدار الحماية للشبكة المحلية فقط."
