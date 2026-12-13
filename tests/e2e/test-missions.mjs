// T03 missions through the real API on a throwaway database, synthetic data only: state transitions, audit, correction with permission, server-side RBAC,
// overlap rules, concurrency, privacy (no location data) and independence from the T02 application-activity figures.
//   node test-missions.mjs <base> <pg-url> <state.json>      (state.json: administrator written by test-functional.mjs)
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const [BASE, PGURL, STATE] = process.argv.slice(2); const admin = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 400)}` : ''}`); };
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
async function api(method, p, body, token) {
  const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const txt = await r.text(); let data = null; try { data = JSON.parse(txt); } catch { data = txt; } return { status: r.status, data };
}
const ok = (r) => r.status >= 200 && r.status < 300;
// Cairo wall clock with its real UTC offset, minute precision, the format the API demands.
function cairo(ms) {
  const d = new Date(ms); const f = (o) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', hourCycle: 'h23', ...o }).format(d);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  const off = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', timeZoneName: 'longOffset' }).formatToParts(d).find((x) => x.type === 'timeZoneName').value.replace('GMT', '') || '+00:00'; void f;
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}${off}`;
}
const MIN = 60000, HOUR = 3600000; const NOW = Date.now();
const pw = () => crypto.randomBytes(8).toString('hex');

console.log('--- setup');
const boss = (await api('POST', '/api/auth/login', { username: admin.user, password: admin.pass })).data.token;
const mk = async (u, perms, role = 'employee') => { const password = pw(); const r = await api('POST', '/api/employees', { username: u, password, fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role, permissions: perms, status: 'active' }, boss); const e = r.data?.employee ?? r.data; const t = (await api('POST', '/api/auth/login', { username: u, password })).data.token; return { uid: e.uid, id: e.id, token: t }; };
const worker = await mk('msn_worker', ['missions.use', 'chat.use']);
const worker2 = await mk('msn_worker2', ['missions.use', 'chat.use']);
const manager = await mk('msn_manager', ['missions.use', 'missions.manage', 'chat.use']);
const manager2 = await mk('msn_manager2', ['missions.manage', 'chat.use']);
const nobody = await mk('msn_nobody', ['chat.use']);
const W = worker.token, W2 = worker2.token, M = manager.token, M2 = manager2.token, N = nobody.token;
const body = (over = {}) => ({ destination: 'وزارة اختبارية', purpose: 'متابعة طلب اختباري', plannedStart: cairo(NOW - 5 * MIN), plannedEnd: cairo(NOW + 2 * HOUR), ...over });
const act = (id, t, version, action, extra = {}) => api('POST', `/api/missions/${id}/action`, { version, action, ...extra }, t);
const mission = async (id) => (await sql('SELECT * FROM office_missions WHERE id=$1', [id]))[0];
const activityBaseline = async () => ({ legacy: await sql('SELECT uid, active_seconds FROM employees ORDER BY uid'), days: await sql('SELECT employee_uid, local_day, active_seconds, idle_seconds FROM app_activity_days ORDER BY 1,2') });
const before = await activityBaseline();

console.log('--- authentication and server-side permissions');
check('the list needs a signed-in employee', (await api('GET', '/api/missions')).status === 401);
check('creating needs a signed-in employee', (await api('POST', '/api/missions', body())).status === 401);
check('an employee without missions permissions cannot list missions', (await api('GET', '/api/missions', undefined, N)).status === 403);
check('an employee without missions permissions cannot create a mission', (await api('POST', '/api/missions', body(), N)).status === 403);
check('an employee without missions permissions cannot act on a mission', (await api('POST', '/api/missions/x/action', { version: 1, action: 'approve' }, N)).status === 403);
check('an invalid page number is refused', (await api('GET', '/api/missions?page=0', undefined, W)).status === 400 && (await api('GET', '/api/missions?page=abc', undefined, W)).status === 400);

console.log('--- creating a request');
const bad = async (over) => (await api('POST', '/api/missions', body(over), W)).status;
check('a request with a wall clock without an offset, the wrong Cairo offset, or an end before the start is refused', await bad({ plannedStart: '2026-01-15T10:00' }) === 400 && await bad({ plannedStart: '2026-07-15T10:00+02:00', plannedEnd: '2026-07-15T12:00+02:00' }) === 400 && await bad({ plannedEnd: cairo(NOW - 30 * MIN) }) === 400);
check('a request longer than 72 hours is refused', await bad({ plannedEnd: cairo(NOW + 80 * HOUR) }) === 400);
check('an empty destination or purpose is refused', await bad({ destination: '  ' }) === 400 && await bad({ purpose: '' }) === 400);
check('location data in the request is refused (no latitude/longitude/gps fields exist)', await bad({ latitude: 30.04, longitude: 31.23 }) === 400 && await bad({ gps: 'x' }) === 400);
check('an employee cannot create a mission for somebody else', (await api('POST', '/api/missions', body({ employeeUid: worker2.uid }), W)).status === 403);
const created = await api('POST', '/api/missions', body(), W); const m1 = created.data.mission;
check('the employee creates a request: pending, version 1, owned by the employee', created.status === 201 && m1.status === 'pending' && m1.version === 1 && m1.employee_uid === worker.uid && m1.created_by_uid === worker.uid, created);
check('a manager can assign a mission to another active employee', (await api('POST', '/api/missions', body({ employeeUid: worker2.uid }), M)).status === 201);
check('an unknown employee cannot be assigned', (await api('POST', '/api/missions', body({ employeeUid: 'no-such-uid' }), M)).status === 404);

console.log('--- visibility');
const lw = (await api('GET', '/api/missions', undefined, W)).data; const lw2 = (await api('GET', '/api/missions', undefined, W2)).data; const lm = (await api('GET', '/api/missions', undefined, M)).data;
check('an employee sees only their own missions and no employee list', lw.missions.every((x) => x.employee_uid === worker.uid) && lw.canManage === false && lw.employees.length === 0, lw);
check('another employee does not see them (the manager-assigned one is theirs)', lw2.missions.every((x) => x.employee_uid === worker2.uid) && !lw2.missions.some((x) => x.id === m1.id));
check('a manager sees every employee and the list of active employees to assign', lm.missions.some((x) => x.id === m1.id) && lm.canManage === true && lm.employees.length >= 4, lm.canManage);
check('another employee cannot act on, or even discover, a mission that is not theirs (404)', (await act(m1.id, W2, 1, 'cancel', { reason: 'x' })).status === 404);

console.log('--- lifecycle and permissions of each step');
check('the owner cannot approve their own request', !ok(await act(m1.id, W, 1, 'approve')) && (await mission(m1.id)).status === 'pending');
check('a mission cannot be started before approval', (await act(m1.id, W, 1, 'start')).status === 409);
check('a manager without missions.use who is not the owner may still approve (manager2)', ok(await act(m1.id, M2, 1, 'approve')));
check('the same version cannot be used twice (stale version -> 409)', (await act(m1.id, M, 1, 'reject', { reason: 'x' })).status === 409);
check('it is now approved, version 2', (await mission(m1.id)).status === 'approved' && (await mission(m1.id)).version === 2);
check('a manager cannot start the mission for the employee', !ok(await act(m1.id, M, 2, 'start')));
const started = await act(m1.id, W, 2, 'start');
check('the owner starts it: running, the start is the SERVER time, not client supplied', ok(started) && started.data.mission.status === 'running' && Math.abs(Date.parse(started.data.mission.actual_start) - Date.now()) < 120000, started);
check('submitting without a result report is refused', (await act(m1.id, W, 3, 'submit')).status === 400);
const startedAt = Date.parse(started.data.mission.actual_start);
const submitted = await act(m1.id, W, 3, 'submit', { result: 'تمت المتابعة وسُلم الطلب', actualStart: '2026-01-01T00:00Z', actualEnd: '2026-01-01T09:00Z' });
check('the owner returns with a result: submitted; times sent by the client are ignored, the end is the server time', ok(submitted) && submitted.data.mission.status === 'submitted' && Date.parse(submitted.data.mission.actual_start) === startedAt && Math.abs(Date.parse(submitted.data.mission.actual_end) - Date.now()) < 120000 && submitted.data.mission.result.includes('تمت'), submitted);
check('the owner cannot close their own mission', !ok(await act(m1.id, W, 4, 'complete')));
const completed = await act(m1.id, M, 4, 'complete');
check('the manager closes it: completed', ok(completed) && completed.data.mission.status === 'completed', completed);
check('a completed mission accepts no ordinary action', !ok(await act(m1.id, M, 5, 'cancel', { reason: 'x' })) && !ok(await act(m1.id, W, 5, 'start')));

console.log('--- correction with permission');
const before1 = await mission(m1.id); const cs = cairo(NOW - 40 * MIN), ce = cairo(NOW - 10 * MIN);
check('an employee cannot correct times', !ok(await act(m1.id, W, 5, 'correct', { reason: 'x', actualStart: cs, actualEnd: ce })));
check('a correction needs a reason', (await act(m1.id, M, 5, 'correct', { actualStart: cs, actualEnd: ce })).status === 400);
check('a correction in the future, or inverted, is refused', (await act(m1.id, M, 5, 'correct', { reason: 'x', actualStart: cairo(NOW + HOUR), actualEnd: cairo(NOW + 2 * HOUR) })).status === 400 && (await act(m1.id, M, 5, 'correct', { reason: 'x', actualStart: ce, actualEnd: cs })).status === 400);
const corrected = await act(m1.id, M, 5, 'correct', { reason: 'تصحيح وقت العودة بعد مراجعة الأوراق', actualStart: cs, actualEnd: ce });
const after1 = await mission(m1.id);
check('a manager corrects the times with a reason: still completed, version +1', ok(corrected) && after1.status === 'completed' && after1.version === before1.version + 1 && +after1.actual_start !== +before1.actual_start, corrected);
const aud = await sql(`SELECT action, details, prev_values, new_values, actor_uid FROM audit_logs WHERE module='missions' AND target_id=$1 ORDER BY created_at, id`, [m1.id]);
check('every step is audited: create, approve, start, submit, complete, correct', aud.length === 6, aud.map((x) => x.action));
const corr = aud.find((x) => /correct/.test(x.action));
check('the correction audit keeps the old and the new times and the reason', corr && corr.details.includes('تصحيح') && corr.prev_values && corr.new_values && corr.prev_values.actualStart && corr.new_values.actualStart !== corr.prev_values.actualStart, corr);
check('the audit names the acting employee (the manager, not the owner)', corr && corr.actor_uid === manager.uid);

console.log('--- overlap and one running mission');
const s2 = (await api('POST', '/api/missions', body({ plannedStart: cairo(NOW + 3 * HOUR), plannedEnd: cairo(NOW + 5 * HOUR) }), W)).data.mission;
const s3 = (await api('POST', '/api/missions', body({ plannedStart: cairo(NOW + 4 * HOUR), plannedEnd: cairo(NOW + 6 * HOUR) }), W)).data.mission;
check('two overlapping planned missions of one employee: the first approves, the second is refused (409)', ok(await act(s2.id, M, 1, 'approve')) && (await act(s3.id, M, 1, 'approve')).status === 409);
const s4 = (await api('POST', '/api/missions', body({ plannedStart: cairo(NOW + 4 * HOUR), plannedEnd: cairo(NOW + 6 * HOUR), employeeUid: worker2.uid }), M)).data.mission;
check('the same hours for a different employee are fine', ok(await act(s4.id, M, 1, 'approve')));
check('a mission cannot start long before its planned time', (await act(s2.id, W, 2, 'start')).status === 409);
const r1 = (await api('POST', '/api/missions', body(), W)).data.mission; await act(r1.id, M, 1, 'approve');
const r2 = (await api('POST', '/api/missions', body({ plannedEnd: cairo(NOW + HOUR) }), W)).data.mission;
check('a second mission that overlaps an approved one in the same window is refused at approval', (await act(r2.id, M, 1, 'approve')).status === 409);
await act(r1.id, W, 2, 'start');
check('only one mission can be running per employee (database index)', (await sql(`SELECT count(*)::int AS n FROM office_missions WHERE employee_uid=$1 AND status='running'`, [worker.uid]))[0].n === 1);
let dup = ''; try { await pg.query(`INSERT INTO office_missions(id,employee_uid,created_by_uid,destination,purpose,planned_start,planned_end,actual_start,status) VALUES('dup-x',$1,$1,'d','p',now(),now()+interval '1 hour',now(),'running')`, [worker.uid]); } catch (e) { dup = e.code; }
check('the database itself refuses a second running mission', dup === '23505', dup);
let badRange = ''; try { await pg.query(`INSERT INTO office_missions(id,employee_uid,created_by_uid,destination,purpose,planned_start,planned_end) VALUES('bad-x',$1,$1,'d','p',now(),now()-interval '1 hour')`, [worker.uid]); } catch (e) { badRange = e.code; }
check('the database refuses a mission that ends before it starts', badRange === '23514', badRange);

console.log('--- cancel, reject, concurrency');
check('cancelling needs a reason', (await act(r1.id, M, 3, 'cancel')).status === 400);
check('a manager cancels a running mission with a reason', ok(await act(r1.id, M, 3, 'cancel', { reason: 'تغيير في الخطة' })) && (await mission(r1.id)).status === 'cancelled');
check('a cancelled mission is final', !ok(await act(r1.id, M, 4, 'approve')));
check('rejecting needs a reason, and the owner may cancel a pending request', (await act(r2.id, M, 1, 'reject')).status === 400 && ok(await act(r2.id, W, 1, 'cancel', { reason: 'لم تعد مطلوبة' })));
const c1 = (await api('POST', '/api/missions', body({ plannedStart: cairo(NOW + 7 * HOUR), plannedEnd: cairo(NOW + 8 * HOUR) }), W)).data.mission;
const race = await Promise.all([act(c1.id, M, 1, 'approve'), act(c1.id, M2, 1, 'approve'), act(c1.id, M, 1, 'reject', { reason: 'x' })]);
check('three concurrent decisions on one version: exactly one succeeds, the rest get 409', race.filter(ok).length === 1 && race.filter((x) => x.status === 409).length === 2, race.map((x) => x.status));
const c2 = (await api('POST', '/api/missions', body({ plannedStart: cairo(NOW - 5 * MIN), plannedEnd: cairo(NOW + 1 * HOUR) }), W2)).data.mission; await act(c2.id, M, 1, 'approve');
const race2 = await Promise.all([act(c2.id, W2, 2, 'start'), act(c2.id, W2, 2, 'start')]);
check('a double click on «start» starts it once', race2.filter(ok).length === 1 && (await mission(c2.id)).version === 3, race2.map((x) => x.status));

console.log('--- independence from T02 application activity and privacy');
const colNames = (await sql(`SELECT column_name FROM information_schema.columns WHERE table_name='office_missions'`)).map((x) => x.column_name);
check('the table has no location, coordinates, IP or device columns', !colNames.some((c) => /lat|lon|gps|geo|location|ip|device|agent|coord/i.test(c)), colNames);
const after = await activityBaseline();
check('mission actions never change the T02 activity rows or the legacy counter (no double counting, no automatic hours)', JSON.stringify(before) === JSON.stringify(after), { before, after });
check('mission time is not part of the activity summary (no mission field there)', !JSON.stringify((await api('GET', '/api/auth/activity', undefined, W)).data).includes('mission'));
check('the mission table is included in backups as a replace-policy table', (await sql(`SELECT obj_description('office_missions'::regclass) AS c`))[0].c === 'poms:backup=replace');
check('a suspended employee cannot be assigned new missions (404)', await (async () => { await api('POST', `/api/employees/${worker2.id}/suspend`, {}, boss); const r = await api('POST', '/api/missions', body({ employeeUid: worker2.uid }), M); await api('POST', `/api/employees/${worker2.id}/suspend`, { suspend: false }, boss); return r.status === 404; })());

console.log('--- a mission left running for more than 72 hours (the employee forgot to record the return)');
const stale = await mk('msn_stale', ['missions.use', 'chat.use']); const staleId = crypto.randomUUID();
await pg.query(`INSERT INTO office_missions(id,employee_uid,created_by_uid,destination,purpose,planned_start,planned_end,actual_start,status) VALUES($1,$2,$2,'د','غ',now()-interval '101 hours',now()-interval '98 hours',now()-interval '100 hours','running')`, [staleId, stale.uid]);
const actBefore = await activityBaseline();
check('the employee cannot record the return of a mission that is over 72 hours old (409), and cannot close it on their own through the manager action', (await act(staleId, stale.token, 1, 'submit', { result: 'x' })).status === 409 && !ok(await act(staleId, stale.token, 1, 'close_stale', { reason: 'x', actualEnd: cairo(NOW - 90 * HOUR) })));
check('a manager records the return only with a reason', (await act(staleId, M, 1, 'close_stale', { actualEnd: cairo(NOW - 95 * HOUR) })).status === 400);
check('a wrong return time is refused: before the start, more than 72 hours after it, or in the future', (await act(staleId, M, 1, 'close_stale', { reason: 'x', actualEnd: cairo(NOW - 110 * HOUR) })).status === 400 && (await act(staleId, M, 1, 'close_stale', { reason: 'x', actualEnd: cairo(NOW - 20 * HOUR) })).status === 400 && (await act(staleId, M, 1, 'close_stale', { reason: 'x', actualEnd: cairo(NOW + 2 * HOUR) })).status === 400);
const preFix = await mission(staleId); const fixed = await act(staleId, M, 1, 'close_stale', { reason: 'الموظف نسي تسجيل العودة؛ العودة الفعلية بحسب دفتر الجهة', actualEnd: cairo(NOW - 95 * HOUR) });
const fixedRow = await mission(staleId);
check('the manager records the true return: submitted, the real time (not now), the start untouched, a result note, version +1', ok(fixed) && fixedRow.status === 'submitted' && +fixedRow.actual_start === +preFix.actual_start && Math.abs(+fixedRow.actual_end - (NOW - 95 * HOUR)) < 120000 && fixedRow.version === preFix.version + 1 && fixedRow.result.length > 0, fixedRow);
const sa = (await sql(`SELECT action, details, prev_values, new_values, actor_uid FROM audit_logs WHERE module='missions' AND target_id=$1 ORDER BY created_at DESC LIMIT 1`, [staleId]))[0];
check('the audit entry names the manager, the reason, the old (running, no end) and the new state and times', sa.actor_uid === manager.uid && /close_stale/.test(sa.action) && sa.details.includes('نسي') && sa.prev_values.status === 'running' && sa.prev_values.actualEnd === null && sa.new_values.status === 'submitted' && sa.new_values.actualEnd, sa);
check('the normal review follows: the manager closes it, and the mission time is the corrected 5 hours', ok(await act(staleId, M, 2, 'complete')) && Math.round((+(await mission(staleId)).actual_end - +(await mission(staleId)).actual_start) / HOUR) === 5);
check('the T02 activity figures and the legacy counter are exactly as before', JSON.stringify(actBefore) === JSON.stringify(await activityBaseline()));
const own = await mk('msn_ownmgr', ['missions.use', 'missions.manage', 'chat.use']); const ownId = crypto.randomUUID();
await pg.query(`INSERT INTO office_missions(id,employee_uid,created_by_uid,destination,purpose,planned_start,planned_end,actual_start,status) VALUES($1,$2,$2,'د','غ',now()-interval '101 hours',now()-interval '98 hours',now()-interval '100 hours','running')`, [ownId, own.uid]);
check('no self-approval: a manager cannot record the return of their OWN stale mission; another manager can', !ok(await act(ownId, own.token, 1, 'close_stale', { reason: 'x', actualEnd: cairo(NOW - 95 * HOUR) })) && (await mission(ownId)).status === 'running' && ok(await act(ownId, M, 1, 'close_stale', { reason: 'تسجيل من مدير آخر', actualEnd: cairo(NOW - 95 * HOUR) })));
check('only a running mission can be closed this way', (await act(staleId, M, 3, 'close_stale', { reason: 'x', actualEnd: cairo(NOW - 95 * HOUR) })).status === 409);

console.log('--- deleting an account');
const temp = await mk('msn_temp', ['missions.use', 'chat.use']);
const tm = (await api('POST', '/api/missions', body({ plannedStart: cairo(NOW + 10 * HOUR), plannedEnd: cairo(NOW + 11 * HOUR) }), temp.token)).data.mission;
const del = await api('DELETE', `/api/employees/${temp.id}`, undefined, boss);
check('a super administrator can delete an account that has missions (no foreign-key error); its mission records go with it', ok(del) && (await sql('SELECT 1 FROM office_missions WHERE employee_uid=$1', [temp.uid])).length === 0, del);
check('the audit trail of that mission is kept after the account is deleted', (await sql(`SELECT 1 FROM audit_logs WHERE module='missions' AND target_id=$1`, [tm.id])).length >= 1);

await pg.end();
const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
