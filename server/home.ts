// Home screen numbers (V4.3 phase D): ONE read-only request that answers «what matters to me now?» for whoever is signed in.
// Every block is cut by the SAME permissions the full screens use, and a block the account may not see is left OUT of the answer (not zero), so a screen can never show a figure the person was not allowed to have.
// Counting only: no names of citizens, no text of files, no presence figures (those stay behind /api/presence/today with its own scope rules).
import type { Express, Response } from 'express';
import { sql } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { hasPermission } from './rbac.ts';
import type { ChatContext } from './chat.ts';

const DONE = sql`('مكتمل', 'مرفوض')`;
/** Modules whose entries make sense as «latest activity» on the home screen (no sign-ins, security, system or presence entries). */
export const HOME_ACTIVITY_MODULES = ['requests', 'citizens', 'letters', 'archive', 'correspondence', 'ministries', 'eforms', 'directory'];

const rows = <T = Record<string, unknown>>(r: { rows: unknown[] }): T[] => r.rows as T[];
const n = (v: unknown) => Number(v) || 0;

export function registerHomeRoutes(app: Express, ctx: ChatContext) {
  const { requireAuth, asyncHandler } = ctx;

  app.get('/api/home/summary', requireAuth, asyncHandler(async (req, res: Response) => {
    const me = req.employee!;
    const has = (p: string) => hasPermission(me, p);
    const today = sql`(now() AT TIME ZONE 'Africa/Cairo')::date`;
    const overdue = sql`(r.deadline_date ~ '^\\d{4}-\\d{2}-\\d{2}$' and r.deadline_date::date < ${today})`;
    const out: Record<string, unknown> = { generatedAt: new Date().toISOString() };
    const waiting: Record<string, number> = {};

    if (has('requests.view')) {
      const [files, assigned, mine] = await Promise.all([
        db.execute(sql`select r.direction as dir, count(*)::int as open, count(*) filter (where ${overdue})::int as overdue
          from requests r where r.status not in ${DONE} and r.direction in ('وارد', 'صادر') group by 1`),
        db.execute(sql`select count(*)::int as c from requests r where r.status not in ${DONE} and r.assigned_to_uid = ${me.uid}`),
        db.execute(sql`select r.id, r.request_number, r.title, r.status, r.direction, r.priority, ${overdue} as overdue
          from requests r where r.status not in ${DONE} and r.assigned_to_uid = ${me.uid}
          order by ${overdue} desc, (r.priority = 'طارئ') desc, (r.priority = 'عاجل') desc, r.created_at asc limit 5`),
      ]);
      const by = (d: string) => rows<{ dir: string; open: number; overdue: number }>(files).find((x) => x.dir === d);
      out.files = { incoming: { open: n(by('وارد')?.open), overdue: n(by('وارد')?.overdue) }, outgoing: { open: n(by('صادر')?.open), overdue: n(by('صادر')?.overdue) } };
      waiting.assigned = n(rows<{ c: number }>(assigned)[0]?.c);
      out.mine = rows<Record<string, unknown>>(mine).map((r) => ({ id: r.id, number: r.request_number, title: r.title, status: r.status, direction: r.direction, urgent: r.priority !== 'عادي', overdue: r.overdue === true }));
    }
    if (has('requests.approve')) {
      const r = await db.execute(sql`select count(*)::int as c from requests r where r.status = 'قيد المراجعة' and r.assigned_to_uid <> ${me.uid}`);
      waiting.toApprove = n(rows<{ c: number }>(r)[0]?.c);
    }
    if (has('citizens.review')) {
      const r = await db.execute(sql`select count(*)::int as c from citizens where review_status = 'بانتظار المراجعة'`);
      waiting.citizensReview = n(rows<{ c: number }>(r)[0]?.c);
    }
    const manager = has('missions.manage'); const useMissions = has('missions.use');
    if (manager || useMissions) {
      const r = await db.execute(sql`select count(*) filter (where m.status = 'pending')::int as pending, count(*) filter (where m.status = 'approved')::int as approved,
          count(*) filter (where m.status = 'running')::int as running, count(*) filter (where m.status = 'submitted')::int as submitted
        from office_missions m where ${manager ? sql`true` : sql`m.employee_uid = ${me.uid}`}`);
      const m = rows<Record<string, number>>(r)[0] ?? {};
      out.missions = { scope: manager ? 'office' : 'mine', pending: n(m.pending), approved: n(m.approved), running: n(m.running), submitted: n(m.submitted) };
      if (manager) waiting.missionsDecision = n(m.pending) + n(m.submitted);
    }
    {
      const r = await db.execute(sql`select count(*)::int as c from notifications where recipient_uid = ${me.uid} and category = 'direct_task' and not is_read`);
      waiting.tasks = n(rows<{ c: number }>(r)[0]?.c);
    }
    waiting.total = Object.values(waiting).reduce((a, b) => a + b, 0);
    out.waiting = waiting;

    // latest activity: the whole office for the people who may see the executive dashboard, otherwise only the person's own steps
    const office = has('dashboard.manager');
    const act = await db.execute(sql`select a.id, a.actor_name, a.action, a.module, a.created_at from audit_logs a
      where a.module in (${sql.join(HOME_ACTIVITY_MODULES.map((m) => sql`${m}`), sql`, `)}) ${office ? sql`` : sql`and a.actor_uid = ${me.uid}`}
      order by a.created_at desc, a.id desc limit 6`);
    out.activity = { scope: office ? 'office' : 'mine', items: rows<Record<string, unknown>>(act).map((a) => ({ id: String(a.id), actor: a.actor_name, action: a.action, module: a.module, at: a.created_at })) };
    res.json(out);
  }));
}
