// قاموس المؤشرات v1 (مسودة العقد). أي مفتاح خارج القائمة يُرفض؛ تغييرها = schema major جديد.
import { MonitorError } from './codes.js';

export const PAYLOAD_SCHEMA = 'poms.monitor.metrics.v1';
export const METRICS = Object.freeze([
  { key: 'requests_received', label: 'طلبات واردة', unit: 'طلب' },
  { key: 'requests_closed', label: 'طلبات مغلقة', unit: 'طلب' },
  { key: 'missions_completed', label: 'مأموريات منجزة', unit: 'مأمورية' },
  { key: 'active_minutes', label: 'وقت النشاط', unit: 'دقيقة', minutes: true },
  { key: 'idle_minutes', label: 'وقت الخمول', unit: 'دقيقة', minutes: true },
]);
const METRIC_KEYS = METRICS.map((m) => m.key);
const GRANULARITIES = ['day', 'week', 'month', 'year'];
const MAX_COUNT = 1_000_000_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const bad = (d) => new MonitorError('BAD_PAYLOAD', d);
const isObj = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
const sameKeys = (o, keys) => {
  const k = Object.keys(o);
  return k.length === keys.length && keys.every((x) => Object.prototype.hasOwnProperty.call(o, x));
};

export function parseDate(s) {
  const m = DATE_RE.exec(s);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = Date.UTC(y, mo - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null;
  return t;
}

const DAY = 86_400_000;
function spanMatches(gran, from, to) {
  const f = new Date(from), t = new Date(to);
  switch (gran) {
    case 'day': return to - from === DAY;
    case 'week': return to - from === 7 * DAY;
    case 'month': return f.getUTCDate() === 1 && t.getUTCDate() === 1 &&
      (t.getUTCFullYear() * 12 + t.getUTCMonth()) - (f.getUTCFullYear() * 12 + f.getUTCMonth()) === 1;
    case 'year': return f.getUTCMonth() === 0 && f.getUTCDate() === 1 && t.getUTCMonth() === 0 &&
      t.getUTCDate() === 1 && t.getUTCFullYear() - f.getUTCFullYear() === 1;
    default: return false;
  }
}

function validTimezone(tz) {
  if (typeof tz !== 'string' || !/^[A-Za-z]+(?:\/[A-Za-z_+-]+){1,2}$|^UTC$/.test(tz)) return false;
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
}

// يعيد كائنًا نظيفًا جديدًا (لا يمرّر مراجع الإدخال)، أو يرفع BAD_PAYLOAD.
export function validatePayload(p) {
  if (!isObj(p) || !sameKeys(p, ['schema', 'window', 'totals', 'suppressed'])) throw bad('الحقول العليا');
  if (p.schema !== PAYLOAD_SCHEMA) throw bad('schema');
  const w = p.window;
  if (!isObj(w) || !sameKeys(w, ['from', 'to_exclusive', 'timezone', 'granularity'])) throw bad('window');
  const from = parseDate(w.from), to = parseDate(w.to_exclusive);
  if (from === null || to === null || to <= from) throw bad('تواريخ النافذة');
  if (!GRANULARITIES.includes(w.granularity) || !spanMatches(w.granularity, from, to)) throw bad('granularity');
  if (!validTimezone(w.timezone)) throw bad('timezone');
  if (!isObj(p.totals) || !sameKeys(p.totals, METRIC_KEYS)) throw bad('totals');
  if (!Array.isArray(p.suppressed) || p.suppressed.length > METRIC_KEYS.length) throw bad('suppressed');
  const sup = new Set(p.suppressed);
  if (sup.size !== p.suppressed.length || [...sup].some((k) => !METRIC_KEYS.includes(k))) throw bad('suppressed keys');
  const totals = {};
  for (const k of METRIC_KEYS) {
    const v = p.totals[k];
    if (v === null) {
      if (!sup.has(k)) throw bad('null بلا suppressed: ' + k);
    } else {
      if (sup.has(k)) throw bad('قيمة مع suppressed: ' + k);
      if (!Number.isSafeInteger(v) || v < 0 || v > MAX_COUNT) throw bad('قيمة غير صالحة: ' + k);
    }
    totals[k] = v;
  }
  return {
    schema: p.schema,
    window: { from: w.from, to_exclusive: w.to_exclusive, timezone: w.timezone, granularity: w.granularity },
    totals,
    suppressed: [...sup].sort(),
  };
}

// مؤشرات مشتقة. لا نحسب "نسبة إغلاق" لأن الطلبات المغلقة قد تعود لفترات سابقة (راجع CONTRACT-REVIEW).
export function derive(t) {
  const out = { backlog_delta: null, active_share_pct: null };
  if (t.requests_received !== null && t.requests_closed !== null) out.backlog_delta = t.requests_received - t.requests_closed;
  if (t.active_minutes !== null && t.idle_minutes !== null) {
    const s = t.active_minutes + t.idle_minutes;
    if (s > 0) out.active_share_pct = Math.round((t.active_minutes / s) * 100);
  }
  return out;
}
