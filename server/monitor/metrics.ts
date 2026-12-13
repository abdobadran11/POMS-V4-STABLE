// Aggregate indicators of poms.monitor.metrics.v1 for ONE Africa/Cairo local day, with the privacy rules of contract §11:
//   · k ≥ 5 on BOTH the number of events and the number of distinct people behind them (5 staff members never means 5 contributors to every figure);
//   · a true zero is published as 0 (nothing identifiable in it), a figure that could not be measured at all is hidden, never shown as 0;
//   · complementary suppression: linked figures (received/closed, active/idle) are hidden together, so a hidden one cannot be recovered from its partner;
//   · one window per snapshot and a window is frozen once cut (a late correction can never be read as the difference between two snapshots);
//   · nothing individual ever leaves this module: the queries return counts only, no name, uid, request or citizen field.
import type { Pool } from 'pg';

export const PAYLOAD_SCHEMA = 'poms.monitor.metrics.v1';
export const K_MIN = 5;
export const METRIC_KEYS = ['requests_received', 'requests_closed', 'missions_completed', 'active_minutes', 'idle_minutes'] as const;
export type MetricKey = (typeof METRIC_KEYS)[number];
/** value = events (or minutes); people = distinct staff accounts behind them; null = not measured at all */
export type RawCell = { value: number; people: number } | null;
export type RawDay = Record<MetricKey, RawCell>;
export interface MetricsPayload { schema: typeof PAYLOAD_SCHEMA; window: { from: string; to_exclusive: string; timezone: 'Africa/Cairo'; granularity: 'day' }; totals: Record<MetricKey, number | null>; suppressed: MetricKey[] }
const GROUPS: MetricKey[][] = [['requests_received', 'requests_closed'], ['active_minutes', 'idle_minutes']];
const CLOSED = ['مكتمل', 'مرفوض'], OPEN_BEFORE = ['جديد', 'قيد المراجعة', 'قيد التنفيذ', 'بانتظار رد الوزارة', 'يحتاج استكمال بيانات', 'مؤجل'];
const MAX = 1_000_000_000;

/** Pure: raw cells → what may be published. */
export function applyPrivacy(raw: RawDay, k = K_MIN): { totals: Record<MetricKey, number | null>; suppressed: MetricKey[] } {
  const hide = new Set<MetricKey>();
  for (const key of METRIC_KEYS) {
    const c = raw[key];
    if (c === null) hide.add(key);                                          // not measured: unknown is not zero
    else if (!Number.isSafeInteger(c.value) || c.value < 0 || c.value > MAX) hide.add(key);
    else if (c.value === 0) continue;                                       // a true zero reveals nothing about anyone
    else if (c.value < k || c.people < k) hide.add(key);
  }
  for (const g of GROUPS) if (g.some((x) => hide.has(x))) for (const x of g) { const c = raw[x]; if (c !== null && c.value > 0) hide.add(x); }   // complementary: hide the non-zero partner too
  const totals = {} as Record<MetricKey, number | null>;
  for (const key of METRIC_KEYS) totals[key] = hide.has(key) ? null : raw[key]!.value;
  return { totals, suppressed: METRIC_KEYS.filter((x) => hide.has(x)).sort() as MetricKey[] };
}

// ---- Cairo local days (pure; PostgreSQL does the same arithmetic with AT TIME ZONE on the database side)
const cairoParts = (ms: number) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
export const cairoDate = (ms: number) => { const p = cairoParts(ms); return `${p.year}-${p.month}-${p.day}`; };
export const addDays = (d: string, n: number) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10) + n)).toISOString().slice(0, 10);
/** The window a snapshot reports at `nowMs`: the last COMPLETE Cairo day, cut SETTLE_MS after its end. Before that the previous one keeps being reported. */
export function targetWindow(nowMs: number, settleMs: number): { from: string; to_exclusive: string } {
  const today = cairoDate(nowMs - settleMs);
  return { from: addDays(today, -1), to_exclusive: today };
}
/** Real length of a Cairo local day in hours (23 / 25 on the daylight-saving changes). */
export function cairoDayHours(day: string): number {
  const at = (d: string) => { // instant of local midnight of d: find it by bisection over the UTC offset (Cairo is UTC+2 / UTC+3)
    const guess = Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) - 2 * 3600_000;
    for (const off of [3, 2]) { const t = Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) - off * 3600_000; if (cairoDate(t) === d && cairoDate(t - 1) !== d) return t; }
    return guess;
  };
  return (at(addDays(day, 1)) - at(day)) / 3600_000;
}

/** The only SQL of the module: counts of what happened on the local day. Individual rows never reach JavaScript. */
export async function readRawDay(pool: Pick<Pool, 'query'>, day: string): Promise<RawDay> {
  const next = addDays(day, 1);
  const w = ["($1::date::timestamp AT TIME ZONE 'Africa/Cairo')", "($2::date::timestamp AT TIME ZONE 'Africa/Cairo')"];
  const one = async (sql: string, args: unknown[]) => (await pool.query(sql, args)).rows[0] as { n: string | number; p: string | number };
  const cell = (r: { n: string | number; p: string | number }): RawCell => ({ value: Number(r.n), people: Number(r.p) });
  const recv = await one(`SELECT count(*)::int AS n, count(DISTINCT created_by_uid)::int AS p FROM requests WHERE direction = 'وارد' AND created_at >= ${w[0]} AND created_at < ${w[1]}`, [day, next]);
  const closed = await one(`SELECT count(DISTINCT h.request_id)::int AS n, count(DISTINCT h.actor_uid)::int AS p FROM request_history h JOIN requests r ON r.id = h.request_id
      WHERE h.to_status = ANY($3) AND h.from_status = ANY($4) AND r.status = ANY($3) AND h.created_at >= ${w[0]} AND h.created_at < ${w[1]}`, [day, next, CLOSED, OPEN_BEFORE]);
  // a mission belongs to the day it started (the same rule as the T05 reports), counted once
  const miss = await one(`SELECT count(*)::int AS n, count(DISTINCT employee_uid)::int AS p FROM office_missions WHERE status = 'completed' AND COALESCE(actual_start, planned_start) >= ${w[0]} AND COALESCE(actual_start, planned_start) < ${w[1]}`, [day, next]);
  const act = await one(`SELECT COALESCE(round(sum(active_seconds)/60.0),0)::bigint AS n, count(*) FILTER (WHERE active_seconds + idle_seconds > 0)::int AS p, COALESCE(round(sum(idle_seconds)/60.0),0)::bigint AS n2 FROM app_activity_days WHERE local_day = $1`, [day]) as { n: string; p: string; n2: string };
  const measured = Number(act.p) > 0;
  return {
    requests_received: cell(recv), requests_closed: cell(closed), missions_completed: cell(miss),
    active_minutes: measured ? { value: Number(act.n), people: Number(act.p) } : null, idle_minutes: measured ? { value: Number(act.n2), people: Number(act.p) } : null,
  };
}

export function payloadFor(window: { from: string; to_exclusive: string }, raw: RawDay): MetricsPayload {
  const { totals, suppressed } = applyPrivacy(raw);
  return { schema: PAYLOAD_SCHEMA, window: { from: window.from, to_exclusive: window.to_exclusive, timezone: 'Africa/Cairo', granularity: 'day' }, totals, suppressed };
}
/** The payload of the terminal envelope: valid schema, every figure hidden. */
export function allHiddenPayload(window: { from: string; to_exclusive: string }): MetricsPayload {
  return { schema: PAYLOAD_SCHEMA, window: { from: window.from, to_exclusive: window.to_exclusive, timezone: 'Africa/Cairo', granularity: 'day' },
    totals: { requests_received: null, requests_closed: null, missions_completed: null, active_minutes: null, idle_minutes: null }, suppressed: [...METRIC_KEYS].sort() as MetricKey[] };
}
