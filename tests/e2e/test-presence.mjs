// T04 live presence through the real API on a throwaway database, synthetic data only: who may see whom (server-side), the statuses derived from the T02 figures,
// multi-tab without double time, the access audit, the executive dashboard cut to the same scope, the independent owner account, and the migration back-fill.
//   node test-presence.mjs <base> <pg-url> <state.json>      (state.json: administrator created by the runner)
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
const ok = (r) => r.status >= 200 && r.status < 300; const pw = () => crypto.randomBytes(8).toString('hex'); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log('--- setup');
const boss = (await api('POST', '/api/auth/login', { username: admin.user, password: admin.pass })).data.token;
const secA = (await api('POST', '/api/secretariats', { name: 'أمانة أ', code: 'PR-A' }, boss)).data.secretariat.id; const secB = (await api('POST', '/api/secretariats', { name: 'أمانة ب', code: 'PR-B' }, boss)).data.secretariat.id;
const mk = async (u, role, perms, secretariatId) => { const password = pw(); const r = await api('POST', '/api/employees', { username: u, password, fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role, ...(perms ? { permissions: perms } : {}), ...(secretariatId ? { secretariatId } : {}), status: 'active' }, boss); const e = r.data?.employee ?? r.data; if (!e?.uid) throw new Error(`cannot create ${u}: ${JSON.stringify(r.data)}`); const login = await api('POST', '/api/auth/login', { username: u, password }); return { uid: e.uid, id: e.id, password, username: u, token: login.data.token }; };
const owner = await mk('pr_owner', 'office_owner'); const sg = await mk('pr_sg', 'secretary_general'); const lead = await mk('pr_lead', 'secretariat_leader', undefined, secA); const lead0 = await mk('pr_lead0', 'secretariat_leader');
const a1 = await mk('pr_a1', 'employee', undefined, secA); const a2 = await mk('pr_a2', 'employee', undefined, secA); const b1 = await mk('pr_b1', 'employee', undefined, secB);
await pg.query('UPDATE employees SET secretariat_id=NULL WHERE uid=$1', [lead0.uid]); // accounts created without a secretariat inherit the creator's, so clear it explicitly
const mem = await mk('pr_member', 'member'); const nop = await mk('pr_none', 'employee', ['chat.use']); const mgr = await mk('pr_dashonly', 'employee', ['dashboard.manager', 'chat.use']);
const today = (t) => api('GET', '/api/presence/today', undefined, t); const by = (d, u) => d.employees.find((e) => e.uid === u.uid);
const uids = (d) => d.employees.map((e) => e.uid).sort();

console.log('--- authentication and permissions');
check('presence needs a signed-in employee', (await api('GET', '/api/presence/today')).status === 401 && (await api('GET', '/api/presence/access-log')).status === 401);
check('a member and an employee without presence permissions are refused (403)', (await today(mem.token)).status === 403 && (await today(nop.token)).status === 403);
check('an employee sees only their own row, whatever the query says', await (async () => { const r = await api('GET', `/api/presence/today?scope=all&uid=${b1.uid}&employeeUid=${b1.uid}`, undefined, a1.token); return ok(r) && r.data.scope === 'self' && r.data.employees.length === 1 && r.data.employees[0].uid === a1.uid && r.data.employees[0].isSelf; })());
check('the response carries no sessions, ranges, IP addresses or location fields', !/range|session|latitude|longitude|gps|ip_?address/i.test(JSON.stringify((await today(owner.token)).data)));

console.log('--- scopes');
const dLead = (await today(lead.token)).data; const dLead0 = (await today(lead0.token)).data; const dSg = (await today(sg.token)).data; const dOwner = (await today(owner.token)).data; const dBoss = (await today(boss)).data;
check('a secretariat leader sees their own secretariat (leader, A1, A2) and nobody from another one', JSON.stringify(uids(dLead)) === JSON.stringify([lead.uid, a1.uid, a2.uid].sort()) && dLead.scope === 'team', uids(dLead));
check('a leader whose account has no secretariat sees only themselves and is told why', dLead0.employees.length === 1 && dLead0.employees[0].uid === lead0.uid && dLead0.teamWithoutSecretariat === true, dLead0);
check('the secretary general sees all employees but not the owner nor the system administrator', [a1, a2, b1, lead, lead0].every((u) => by(dSg, u)) && !by(dSg, owner) && !by(dSg, { uid: dBoss.employees.find((e) => e.role === 'super_admin')?.uid }), uids(dSg));
check('the owner sees everyone, including the system administrator, and no member', [a1, a2, b1, lead, lead0, sg].every((u) => by(dOwner, u)) && dOwner.employees.some((e) => e.role === 'super_admin') && !by(dOwner, mem), uids(dOwner));
check('the system administrator sees everyone', [a1, a2, b1, lead, sg, owner].every((u) => by(dBoss, u)));
check('every viewer sees themselves marked as «isSelf»', [[owner, dOwner], [sg, dSg], [lead, dLead]].every(([u, d]) => by(d, u)?.isSelf === true));

console.log('--- statuses from the T02 figures');
check('nobody has been seen yet today: absent, no first/last time', by(dOwner, a1).status === 'absent' && by(dOwner, a1).firstSeenAt === null && dOwner.summary.absent >= 6);
const tabA = 'presence_tab_aaaaaaaa', tabB = 'presence_tab_bbbbbbbb'; const pulse = (tab, seq, interacted = true, continuous = true) => ({ tab, seq, interacted, continuous, visible: true });
const t0 = Date.now();
await api('POST', '/api/auth/heartbeat', pulse(tabA, 1, true, false), a1.token); await api('POST', '/api/auth/heartbeat', pulse(tabB, 1, true, false), a1.token);
await sleep(2300);
await api('POST', '/api/auth/heartbeat', pulse(tabA, 2), a1.token); await api('POST', '/api/auth/heartbeat', pulse(tabB, 2), a1.token);
const w = by((await today(owner.token)).data, a1); const elapsed = (Date.now() - t0) / 1000;
check('an employee with a fresh interaction is «working», first and last time are set, and two open tabs are reported', w.status === 'working' && w.firstSeenAt && w.lastSeenAt && w.liveTabs === 2, w);
check('two tabs never add up to more time than really passed (no double counting)', w.activeSeconds >= 1 && w.activeSeconds <= Math.ceil(elapsed) + 1, [w.activeSeconds, elapsed]);
await sleep(2300); await api('POST', '/api/auth/heartbeat', pulse(tabA, 3), a1.token);
const w2 = by((await today(owner.token)).data, a1); check('the same figure is shown to the secretariat leader and to the employee about themselves', by((await today(lead.token)).data, a1).activeSeconds === w2.activeSeconds && by((await today(a1.token)).data, a1).activeSeconds === w2.activeSeconds);
const cairoDay = (await sql(`SELECT to_char(now() AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD') d`))[0].d; const nowSec = Math.floor(Date.now() / 1000);
const put = (u, active, idle) => pg.query(`INSERT INTO app_activity_days(employee_uid,local_day,active_ranges,idle_ranges,active_seconds,idle_seconds) VALUES($1,$2,$3::jsonb,$4::jsonb,$5,$6) ON CONFLICT (employee_uid,local_day) DO UPDATE SET active_ranges=EXCLUDED.active_ranges, idle_ranges=EXCLUDED.idle_ranges, active_seconds=EXCLUDED.active_seconds, idle_seconds=EXCLUDED.idle_seconds`, [u.uid, cairoDay, JSON.stringify(active), JSON.stringify(idle), active.reduce((s, [x, y]) => s + y - x, 0), idle.reduce((s, [x, y]) => s + y - x, 0)]);
await put(a2, [[nowSec - 7200, nowSec - 5400]], [[nowSec - 5400, nowSec - 3600]]);
const left = by((await today(owner.token)).data, a2);
check('seen earlier today and not now: «left», with the real first and last time', left.status === 'left' && Math.abs(Date.parse(left.firstSeenAt) / 1000 - (nowSec - 7200)) <= 1 && Math.abs(Date.parse(left.lastSeenAt) / 1000 - (nowSec - 3600)) <= 1 && left.activeSeconds === 1800 && left.idleSeconds === 1800, left);
await put(a2, [[nowSec - 7200, nowSec - 30]], []);
check('a last observed second only 30 s ago (restart, a missed sample) is «unconfirmed», not «left»', by((await today(owner.token)).data, a2).status === 'unconfirmed');
await put(b1, [], []);
check('a row without any observed span stays «absent»', by((await today(owner.token)).data, b1).status === 'absent');
const dd = (await today(owner.token)).data; const count = (s) => dd.employees.filter((e) => e.status === s).length;
check('the summary equals the list', ['working', 'idle', 'unconfirmed', 'left', 'absent'].every((s) => dd.summary[s] === count(s)), dd.summary);
check('yesterday is not mixed into today (only today\'s Cairo day is read)', await (async () => { await pg.query(`INSERT INTO app_activity_days(employee_uid,local_day,active_ranges,idle_ranges,active_seconds,idle_seconds) VALUES($1,'2001-01-01','[[1,500]]','[]',499,0) ON CONFLICT DO NOTHING`, [lead.uid]); return by((await today(owner.token)).data, lead).status === 'absent'; })());

console.log('--- audit of who looked');
const logRows = async () => sql(`SELECT actor_uid, details, target_id FROM audit_logs WHERE module='presence' ORDER BY created_at, id`);
const beforeLog = (await logRows()).length;
await today(a1.token); await today(b1.token);
check('looking at yourself is not audited', (await logRows()).length === beforeLog);
await today(sg.token); await today(sg.token); await today(sg.token);
const rows = (await logRows()).filter((r) => r.actor_uid === sg.uid);
check('looking at others is audited once per 10 minutes, not on every refresh', rows.length === 1 && /\d/.test(rows[0].details) && rows[0].target_id === 'all', rows);
check('the owner and a leader are audited too, with their scope', (await logRows()).some((r) => r.actor_uid === owner.uid && r.target_id === 'all') && (await today(lead.token)).status === 200 && (await logRows()).some((r) => r.actor_uid === lead.uid && r.target_id === 'team'));
const alog = await api('GET', '/api/presence/access-log', undefined, owner.token);
check('the owner reads the access log: who, when and which scope', ok(alog) && alog.data.entries.some((e) => e.actorName.includes('pr_sg') && e.details.includes('النطاق')) && alog.data.entries.length <= 100, alog.data);
check('nobody without presence.audit reads it: secretary general, leader, employee, member (403)', (await api('GET', '/api/presence/access-log', undefined, sg.token)).status === 403 && (await api('GET', '/api/presence/access-log', undefined, lead.token)).status === 403 && (await api('GET', '/api/presence/access-log', undefined, a1.token)).status === 403 && (await api('GET', '/api/presence/access-log', undefined, mem.token)).status === 403);

console.log('--- the executive dashboard follows the same scope');
const ex = async (t) => (await api('GET', '/api/dashboard/executive', undefined, t));
const exOwner = await ex(owner.token), exSg = await ex(sg.token), exMgr = await ex(mgr.token), exBoss = await ex(boss);
const row = (r, u) => r.data.employees.find((e) => e.uid === u.uid);
check('the owner and the system administrator keep seeing the activity of everybody', ok(exOwner) && row(exOwner, a1).app_activity_state !== undefined && row(exOwner, a2).today_active_seconds !== null && row(exBoss, a2).today_active_seconds !== null, row(exOwner, a2));
check('the secretary general sees employees\' activity but the owner\'s and the administrator\'s are cut', row(exSg, a2).today_active_seconds !== null && row(exSg, owner) && row(exSg, owner).today_active_seconds === null && row(exSg, owner).online === false);
check('a manager-dashboard account without any presence permission sees nobody\'s activity, only their own', ok(exMgr) && exMgr.data.employees.filter((e) => e.uid !== mgr.uid).every((e) => e.today_active_seconds === null && e.today_idle_seconds === null && e.online === false && e.app_activity_state === 'unknown' && e.last_activity_at === null));
check('the executive payload never carries the secretariat or sessions of anyone', !/secretariat_id|valid_activity_sessions/.test(JSON.stringify(exOwner.data.employees)));

console.log('--- the independent owner account and privilege escalation');
check('the owner cannot manage accounts or settings (403)', (await api('POST', '/api/employees', { username: 'pr_x1', password: pw(), fullName: 'x', jobTitle: 'x', department: 'x', role: 'employee', status: 'active' }, owner.token)).status === 403 && (await api('PUT', '/api/settings', { officeName: 'x' }, owner.token)).status === 403);
check('the secretary general cannot create an owner or a system administrator', (await api('POST', '/api/employees', { username: 'pr_x2', password: pw(), fullName: 'x', jobTitle: 'x', department: 'x', role: 'office_owner', status: 'active' }, sg.token)).status === 403 && (await api('POST', '/api/employees', { username: 'pr_x3', password: pw(), fullName: 'x', jobTitle: 'x', department: 'x', role: 'super_admin', status: 'active' }, sg.token)).status === 403);
check('a leader cannot grant presence.all or presence.audit they do not hold', (await api('POST', '/api/employees', { username: 'pr_x4', password: pw(), fullName: 'x', jobTitle: 'x', department: 'x', role: 'employee', permissions: ['presence.all'], status: 'active' }, lead.token)).status === 403 && (await api('POST', '/api/employees', { username: 'pr_x5', password: pw(), fullName: 'x', jobTitle: 'x', department: 'x', role: 'employee', permissions: ['presence.audit'], status: 'active' }, lead.token)).status === 403);
check('only the system administrator can create the owner account (and it gets no admin rights)', await (async () => { const e = (await sql(`SELECT role, permissions FROM employees WHERE uid=$1`, [owner.uid]))[0]; return e.role === 'office_owner' && !e.permissions.includes('employees.manage') && e.permissions.includes('presence.audit') && e.permissions.includes('dashboard.manager'); })());
check('an employee cannot raise their own permissions to see others', !ok(await api('PUT', `/api/employees/${a1.id}`, { permissions: ['presence.all'], role: 'employee' }, a1.token)) && (await today(a1.token)).data.employees.length === 1);
check('a suspended viewer loses access at once', await (async () => { await api('POST', `/api/employees/${sg.id}/suspend`, {}, boss); const r = await today(sg.token); await api('POST', `/api/employees/${sg.id}/suspend`, { suspend: false }, boss); return r.status === 401 || r.status === 403; })());

console.log('--- migration back-fill for accounts that already existed');
const file = fs.readFileSync(new URL('../../drizzle/0021_presence.sql', import.meta.url), 'utf8').split('--> statement-breakpoint').map((s) => s.replace(/^--.*$/gm, '').trim()).filter(Boolean);
await pg.query(`UPDATE employees SET permissions='["dashboard.manager","chat.use"]'::jsonb WHERE uid=$1`, [mgr.uid]); await pg.query(`UPDATE employees SET permissions='["chat.use"]'::jsonb WHERE uid=$1`, [nop.uid]);
await pg.query(`UPDATE employees SET permissions='["chat.use"]'::jsonb WHERE uid IN ($1,$2)`, [lead.uid, mem.uid]);
for (let pass = 0; pass < 2; pass++) for (const stmt of file) await pg.query(stmt);
const perms = async (u) => (await sql(`SELECT permissions FROM employees WHERE uid=$1`, [u.uid]))[0].permissions;
check('a plain employee that held dashboard.manager does NOT become a viewer of everyone: only presence.self (owner decision 2026-12-13)', !(await perms(mgr)).includes('presence.all') && (await perms(mgr)).includes('presence.self'));
check('an existing plain employee gets only presence.self, a leader gets presence.team, a member gets nothing', JSON.stringify((await perms(nop)).filter((p) => p.startsWith('presence.'))) === '["presence.self"]' && (await perms(lead)).includes('presence.team') && !(await perms(lead)).includes('presence.all') && !(await perms(mem)).some((p) => p.startsWith('presence.')));
check('running the back-fill twice never duplicates a permission', (await perms(mgr)).filter((p) => p === 'presence.self').length === 1 && (await perms(nop)).filter((p) => p === 'presence.self').length === 1);

await pg.end();
const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
