// Experiments on synthetic data (recorded as OBSERVED lines and pinned as checks so the documentation stays true): what a past month's report says before and after an employee is
// disabled, before and after the employee moves between secretariats, and what the 0021 back-fill gives an account with custom permissions. No policy is decided here.
//   node test-report-history.mjs <base> <pg-url> <state.json>
import crypto from 'node:crypto'; import fs from 'node:fs'; import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const [BASE, PGURL, STATE] = process.argv.slice(2); const admin = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 500)}` : ''}`); };
const seen = (s) => console.log('OBSERVED ' + s);
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
async function api(method, p, body, token) { const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); const t = await r.text(); let d = null; try { d = JSON.parse(t); } catch { d = t; } return { status: r.status, data: d }; }
const pw = () => crypto.randomBytes(8).toString('hex'); const ok = (r) => r.status >= 200 && r.status < 300;
const boss = (await api('POST', '/api/auth/login', { username: admin.user, password: admin.pass })).data.token;
const secA = (await api('POST', '/api/secretariats', { name: 'أمانة تاريخ أ', code: 'HX-A' }, boss)).data.secretariat.id; const secB = (await api('POST', '/api/secretariats', { name: 'أمانة تاريخ ب', code: 'HX-B' }, boss)).data.secretariat.id;
const mk = async (u, role, perms, secretariatId) => { const password = pw(); const r = await api('POST', '/api/employees', { username: u, password, fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role, ...(perms ? { permissions: perms } : {}), ...(secretariatId ? { secretariatId } : {}), status: 'active' }, boss); const e = r.data?.employee ?? r.data; const t = (await api('POST', '/api/auth/login', { username: u, password })).data.token; return { uid: e.uid, id: e.id, token: t }; };
const owner = await mk('hx_owner', 'office_owner'); const leadA = await mk('hx_leadA', 'secretariat_leader', undefined, secA); const leadB = await mk('hx_leadB', 'secretariat_leader', undefined, secB);
const x = await mk('hx_x', 'employee', undefined, secA); const y = await mk('hx_y', 'employee', undefined, secA);
const put = (u, day, a, i) => pg.query(`INSERT INTO app_activity_days(employee_uid,local_day,active_ranges,idle_ranges,active_seconds,idle_seconds) VALUES($1,$2,$3::jsonb,$4::jsonb,$5,$6) ON CONFLICT (employee_uid,local_day) DO UPDATE SET active_seconds=EXCLUDED.active_seconds, idle_seconds=EXCLUDED.idle_seconds`, [u.uid, day, JSON.stringify([[0, a]]), JSON.stringify([[a, a + i]]), a, i]);
await put(x, '2026-02-02', 10000, 1000); await put(x, '2026-02-03', 20000, 2000); await put(y, '2026-02-02', 5000, 500);
const feb = (t) => api('GET', '/api/reports/activity?period=monthly&date=2026-02-15', undefined, t); const row = (r, u) => r.data.employees?.find((e) => e.uid === u.uid);

console.log('--- 1. a past month before and after the employee is disabled');
const b1 = await feb(owner.token), l1 = await feb(leadA.token);
seen(`before: owner sees X=${row(b1, x)?.activeSeconds}s, Y=${row(b1, y)?.activeSeconds}s, total=${b1.data.totals.activeSeconds}s over ${b1.data.totals.employees} employees; leader A sees ${l1.data.employees.length} rows`);
await api('POST', `/api/employees/${x.id}/suspend`, {}, boss);
const b2 = await feb(owner.token), l2 = await feb(leadA.token);
seen(`after suspending X: owner still sees X=${row(b2, x)?.activeSeconds ?? 'ABSENT'} (disabled=${row(b2, x)?.disabled}), total=${b2.data.totals.activeSeconds}s over ${b2.data.totals.employees} employees; leader A sees ${l2.data.employees.length} rows; X's rows still in the table: ${(await sql(`SELECT count(*)::int n FROM app_activity_days WHERE employee_uid=$1`, [x.uid]))[0].n}`);
check('a disabled employee stays in the months they were measured, labelled disabled, with the same seconds: the totals of a month already handed over do not change; the stored rows are untouched', row(b2, x)?.activeSeconds === 30000 && row(b2, x).disabled === true && row(b1, x).disabled === false && b2.data.totals.activeSeconds === b1.data.totals.activeSeconds && b2.data.totals.employees === b1.data.totals.employees && l2.data.employees.length === l1.data.employees.length, [b1.data.totals, b2.data.totals]);
const nov = await api('GET', '/api/reports/activity?period=monthly&date=2025-11-15', undefined, owner.token);
check('in a month where the disabled employee was NOT measured they do not appear (no clutter from old accounts)', nov.data.employees.every((e) => e.uid !== x.uid));
await api('POST', `/api/employees/${x.id}/suspend`, { suspend: false }, boss);
check('re-activating brings the same figures back (nothing was lost)', row(await feb(owner.token), x)?.activeSeconds === 30000);

console.log('--- 2. moving an employee between two secretariats');
const t1 = await feb(leadA.token), tb1 = await feb(leadB.token);
const mv = await api('PUT', `/api/employees/${x.id}`, { secretariatId: secB }, boss);
const t2 = await feb(leadA.token), tb2 = await feb(leadB.token), o2 = await feb(owner.token);
seen(`move ok=${ok(mv)}; leader A saw X=${row(t1, x)?.activeSeconds} before and ${row(t2, x)?.activeSeconds ?? 'ABSENT'} after; leader B saw ${row(tb1, x)?.activeSeconds ?? 'ABSENT'} before and ${row(tb2, x)?.activeSeconds ?? 'ABSENT'} after (all of February, including the days worked under A); owner total unchanged: ${o2.data.totals.activeSeconds === b1.data.totals.activeSeconds}`);
check('after the move the old secretariat loses the whole month and the new one gets all of it: visibility follows the CURRENT secretariat, not the one at the time', ok(mv) && row(t1, x)?.activeSeconds === 30000 && row(t2, x) === undefined && row(tb1, x) === undefined && row(tb2, x)?.activeSeconds === 30000 && o2.data.totals.activeSeconds === b1.data.totals.activeSeconds);
check('the stored rows carry no secretariat, so there is nothing to split the month by (the table holds employee + day only)', (await sql(`SELECT column_name FROM information_schema.columns WHERE table_name='app_activity_days'`)).every((c) => !/secretariat/.test(c.column_name)));

console.log('--- 3. what 0021 gives an account with custom permissions');
const sql21 = fs.readFileSync(new URL('../../drizzle/0021_presence.sql', import.meta.url), 'utf8').split('--> statement-breakpoint').map((s) => s.replace(/^--.*$/gm, '').trim()).filter(Boolean);
const cases = { 'plain employee + dashboard.manager': ['dashboard.manager', 'requests.view', 'chat.use'], 'plain employee, no manager rights': ['requests.view', 'reports.view', 'chat.use'], 'secretariat leader + dashboard.manager': ['dashboard.manager', 'chat.use'], 'secretary general + dashboard.manager': ['dashboard.manager', 'chat.use'] };
const acc = {}; let i = 0; for (const [label, perms] of Object.entries(cases)) { const role = label.startsWith('secretariat') ? 'secretariat_leader' : label.startsWith('secretary') ? 'secretary_general' : 'employee'; acc[label] = await mk(`hx_c${i++}`, role, perms, secA); }
for (const a of Object.values(acc)) await pg.query(`UPDATE employees SET permissions = permissions - 'presence.self' - 'presence.team' - 'presence.all' WHERE uid=$1`, [a.uid]);
const before = {}; for (const [l, a] of Object.entries(acc)) before[l] = (await api('GET', '/api/presence/today', undefined, a.token)).status;
for (const st of sql21) await pg.query(st);
const after = {}; for (const [l, a] of Object.entries(acc)) { const r = await api('GET', '/api/presence/today', undefined, a.token); after[l] = { status: r.status, scope: r.data.scope, sees: r.data.employees?.length, perms: (await sql(`SELECT permissions FROM employees WHERE uid=$1`, [a.uid]))[0].permissions.filter((p) => p.startsWith('presence.')) }; }
seen(`before the back-fill every one of them gets HTTP ${JSON.stringify(before)}`); for (const [l, v] of Object.entries(after)) seen(`after: ${l} -> scope ${v.scope}, sees ${v.sees} accounts, grants ${JSON.stringify(v.perms)}`);
const all = (await api('GET', '/api/presence/today', undefined, owner.token)).data.employees.length;
check('0021 no longer widens custom accounts: a plain employee holding dashboard.manager stays on presence.self; a secretariat leader gets presence.team (own secretariat); the secretary general keeps presence.all', after['plain employee + dashboard.manager'].scope === 'self' && after['plain employee + dashboard.manager'].sees === 1 && after['secretariat leader + dashboard.manager'].scope === 'team' && after['secretary general + dashboard.manager'].scope === 'all', after);
check('a custom account without manager rights gets only presence.self (sees only itself)', after['plain employee, no manager rights'].scope === 'self' && after['plain employee, no manager rights'].sees === 1);
check('only the administrative roles see wide scope: the secretary general sees more accounts than the secretariat leader, who sees more than the plain employee', after['secretary general + dashboard.manager'].sees > after['secretariat leader + dashboard.manager'].sees && after['secretariat leader + dashboard.manager'].sees > after['plain employee + dashboard.manager'].sees, after);

await pg.end(); const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
