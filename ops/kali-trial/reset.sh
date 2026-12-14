#!/usr/bin/env bash
# يمسح بيانات هذه النسخة التجريبية فقط (قاعدة، أرشيف، مفاتيح، لقطات) ويعيد تجهيزها ببيانات تجريبية جديدة عند ./start.sh. الكود لا يُمسّ.
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"
read -r -p "سيُحذف كل ما في $DATA (بيانات تجريبية فقط). اكتب RESET للمتابعة: " a; [[ "$a" == RESET ]] || die "أُلغي"
"$T/stop.sh" >/dev/null 2>&1 || true
[[ "$DATA" == "$T/data" && -n "$T" ]] || die "مسار غير متوقع"; rm -rf "${DATA:?}" "${SNAP:?}"/* "$CONF/CREDENTIALS.txt" "$CONF/secrets.env"; mkdir -p "$DATA"
say "✔ مُسحت البيانات. شغّل ./start.sh لإعادة التجهيز ببيانات جديدة."
