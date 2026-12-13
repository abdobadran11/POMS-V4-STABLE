// T04: live presence screen for managers and the owner: who is working now, idle, unconfirmed, gone, or not seen today, and when each came.
// Built ONLY on the T02 figures (what the signed-in application itself reported: no keystrokes, no other applications, no location). The server decides who may see whom.
import type { Express } from 'express';
import { pool } from '../src/db/index.ts';
import { hasPermission, ROLE_LABELS_AR } from './rbac.ts';
import type { ChatContext } from './chat.ts';
import { onlineUids } from './chat.ts';
import { appendAuditPg } from './pgStore.ts';
import { liveTabCount, recentActivityState } from './activity.ts';
import { canSeePresence, derivePresence, firstLast, presenceScope, summarize, type PresenceScope, type PresenceStatus } from './presenceMath.ts';
export { canSeePresence, presenceScope };

const SCOPE_LABEL: Record<PresenceScope, string> = { all: 'جميع الموظفين', team: 'موظفو الأمانة', self: 'الحساب نفسه' };
const AUDIT_ACTION = 'اطلاع على المتابعة الحية';
const AUDIT_EVERY_MINUTES = 10;

export function registerPresenceRoutes(app: Express, ctx: ChatContext) {
  const { requireAuth, requirePerm, asyncHandler, getClientIp, getUserAgent } = ctx;

  app.get('/api/presence/today', requireAuth, asyncHandler(async (req, res) => {
    const me = req.employee!;
    const scope = presenceScope(me);
    if (!scope) { res.status(403).json({ error: 'لا تملك صلاحية المتابعة الحية.' }); return; }
    const r = await pool.query(`SELECT e.uid, e.full_name, e.job_title, e.role, e.secretariat_id,
        to_char(now() AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD') AS day, extract(epoch FROM now())::bigint AS now_sec,
        d.active_seconds, d.idle_seconds, d.active_ranges, d.idle_ranges,
        ARRAY(SELECT id FROM sessions WHERE employee_uid=e.uid AND NOT is_revoked AND expires_at>now()) AS valid_sessions
      FROM employees e LEFT JOIN app_activity_days d ON d.employee_uid=e.uid AND d.local_day=to_char(now() AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD')
      WHERE (e.status='active' AND e.role<>'member') OR e.uid=$1 ORDER BY e.full_name`, [me.uid]);
    const connected = new Set(onlineUids());
    const visible = r.rows.filter((row) => canSeePresence(me, scope, { uid: row.uid, role: row.role, secretariatId: row.secretariat_id }));
    const nowSec = Number(r.rows[0]?.now_sec ?? Math.floor(Date.now() / 1000));
    const employees = visible.map((row) => {
      const valid = new Set<string>(row.valid_sessions);
      const { firstSeen, lastSeen } = firstLast(row.active_ranges ?? [], row.idle_ranges ?? []);
      const liveTabs = liveTabCount(row.uid, valid);
      const status: PresenceStatus = derivePresence({ liveState: recentActivityState(row.uid, valid), liveTabs, firstSeen, lastSeen, nowSec });
      return {
        uid: row.uid, fullName: row.full_name, jobTitle: row.job_title, role: row.role, roleLabel: ROLE_LABELS_AR[row.role as keyof typeof ROLE_LABELS_AR] ?? row.role,
        isSelf: row.uid === me.uid, status, liveTabs, connected: connected.has(row.uid),
        firstSeenAt: firstSeen === null ? null : new Date(firstSeen * 1000).toISOString(), lastSeenAt: lastSeen === null ? null : new Date(lastSeen * 1000).toISOString(),
        activeSeconds: row.active_seconds ?? 0, idleSeconds: row.idle_seconds ?? 0,
      };
    });
    // Looking at other people is itself recorded (once per viewer per 10 minutes, not on every refresh of the screen).
    const others = employees.filter((e) => !e.isSelf).length;
    if (scope !== 'self' && others > 0) {
      const recent = await pool.query(`SELECT 1 FROM audit_logs WHERE module='presence' AND actor_uid=$1 AND action=$2 AND created_at > now() - make_interval(mins => $3) LIMIT 1`, [me.uid, AUDIT_ACTION, AUDIT_EVERY_MINUTES]);
      if (!recent.rowCount) {
        await appendAuditPg({ actorUid: me.uid, actorUsername: me.username, actorName: me.fullName, action: AUDIT_ACTION, module: 'presence', targetType: 'presence', targetId: scope,
          details: `النطاق: ${SCOPE_LABEL[scope]}؛ عدد الموظفين المعروضين: ${others}`, ipAddress: getClientIp(req), userAgent: getUserAgent(req) });
      }
    }
    res.json({
      generatedAt: new Date().toISOString(), day: r.rows[0]?.day ?? null, timezone: 'Africa/Cairo', scope, scopeLabel: SCOPE_LABEL[scope],
      teamWithoutSecretariat: scope === 'team' && !(me.secretariatId ?? '').trim(), canAudit: hasPermission(me, 'presence.audit'),
      summary: summarize(employees.map((e) => e.status)), employees,
    });
  }));

  app.get('/api/presence/access-log', requireAuth, requirePerm('presence.audit'), asyncHandler(async (_req, res) => {
    const r = await pool.query(`SELECT actor_name, details, created_at FROM audit_logs WHERE module='presence' AND action=$1 ORDER BY created_at DESC, id DESC LIMIT 100`, [AUDIT_ACTION]);
    res.json({ entries: r.rows.map((x) => ({ actorName: x.actor_name, details: x.details, createdAt: x.created_at })) });
  }));
}
