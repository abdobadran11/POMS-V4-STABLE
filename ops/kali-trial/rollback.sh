#!/usr/bin/env bash
# يتراجع إلى لقطة قبل تحديث: الكود + قاعدة البيانات + ملفات الأرشيف والمفاتيح. بدون وسيط: آخر لقطة. الاستعمال: ./rollback.sh [اسم-اللقطة] [--yes]
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"; secrets
NAME=""; YES=0; for a in "$@"; do case "$a" in --yes) YES=1;; *) NAME="$a";; esac; done
[[ -n "$NAME" ]] || NAME="$(ls -1r "$SNAP" 2>/dev/null | head -1)"; [[ -n "$NAME" && -d "$SNAP/$NAME" ]] || { say "اللقطات المتاحة:"; ls -1 "$SNAP"; die "لا توجد لقطة بهذا الاسم"; }
D="$SNAP/$NAME"; say "التراجع إلى: $NAME (الكود $(cut -c1-8 "$D/commit"))"
if [[ $YES == 0 ]]; then read -r -p "سيُستبدل الكود وبيانات هذه النسخة التجريبية بحالة اللقطة. اكتب YES للمتابعة: " a; [[ "$a" == YES ]] || die "أُلغي"; fi
app_running && "$T/stop.sh" >/dev/null
pg_running || "$PGBIN/pg_ctl" -D "$PGDATA" -o "-p $PG_PORT -k $PGSOCK -c listen_addresses=127.0.0.1" -l "$LOGS/postgres.log" -w start >/dev/null
# القاعدة: تُحفظ الحالية أولًا (للأمان) ثم تُستبدل
PGPASSWORD="$APP_DB_PASSWORD" pg_dump -h 127.0.0.1 -p "$PG_PORT" -U "$DBUSER" -Fc "$DB" > "$SNAP/$NAME/db.before-rollback.dump" 2>/dev/null || true
psql_su -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='$DB' AND pid<>pg_backend_pid()" >/dev/null
psql_su -c "DROP DATABASE IF EXISTS $DB" >/dev/null; psql_su -c "CREATE DATABASE $DB OWNER $DBUSER" >/dev/null
PGPASSWORD="$SU_PASSWORD" pg_restore -h 127.0.0.1 -p "$PG_PORT" -U postgres -d "$DB" --no-owner --role="$DBUSER" "$D/db.dump" >"$LOGS/rollback-restore.log" 2>&1 || say "⚠ pg_restore أعطى تحذيرات (logs/rollback-restore.log)"
# الملفات: تُنقل الحالية جانبًا ثم تُستخرج اللقطة
if [[ -f "$D/files.tgz" ]]; then X="$DATA/.replaced-$(date +%s)"; mkdir -p "$X"; for d in office keys dms-mirror monitor-out; do [[ -d "$DATA/$d" ]] && mv "$DATA/$d" "$X/"; done; tar -C "$DATA" -xzf "$D/files.tgz"; mkdir -p "$OFFICE" "$KEYS" "$MIRROR" "$MONOUT"; fi
git -C "$SRC" checkout --quiet --detach "$(cat "$D/commit")" || die "تعذّر استرجاع الكود"
if [[ "$(sha256sum "$SRC/package-lock.json" | cut -d' ' -f1)" != "$(cat "$D/lock.sha")" ]] || [[ ! -d "$SRC/node_modules" ]]; then (cd "$SRC" && npm ci --no-audit --no-fund >"$LOGS/npm-ci.log" 2>&1) || die "فشل npm ci"; fi
"$T/start.sh" --no-browser >/dev/null 2>&1 || true; health && say "✔ تم التراجع؛ التطبيق يعمل على الكود $(git -C "$SRC" rev-parse --short=8 HEAD). (للعودة للأحدث لاحقًا: ./update.sh)" || die "التطبيق لم يعمل بعد التراجع (logs/app.log)"
