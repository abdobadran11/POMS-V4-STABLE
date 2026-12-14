#!/usr/bin/env bash
# يوقف خدمات هذه النسخة التجريبية فقط (التطبيق ثم قاعدتها). لا يلمس أي نسخة POMS أخرى ولا Chrome.
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"
if app_running; then
  pid="$(cat "$RUN/app.pid")"; kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null
  for _ in $(seq 1 30); do pgrep -g "$pid" >/dev/null 2>&1 || break; sleep 0.5; done      # ننتظر خروج المجموعة كلها (الخادم يُغلق اتصالاته بهدوء)
  pgrep -g "$pid" >/dev/null 2>&1 && { kill -KILL -- "-$pid" 2>/dev/null; sleep 1; }
  rm -f "$RUN/app.pid"; say "■ أُوقف التطبيق"
else rm -f "$RUN/app.pid"; say "التطبيق لا يعمل"; fi
if pg_running; then "$PGBIN/pg_ctl" -D "$PGDATA" -m fast -w stop >/dev/null && say "■ أُوقفت قاعدة البيانات"; else say "قاعدة البيانات لا تعمل"; fi
