// Home screen API (V4.3 phase D): GET /api/home/summary on a throw-away database, synthetic data only. Numbers are compared with the database itself, and every block is checked against the
// permissions of each kind of account (owner, secretary general, secretariat leader, employee, limited, member, suspended): a block the account may not see is ABSENT, never zero.
//   node test-home.mjs <base> <pg-url> <state.json>      (state.json: administrator created by the runner)
import crypto from 'node:crypto'; import fs from 'node:fs'; import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const [BASE, PGURL, STATE, ACCOUNTS] = process.argv.slice(2); const admin = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 600)}` : ''}`); };
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
async function api(method, p, body, token) {
  const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const txt = await r.text(); let data = null; try { data = JSON.parse(txt); } catch { data = txt; } return { status: r.status, data };
}
const pw = () => crypto.randomBytes(8).toString('hex'); const stamp = crypto.randomBytes(2).toString('hex');
const boss = (await api('POST', '/api/auth/login', { username: admin.user, password: admin.pass })).data.token;
const secA = (await api('POST', '/api/secretariats', { name: `أمانة ${stamp}`, code: `HM-${stamp}` }, boss)).data.secretariat.id;
const mk = async (u, role, perms, secretariatId) => { const password = pw(); const r = await api('POST', '/api/employees', { username: u, password, fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role, ...(perms ? { permissions: perms } : {}), ...(secretariatId ? { secretariatId } : {}), status: 'active' }, boss);
  const e = r.data?.employee ?? r.data; if (!e?.uid) throw new Error(`cannot create ${u}: ${JSON.stringify(r.data)}`); const login = await api('POST', '/api/auth/login', { username: u, password }); return { uid: e.uid, id: e.id, token: login.data.token, username: u, password }; };
const owner = await mk(`hm_owner_${stamp}`, 'office_owner'); const sg = await mk(`hm_sg_${stamp}`, 'secretary_general'); const lead = await mk(`hm_lead_${stamp}`, 'secretariat_leader', undefined, secA);
const emp = await mk(`hm_emp_${stamp}`, 'employee', undefined, secA); const emp2 = await mk(`hm_emp2_${stamp}`, 'employee', undefined, secA); const limited = await mk(`hm_lim_${stamp}`, 'employee', ['chat.use']); const susp = await mk(`hm_susp_${stamp}`, 'employee'); const member = await mk(`hm_mem_${stamp}`, 'member');

console.log('--- data (synthetic)');
const ministry = (await api('POST', '/api/ministries', { name: `وزارة الرئيسية ${stamp}`, code: `HM-${stamp}` }, boss)).data.ministry;
const cit = (await api('POST', '/api/citizens', { fullName: `مواطن الرئيسية ${stamp}`, nationalId: `2850101${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`, phone: `0101${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`, governorate: 'القاهرة', district: 'الهرم', address: 'x' }, boss)).data;
const citId = (cit.citizen || cit).id; const citName = `مواطن الرئيسية ${stamp}`;
const mkReq = async (direction, title) => { const r = await api('POST', '/api/requests', { citizenId: citId, ministryIds: [ministry.id], title, description: 'x', requestType: 'طلب', priority: 'عادي', direction }, boss); const q = r.data?.request ?? r.data; if (!q?.id) throw new Error(`request failed: ${JSON.stringify(r.data)}`); return q.id; };
const inLate = await mkReq('وارد', `وارد متأخر ${stamp}`); const inOk = await mkReq('وارد', `وارد عادي ${stamp}`); const inDone = await mkReq('وارد', `وارد منتهٍ ${stamp}`);
const outLate = await mkReq('صادر', `صادر متأخر ${stamp}`); const outOk = await mkReq('صادر', `صادر عادي ${stamp}`); const review = await mkReq('وارد', `وارد للاعتماد ${stamp}`);
const yesterday = new Date(Date.now() - 36 * 3600e3).toISOString().slice(0, 10); const nextWeek = new Date(Date.now() + 7 * 86400e3).toISOString().slice(0, 10);
await pg.query('UPDATE requests SET deadline_date=$2 WHERE id=ANY($1)', [[inLate, outLate], yesterday]); await pg.query('UPDATE requests SET deadline_date=$2 WHERE id=ANY($1)', [[inOk, outOk], nextWeek]);
await pg.query("UPDATE requests SET status='مكتمل', deadline_date=$2 WHERE id=$1", [inDone, yesterday]); // finished: never counted as open or late
await pg.query("UPDATE requests SET assigned_to_uid=$2, assigned_to_name='x' WHERE id=ANY($1)", [[inLate, outOk], emp.uid]); await pg.query("UPDATE requests SET assigned_to_uid=$2, assigned_to_name='x', status='قيد المراجعة' WHERE id=$1", [review, emp2.uid]);
await pg.query("UPDATE citizens SET review_status='بانتظار المراجعة' WHERE id=$1", [citId]);
const mission = async (uid, status) => pg.query("INSERT INTO office_missions(id,employee_uid,created_by_uid,destination,purpose,planned_start,planned_end,status) VALUES($1,$2,$2,'مكان','غرض',now()+interval '1 hour',now()+interval '3 hours',$3)", [crypto.randomUUID(), uid, status]);
await mission(emp.uid, 'pending'); await mission(emp2.uid, 'pending'); await mission(emp2.uid, 'approved');
if (ACCOUNTS) fs.writeFileSync(ACCOUNTS, JSON.stringify({ stamp, owner, sg, lead, emp, emp2, limited, member, boss: admin }));
const home = (t) => api('GET', '/api/home/summary', undefined, t); const D = (r) => r.data; const keys = (o) => Object.keys(o ?? {});

console.log('--- authentication');
check('the home numbers need a signed-in account (401)', (await api('GET', '/api/home/summary')).status === 401);
check('it is read-only: other methods are not routes', [405, 404].includes((await api('POST', '/api/home/summary', {}, boss)).status));

console.log('--- the numbers equal the database (administrator)');
const [truth] = await sql(`SELECT count(*) FILTER (WHERE direction='وارد' AND status NOT IN ('مكتمل','مرفوض'))::int AS in_open, count(*) FILTER (WHERE direction='وارد' AND status NOT IN ('مكتمل','مرفوض') AND deadline_date ~ '^\\d{4}-\\d{2}-\\d{2}$' AND deadline_date::date < (now() AT TIME ZONE 'Africa/Cairo')::date)::int AS in_late,
  count(*) FILTER (WHERE direction='صادر' AND status NOT IN ('مكتمل','مرفوض'))::int AS out_open, count(*) FILTER (WHERE direction='صادر' AND status NOT IN ('مكتمل','مرفوض') AND deadline_date ~ '^\\d{4}-\\d{2}-\\d{2}$' AND deadline_date::date < (now() AT TIME ZONE 'Africa/Cairo')::date)::int AS out_late FROM requests`);
const dBoss = D(await home(boss));
check('incoming open / late equal the database', dBoss.files.incoming.open === truth.in_open && dBoss.files.incoming.overdue === truth.in_late && truth.in_late >= 1, [dBoss.files, truth]);
check('outgoing open / late equal the database', dBoss.files.outgoing.open === truth.out_open && dBoss.files.outgoing.overdue === truth.out_late && truth.out_late >= 1, [dBoss.files, truth]);
check('a finished file is not counted (open incoming excludes it)', dBoss.files.incoming.open === truth.in_open && truth.in_open >= 3);
check('the total of «ما ينتظرني» is the sum of its parts', dBoss.waiting.total === Object.entries(dBoss.waiting).filter(([k]) => k !== 'total').reduce((a, [, v]) => a + v, 0), dBoss.waiting);

console.log('--- each kind of account sees only its blocks');
const dOwner = D(await home(owner.token)); const dSg = D(await home(sg.token)); const dLead = D(await home(lead.token)); const dEmp = D(await home(emp.token)); const dEmp2 = D(await home(emp2.token)); const dLim = D(await home(limited.token));
check('owner: files, office missions and office activity; nothing to approve or review (no such permission)', !!dOwner.files && dOwner.missions?.scope === 'office' && dOwner.activity.scope === 'office' && dOwner.waiting.toApprove === undefined && dOwner.waiting.citizensReview === undefined && dOwner.waiting.missionsDecision === 2, dOwner);
check('secretary general: sees what waits for approval and citizens to review', dSg.waiting.toApprove === 1 && dSg.waiting.citizensReview === 1 && dSg.waiting.missionsDecision === 2 && dSg.missions.scope === 'office', dSg.waiting);
check('secretariat leader: citizens to review, own missions only, no approvals, own activity only', dLead.waiting.citizensReview === 1 && dLead.waiting.toApprove === undefined && dLead.waiting.missionsDecision === undefined && dLead.missions.scope === 'mine' && dLead.activity.scope === 'mine', dLead);
check('employee: sees ONLY the files assigned to them (count and list)', dEmp.waiting.assigned === 2 && dEmp.mine.length === 2 && dEmp.mine.every((m) => [inLate, outOk].includes(m.id)) && dEmp.mine[0].overdue === true, dEmp.mine);
check('employee: own missions only (1 pending), no decision line, no review, no approval', dEmp.missions.scope === 'mine' && dEmp.missions.pending === 1 && dEmp.waiting.missionsDecision === undefined && dEmp.waiting.citizensReview === undefined && dEmp.waiting.toApprove === undefined, dEmp.missions);
check('another employee does not see the first one\'s files', dEmp2.mine.length === 1 && dEmp2.mine[0].id === review && dEmp2.waiting.assigned === 1, dEmp2.mine);
check('a limited account (chat only) gets no files, missions or lists: the blocks are ABSENT, not zero', dLim.files === undefined && dLim.mine === undefined && dLim.missions === undefined && keys(dLim.waiting).sort().join() === 'tasks,total', dLim);
check('the answer never carries names, national numbers or presence figures', ![dOwner, dSg, dLead, dEmp, dLim].some((d) => new RegExp(`${citName}|nationalId|national_id|presence|workingNow`).test(JSON.stringify(d))));
const mem = await home(member.token); check('a member account (view-only permissions): files yes (it may view requests), no missions, nothing to approve or review', mem.status === 200 && !!mem.data.files && mem.data.missions === undefined && keys(mem.data.waiting).sort().join() === 'assigned,tasks,total', mem.data);

console.log('--- latest activity');
const actEmp = D(await home(emp.token)).activity; const actBoss = dBoss.activity;
await api('PUT', `/api/requests/${inOk}`, { status: 'قيد التنفيذ', expectedVersion: 1 }, emp.token);
await api('POST', '/api/citizens', { fullName: `مواطن نشاط ${stamp}`, nationalId: `2850102${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`, phone: `0102${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`, governorate: 'القاهرة', district: 'الهرم', address: 'x' }, emp.token);
const actEmp2 = D(await home(emp.token)).activity; const actBoss2 = D(await home(boss)).activity;
check('an employee\'s activity list holds only their own steps', actEmp2.scope === 'mine' && actEmp2.items.length >= 1 && actEmp2.items.every((a) => a.actor === `موظف hm_emp_${stamp}`), actEmp2.items.map((a) => a.actor));
check('the office list shows the steps of several people', actBoss2.scope === 'office' && new Set(actBoss2.items.map((a) => a.actor)).size >= 2 && actBoss2.items.length <= 6, actBoss2.items.map((a) => a.actor));
check('no sign-in, security or presence entries appear', ![...actBoss2.items, ...actEmp2.items].some((a) => ['auth', 'security', 'presence', 'system'].includes(a.module)));
check('a limited account has an empty list', D(await home(limited.token)).activity.items.length === 0);
check('the newest step comes first', actBoss2.items.every((a, i, all) => i === 0 || new Date(all[i - 1].at) >= new Date(a.at)));

console.log('--- numbers follow the data');
await pg.query("UPDATE requests SET status='مكتمل' WHERE id=$1", [inLate]); const after = D(await home(boss));
check('finishing the late incoming file lowers both open and late', after.files.incoming.open === dBoss.files.incoming.open - 1 && after.files.incoming.overdue === dBoss.files.incoming.overdue - 1, [dBoss.files.incoming, after.files.incoming]);
check('after it, the employee\'s assigned count drops too', D(await home(emp.token)).waiting.assigned === 1);
await api('POST', `/api/employees/${susp.id}/suspend`, {}, boss);
check('a suspended account is refused at once', [401, 403].includes((await home(susp.token)).status));

console.log(`\n${results.filter(Boolean).length}/${results.length} passed`); await pg.end(); process.exit(results.every(Boolean) ? 0 : 1);
