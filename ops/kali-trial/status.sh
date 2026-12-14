#!/usr/bin/env bash
# حالة هذه النسخة التجريبية: الخدمات، المنافذ، قاعدة البيانات، الإصدار، الشبكة، المساحة.
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"; secrets
ok() { printf '  ✔ %s\n' "$*"; }; no() { printf '  ✖ %s\n' "$*"; }
say "== POMS V4.3 Kali Trial — $T"
say "الخدمات:"; if pg_running; then ok "PostgreSQL يعمل (127.0.0.1:$PG_PORT)"; else no "PostgreSQL متوقف"; fi
if app_running; then ok "التطبيق يعمل (pid $(cat "$RUN/app.pid")) — http://localhost:$APP_PORT"; else no "التطبيق متوقف"; fi
if health; then ok "/api/health يجيب"; else no "/api/health لا يجيب"; fi
if pg_running; then
  say "قاعدة البيانات:"; v="$(psql_app -c "SELECT current_database()||' · PostgreSQL '||current_setting('server_version')" 2>/dev/null || true)"; [[ -n "$v" ]] && ok "$v" || no "تعذّر الاتصال"
  ok "ترحيلات مطبّقة: $(psql_app -c 'SELECT count(*) FROM drizzle.__drizzle_migrations' 2>/dev/null || echo '؟')"
  ok "حسابات: $(psql_app -c 'SELECT count(*) FROM employees' 2>/dev/null || echo '؟') · طلبات: $(psql_app -c 'SELECT count(*) FROM requests' 2>/dev/null || echo '؟') · مستندات الأرشيف: $(psql_app -c 'SELECT count(*) FROM dms_documents' 2>/dev/null || echo '؟')"
  ok "الشبكة المحلية: $(psql_app -c "SELECT CASE WHEN lan_enabled THEN 'مفعّلة (HTTPS='||https_enabled||')' ELSE 'مغلقة (معزولة)' END FROM network_settings WHERE id=1" 2>/dev/null || echo '؟')"
  ms="$(psql_app -c "SELECT status FROM monitor_publisher_state LIMIT 1" 2>/dev/null | head -1)"; ok "ناشر المونيتور: ${ms:-لم يُهيَّأ بعد} — مخرجات محلية فقط في data/monitor-out (لا رفع إلى الإنترنت)"
fi
say "الكود:"; if [[ -d "$SRC/.git" ]]; then ok "فرع $(git -C "$SRC" rev-parse --abbrev-ref HEAD) عند $(git -C "$SRC" rev-parse --short=8 HEAD)$(git -C "$SRC" diff --quiet && git -C "$SRC" diff --cached --quiet || echo ' (فيه تعديلات محلية)')"; else no "لم يُنزَّل بعد (شغّل ./start.sh)"; fi
say "المنافذ:"; for p in "$APP_PORT:التطبيق" "$HTTPS_PORT:HTTPS للشبكة" "$PG_PORT:PostgreSQL"; do port_busy "${p%%:*}" && ok "${p%%:*} (${p#*:}) يستمع" || printf '  · %s (%s) مغلق\n' "${p%%:*}" "${p#*:}"; done
say "المساحة: الحرة $(free_gb) جيجا · حجم النسخة $(du -sh "$T" 2>/dev/null | cut -f1) (بيانات $(du -sh "$DATA" 2>/dev/null | cut -f1))"
say "لقطات التراجع: $(ls "$SNAP" 2>/dev/null | wc -l)"
