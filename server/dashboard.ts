import { recentActivityState } from './activity.ts';
import { canSeePresence, presenceScope } from './presenceMath.ts';
// Executive dashboard: one aggregated query set over the live PostgreSQL data.
// A request sent to several ministries is counted once (all request metrics come from the requests table).
import os from 'node:os';
import type { Express, Response } from 'express';
import { sql, type SQL } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { onlineUids } from './chat.ts';
import type { ChatContext } from './chat.ts';
import { computeStorageStats } from './storage.ts';

const DONE = sql`('مكتمل', 'مرفوض')`;

function rows<T = Record<string, unknown>>(result: { rows: unknown[] }): T[] {
  return result.rows as T[];
}

export function registerDashboardRoutes(app: Express, ctx: ChatContext) {
  const { requireAuth, requirePerm, asyncHandler } = ctx;

  app.get(
    '/api/dashboard/executive',
    requireAuth,
    requirePerm('dashboard.manager'),
    asyncHandler(async (req, res: Response) => {
      const me = req.employee!;
      const q = req.query as Record<string, string | undefined>;
      const isDate = (v?: string) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
      const filters: SQL[] = [sql`true`];
      if (isDate(q.from)) filters.push(sql`r.created_at >= ${q.from}::date`);
      if (isDate(q.to)) filters.push(sql`r.created_at < (${q.to}::date + 1)`);
      if (q.employeeUid) filters.push(sql`(r.assigned_to_uid = ${q.employeeUid} or r.created_by_uid = ${q.employeeUid})`);
      if (q.ministryId) {
        filters.push(
          sql`(r.ministry_id = ${q.ministryId} or exists (select 1 from request_ministries rm where rm.request_id = r.id and rm.ministry_id = ${q.ministryId}))`
        );
      }
      if (q.status) filters.push(sql`r.status = ${q.status}`);
      const where = sql.join(filters, sql` and `);
      const fr = sql`(select r.* from requests r where ${where})`;
      const overdue = sql`(r.status not in ${DONE} and ((r.deadline_date ~ '^\\d{4}-\\d{2}-\\d{2}$' and r.deadline_date::date < current_date) or r.created_at < now() - interval '7 days'))`;
      const needsManager = sql`(r.status not in ${DONE} and (r.priority = 'طارئ' or r.created_at < now() - interval '14 days' or r.assigned_to_uid = ''))`;

      const [
        kpi,
        byStatus,
        byType,
        byDirection,
        trend,
        ministriesTop,
        needsManagerList,
        citizensRow,
        otherCounts,
        employeesRows,
        activity,
        system,
        myUnread,
      ] = await Promise.all([
        db.execute(sql`
          select count(*)::int as total,
            count(*) filter (where r.created_at >= current_date)::int as today,
            count(*) filter (where r.created_at >= current_date - 6)::int as week,
            count(*) filter (where r.created_at >= date_trunc('month', current_date))::int as month,
            count(*) filter (where r.status = 'جديد')::int as new_count,
            count(*) filter (where r.status = 'مكتمل')::int as completed,
            count(*) filter (where r.status = 'مرفوض')::int as rejected,
            count(*) filter (where r.status not in ${DONE})::int as open,
            count(*) filter (where ${overdue})::int as overdue,
            count(*) filter (where r.status not in ${DONE} and r.priority in ('عاجل', 'طارئ'))::int as urgent,
            count(*) filter (where ${needsManager})::int as needs_manager,
            count(*) filter (where r.request_type = 'تزكية')::int as tazkiyat,
            round(avg(case when r.status = 'مكتمل' and r.completion_date ~ '^\\d{4}-\\d{2}-\\d{2}$' and r.submission_date ~ '^\\d{4}-\\d{2}-\\d{2}$'
              then (r.completion_date::date - r.submission_date::date) end)::numeric, 1) as avg_days
          from ${fr} r`),
        db.execute(sql`select r.status as key, count(*)::int as value from ${fr} r group by 1 order by 2 desc`),
        db.execute(sql`select r.request_type as key, count(*)::int as value from ${fr} r group by 1 order by 2 desc`),
        db.execute(sql`select r.direction as key, count(*)::int as value from ${fr} r group by 1 order by 2 desc`),
        db.execute(sql`
          with days as (select generate_series(current_date - 29, current_date, '1 day')::date as d)
          select to_char(d, 'YYYY-MM-DD') as day,
            (select count(*)::int from ${fr} r where r.created_at::date = d) as created,
            (select count(*)::int from ${fr} r where r.status = 'مكتمل' and r.completion_date = to_char(d, 'YYYY-MM-DD')) as completed
          from days order by d`),
        db.execute(sql`
          select m.id, m.name,
            count(distinct rm.request_id)::int as requests,
            count(distinct rm.request_id) filter (where rm.dispatch_status = 'completed')::int as completed,
            count(distinct rm.request_id) filter (where rm.dispatch_status in ('waiting_reply', 'in_progress'))::int as waiting
          from request_ministries rm
          join ${fr} r on r.id = rm.request_id
          join ministries m on m.id = rm.ministry_id
          group by m.id, m.name order by requests desc limit 10`),
        db.execute(sql`
          select r.id, r.request_number, r.title, r.status, r.priority, r.assigned_to_name, r.created_at
          from ${fr} r where ${needsManager}
          order by (r.priority = 'طارئ') desc, r.created_at asc limit 12`),
        db.execute(sql`
          select count(*)::int as total,
            count(*) filter (where created_at >= current_date)::int as today,
            count(*) filter (where created_at >= current_date - 6)::int as week,
            count(*) filter (where created_at >= date_trunc('month', current_date))::int as month,
            count(*) filter (where review_status = 'بانتظار المراجعة')::int as pending_review
          from citizens`),
        db.execute(sql`
          select
            (select count(*)::int from ministries) as ministries,
            (select count(*)::int from ministries where is_active) as ministries_active,
            (select count(*)::int from archive_docs) as archive_total,
            (select count(*)::int from archive_docs where created_at >= date_trunc('month', current_date)) as archive_month,
            (select count(*)::int from printed_docs) as letters_total,
            (select count(*)::int from printed_docs where status = 'pending_print') as letters_pending,
            (select count(*)::int from notifications where category = 'direct_task' and not is_read) as tasks_pending,
            (select count(*)::int from request_ministries where dispatch_status = 'not_sent') as dispatch_pending`),
        db.execute(sql`
          select e.uid, e.full_name, e.job_title, e.role, e.secretariat_id, e.last_activity_at, e.active_seconds,
            d.active_seconds as today_active_seconds, d.idle_seconds as today_idle_seconds,
            ARRAY(SELECT id FROM sessions WHERE employee_uid=e.uid AND NOT is_revoked AND expires_at>now()) AS valid_activity_sessions,
            (select count(*)::int from ${fr} r where r.assigned_to_uid = e.uid and r.status not in ${DONE}) as open,
            (select count(*)::int from ${fr} r where r.assigned_to_uid = e.uid and r.status = 'مكتمل') as completed,
            (select count(*)::int from ${fr} r where r.assigned_to_uid = e.uid and ${overdue}) as overdue,
            (select count(*)::int from ${fr} r where r.created_by_uid = e.uid) as created
          from employees e left join app_activity_days d on d.employee_uid=e.uid and d.local_day=to_char(now() AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD') where e.status = 'active' order by e.full_name`),
        db.execute(sql`select id, actor_name, action, module, details, created_at from audit_logs order by created_at desc limit 30`),
        db.execute(sql`
          select pg_database_size(current_database())::bigint as db_bytes,
            (select max(created_at) from backup_records where status = 'verified') as last_backup,
            (select status from backup_records order by created_at desc limit 1) as last_backup_status,
            (select count(*)::int from backup_records) as backups,
            (select count(*)::int from chat_messages where created_at >= current_date) as chat_today`),
        db.execute(sql`
          select
            (select count(*)::int from notifications where recipient_uid = ${me.uid} and not is_read) as notifications,
            (select coalesce(sum(cnt), 0)::int from (
              select count(*) as cnt from chat_messages m
              join chat_members cm on cm.conversation_id = m.conversation_id and cm.employee_uid = ${me.uid}
              where m.seq > cm.last_read_seq and m.sender_uid <> ${me.uid} and m.deleted_at is null) x) as chat`),
      ]);

      const online = new Set(onlineUids());
      const k = rows<Record<string, number | string | null>>(kpi)[0];
      const total = Number(k.total) || 0;
      const sys = rows<Record<string, unknown>>(system)[0];
      let storage: ReturnType<typeof computeStorageStats> | null = null;
      try {
        storage = computeStorageStats();
      } catch {
        storage = null;
      }

      res.json({
        generatedAt: new Date().toISOString(),
        kpis: {
          ...k,
          avg_days: k.avg_days === null ? null : Number(k.avg_days),
          completion_rate: total ? Math.round((Number(k.completed) / total) * 100) : 0,
        },
        byStatus: rows(byStatus),
        byType: rows(byType),
        byDirection: rows(byDirection),
        trend: rows(trend),
        ministriesTop: rows(ministriesTop),
        needsManager: rows(needsManagerList),
        citizens: rows(citizensRow)[0],
        counts: rows(otherCounts)[0],
        employees: rows<Record<string, unknown>>(employeesRows).map((e) => {
          const { valid_activity_sessions, secretariat_id, ...publicRow } = e;
          // T04: the same server-side rule as the presence screen decides whose activity this viewer may see; everything else about the person stays as before.
          const scope = presenceScope(me);
          if (!scope || !canSeePresence(me, scope, { uid: String(e.uid), role: String(e.role), secretariatId: secretariat_id as string | null })) {
            return { ...publicRow, last_activity_at: null, active_seconds: 0, today_active_seconds: null, today_idle_seconds: null, online: false, app_activity_state: 'unknown' };
          }
          return { ...publicRow, online: online.has(String(e.uid)), app_activity_state: recentActivityState(String(e.uid), new Set(valid_activity_sessions as string[])) };
        }),
        activity: rows(activity),
        system: {
          database: 'ok',
          dbBytes: Number(sys.db_bytes),
          lastBackup: sys.last_backup,
          lastBackupStatus: sys.last_backup_status ?? null,
          backups: Number(sys.backups),
          chatToday: Number(sys.chat_today),
          storage,
          uptimeSeconds: Math.round(process.uptime()),
          hostUptimeSeconds: Math.round(os.uptime()),
          onlineSockets: online.size,
        },
        unread: rows(myUnread)[0],
      });
    })
  );
}
