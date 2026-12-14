#!/usr/bin/env bash
# يحدّث النسخة التجريبية من فرع التطوير المعتمد (trial.conf: BRANCH) مع الحفاظ على بياناتها التجريبية.
# قبل أي تغيير يأخذ لقطة تراجع (الكود + القاعدة + ملفات الأرشيف والمفاتيح)؛ إن فشل التشغيل بعد التحديث يتراجع تلقائيًا. ./rollback.sh للتراجع اليدوي.
#   ./update.sh            تحديث إن وُجد جديد      ./update.sh --check   فحص فقط بلا تغيير
. "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"; secrets
[[ -d "$SRC/.git" ]] || die "شغّل ./start.sh أولًا"
CHECK=0; [[ "${1:-}" == --check ]] && CHECK=1
[[ "$(free_gb)" -ge "$MIN_FREE_GB" ]] || die "المساحة الحرة $(free_gb) جيجا أقل من $MIN_FREE_GB"
git -C "$SRC" fetch --quiet origin "$BRANCH" || die "تعذّر الاتصال بالمستودع"
cur="$(git -C "$SRC" rev-parse HEAD)"; new="$(git -C "$SRC" rev-parse "origin/$BRANCH")"
say "الحالي: ${cur:0:8} · الجديد على $BRANCH: ${new:0:8}"
if [[ "$cur" == "$new" || "$(git -C "$SRC" merge-base HEAD "origin/$BRANCH")" == "$new" ]]; then say "النسخة محدّثة بالفعل."; exit 0; fi
git -C "$SRC" log --oneline "$cur..$new" | head -15
[[ $CHECK == 1 ]] && { say "(فحص فقط: لم يتغير شيء)"; exit 0; }
# القاعدة لازم تعمل لأخذ اللقطة
app_running || pg_running || "$T/start.sh" --no-browser >/dev/null 2>&1 || true
pg_running || die "قاعدة البيانات لا تعمل"
NAME="$(date +%Y%m%d-%H%M%S)-${cur:0:8}"; D="$SNAP/$NAME"; mkdir -p "$D"
say "▶ لقطة تراجع: snapshots/$NAME"
echo "$cur" > "$D/commit"; git -C "$SRC" rev-parse --abbrev-ref HEAD > "$D/branch"; sha256sum "$SRC/package-lock.json" | cut -d' ' -f1 > "$D/lock.sha"
PGPASSWORD="$APP_DB_PASSWORD" pg_dump -h 127.0.0.1 -p "$PG_PORT" -U "$DBUSER" -Fc "$DB" > "$D/db.dump" || { rm -rf "$D"; die "تعذّر أخذ نسخة القاعدة؛ لم يتغير شيء"; }
sz="$(du -sm "$DATA/office" "$DATA/keys" "$DATA/dms-mirror" "$DATA/monitor-out" 2>/dev/null | awk '{s+=$1} END{print s+0}')"; [[ "$sz" -lt 1500 ]] || { rm -rf "$D"; die "ملفات النسخة كبيرة ($sz MB) لأخذ لقطة؛ نظّفها أو ارفع الحد"; }
tar -C "$DATA" -czf "$D/files.tgz" office keys dms-mirror monitor-out 2>/dev/null || true
back() { say "↩ تراجع تلقائي إلى اللقطة"; "$T/rollback.sh" "$NAME" --yes || say "⚠ فشل التراجع التلقائي: شغّل ./rollback.sh $NAME --yes"; }
# إيقاف التطبيق فقط ثم التحديث
if app_running; then "$T/stop.sh" >/dev/null; "$PGBIN/pg_ctl" -D "$PGDATA" -o "-p $PG_PORT -k $PGSOCK -c listen_addresses=127.0.0.1" -l "$LOGS/postgres.log" -w start >/dev/null; fi
if [[ "$(git -C "$SRC" rev-parse --abbrev-ref HEAD)" != "$BRANCH" ]]; then git -C "$SRC" checkout --quiet "$BRANCH" || { say "تعذّر التحويل إلى $BRANCH (تعديلات محلية؟)"; "$T/start.sh" --no-browser >/dev/null 2>&1 || true; die "لم يتغير شيء"; }; fi
if ! git -C "$SRC" merge --quiet --ff-only "origin/$BRANCH" 2>"$LOGS/update.err"; then
  git -C "$SRC" merge --quiet --no-edit "origin/$BRANCH" 2>>"$LOGS/update.err" || { git -C "$SRC" merge --abort 2>/dev/null; cat "$LOGS/update.err"; "$T/start.sh" --no-browser >/dev/null 2>&1 || true; die "تعارض بين تعديلاتك المحلية والفرع المعتمد؛ لم يتغير شيء (حلّه بيدك ثم أعد ./update.sh)"; }
fi
if [[ "$(sha256sum "$SRC/package-lock.json" | cut -d' ' -f1)" != "$(cat "$D/lock.sha")" ]]; then say "▶ تغيّرت الاعتماديات: npm ci …"; (cd "$SRC" && npm ci --no-audit --no-fund >"$LOGS/npm-ci.log" 2>&1) || { back; die "فشل npm ci"; }; fi
say "▶ أطبّق ترحيلات القاعدة الجديدة (البيانات التجريبية تبقى) …"
run_in_src npx tsx scripts/migrate.ts >"$LOGS/migrate.log" 2>&1 || { back; die "فشل الترحيل (logs/migrate.log)"; }
"$T/start.sh" --no-browser >/dev/null 2>&1 || true; if ! health; then back; die "التطبيق لم يعمل بعد التحديث"; fi
say "✔ تم التحديث إلى $(git -C "$SRC" rev-parse --short=8 HEAD). للتراجع: ./rollback.sh"
n=0; for s in $(ls -1r "$SNAP"); do n=$((n+1)); if [[ $n -gt $KEEP_SNAPSHOTS ]]; then rm -rf "${SNAP:?}/$s"; fi; done
exit 0
