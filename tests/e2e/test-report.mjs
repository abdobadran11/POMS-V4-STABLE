// T05 activity reports through the real API on a throwaway database, synthetic data only: the numbers equal the T02 table, the T04 presence screen and the T03 missions;
// half-open Cairo-day periods (incl. 23- and 25-hour days), scopes from the server, empty periods stated as such, one audit entry per look.
//   node test-report.mjs <base> <pg-url> <state.json>
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const [BASE, PGURL, STATE] = process.argv.slice(2); const admin = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 500)}` : ''}`); };
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
async function api(method, p, body, token) {
  const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const txt = await r.text(); let data = null; try { data = JSON.parse(txt); } catch { data = txt; } return { status: r.status, data };
}
const ok = (r) => r.status >= 200 && r.status < 300; const pw = () => crypto.randomBytes(8).toString('hex');

console.log('--- setup');
const boss = (await api('POST', '/api/auth/login', { username: admin.user, password: admin.pass })).data.token;
const secA = (await api('POST', '/api/secretariats', { name: 'أمانة تقرير أ', code: 'RP-A' }, boss)).data.secretariat.id; const secB = (await api('POST', '/api/secretariats', { name: 'أمانة تقرير ب', code: 'RP-B' }, boss)).data.secretariat.id;
const mk = async (u, role, perms, secretariatId) => { const password = pw(); const r = await api('POST', '/api/employees', { username: u, password, fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role, ...(perms ? { permissions: perms } : {}), ...(secretariatId ? { secretariatId } : {}), status: 'active' }, boss); const e = r.data?.employee ?? r.data; if (!e?.uid) throw new Error(`cannot create ${u}: ${JSON.stringify(r.data)}`); const login = await api('POST', '/api/auth/login', { username: u, password }); return { uid: e.uid, id: e.id, token: login.data.token }; };
const owner = await mk('rp_owner', 'office_owner'); const sg = await mk('rp_sg', 'secretary_general'); const lead = await mk('rp_lead', 'secretariat_leader', undefined, secA);
const a1 = await mk('rp_a1', 'employee', undefined, secA); const a2 = await mk('rp_a2', 'employee', undefined, secA); const b1 = await mk('rp_b1', 'employee', undefined, secB); const mem = await mk('rp_member', 'member'); const nop = await mk('rp_none', 'employee', ['chat.use']);
const bossUid = (await sql(`SELECT uid FROM employees WHERE role='super_admin' LIMIT 1`))[0].uid;
const put = (u, day, active, idle, ranges = null) => pg.query(`INSERT INTO app_activity_days(employee_uid,local_day,active_ranges,idle_ranges,active_seconds,idle_seconds) VALUES($1,$2,$3::jsonb,$4::jsonb,$5,$6) ON CONFLICT (employee_uid,local_day) DO UPDATE SET active_ranges=EXCLUDED.active_ranges, idle_ranges=EXCLUDED.idle_ranges, active_seconds=EXCLUDED.active_seconds, idle_seconds=EXCLUDED.idle_seconds`, [u.uid ?? u, day, JSON.stringify(ranges ?? [[0, active]]), JSON.stringify(ranges ? [] : idle ? [[active, active + idle]] : []), active, idle]);
const rep = (t, period, date, extra = '') => api('GET', `/api/reports/activity?period=${period}${date ? `&date=${date}` : ''}${extra}`, undefined, t);
const row = (r, u) => r.data.employees.find((e) => e.uid === u.uid);

// March 2026 (no clock change): a1 five days, a2 boundary days, b1 one day; neighbours outside the month must not count
await put(a1, '2026-03-01', 3600, 600); await put(a1, '2026-03-02', 7200, 0); await put(a1, '2026-03-10', 1800, 1800); await put(a1, '2026-03-20', 0, 900); await put(a1, '2026-03-31', 600, 60);
await put(a2, '2026-02-28', 9999, 9999); await put(a2, '2026-03-01', 100, 0); await put(a2, '2026-03-31', 200, 0); await put(a2, '2026-04-01', 8888, 8888);
await put(b1, '2026-03-15', 5000, 500); await put(lead, '2026-03-15', 4000, 0); await put(sg, '2026-03-15', 1000, 0); await put(owner, '2026-03-15', 2000, 0);
await put({ uid: bossUid }, '2026-03-15', 3000, 0);

console.log('--- authentication, permissions and parameters');
check('the report needs a signed-in employee; a member and an employee without presence permissions get 403', (await api('GET', '/api/reports/activity?period=daily')).status === 401 && (await rep(mem.token, 'daily')).status === 403 && (await rep(nop.token, 'daily')).status === 403);
check('an unknown period or an impossible date is refused (400), never guessed', (await rep(owner.token, 'hourly', '2026-03-01')).status === 400 && (await rep(owner.token, 'monthly', '2026-02-30')).status === 400 && (await rep(owner.token, 'monthly', '26-3-1')).status === 400 && (await rep(owner.token, 'daily', '2026-13-01')).status === 400 && (await rep(owner.token, 'yearly', '1999-01-01')).status === 400);
check('the response carries no activity ranges, sessions, addresses, location or mission text', !/active_ranges|idle_ranges|session|latitude|longitude|ip_?address|destination|purpose/i.test(JSON.stringify((await rep(owner.token, 'monthly', '2026-03-15')).data)));

console.log('--- numbers equal the stored T02 figures (half-open months)');
const mar = await rep(owner.token, 'monthly', '2026-03-15');
check('the month is 2026-03-01 .. 2026-03-31 (31 days, 744 hours, no clock change)', ok(mar) && mar.data.range.start === '2026-03-01' && mar.data.range.endInclusive === '2026-03-31' && mar.data.range.endExclusive === '2026-04-01' && mar.data.range.days === 31 && mar.data.range.hours === 744 && mar.data.range.shortDays === 0 && mar.data.range.longDays === 0, [mar.status, mar.data]);
const sums = async (u) => (await sql(`SELECT COALESCE(sum(active_seconds),0)::int a, COALESCE(sum(idle_seconds),0)::int i, count(*) FILTER (WHERE active_seconds+idle_seconds>0)::int d FROM app_activity_days WHERE employee_uid=$1 AND local_day >= '2026-03-01' AND local_day < '2026-04-01'`, [u.uid]))[0];
const all = [a1, a2, b1, lead, sg, owner, { uid: bossUid }];
check('every employee row equals the SUM of the table for those days only (the days just outside the month are not counted)', await (async () => { for (const u of all) { const s = await sums(u), r = row(mar, u); if (!r || r.activeSeconds !== s.a || r.idleSeconds !== s.i || r.daysObserved !== s.d) return false; } return true; })(), [row(mar, a1), row(mar, a2)]);
check('A1 = 3600+7200+1800+0+600 active, 600+0+1800+900+60 idle, 5 observed days; A2 only its two in-month days (300 s)', row(mar, a1).activeSeconds === 13200 && row(mar, a1).idleSeconds === 3360 && row(mar, a1).daysObserved === 5 && row(mar, a2).activeSeconds === 300 && row(mar, a2).daysObserved === 2, [row(mar, a1), row(mar, a2)]);
check('the average is per OBSERVED day, not per calendar day', row(mar, a1).averageActiveSecondsPerObservedDay === Math.round(13200 / 5));
check('the totals are the sum of the rows, and the daily buckets add up to the same totals', mar.data.totals.activeSeconds === mar.data.employees.reduce((s, e) => s + e.activeSeconds, 0) && mar.data.totals.idleSeconds === mar.data.employees.reduce((s, e) => s + e.idleSeconds, 0) && mar.data.buckets.reduce((s, b) => s + b.activeSeconds, 0) === mar.data.totals.activeSeconds && mar.data.buckets.reduce((s, b) => s + b.idleSeconds, 0) === mar.data.totals.idleSeconds && mar.data.bucketKind === 'day', mar.data.totals);
check('each daily bucket is the sum of that day over the visible employees, with the number of employees measured', await (async () => { const rows = await sql(`SELECT local_day, sum(active_seconds)::int a, count(DISTINCT employee_uid)::int n FROM app_activity_days WHERE local_day >= '2026-03-01' AND local_day < '2026-04-01' AND employee_uid = ANY($1) AND active_seconds+idle_seconds>0 GROUP BY 1 ORDER BY 1`, [mar.data.employees.map((e) => e.uid)]); return rows.length === mar.data.buckets.length && rows.every((x, i) => mar.data.buckets[i].key === x.local_day && mar.data.buckets[i].activeSeconds === x.a && mar.data.buckets[i].observedEmployees === x.n); })());
check('a day with only idle seconds still counts as observed; a row of zeros does not', row(mar, a1).daysObserved === 5 && await (async () => { await put(a2, '2026-03-05', 0, 0); const r = row(await rep(owner.token, 'monthly', '2026-03-15'), a2); await pg.query(`DELETE FROM app_activity_days WHERE employee_uid=$1 AND local_day='2026-03-05'`, [a2.uid]); return r.daysObserved === 2; })());

console.log('--- the same figures as the live screen (T04) and the same day in the daily report');
const cairoToday = (await sql(`SELECT to_char(now() AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD') d`))[0].d; const nowSec = Math.floor(Date.now() / 1000);
await put(a1, cairoToday, 1200, 300, [[nowSec - 7200, nowSec - 6000]]); await put(a2, cairoToday, 900, 0, [[nowSec - 3600, nowSec - 2700]]);
const live = (await api('GET', '/api/presence/today', undefined, owner.token)).data; const daily = await rep(owner.token, 'daily', cairoToday);
check('the daily report of today equals the live screen for every employee (active, idle)', daily.data.employees.length === live.employees.length && live.employees.every((p) => { const r = row(daily, p); return r && r.activeSeconds === p.activeSeconds && r.idleSeconds === p.idleSeconds; }), [daily.data.employees.length, live.employees.length]);
check('the daily report gives the first and last observed time, the weekly one does not', row(daily, a2).firstSeenAt && Math.abs(Date.parse(row(daily, a2).firstSeenAt) / 1000 - (nowSec - 3600)) <= 1 && Math.abs(Date.parse(row(daily, a2).lastSeenAt) / 1000 - (nowSec - 2700)) <= 1 && row(await rep(owner.token, 'weekly', cairoToday), a2).firstSeenAt === null);
check('a daily report has no buckets (the day is the unit)', daily.data.bucketKind === 'none' && daily.data.buckets.length === 0);
await pg.query(`DELETE FROM app_activity_days WHERE local_day=$1`, [cairoToday]);

console.log('--- weeks (Saturday to Friday) and years (by month)');
for (const [d, e] of [['2026-12-12', 3600], ['2026-12-11', 1], ['2026-12-18', 40], ['2026-12-19', 2]]) await put(b1, d, e, 0);
const wk = await rep(owner.token, 'weekly', '2026-12-16');
check('the week of Wed 2026-12-16 is Sat 12-12 .. Fri 12-18: the day before and the day after are excluded', wk.data.range.start === '2026-12-12' && wk.data.range.endInclusive === '2026-12-18' && wk.data.range.days === 7 && row(wk, b1).activeSeconds === 3640 && row(wk, b1).daysObserved === 2, [wk.data.range, row(wk, b1)]);
await put(b1, '2026-01-15', 100, 0); await put(b1, '2026-06-30', 200, 0); await put(b1, '2026-07-01', 400, 0); await put(a1, '2026-06-02', 50, 0); await put(b1, '2025-12-31', 7777, 0); await put(b1, '2027-01-01', 8888, 0);
const yr = await rep(owner.token, 'yearly', '2026-08-08');
const byKey = (k) => yr.data.buckets.find((b) => b.key === k);
check('the year is monthly buckets: January, June (two employees), July; the neighbouring years are excluded', yr.data.bucketKind === 'month' && yr.data.range.days === 365 && byKey('2026-01')?.activeSeconds === 100 && byKey('2026-06')?.activeSeconds === 250 && byKey('2026-06')?.observedEmployees === 2 && byKey('2026-07')?.activeSeconds === 400 && !yr.data.buckets.some((b) => b.key.startsWith('2025') || b.key.startsWith('2027')), yr.data.buckets);

console.log('--- 23- and 25-hour days (Egypt daylight saving)');
const hrs = async (p, d) => (await rep(owner.token, p, d)).data.range;
check('the day clocks go forward (2026-04-24) has 23 hours, the day they go back (2026-10-29) 25, a normal day 24', (await hrs('daily', '2026-04-24')).hours === 23 && (await hrs('daily', '2026-10-29')).hours === 25 && (await hrs('daily', '2026-03-10')).hours === 24, [await hrs('daily', '2026-04-24'), await hrs('daily', '2026-10-29')]);
check('the week containing the short day has 167 hours and says so; the one with the long day 169', await (async () => { const a = await hrs('weekly', '2026-04-24'), b = await hrs('weekly', '2026-10-29'); return a.hours === 167 && a.shortDays === 1 && a.longDays === 0 && b.hours === 169 && b.longDays === 1 && b.shortDays === 0; })());
check('the year has 365 days and 8760 hours (one short and one long day cancel out), April has 719 hours and October 745', await (async () => { const y = await hrs('yearly', '2026-06-01'), a = await hrs('monthly', '2026-04-10'), o = await hrs('monthly', '2026-10-10'); return y.days === 365 && y.hours === 8760 && y.shortDays === 1 && y.longDays === 1 && a.hours === 719 && o.hours === 745; })());
await put(a1, '2026-04-24', 3000, 0); await put(a1, '2026-04-25', 100, 0);
check('seconds are attributed to the Cairo day they are stored under: the short day stays one day and the next day starts clean', row(await rep(owner.token, 'daily', '2026-04-24'), a1).activeSeconds === 3000 && row(await rep(owner.token, 'daily', '2026-04-25'), a1).activeSeconds === 100);

console.log('--- empty periods are stated, not shown as misleading zeros');
const empty = await rep(owner.token, 'yearly', '2019-05-05');
check('a year with no measurement: hasData false, nobody observed, averages absent', ok(empty) && empty.data.hasData === false && empty.data.totals.observedEmployees === 0 && empty.data.employees.every((e) => e.observed === false && e.averageActiveSecondsPerObservedDay === null && e.daysObserved === 0) && empty.data.buckets.length === 0, empty.data.totals);
check('an employee without any row in a period that has data for others is «not observed», not a measured zero', row(mar, nop)?.observed === false && row(mar, nop).daysObserved === 0 && row(mar, nop).averageActiveSecondsPerObservedDay === null && row(mar, a1).observed === true);

console.log('--- scopes follow the T04 rules');
const rA1 = await rep(a1.token, 'monthly', '2026-03-15'); const rLead = await rep(lead.token, 'monthly', '2026-03-15'); const rSg = await rep(sg.token, 'monthly', '2026-03-15'); const rBoss = await rep(boss, 'monthly', '2026-03-15');
const ids = (r) => r.data.employees.map((e) => e.uid).sort();
check('an employee sees only themselves whatever the query says (uid/scope parameters are ignored)', (await rep(a1.token, 'monthly', '2026-03-15', `&scope=all&uid=${b1.uid}&employeeUid=${b1.uid}`)).data.employees.length === 1 && rA1.data.scope === 'self' && rA1.data.employees[0].uid === a1.uid && rA1.data.employees[0].activeSeconds === 13200);
check('a secretariat leader sees the leader, A1 and A2 only; the secretary general everybody but the owner and the administrator; the owner and the administrator everybody', JSON.stringify(ids(rLead)) === JSON.stringify([lead.uid, a1.uid, a2.uid].sort()) && !row(rSg, owner) && !row(rSg, { uid: bossUid }) && [a1, a2, b1, lead].every((u) => row(rSg, u)) && [a1, a2, b1, lead, sg, owner, { uid: bossUid }].every((u) => row(mar, u) && row(rBoss, u)));
check('the figures for the same employee are identical whoever looks (owner, leader, secretary general, the employee)', [rLead, rSg, rA1, rBoss].every((r) => row(r, a1).activeSeconds === row(mar, a1).activeSeconds && row(r, a1).idleSeconds === row(mar, a1).idleSeconds));

console.log('--- T03 missions beside the activity (separate, never added)');
const ins = (u, status, ps, pe, as, ae) => pg.query(`INSERT INTO office_missions(id,employee_uid,created_by_uid,destination,purpose,planned_start,planned_end,actual_start,actual_end,status) VALUES($1,$2,$2,'وجهة سرية','غرض سري',$3,$4,$5,$6,$7)`, [crypto.randomUUID(), u.uid, ps, pe, as, ae, status]);
await ins(a1, 'completed', '2026-03-10T08:00Z', '2026-03-10T12:00Z', '2026-03-10T08:00Z', '2026-03-10T10:00Z'); await ins(a1, 'pending', '2026-03-12T08:00Z', '2026-03-12T09:00Z', null, null);
await ins(a1, 'completed', '2026-03-31T21:30Z', '2026-03-31T22:00Z', '2026-03-31T21:30Z', '2026-03-31T21:50Z'); // 23:30 Cairo on 31 March: March
await ins(a1, 'completed', '2026-03-31T22:30Z', '2026-03-31T23:00Z', '2026-03-31T22:30Z', '2026-03-31T22:50Z'); // 00:30 Cairo on 1 April: April although the UTC date is still 31 March
await ins(a1, 'cancelled', '2026-02-28T21:30Z', '2026-02-28T22:00Z', null, null); // 23:30 Cairo on 28 Feb: February
await ins(b1, 'completed', '2026-03-11T08:00Z', '2026-03-11T10:00Z', '2026-03-11T08:00Z', '2026-03-11T09:00Z');
const m1 = (await rep(owner.token, 'monthly', '2026-03-15')).data;
check('missions are counted by the CAIRO day they started: 31 March 23:30 Cairo is March, 1 April 00:30 Cairo is April, 28 Feb 23:30 Cairo is February', row({ data: m1 }, a1).missions.total === 3 && row({ data: m1 }, a1).missions.completed === 2 && row({ data: m1 }, a1).missions.pending === 1 && row({ data: m1 }, a1).missions.cancelled === 0, row({ data: m1 }, a1).missions);
check('completed mission time is the real duration (2 h + 20 min for A1, 1 h for B1) and totals add up', row({ data: m1 }, a1).missions.completedSeconds === 7200 + 1200 && row({ data: m1 }, b1).missions.completedSeconds === 3600 && m1.totals.missions.total === 4 && m1.totals.missions.completedSeconds === 7200 + 1200 + 3600, m1.totals.missions);
check('mission time is NOT added to the activity figures', row({ data: m1 }, a1).activeSeconds === 13200 && m1.totals.activeSeconds === mar.data.totals.activeSeconds);
const apr = (await rep(owner.token, 'monthly', '2026-04-10')).data; const feb = (await rep(owner.token, 'monthly', '2026-02-10')).data;
check('the neighbouring months own the boundary missions (April 1, February 1), and none is counted twice across the three months', row({ data: apr }, a1).missions.total === 1 && row({ data: feb }, a1).missions.total === 1 && row({ data: apr }, a1).missions.completedSeconds === 1200);
const fLead = await rep(lead.token, 'monthly', '2026-03-15'), fSg = await rep(sg.token, 'monthly', '2026-03-15'), fA1 = await rep(a1.token, 'monthly', '2026-03-15');
check('a leader sees missions only for their own row (missions.use), the secretary general (missions.manage) for everybody, an employee only their own', row(fLead, a1).missions === null && row(fLead, lead).missions !== null && row(fSg, a1).missions.total === 3 && fA1.data.employees[0].missions.total === 3 && fA1.data.totals.missions.total === 3, [row(fLead, a1).missions, row(fSg, a1).missions]);
check('the report never reveals what a mission was about', !/وجهة سرية|غرض سري/.test(JSON.stringify(m1)));

console.log('--- audit of who looked');
const logs = async (actor) => sql(`SELECT details, action FROM audit_logs WHERE module='presence' AND actor_uid=$1 AND action='اطلاع على تقرير المتابعة'`, [actor.uid]);
check('looking at your own report is not audited', (await logs(a1)).length === 0);
await rep(sg.token, 'weekly', '2026-12-16'); await rep(sg.token, 'monthly', '2026-03-15'); await rep(sg.token, 'yearly', '2026-03-15');
const sgLog = await logs(sg);
check('looking at others\' reports is audited once per 10 minutes with the scope and the period', sgLog.length === 1 && sgLog[0].details.includes('النطاق') && sgLog[0].details.includes('الفترة'), sgLog);
check('the owner reads that entry in the access log, with its action name', (await api('GET', '/api/presence/access-log', undefined, owner.token)).data.entries.some((e) => e.action === 'اطلاع على تقرير المتابعة' && e.actorName.includes('rp_sg')));

console.log('--- changes of rights');
check('a suspended viewer loses the report at once', await (async () => { await api('POST', `/api/employees/${sg.id}/suspend`, {}, boss); const r = await rep(sg.token, 'daily'); await api('POST', `/api/employees/${sg.id}/suspend`, { suspend: false }, boss); return r.status === 401 || r.status === 403; })());
check('an employee who raises their own permissions through the API is refused and still sees only themselves', !ok(await api('PUT', `/api/employees/${a1.id}`, { permissions: ['presence.all'], role: 'employee' }, a1.token)) && (await rep(a1.token, 'monthly', '2026-03-15')).data.employees.length === 1);

await pg.end();
const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
