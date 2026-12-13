// مهلة ENROLLING (24 ساعة، العقد §6.3-ج): الموعد مخزَّن في سجل الجهاز لا في الذاكرة، ويُقيَّم في الإقلاع قبل أي شبكة
// وعند كل تحديث ونبضة. الساعة: أكبر ساعة شوهدت (clock_seen) تمنع رجوع الزمن المحسوب؛ تراجع مكتشَف (> 5 د) ⇒ فشل مغلق.
// حد الضمان المعلن: تراجع الساعة والتطبيق مغلق إلى قيمة ≥ clock_seen − 5د لا يُكتشف؛ فرض الحرق على الناشر (rid لا يدخل rcpt بعد 24 س).
export const ENROLL_TTL_MS = 24 * 3600_000;
export const ROLLBACK_TOLERANCE_MS = 5 * 60_000;

/** @returns {{action:'ok'|'timeout', reason?:'deadline'|'clock-rollback', eff:number}} */
export function evalEnrollClock(rec, wall) {
  const since = rec.enroll_since ?? rec.enrolled_at ?? wall;
  const deadline = rec.enroll_deadline ?? since + ENROLL_TTL_MS;
  const seen = rec.clock_seen ?? since;
  if (wall < seen - ROLLBACK_TOLERANCE_MS) return { action: 'timeout', reason: 'clock-rollback', eff: seen };
  const eff = Math.max(wall, seen);
  return eff >= deadline ? { action: 'timeout', reason: 'deadline', eff } : { action: 'ok', eff };
}

/** يقيّم مهلة سجل ENROLLING المخزَّن: ينهيها بمعاملة واحدة أو يحدّث clock_seen. لا أثر على أي حالة أخرى. */
export async function settleEnrollment(store, wall = Date.now()) {
  const rec = await store.getDevice();
  if (!rec || rec.state !== 'ENROLLING') return { expired: false };
  const r = evalEnrollClock(rec, wall);
  if (r.action === 'timeout') {
    const done = await store.expireEnrollment();
    return { expired: done, reason: r.reason, code: r.reason === 'clock-rollback' ? 'ENROLL_CLOCK' : 'ENROLL_TIMEOUT' };
  }
  await store.touchEnrollClock(r.eff);
  return { expired: false };
}
