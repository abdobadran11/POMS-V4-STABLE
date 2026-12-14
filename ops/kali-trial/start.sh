#!/usr/bin/env bash
# يشغّل نسخة POMS V4.3 التجريبية كاملة (قاعدة بيانات + تطبيق) ويفتح المتصفح الافتراضي (أي متصفح). بيانات تجريبية فقط، ومعزولة عن أي نسخة أخرى.
#   ./start.sh              تشغيل وفتح Chrome         ./start.sh --lan     وتفعيل الوصول من الهاتف عبر الشبكة المحلية (HTTPS)
#   ./start.sh --no-browser تشغيل دون فتح Chrome
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"
OPEN=1; LAN=0; for a in "$@"; do case "$a" in --no-browser) OPEN=0;; --lan) LAN=1;; -h|--help) sed -n 2,4p "$0"; exit 0;; *) die "خيار غير معروف: $a";; esac; done
secrets
# ---------- 1) فحص قبل التجهيز: الأدوات، المساحة، التعارضات
[[ -n "$PGBIN" ]] || die "لم أجد PostgreSQL على هذا الجهاز (حزمة postgresql)."
for c in node npm git curl openssl; do command -v "$c" >/dev/null || die "ينقص البرنامج: $c"; done
[[ "$(free_gb)" -ge "$MIN_FREE_GB" ]] || die "المساحة الحرة $(free_gb) جيجا أقل من الحد $MIN_FREE_GB (trial.conf)."
if ! app_running && ! pg_running; then
  for p in "$APP_PORT" "$HTTPS_PORT" "$REMOTE_PORT" "$PG_PORT"; do port_busy "$p" && die "المنفذ $p مشغول بتطبيق آخر على هذا الجهاز؛ لم أغيّر شيئًا. غيّر المنافذ في trial.conf."; done
fi
# ---------- 2) الكود: نسخة git مستقلة (قابلة للتعديل) من فرع التطوير المعتمد
if [[ ! -d "$SRC/.git" ]]; then say "▶ أول تشغيل: أنزّل الكود من $BRANCH …"; git clone --quiet --branch "$BRANCH" "$REPO_URL" "$SRC" || die "تعذّر تنزيل الكود"; fi
if [[ ! -d "$SRC/node_modules" ]]; then say "▶ أثبّت الاعتماديات (npm ci) …"; (cd "$SRC" && npm ci --no-audit --no-fund >"$LOGS/npm-ci.log" 2>&1) || die "فشل npm ci (انظر logs/npm-ci.log)"; fi
# ---------- 3) قاعدة البيانات الخاصة بهذه النسخة
if [[ ! -d "$PGDATA" ]]; then
  say "▶ أنشئ قاعدة PostgreSQL خاصة (المنفذ $PG_PORT) …"; umask 077; echo "$SU_PASSWORD" > "$RUN/.su"; mkdir -p "$PGSOCK"
  "$PGBIN/initdb" -D "$PGDATA" -U postgres --pwfile="$RUN/.su" -E UTF8 --locale=C -A scram-sha-256 >/dev/null; rm -f "$RUN/.su"
fi
mkdir -p "$PGSOCK" "$OFFICE" "$TLS" "$KEYS" "$MONOUT" "$MIRROR" "$DBBK"
if ! pg_running; then "$PGBIN/pg_ctl" -D "$PGDATA" -o "-p $PG_PORT -k $PGSOCK -c listen_addresses=127.0.0.1" -l "$LOGS/postgres.log" -w start >/dev/null || die "لم تبدأ قاعدة البيانات (logs/postgres.log)"; fi
psql_su -tc "SELECT 1 FROM pg_roles WHERE rolname='$DBUSER'" | grep -q 1 || psql_su -c "CREATE ROLE $DBUSER LOGIN PASSWORD '$APP_DB_PASSWORD'" >/dev/null
psql_su -tc "SELECT 1 FROM pg_database WHERE datname='$DB'" | grep -q 1 || psql_su -c "CREATE DATABASE $DB OWNER $DBUSER" >/dev/null
run_in_src npx tsx scripts/migrate.ts >"$LOGS/migrate.log" 2>&1 || die "فشل ترحيل القاعدة (logs/migrate.log)"
# ---------- 4) التطبيق
if ! app_running; then
  say "▶ أشغّل التطبيق على http://localhost:$APP_PORT …"
  rm -f "$RUN/app.pid"; (setsid nohup bash "$T/lib/run-app.sh" >>"$LOGS/app.log" 2>&1 &)
  wait_health 150 || { tail -15 "$LOGS/app.log"; die "التطبيق لم يبدأ (logs/app.log)"; }
fi
# ---------- 5) أول مرة فقط: حساب المدير + بيانات تجريبية (لا بيانات حقيقية أبدًا)
if [[ ! -f "$DATA/.seeded" ]]; then
  say "▶ أجهّز البيانات التجريبية …"; ADMINPW="t$(openssl rand -hex 8)"
  curl -s -X POST -H 'Content-Type: application/json' -H 'X-Requested-With: XMLHttpRequest' -d "{\"username\":\"trial_admin\",\"password\":\"$ADMINPW\",\"fullName\":\"مدير النسخة التجريبية\"}" "http://127.0.0.1:$APP_PORT/api/auth/setup-admin" >/dev/null
  PGURL="postgres://$DBUSER:$APP_DB_PASSWORD@127.0.0.1:$PG_PORT/$DB"
  { echo "نسخة POMS V4.3 التجريبية (بيانات تجريبية فقط) — $(date '+%F %T')"; echo "العنوان: http://localhost:$APP_PORT"; echo; echo "trial_admin    $ADMINPW    (مدير النظام)"; echo; } > "$CONF/CREDENTIALS.txt"
  (cd "$SRC" && DEMO_ADMIN_USER=trial_admin DEMO_ADMIN_PASS="$ADMINPW" node tools/dev/seed-demo-v43.mjs --base "http://127.0.0.1:$APP_PORT" --pg "$PGURL" 2>&1 | tee -a "$LOGS/seed.log" | sed -n '/demo_/p' >> "$CONF/CREDENTIALS.txt") || say "⚠ تعذّر جزء من بيانات المتابعة (logs/seed.log)"
  (cd "$SRC" && TRIAL_BASE="http://127.0.0.1:$APP_PORT" DEMO_ADMIN_USER=trial_admin DEMO_ADMIN_PASS="$ADMINPW" node "$T/lib/seed-requests.mjs" 2>&1 | tee -a "$LOGS/seed.log") || say "⚠ تعذّر جزء من بيانات الطلبات (logs/seed.log)"
  chmod 600 "$CONF/CREDENTIALS.txt"; date > "$DATA/.seeded"
fi
[[ $LAN == 1 ]] && "$T/lan.sh" on
say ""; say "✔ النسخة التجريبية تعمل:  http://localhost:$APP_PORT   (الحسابات في config/CREDENTIALS.txt)"
say "  حالة: ./status.sh   إيقاف: ./stop.sh   تحديث: ./update.sh   هاتف: ./lan.sh on"
if [[ $OPEN == 1 ]]; then
  # يفتح المتصفح الافتراضي للنظام (أي متصفح: كروم أو فايرفوكس أو إيدج أو غيرها)؛ BROWSER في trial.conf أو البيئة يغلب إن حُدِّد
  URL="http://localhost:$APP_PORT"
  if [[ -n "${BROWSER:-}" ]] && command -v "${BROWSER%% *}" >/dev/null; then (setsid nohup $BROWSER "$URL" >/dev/null 2>&1 &)
  elif command -v xdg-open >/dev/null; then (setsid nohup xdg-open "$URL" >/dev/null 2>&1 &)
  else for b in firefox firefox-esr google-chrome chromium chromium-browser microsoft-edge brave-browser epiphany; do command -v "$b" >/dev/null && { (setsid nohup "$b" "$URL" >/dev/null 2>&1 &); break; }; done; fi
fi
