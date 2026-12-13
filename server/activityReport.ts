// T05: daily / weekly / monthly / yearly reports of the T02 application-activity figures (and, where the viewer may see them, the T03 missions), cut to the SAME visibility rule as
// the live presence screen (T04). Period boundaries are half-open ranges of Africa/Cairo local days; nothing is estimated or filled in: a period with no measurement says so.
import type { Express } from 'express';
import { pool } from '../src/db/index.ts';
import { hasPermission, ROLE_LABELS_AR } from './rbac.ts';
import type { ChatContext } from './chat.ts';
import { canSeePresence, firstLast, presenceScope } from './presenceMath.ts';
import { recordPresenceAccess, REPORT_AUDIT_ACTION, SCOPE_LABEL } from './presence.ts';
import { periodRange, REPORT_PERIODS, type ReportPeriod } from './reportMath.ts';

const MISSION_STATUSES = ['pending', 'approved', 'running', 'submitted', 'completed', 'rejected', 'cancelled'] as const;
type MissionTotals = Record<(typeof MISSION_STATUSES)[number], number> & { total: number; completedSeconds: number };
const emptyMissions = (): MissionTotals => ({ total: 0, pending: 0, approved: 0, running: 0, submitted: 0, completed: 0, rejected: 0, cancelled: 0, completedSeconds: 0 });

export function registerActivityReportRoutes(app: Express, ctx: ChatContext) {
  const { requireAuth, asyncHandler } = ctx;
  app.get('/api/reports/activity', requireAuth, asyncHandler(async (req, res) => {
    const me = req.employee!;
    const scope = presenceScope(me);
    if (!scope) { res.status(403).json({ error: 'لا تملك صلاحية تقارير المتابعة.' }); return; }
    const q = req.query as Record<string, unknown>;
    const today = (await pool.query(`SELECT to_char(now() AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD') AS d`)).rows[0].d as string;
    const period = (typeof q.period === 'string' ? q.period : 'daily') as ReportPeriod;
    const range = REPORT_PERIODS.includes(period) ? periodRange(period, q.date === undefined ? today : q.date) : null;
    if (!range) { res.status(400).json({ error: 'الفترة أو التاريخ غير صالح (period=daily|weekly|monthly|yearly، date=YYYY-MM-DD).' }); return; }

    const [lengths, people, office] = await Promise.all([
      pool.query(`SELECT count(*)::int AS days, COALESCE(sum(hrs),0)::float8 AS hours, count(*) FILTER (WHERE hrs<24)::int AS short_days, count(*) FILTER (WHERE hrs>24)::int AS long_days
        FROM (SELECT extract(epoch FROM (((d::date+1)::timestamp AT TIME ZONE 'Africa/Cairo') - (d::date::timestamp AT TIME ZONE 'Africa/Cairo')))/3600 AS hrs FROM generate_series($1::date, $2::date-1, interval '1 day') d) x`, [range.start, range.endExclusive]),
      pool.query(`SELECT e.uid, e.full_name, e.job_title, e.role, e.secretariat_id, e.status,
          count(d.local_day) FILTER (WHERE d.active_seconds + d.idle_seconds > 0)::int AS days_observed,
          COALESCE(sum(d.active_seconds),0)::bigint AS active_seconds, COALESCE(sum(d.idle_seconds),0)::bigint AS idle_seconds
        FROM employees e LEFT JOIN app_activity_days d ON d.employee_uid=e.uid AND d.local_day >= $1 AND d.local_day < $2
        WHERE (e.status='active' AND e.role<>'member') OR e.uid=$3
          -- a disabled (not deleted) employee stays in the periods in which they were measured, so a month already handed over does not change
          OR (e.status<>'active' AND e.role<>'member' AND d.active_seconds + d.idle_seconds > 0)
        GROUP BY e.uid, e.full_name, e.job_title, e.role, e.secretariat_id, e.status ORDER BY e.full_name`, [range.start, range.endExclusive, me.uid]),
      pool.query(`SELECT office_name FROM office_settings LIMIT 1`),
    ]);
    const visible = people.rows.filter((r) => canSeePresence(me, scope, { uid: r.uid, role: r.role, secretariatId: r.secretariat_id }));
    const uids = visible.map((r) => r.uid as string);
    const canMissions = (uid: string) => hasPermission(me, 'missions.manage') || (uid === me.uid && hasPermission(me, 'missions.use'));
    const missionUids = uids.filter(canMissions);

    const [buckets, ranges, missions] = await Promise.all([
      range.bucket === 'none' ? Promise.resolve({ rows: [] as Record<string, unknown>[] }) : pool.query(
        `SELECT ${range.bucket === 'month' ? 'substr(local_day,1,7)' : 'local_day'} AS key, sum(active_seconds)::bigint AS active_seconds, sum(idle_seconds)::bigint AS idle_seconds, count(DISTINCT employee_uid)::int AS observed
         FROM app_activity_days WHERE local_day >= $1 AND local_day < $2 AND employee_uid = ANY($3) AND active_seconds + idle_seconds > 0 GROUP BY 1 ORDER BY 1`, [range.start, range.endExclusive, uids]),
      range.period !== 'daily' ? Promise.resolve({ rows: [] as Record<string, unknown>[] }) : pool.query(`SELECT employee_uid, active_ranges, idle_ranges FROM app_activity_days WHERE local_day = $1 AND employee_uid = ANY($2)`, [range.start, uids]),
      // A mission belongs to the period in which it started (actual start, else planned start): its whole duration is counted there once, never split or repeated.
      pool.query(`SELECT employee_uid, status, count(*)::int AS n,
          COALESCE(sum(extract(epoch FROM (actual_end - actual_start))) FILTER (WHERE status='completed' AND actual_start IS NOT NULL AND actual_end IS NOT NULL),0)::bigint AS seconds
        FROM office_missions WHERE employee_uid = ANY($3)
          AND COALESCE(actual_start, planned_start) >= ($1::date::timestamp AT TIME ZONE 'Africa/Cairo') AND COALESCE(actual_start, planned_start) < ($2::date::timestamp AT TIME ZONE 'Africa/Cairo')
        GROUP BY employee_uid, status`, [range.start, range.endExclusive, missionUids]),
    ]);
    const rangeBy = new Map(ranges.rows.map((r) => [r.employee_uid as string, firstLast((r.active_ranges ?? []) as [number, number][], (r.idle_ranges ?? []) as [number, number][])]));
    const missionBy = new Map<string, MissionTotals>();
    for (const m of missions.rows) { const t = missionBy.get(m.employee_uid as string) ?? emptyMissions(); t[m.status as (typeof MISSION_STATUSES)[number]] += m.n as number; t.total += m.n as number; t.completedSeconds += Number(m.seconds); missionBy.set(m.employee_uid as string, t); }

    const employees = visible.map((r) => {
      const active = Number(r.active_seconds), idle = Number(r.idle_seconds), observed = r.days_observed > 0;
      const fl = rangeBy.get(r.uid);
      return {
        uid: r.uid as string, fullName: r.full_name as string, jobTitle: r.job_title as string, roleLabel: ROLE_LABELS_AR[r.role as keyof typeof ROLE_LABELS_AR] ?? (r.role as string), isSelf: r.uid === me.uid, disabled: r.status !== 'active',
        observed, daysObserved: r.days_observed as number, activeSeconds: active, idleSeconds: idle, averageActiveSecondsPerObservedDay: observed ? Math.round(active / r.days_observed) : null,
        firstSeenAt: fl?.firstSeen == null ? null : new Date(fl.firstSeen * 1000).toISOString(), lastSeenAt: fl?.lastSeen == null ? null : new Date(fl.lastSeen * 1000).toISOString(),
        missions: canMissions(r.uid) ? (missionBy.get(r.uid) ?? emptyMissions()) : null,
      };
    });
    const withMissions = employees.filter((e) => e.missions);
    const totals = {
      activeSeconds: employees.reduce((s, e) => s + e.activeSeconds, 0), idleSeconds: employees.reduce((s, e) => s + e.idleSeconds, 0),
      observedEmployees: employees.filter((e) => e.observed).length, employees: employees.length,
      missions: withMissions.length ? withMissions.reduce((t, e) => { for (const k of [...MISSION_STATUSES, 'total', 'completedSeconds'] as const) t[k] += e.missions![k]; return t; }, emptyMissions()) : null,
    };
    const others = employees.filter((e) => !e.isSelf).length;
    await recordPresenceAccess(ctx, req, me, scope, REPORT_AUDIT_ACTION, `النطاق: ${SCOPE_LABEL[scope]}؛ الفترة: ${range.period} ${range.start} إلى ${range.endInclusive}؛ عدد الموظفين: ${others}`, others);
    const len = lengths.rows[0];
    res.json({
      generatedAt: new Date().toISOString(), generatedBy: me.fullName, officeName: office.rows[0]?.office_name ?? '', timezone: 'Africa/Cairo', today,
      period: range.period, range: { start: range.start, endExclusive: range.endExclusive, endInclusive: range.endInclusive, days: range.days, hours: Number(len.hours), shortDays: len.short_days, longDays: len.long_days },
      scope, scopeLabel: SCOPE_LABEL[scope], hasData: totals.observedEmployees > 0, totals,
      buckets: buckets.rows.map((b) => ({ key: b.key, activeSeconds: Number(b.active_seconds), idleSeconds: Number(b.idle_seconds), observedEmployees: b.observed })), bucketKind: range.bucket, employees,
    });
  }));
}
