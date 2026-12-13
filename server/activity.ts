import { performance } from 'node:perf_hooks';
import { pool } from '../src/db/index.ts';
import { aggregate, transition, IDLE_MS, MAX_GAP_MS, type Checkpoint, type Pulse, type Span } from './activityMath.ts';

type Entry = Checkpoint & { uid: string; sessionId: string };
const tabs = new Map<string, Entry>();
const pending = new Map<string, Promise<unknown>>();
const EXPIRE_MS = 60_000;
const MAX_TABS = 32;
const zone = 'Africa/Cairo';

export function recentActivityState(uid: string, validSessions: Set<string>): 'active' | 'idle' | 'unknown' {
  const mono=performance.now(), wall=Date.now();
  let idle=false;
  for (const p of tabs.values()) {
    if (p.uid!==uid || !validSessions.has(p.sessionId) || !p.visible || mono-p.mono>MAX_GAP_MS || wall<p.wall || Math.abs((wall-p.wall)-(mono-p.mono))>1000) continue;
    if (p.lastInput!==null && wall-p.lastInput < IDLE_MS) return 'active';
    if (wall-(p.lastInput ?? p.visibleSince)>=IDLE_MS) idle=true;
  }
  return idle?'idle':'unknown';
}
// Number of tabs/devices of one employee that reported a fresh visible sample (same freshness rules as recentActivityState). Never adds time: hours always come from the union in app_activity_days.
export function liveTabCount(uid: string, validSessions: Set<string>): number {
  const mono=performance.now(), wall=Date.now();
  let n=0;
  for (const p of tabs.values()) {
    if (p.uid!==uid || !validSessions.has(p.sessionId) || !p.visible || mono-p.mono>MAX_GAP_MS || wall<p.wall || Math.abs((wall-p.wall)-(mono-p.mono))>1000) continue;
    n++;
  }
  return n;
}
export async function activitySummary(uid: string) {
  const { rows } = await pool.query(`SELECT to_char(now() AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD') AS day,
    COALESCE(d.active_seconds,0) AS active_seconds, COALESCE(d.idle_seconds,0) AS idle_seconds,
    d.employee_uid IS NOT NULL AS observed, ARRAY(SELECT id FROM sessions WHERE employee_uid=$1 AND NOT is_revoked AND expires_at>now()) AS valid_sessions
    FROM (SELECT 1) x LEFT JOIN app_activity_days d ON d.employee_uid=$1 AND d.local_day=to_char(now() AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD')`, [uid]);
  const r = rows[0];
  return { day: r.day, timezone: zone, activeSeconds: r.active_seconds, idleSeconds: r.idle_seconds, observed: r.observed, state: recentActivityState(uid, new Set(r.valid_sessions)) };
}

// All entries are ephemeral; restart cannot bridge a gap. One queue per employee, one DB row lock per day.
export async function recordActivity(uid: string, sessionId: string, tab: string, pulse: Pulse) {
  const wall = Date.now(), mono = performance.now();
  const prior = pending.get(uid) ?? Promise.resolve();
  const task = prior.catch(() => undefined).then(async () => {
    for (const [key, p] of tabs) if (mono - p.mono > EXPIRE_MS) tabs.delete(key);
    const key = sessionId + ':' + tab;
    const previous = tabs.get(key);
    if (!previous && [...tabs.values()].filter(x => x.uid === uid).length >= MAX_TABS) return activitySummary(uid);
    const change = transition(previous, pulse, wall, mono);
    if (!change) return activitySummary(uid);
    if (change.spans.length) {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        // Check again under a session-row lock: a logout/revocation racing the pulse must not credit a revoked session.
        const session = await c.query(`SELECT 1 FROM sessions s JOIN employees e ON e.id=s.employee_id WHERE s.id=$1 AND e.uid=$2 AND e.status='active' AND NOT s.is_revoked AND s.expires_at>now() FOR SHARE OF s,e`, [sessionId, uid]);
        if (!session.rowCount) { await c.query('ROLLBACK'); tabs.delete(key); return activitySummary(uid); }
        const grouped = new Map<string, { active: Span[]; idle: Span[] }>();
        // SQL's timezone conversion uses the server's IANA TZ database and handles DST/midnight.
        for (const {state, span:[a,b]} of change.spans) {
          const pieces = await c.query(`SELECT to_char(to_timestamp(s) AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD') AS day, min(s)::text AS a, (max(s)+1)::text AS b FROM generate_series($1::bigint,$2::bigint-1) s GROUP BY 1 ORDER BY 1`, [a,b]);
          for (const p of pieces.rows) { const v = grouped.get(p.day) ?? {active:[],idle:[]}; v[state].push([Number(p.a),Number(p.b)]); grouped.set(p.day,v); }
        }
        for (const [day, v] of [...grouped].sort(([x],[y])=>x.localeCompare(y))) {
          await c.query('INSERT INTO app_activity_days(employee_uid,local_day) VALUES($1,$2) ON CONFLICT DO NOTHING',[uid,day]);
          const {rows:[r]} = await c.query('SELECT active_ranges,idle_ranges FROM app_activity_days WHERE employee_uid=$1 AND local_day=$2 FOR UPDATE',[uid,day]);
          const result = aggregate([...r.active_ranges,...v.active], [...r.idle_ranges,...v.idle]);
          await c.query('UPDATE app_activity_days SET active_ranges=$3::jsonb,idle_ranges=$4::jsonb,active_seconds=$5,idle_seconds=$6 WHERE employee_uid=$1 AND local_day=$2', [uid,day,JSON.stringify(result.active),JSON.stringify(result.idle),result.activeSeconds,result.idleSeconds]);
        }
        await c.query('COMMIT');
      } catch (e) { await c.query('ROLLBACK'); tabs.delete(key); throw e; } finally { c.release(); }
    }
    tabs.set(key,{ ...change.next, uid, sessionId });
    return activitySummary(uid);
  });
  pending.set(uid, task);
  try { return await task; } finally { if (pending.get(uid) === task) pending.delete(uid); }
}

export function forgetActivitySession(sessionId: string) {
  for (const key of tabs.keys()) if (key.startsWith(sessionId + ':')) tabs.delete(key);
}
