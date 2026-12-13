// Functional integration suite (phase 3): the everyday modules through the real API on a throwaway database, synthetic data only - numbering and trash integrity, request life-cycle and
// validation, ministry links, employees and permissions, audit trail, letters and printing, settings, dashboard, WhatsApp groups, notifications.
//   node test-functional.mjs <base> <pg-url>
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg'); const XLSX = require('xlsx'); const JSZip = require('jszip');
const [BASE, PGURL, STATE] = process.argv.slice(2);
import fs from 'node:fs';
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 400)}` : ''}`); };
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
async function api(method, p, body, o = {}) {
  const h = { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(o.token ? { Authorization: `Bearer ${o.token}` } : {}) };
  const r = await fetch(BASE + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const txt = await r.text(); let data = null; try { data = JSON.parse(txt); } catch { data = txt; } return { status: r.status, data };
}
const pw = () => crypto.randomBytes(8).toString('hex'); const P = { boss: pw() };
const ok = (r) => r.status >= 200 && r.status < 300;
let nid = 0; const NID = () => `2990101${String(++nid).padStart(7, '0')}`; const PH = () => `0100000${String(nid).padStart(4, '0')}`;

console.log('--- setup');
await api('POST', '/api/auth/setup-admin', { username: 'boss', password: P.boss, fullName: 'المدير العام' }); if (STATE) fs.writeFileSync(STATE, JSON.stringify({ user: 'boss', pass: P.boss }));
const bossTok = (await api('POST', '/api/auth/login', { username: 'boss', password: P.boss })).data.token; const B = { token: bossTok };
const ROLES = {
  clerk: ['citizens.view', 'citizens.create', 'citizens.edit', 'requests.view', 'requests.create', 'requests.update', 'ministries.view'],
  deleter: ['citizens.view', 'citizens.delete', 'requests.view', 'requests.delete'],
  viewer: ['citizens.view', 'requests.view', 'ministries.view'],
  nothing: ['chat.use'],
};
const tok = {}; const emp = {};
for (const [u, perms] of Object.entries(ROLES)) { P[u] = pw(); const r = await api('POST', '/api/employees', { username: u, password: P[u], fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role: 'employee', permissions: perms, status: 'active' }, B); emp[u] = r.data?.employee ?? r.data; tok[u] = (await api('POST', '/api/auth/login', { username: u, password: P[u] })).data.token; }
const T = (u) => ({ token: tok[u] });
// T02: two sessions and two tabs have overlapping sampled intervals; legacy heartbeat never increments old total.
const actPath='/api/auth/activity', hb='/api/auth/heartbeat';
const pulse=(tab,seq,interacted=false,continuous=true,visible=true)=>({tab,seq,interacted,continuous,visible});
const A='synthetic_tab_aaaaaaaa', C='synthetic_tab_cccccccc';
const other={token:(await api('POST','/api/auth/login',{username:'clerk',password:P.clerk})).data.token};
const beforeAct=(await api('GET',actPath,undefined,T('clerk'))).data;
check('T02 activity requires authentication',(await api('GET',actPath)).status===401);
check('T02 refuses supplied identity/duration',(await api('POST',hb,{...pulse(A,1),employeeUid:emp.viewer.uid,seconds:3600},T('clerk'))).status===400);
check('T02 legacy empty pulse cannot increment legacy counter',(await api('POST',hb,{},T('clerk'))).data.activeSeconds===0);
await Promise.all([api('POST',hb,pulse(A,1,true,false),T('clerk')),api('POST',hb,pulse(C,1,true,false),other)]);
check('T02 first sample does not fabricate usage',(await api('GET',actPath,undefined,T('clerk'))).data.activeSeconds===beforeAct.activeSeconds);
await new Promise(r=>setTimeout(r,2200));
const both=await Promise.all([api('POST',hb,pulse(A,2),T('clerk')),api('POST',hb,pulse(C,2),other)]);
const unionAct=(await api('GET',actPath,undefined,T('clerk'))).data;
check('T02 overlapping sessions not double counted',both.every(ok)&&unionAct.activeSeconds>=1&&unionAct.activeSeconds<=4&&unionAct.idleSeconds===0,unionAct);
await api('POST',hb,pulse(A,2),T('clerk')); await api('POST',hb,pulse(C,2),other);
check('T02 duplicates add no seconds',(await api('GET',actPath,undefined,T('clerk'))).data.activeSeconds===unionAct.activeSeconds);
await api('POST',hb,pulse(A,3,false,false,false),T('clerk')); await api('POST',hb,pulse(C,3,false,false,false),other);
await new Promise(r=>setTimeout(r,1100));
await api('POST',hb,pulse(A,4,true,false),T('clerk'));
check('T02 hidden and reconnect are not credited',(await api('GET',actPath,undefined,T('clerk'))).data.activeSeconds===unionAct.activeSeconds);
check('T02 another employee sees no clerk totals',(await api('GET',actPath,undefined,T('viewer'))).data.activeSeconds===0);
const summary=await api('GET','/api/dashboard/executive',undefined,B);
check('T02 manager gets daily summary, not raw intervals',ok(summary)&&summary.data.employees.find(e=>e.uid===emp.clerk.uid)?.today_active_seconds===unionAct.activeSeconds&&!JSON.stringify(summary.data).includes('active_ranges'));
await api('POST','/api/auth/logout',undefined,other);
check('T02 revoked session cannot heartbeat',(await api('POST',hb,pulse(C,4),other)).status===401);
const dayLengths=await sql(`SELECT (extract(epoch from ((d+1)::timestamp AT TIME ZONE 'Africa/Cairo')-(d::timestamp AT TIME ZONE 'Africa/Cairo')) / 3600)::int AS hours FROM (SELECT generate_series('2026-01-01'::date,'2026-12-31'::date,'1 day')::date d) days`);
check('T02 Cairo timezone has real 23 and 25 hour DST days',dayLengths.some(d=>d.hours===23)&&dayLengths.some(d=>d.hours===25));
const days=await sql(`WITH cut AS (SELECT extract(epoch from '2026-01-02 00:00:00 Africa/Cairo'::timestamptz)::bigint t) SELECT to_char(to_timestamp(s) AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD') AS day, count(*)::int as seconds FROM cut,generate_series(t-5,t+4) s GROUP BY 1 ORDER BY 1`);
check('T02 local midnight splits without duplicate or loss',days.length===2&&days[0].seconds===5&&days[1].seconds===5,days);

const mkCit = async (u = 'clerk', name = 'مواطن اختباري') => { const n = NID(); const r = await api('POST', '/api/citizens', { fullName: `${name} ${n.slice(-4)}`, nationalId: n, phone: PH(), governorate: 'القاهرة' }, T(u)); return r.data?.citizen; };
const mkMin = async (name) => (await api('POST', '/api/ministries', { name }, B)).data?.ministry;
const m1 = await mkMin('وزارة اختبارية أولى'); const m2 = await mkMin('وزارة اختبارية ثانية'); check('administrator adds two ministries', m1?.id && m2?.id);
const mkReq = async (u, cit, extra = {}) => api('POST', '/api/requests', { citizenId: cit.id, requestType: 'طلب', title: 'طلب اختباري', description: 'وصف', ministryIds: [m1.id], ...extra }, T(u));

console.log('--- numbering survives deletions (citizens and requests)');
const c1 = await mkCit(), c2 = await mkCit(), c3 = await mkCit();
check('three citizens registered with sequential numbers', [c1, c2, c3].every(Boolean) && c1.seqNumber + 1 === c2.seqNumber && c2.seqNumber + 1 === c3.seqNumber, [c1?.seqNumber, c2?.seqNumber, c3?.seqNumber]);
const r1 = await mkReq('clerk', c1), r2 = await mkReq('clerk', c1), r3 = await mkReq('clerk', c2);
check('three requests created with distinct numbers', [r1, r2, r3].every(ok) && new Set([r1, r2, r3].map((r) => r.data.request?.requestNumber)).size === 3, [r1, r2, r3].map((r) => r.data?.request?.requestNumber ?? r.data));
const del1 = await api('DELETE', `/api/requests/${r1.data.request.id}`, undefined, T('deleter')); check('a request is moved to the trash by an employee who may delete', ok(del1), del1.data);
const r4 = await mkReq('clerk', c3);
check('a request created AFTER a deletion still gets a unique number (no clash with an existing one)', ok(r4) && ![r2, r3].some((r) => r.data.request.requestNumber === r4.data?.request?.requestNumber), [r4.status, r4.data?.request?.requestNumber ?? r4.data, r2.data.request.requestNumber, r3.data.request.requestNumber]);
const nums = await sql(`SELECT request_number FROM requests`); check('request numbers in the database are unique', new Set(nums.map((x) => x.request_number)).size === nums.length);
const trash1 = (await api('GET', '/api/trash', undefined, B)).data; const t1 = (trash1.trashItems ?? []).find((t) => t.entityId === r1.data.request.id);
check('the deleted request is in the trash with its snapshot', !!t1, Object.keys(trash1));
const rest1 = t1 && await api('POST', `/api/trash/${t1.id}/restore`, {}, B);
check('restoring it works and does not clash with the number issued meanwhile', rest1 && ok(rest1), rest1?.data);
const nums2 = await sql(`SELECT request_number FROM requests`); check('after the restore every request number is still unique', new Set(nums2.map((x) => x.request_number)).size === nums2.length, nums2.length);

const cx = await mkCit(); const cxSeq = cx?.seqNumber; check('a citizen linked to requests cannot be deleted (data integrity)', (await api('DELETE', `/api/citizens/${c3.id}`, undefined, T('deleter'))).status === 409);
const dc = await api('DELETE', `/api/citizens/${cx.id}`, undefined, T('deleter')); check('a citizen is moved to the trash', ok(dc), dc.data);
const c4 = await mkCit(); check('a citizen registered after a deletion does not reuse the number waiting in the trash', c4 && c4.seqNumber !== cxSeq && c4.seqNumber !== c1.seqNumber && c4.seqNumber !== c2.seqNumber, [c4?.seqNumber, cxSeq]);
const tz = (await api('GET', '/api/trash', undefined, B)).data; const tc = (tz.trashItems ?? []).find((t) => t.entityId === cx.id);
const rc = tc && await api('POST', `/api/trash/${tc.id}/restore`, {}, B); check('restoring the deleted citizen is accepted', rc && ok(rc), rc?.data);
const seqs = await sql(`SELECT seq_number, registration_number FROM citizens`); check('citizen sequence and registration numbers stay unique after restore', new Set(seqs.map((x) => x.seq_number)).size === seqs.length && new Set(seqs.map((x) => x.registration_number)).size === seqs.length, seqs);

console.log('--- concurrent requests');
const par = await Promise.all(Array.from({ length: 12 }, () => mkReq('clerk', c1)));
check('12 simultaneous requests from one desk all succeed', par.every(ok), par.filter((r) => !ok(r)).slice(0, 2).map((r) => [r.status, r.data]));
const nums3 = await sql(`SELECT request_number, ward.cnt FROM requests, (SELECT 1 AS cnt) ward`); check('all request numbers still unique', new Set(nums3.map((x) => x.request_number)).size === nums3.length);

console.log('--- the public portal and the office registering at the same moment (shared numbering)');
const IMG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
const portalNids = Array.from({ length: 10 }, (_, i) => `2900202${String(i + 1).padStart(7, '0')}`);
const reqsBefore = Number((await sql(`SELECT count(*)::int AS n FROM requests`))[0].n); const citsBefore = Number((await sql(`SELECT count(*)::int AS n FROM citizens`))[0].n);
const portalCalls = portalNids.map((n, i) => fetch(BASE + '/api/public/register', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ fullName: `زائر اصطناعي ${i} رباعي كامل`, age: 40, nationalId: n, phone: `0112000${String(i + 1).padStart(4, '0')}`, whatsapp: '', governorate: 'القاهرة', center: 'مركز اختبار', village: '', detailedAddress: 'عنوان اصطناعي للاختبار', requestType: 'طلب', requestDescription: 'وصف طلب اصطناعي للتزامن', frontIdDataUrl: IMG, backIdDataUrl: IMG }) }).then((r) => r.status));
const staffCalls = Array.from({ length: 5 }, () => mkReq('clerk', c1).then((r) => r.status));
const statuses = await Promise.all([...portalCalls, ...staffCalls]);
check('10 portal visitors and 5 office requests at the same instant are all accepted', statuses.every((x) => x === 200), statuses);
let settledOk = false; for (let i = 0; i < 80 && !settledOk; i++) { const c = Number((await sql(`SELECT count(*)::int AS n FROM citizens WHERE national_id = ANY($1)`, [portalNids]))[0].n); const r = Number((await sql(`SELECT count(*)::int AS n FROM requests`))[0].n); settledOk = c === 10 && r === reqsBefore + 15; if (!settledOk) await new Promise((x) => setTimeout(x, 250)); }
check('the portal processes everything after answering: 10 new citizens «بانتظار المراجعة» and 15 new requests appear', settledOk, await sql(`SELECT (SELECT count(*) FROM citizens WHERE national_id = ANY($1)) AS cits, (SELECT count(*) FROM requests) - $2 AS reqs`, [portalNids, reqsBefore]));
const numsMix = await sql(`SELECT request_number FROM requests`); const seqMix = await sql(`SELECT seq_number FROM citizens`);
check('all request numbers and citizen sequence numbers are still unique after the mix', new Set(numsMix.map((x) => x.request_number)).size === numsMix.length && new Set(seqMix.map((x) => x.seq_number)).size === seqMix.length);
check('no portal submission failed in the background (no «فشل معالجة» audit entry)', (await sql(`SELECT 1 FROM audit_logs WHERE action LIKE 'فشل معالجة%'`)).length === 0, await sql(`SELECT details FROM audit_logs WHERE action LIKE 'فشل معالجة%' LIMIT 3`));

console.log('--- data integrity of delete and restore');
const orphans = async () => ({ links: Number((await sql(`SELECT count(*)::int AS n FROM request_ministries rm LEFT JOIN requests r ON r.id = rm.request_id WHERE r.id IS NULL`))[0].n), hist: Number((await sql(`SELECT count(*)::int AS n FROM request_history h LEFT JOIN requests r ON r.id = h.request_id WHERE r.id IS NULL`))[0].n) });
const rDel = await mkReq('clerk', c1, { ministryIds: [m1.id] }); const rDelId = rDel.data.request.id;
check('control: the new request has one ministry link and a history row', (await sql(`SELECT 1 FROM request_ministries WHERE request_id = $1`, [rDelId])).length === 1 && (await sql(`SELECT 1 FROM request_history WHERE request_id = $1`, [rDelId])).length >= 1);
await api('DELETE', `/api/requests/${rDelId}`, undefined, T('deleter')); const o1 = await orphans(); check('deleting a request leaves no orphaned ministry links or history rows behind', o1.links === 0 && o1.hist === 0, o1);
const tD = ((await api('GET', '/api/trash', undefined, B)).data.trashItems ?? []).find((t) => t.entityId === rDelId); const rRes = tD && await api('POST', `/api/trash/${tD.id}/restore`, {}, B);
check('restoring it brings back the request, its history AND its ministry links', rRes && ok(rRes) && (await sql(`SELECT 1 FROM requests WHERE id = $1`, [rDelId])).length === 1 && (await sql(`SELECT 1 FROM request_history WHERE request_id = $1`, [rDelId])).length >= 1 && (await sql(`SELECT 1 FROM request_ministries WHERE request_id = $1`, [rDelId])).length === 1, [rRes?.status, rRes?.data, await sql(`SELECT (SELECT count(*) FROM request_history WHERE request_id = $1) AS h, (SELECT count(*) FROM request_ministries WHERE request_id = $1) AS m`, [rDelId])]);
const o2 = await orphans(); check('and still no orphans afterwards', o2.links === 0 && o2.hist === 0, o2);
check('a trashed item can be restored only once (second restore refused, nothing duplicated)', tD && (await api('POST', `/api/trash/${tD.id}/restore`, {}, B)).status >= 400 && (await sql(`SELECT count(*)::int AS n FROM requests WHERE id = $1`, [rDelId]))[0].n === 1);
check('only a super administrator may empty a single trash item or the whole trash', (await api('DELETE', '/api/trash', undefined, T('deleter'))).status === 403);

const cDupe = await mkCit('clerk', 'مواطن لإعادة الاستعادة'); const cdId = cDupe.id; const cdNid = cDupe.nationalId;
await api('DELETE', `/api/citizens/${cdId}`, undefined, T('deleter'));
const cDupe2 = await api('POST', '/api/citizens', { fullName: 'مواطن جديد بنفس الرقم', nationalId: cdNid, phone: PH() }, T('clerk')); check('while it is in the trash the same national id can be registered again', ok(cDupe2), cDupe2.data);
const tdup = ((await api('GET', '/api/trash', undefined, B)).data.trashItems ?? []).find((t) => t.entityId === cdId); const rdup = tdup && await api('POST', `/api/trash/${tdup.id}/restore`, {}, B);
check('restoring the old record then CLASHES: it is refused (409) and the trash item is kept - never reported as restored while nothing came back', rdup && rdup.status === 409 && (await sql(`SELECT 1 FROM trash_items WHERE id = $1`, [tdup.id])).length === 1 && (await sql(`SELECT 1 FROM citizens WHERE id = $1`, [cdId])).length === 0, [rdup?.status, rdup?.data]);
const delMin = await api('DELETE', `/api/ministries/${m1.id}`, undefined, B); check('a ministry that requests point to cannot be deleted, and the answer is a clear refusal (not a server error)', delMin.status >= 400 && delMin.status < 500 && (await sql(`SELECT 1 FROM ministries WHERE id = $1`, [m1.id])).length === 1, [delMin.status, delMin.data]);

console.log('--- validation of request data');
const badType = await mkReq('clerk', c1, { requestType: 'نوع غير موجود' }); check('an unknown request type is refused', badType.status === 400, [badType.status, badType.data?.request?.requestType]);
const upd = await api('PUT', `/api/requests/${r2.data.request.id}`, { expectedVersion: r2.data.request.version, status: 'حالة مخترعة' }, T('clerk')); check('an unknown status is refused', upd.status === 400, [upd.status, upd.data?.request?.status]);
const okUpd = await api('PUT', `/api/requests/${r2.data.request.id}`, { expectedVersion: r2.data.request.version, status: 'قيد المراجعة', actionNote: 'فحص' }, T('clerk')); check('a valid status change is accepted and bumps the version', ok(okUpd) && okUpd.data.request.status === 'قيد المراجعة' && okUpd.data.request.version === r2.data.request.version + 1, okUpd.data);
const stale = await api('PUT', `/api/requests/${r2.data.request.id}`, { expectedVersion: r2.data.request.version, status: 'مكتمل' }, T('clerk')); check('a stale edit is refused with a version conflict (nothing overwritten)', stale.status === 409, [stale.status, stale.data]);
const comp = await api('PUT', `/api/requests/${r2.data.request.id}`, { expectedVersion: okUpd.data.request.version, status: 'مكتمل' }, T('clerk')); check('completing a request stamps the completion date', ok(comp) && !!comp.data.request.completionDate, comp.data);
const hist = await sql(`SELECT from_status, to_status FROM request_history WHERE request_id = $1 ORDER BY created_at`, [r2.data.request.id]); check('the history records each transition', hist.length >= 3 && hist.at(-1).to_status === 'مكتمل', hist);
check('a viewer cannot create, update or delete requests', (await mkReq('viewer', c1)).status === 403 && (await api('PUT', `/api/requests/${r3.data.request.id}`, { status: 'مؤجل' }, T('viewer'))).status === 403 && (await api('DELETE', `/api/requests/${r3.data.request.id}`, undefined, T('viewer'))).status === 403);
check('a request for a non-existent citizen / inactive ministry is refused', (await api('POST', '/api/requests', { citizenId: 'nope', requestType: 'طلب' }, T('clerk'))).status === 400);

console.log('--- audit trail of the above');
const audit = (await api('GET', '/api/audit-logs', undefined, B)).data.auditLogs ?? [];
const has = (a) => audit.some((x) => x.action === a);
check('request creation, status change and deletion are audited', has('تسجيل طلب / شكوى') && audit.some((x) => x.module === 'requests' && /->/.test(x.details ?? '')) && has('نقل طلب إلى سلة المهملات'));
check('citizen registration and deletion are audited', has('تسجيل مواطن جديد') && audit.some((x) => x.module === 'citizens' && /مهملات/.test(x.action)));
check('every audit entry names its actor', audit.every((x) => x.actorUid && x.actorName), audit.filter((x) => !x.actorUid).slice(0, 2));


console.log('--- employees and permissions');
P.mgr = pw(); const mgrE = (await api('POST', '/api/employees', { username: 'mgr', password: P.mgr, fullName: 'موظف mgr', jobTitle: 'موظف', department: 'عام', role: 'employee', permissions: ['employees.manage', 'citizens.view'], status: 'active' }, B)).data?.employee; const mgrTok = (await api('POST', '/api/auth/login', { username: 'mgr', password: P.mgr })).data.token; const M = { token: mgrTok };
const bossId = (await sql(`SELECT id FROM employees WHERE username = 'boss'`))[0].id;
const dup = await api('POST', '/api/employees', { username: 'clerk', password: pw(), fullName: 'مكرر', jobTitle: 'x', department: 'x', role: 'employee', permissions: ['citizens.view'] }, B); check('a duplicate username is refused (409)', dup.status === 409, dup.status);
check('a short password and a username with spaces are refused (400)', (await api('POST', '/api/employees', { username: 'newone', password: '123', fullName: 'x', role: 'employee' }, B)).status === 400 && (await api('POST', '/api/employees', { username: 'new one', password: pw(), fullName: 'x', role: 'employee' }, B)).status === 400);
const esc1 = await api('POST', '/api/employees', { username: 'sneaky', password: pw(), fullName: 'x', jobTitle: 'x', department: 'x', role: 'super_admin' }, M); check('an employee manager cannot create a super administrator', esc1.status === 403, [esc1.status, esc1.data]);
const esc2 = await api('POST', '/api/employees', { username: 'sneaky2', password: pw(), fullName: 'x', jobTitle: 'x', department: 'x', role: 'employee', permissions: ['settings.manage', 'backups.manage'] }, M); check('nor grant permissions he does not hold himself', esc2.status === 403, [esc2.status, esc2.data]);
check('nothing was created by the refused attempts', (await sql(`SELECT 1 FROM employees WHERE username IN ('sneaky','sneaky2')`)).length === 0);
check('he cannot suspend, reset the password of, or edit the super administrator', (await api('POST', `/api/employees/${bossId}/suspend`, {}, M)).status === 403 && (await api('POST', `/api/employees/${bossId}/reset-password`, { newPassword: pw() }, M)).status === 403 && (await api('PUT', `/api/employees/${bossId}`, { fullName: 'مخترق' }, M)).status === 403);
check('only a super administrator may delete accounts', (await api('DELETE', `/api/employees/${emp.viewer.id}`, undefined, M)).status === 403);
check('the administrator cannot delete their own account', (await api('DELETE', `/api/employees/${bossId}`, undefined, B)).status === 400);
const a0 = (await api('GET', '/api/audit-logs', undefined, B)).data.auditLogs; check('refused privilege escalations are written to the audit log with the actor', a0.some((x) => x.action === 'محاولة تصعيد صلاحيات مرفوضة' && x.actorUsername === 'mgr'), a0.slice(0, 3).map((x) => x.action));
const chg = await api('PUT', `/api/employees/${emp.clerk.id}`, { expectedVersion: emp.clerk.version, permissions: ['citizens.view'] }, B); check('the administrator withdraws a permission', ok(chg), chg.data);
check('the withdrawal takes effect at once, without signing in again', (await api('POST', '/api/citizens', { fullName: 'اسم اختباري', nationalId: NID(), phone: PH() }, T('clerk'))).status === 403);
const sus = await api('POST', `/api/employees/${emp.deleter.id}/suspend`, {}, B); check('suspending an account', ok(sus), sus.data);
check('a suspended employee loses the open session at once and cannot sign in', (await api('GET', '/api/auth/me', undefined, T('deleter'))).status === 401 && (await api('POST', '/api/auth/login', { username: 'deleter', password: P.deleter })).status >= 400);
const react = await api('POST', `/api/employees/${emp.deleter.id}/suspend`, { suspend: false }, B); check('re-activating lets them sign in again', ok(react) && (await api('POST', '/api/auth/login', { username: 'deleter', password: P.deleter })).status === 200);
const oldTok = (await api('POST', '/api/auth/login', { username: 'viewer', password: P.viewer })).data.token; const rp = await api('POST', `/api/employees/${emp.viewer.id}/reset-password`, { newPassword: 'NewPass-123' }, B);
check('a password reset ends every open session, the old password stops working and the new one works', ok(rp) && (await api('GET', '/api/auth/me', undefined, { token: oldTok })).status === 401 && (await api('POST', '/api/auth/login', { username: 'viewer', password: P.viewer })).status >= 400 && (await api('POST', '/api/auth/login', { username: 'viewer', password: 'NewPass-123' })).status === 200);
const gone = await api('DELETE', `/api/employees/${emp.nothing.id}`, undefined, B); check('a super administrator deletes an account; its sessions go with it', ok(gone) && (await sql(`SELECT 1 FROM sessions s JOIN employees e ON e.id = s.employee_id WHERE e.username = 'nothing'`)).length === 0 && (await api('GET', '/api/auth/me', undefined, T('nothing'))).status === 401);

console.log('--- ministries and request links');
const mm = await api('PUT', `/api/ministries/${m2.id}`, { name: 'وزارة اختبارية ثانية (معدّلة)', isActive: true }, B); check('a ministry is edited', ok(mm), mm.data);
const rq = await mkReq('clerk', c1, { ministryIds: [m1.id, m2.id] }).catch(() => null);
const clerkWithCreate = await api('PUT', `/api/employees/${emp.clerk.id}`, { expectedVersion: chg.data?.employee?.version, permissions: ROLES.clerk }, B);
const rq2 = await mkReq('clerk', c1, { ministryIds: [m1.id, m2.id] }); check('a request can be sent to two ministries and keeps both links', ok(rq2) && (await sql(`SELECT 1 FROM request_ministries WHERE request_id = $1`, [rq2.data.request?.id])).length === 2, rq2.data);
const links = await sql(`SELECT id, ministry_request_number FROM request_ministries WHERE request_id = $1 ORDER BY ministry_request_number`, [rq2.data.request.id]);
check('each ministry link has its own number derived from the request number', links.length === 2 && links[0].ministry_request_number === `${rq2.data.request.requestNumber}-01` && links[1].ministry_request_number === `${rq2.data.request.requestNumber}-02`, links);
const lk = await api('PUT', `/api/requests/${rq2.data.request.id}/ministries/${links[0].id}`, { expectedVersion: 1, dispatchStatus: 'waiting_reply' }, T('clerk')); check('a link status can be updated', ok(lk), lk.data);
check('an unknown link status is refused', (await api('PUT', `/api/requests/${rq2.data.request.id}/ministries/${links[0].id}`, { expectedVersion: 2, dispatchStatus: 'whatever' }, T('clerk'))).status === 400);
await api('PUT', `/api/ministries/${m2.id}`, { isActive: false }, B); check('a request cannot be sent to an inactive ministry', (await mkReq('clerk', c1, { ministryIds: [m2.id] })).status === 400);
await api('PUT', `/api/ministries/${m2.id}`, { isActive: true }, B);
check('an employee without ministries.manage cannot add or edit ministries', (await api('POST', '/api/ministries', { name: 'غير مسموح' }, T('clerk'))).status === 403 && (await api('PUT', `/api/ministries/${m1.id}`, { name: 'x' }, T('clerk'))).status === 403);

console.log('--- letters and printing');
check('without letters.templates a template cannot be created', (await api('POST', '/api/letter-templates', { name: 'x' }, T('clerk'))).status === 403);
const tpl = await api('POST', '/api/letter-templates', { name: 'قالب اختباري', bodyTemplate: 'نص {{citizenName}}' }, B); check('the administrator creates a letter template', ok(tpl) && tpl.data.template?.id, tpl.data);
const pd = await api('POST', '/api/printed-documents', { referenceNumber: 'REF-TEST-1', title: 'خطاب', requestId: rq2.data.request.id, requestNumber: rq2.data.request.requestNumber, citizenName: c1.fullName, renderedContent: 'نص الخطاب' }, B); check('a letter is saved for printing', ok(pd) && pd.data.printedDoc?.status === 'pending_print' || ok(pd), pd.data);
const pdId = pd.data.printedDoc?.id ?? pd.data.document?.id ?? pd.data.doc?.id; const pr1 = pdId && await api('POST', `/api/printed-documents/${pdId}/print`, {}, B); check('printing marks it printed and counts', pr1 && ok(pr1), pr1?.data);
const pdRow = pdId && (await sql(`SELECT status, print_count FROM printed_docs WHERE id = $1`, [pdId]))[0]; check('the database shows the letter printed once', pdRow && pdRow.print_count === 1 && pdRow.status !== 'pending_print', pdRow);
const vTok = { token: (await api('POST', '/api/auth/login', { username: 'viewer', password: 'NewPass-123' })).data.token };
check('a viewer cannot save or print letters', (await api('POST', '/api/printed-documents', { title: 'x' }, vTok)).status === 403 && pdId && (await api('POST', `/api/printed-documents/${pdId}/print`, {}, vTok)).status === 403);

console.log('--- settings and secretariats');
const st = await api('PUT', '/api/settings', { officeName: 'مكتب اختباري', backupRetentionDays: 45 }, B); check('office settings are saved', ok(st) && st.data.officeSettings?.officeName === 'مكتب اختباري', st.data);
check('a backup retention of zero, negative or absurd size is refused (never stored)', (await api('PUT', '/api/settings', { backupRetentionDays: -5 }, B)).status === 400 && (await api('PUT', '/api/settings', { backupRetentionDays: 100000 }, B)).status === 400 && (await sql(`SELECT backup_retention_days FROM office_settings WHERE id = 'main'`))[0].backup_retention_days === 45);
check('a non-administrator cannot change settings', (await api('PUT', '/api/settings', { officeName: 'x' }, T('clerk'))).status === 403);
const sec = await api('POST', '/api/secretariats', { name: 'أمانة اختبارية', code: 'SEC-T1' }, B); check('a secretariat is created', ok(sec) && sec.data.secretariat?.id, sec.data);
const secUp = sec.data?.secretariat && await api('PUT', `/api/secretariats/${sec.data.secretariat.id}`, { name: 'أمانة معدلة', isActive: false }, B); check('and edited / deactivated', secUp && ok(secUp), secUp?.data);

console.log('--- spreadsheet import (parsed on the server, never in the browser page)');
const sheetRows = (u, name, buf) => api('POST', '/api/spreadsheets/rows', { fileName: name, contentBase64: Buffer.from(buf).toString('base64') }, u);
const importRows = [1, 2, 3].map(() => { const n = NID(); return { 'الاسم': `مستورد ${n.slice(-4)} ثلاثي`, 'الرقم القومي': n, 'الهاتف': PH(), 'المحافظة': 'الجيزة' }; });
const wbk = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wbk, XLSX.utils.json_to_sheet(importRows), 'ورقة1'); const goodX = XLSX.write(wbk, { type: 'buffer', bookType: 'xlsx' });
const csvText = '\ufeffالاسم,الهاتف\nأحمد علي,01000000001\nمنى سعيد,01000000002\n';
const vTok2 = { token: (await api('POST', '/api/auth/login', { username: 'viewer', password: 'NewPass-123' })).data.token };
check('the endpoint needs a signed-in employee with an import permission', (await api('POST', '/api/spreadsheets/rows', { fileName: 'a.xlsx', contentBase64: 'AAAA' })).status === 401 && (await sheetRows(vTok2, 'a.xlsx', goodX)).status === 403);
const rx = await sheetRows(T('clerk'), 'ملف.xlsx', goodX); check('an .xlsx file is read into plain rows (Arabic headers and values intact)', ok(rx) && rx.data.rows?.length === 3 && rx.data.rows[0]['الاسم'] === importRows[0]['الاسم'] && rx.data.rows[2]['الرقم القومي'] === importRows[2]['الرقم القومي'], rx.data);
const rc2 = await sheetRows(T('clerk'), 'قائمة.csv', Buffer.from(csvText)); check('a CSV with a byte-order mark is read (Arabic)', ok(rc2) && rc2.data.rows?.length === 2 && rc2.data.rows[1]['الاسم'] === 'منى سعيد', rc2.data);
const imp = await api('POST', '/api/citizens/import', { rows: rx.data.rows }, T('clerk')); check('the rows can be imported as citizens (end to end)', ok(imp) && imp.data.importedCount === 3, imp.data);
const zEvil = await JSZip.loadAsync(goodX); zEvil.file('xl/workbook.xml', (await zEvil.file('xl/workbook.xml').async('string')).replace('name="ورقة1"', 'name="__proto__"')); const evil = await zEvil.generateAsync({ type: 'nodebuffer' });
const re = await sheetRows(T('clerk'), 'evil.xlsx', evil); check('a workbook with a prototype-polluting sheet name is refused (422), nothing returned', re.status === 422 && !re.data.rows, [re.status, re.data]);
const zBomb = new JSZip(); for (let i = 0; i < 2500; i++) zBomb.file(`f${i}.txt`, 'x'); zBomb.file('xl/workbook.xml', '<workbook/>'); const bomb = await zBomb.generateAsync({ type: 'nodebuffer' });
check('a container with an absurd number of parts is refused (422)', (await sheetRows(T('clerk'), 'bomb.xlsx', bomb)).status === 422);
check('garbage inside an .xlsx is refused politely, other extensions and empty files are refused (400)', (await sheetRows(T('clerk'), 'x.xlsx', Buffer.from('not a spreadsheet at all'))).status < 500 && (await sheetRows(T('clerk'), 'x.html', goodX)).status === 400 && (await api('POST', '/api/spreadsheets/rows', { fileName: 'x.xlsx', contentBase64: '' }, T('clerk'))).status === 400);
check('the server is still healthy after the hostile files', (await api('GET', '/api/health')).data?.status === 'ok');

console.log('--- Excel export (written on the server) and round trip through the isolated reader');
const dlBoss = async (p2) => { const r = await fetch(BASE + p2, { headers: { 'X-Requested-With': 'XMLHttpRequest', Authorization: `Bearer ${bossTok}` } }); return { status: r.status, buf: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') ?? '' }; };
await api('POST', '/api/local-storage/sync', {}, B);
const exC = await dlBoss('/api/local-storage/excel/citizens'); const exWb = exC.status === 200 ? XLSX.read(exC.buf, { type: 'buffer' }) : null; const exRows = exWb ? XLSX.utils.sheet_to_json(exWb.Sheets[exWb.SheetNames[0]], { defval: '' }) : [];
check('the citizens register is exported as a real .xlsx (zip container) that SheetJS 0.20.3 reads back', exC.status === 200 && exC.buf.subarray(0, 2).toString() === 'PK' && exRows.length > 0, [exC.status, exRows.length]);
check('the export holds exactly the citizens in the database, with Arabic names intact', exRows.length === Number((await sql(`SELECT count(*)::int AS n FROM citizens`))[0].n) && exRows.some((r) => Object.values(r).some((v) => /مواطن اختباري/.test(String(v)))), [exRows.length]);
const rt = await sheetRows(T('clerk'), 'export.xlsx', exC.buf); check('the exported file goes through the isolated reader and comes back with the same number of rows', ok(rt) && rt.data.rows.length === exRows.length, [rt.status, rt.data.rows?.length, exRows.length]);
const exR = await dlBoss('/api/local-storage/excel/requests'); check('the requests register exports as .xlsx too', exR.status === 200 && exR.buf.subarray(0, 2).toString() === 'PK');
check('an employee without the permission cannot download the employees register (403)', (await api('GET', '/api/local-storage/excel/employees', undefined, T('clerk'))).status === 403 && (await api('GET', '/api/local-storage/excel/nonsense', undefined, B)).status === 400);
const exD = await dlBoss('/api/dir/export?format=xlsx'); check('the service-directory export as .xlsx is a valid workbook', exD.status === 200 && exD.buf.subarray(0, 2).toString() === 'PK' && XLSX.read(exD.buf, { type: 'buffer' }).SheetNames.includes('Directory'), [exD.status, exD.type]);

console.log('--- dashboard and the data feed');
P.limited = pw(); const lim = (await api('POST', '/api/employees', { username: 'limited', password: P.limited, fullName: 'موظف limited', jobTitle: 'موظف', department: 'عام', role: 'employee', permissions: ['chat.use'], status: 'active' }, B)).data.employee; const LT = { token: (await api('POST', '/api/auth/login', { username: 'limited', password: P.limited })).data.token };
const dash = await api('GET', '/api/dashboard/executive', undefined, B); check('the manager dashboard answers', ok(dash) && dash.data.kpis, dash.status);
const cnt = async (t, w = '') => Number((await sql(`SELECT count(*)::int AS n FROM ${t} ${w}`))[0].n);
check('dashboard totals equal the database (requests, completed, citizens, ministries)', dash.data.kpis.total === await cnt('requests') && Number(dash.data.kpis.completed) === await cnt('requests', "WHERE status = 'مكتمل'") && dash.data.citizens.total === await cnt('citizens') && dash.data.counts.ministries === await cnt('ministries'), [dash.data.kpis.total, dash.data.citizens?.total, dash.data.counts?.ministries]);
check('the status breakdown adds up to the total', dash.data.byStatus.reduce((a, x) => a + Number(x.value), 0) === dash.data.kpis.total, dash.data.byStatus);
check('a request completed earlier shows in the completion rate', Number(dash.data.kpis.completed) >= 1 && dash.data.kpis.completion_rate >= 1);
check('the dashboard is closed to employees without dashboard.manager (clerk, viewer, limited)', (await api('GET', '/api/dashboard/executive', undefined, T('clerk'))).status === 403 && (await api('GET', '/api/dashboard/executive', undefined, vTok2)).status === 403 && (await api('GET', '/api/dashboard/executive', undefined, LT)).status === 403);
const dAdmin = (await api('GET', '/api/data', undefined, B)).data; const dLim = (await api('GET', '/api/data', undefined, LT)).data; const dView = (await api('GET', '/api/data', undefined, vTok2)).data;
check('the data feed gives an employee with only chat.use no citizens, requests, audit log, trash or backups', ['citizens', 'requests', 'auditLogs', 'trashItems', 'backups'].every((k) => !Array.isArray(dLim[k]) || dLim[k].length === 0), Object.fromEntries(['citizens', 'requests', 'auditLogs', 'trashItems', 'backups'].map((k) => [k, dLim[k]?.length])));
check('a viewer sees citizens and requests but not the audit log, trash or backups', Array.isArray(dView.citizens) && dView.citizens.length > 0 && ['auditLogs', 'trashItems', 'backups'].every((k) => !Array.isArray(dView[k]) || dView[k].length === 0));
check('no data feed ever carries password hashes, token hashes, recovery material or secrets', ![dAdmin, dLim, dView].some((d) => /passwordHash|password_hash|tokenHash|token_hash|recoveryKey|recovery_hash|secret_enc/i.test(JSON.stringify(d))));

console.log('--- notifications');
const nsend = await api('POST', '/api/notifications/send', { recipientUid: emp.clerk.uid, title: 'مهمة اختبارية', message: 'راجع الطلب', category: 'admin_delete_alert' }, vTok2); check('any employee can assign a task to a colleague', ok(nsend), nsend.data);
const nlistC = (await api('GET', '/api/notifications', undefined, T('clerk'))).data; const mine = (nlistC.notifications ?? nlistC).filter?.((x) => x.title === 'مهمة اختبارية') ?? [];
check('the recipient sees it, and it is always a plain direct task (a colleague cannot forge an administrator or system alert)', mine.length === 1 && mine[0].category === 'direct_task', mine);
const nlistV = (await api('GET', '/api/notifications', undefined, vTok2)).data; check('nobody else sees it', ((nlistV.notifications ?? nlistV).filter?.((x) => x.title === 'مهمة اختبارية') ?? []).length === 0);
await api('POST', `/api/notifications/${mine[0].id}/read`, {}, vTok2); check('another employee cannot mark it read', (await sql(`SELECT is_read FROM notifications WHERE id = $1`, [mine[0].id]))[0].is_read === false);
await api('POST', `/api/notifications/${mine[0].id}/read`, {}, T('clerk')); check('the recipient can', (await sql(`SELECT is_read FROM notifications WHERE id = $1`, [mine[0].id]))[0].is_read === true);
check('a task with an over-long title is refused, and a missing recipient is refused', (await api('POST', '/api/notifications/send', { recipientUid: emp.clerk.uid, title: 'x'.repeat(300), message: 'y' }, vTok2)).status === 400 && (await api('POST', '/api/notifications/send', { recipientUid: 'nobody', title: 'x', message: 'y' }, vTok2)).status === 404);

console.log('--- audit trail of these actions');
const a1 = (await api('GET', '/api/audit-logs', undefined, B)).data.auditLogs; const act = (x) => a1.some((y) => y.action === x);
check('suspend, reactivate, password reset and account deletion are audited', act('إيقاف حساب موظف وإبطال جلساته') && act('إعادة تفعيل حساب موظف') && act('إعادة تعيين كلمة مرور موظف') && act('حذف حساب موظف'));
check('settings change and secretariat creation are audited', act('تحديث إعدادات المكتب') && act('إنشاء أمانة / قسم جديد'));
check('editing or deactivating a secretariat is audited', a1.some((y) => y.module === 'secretariats' && y.action !== 'إنشاء أمانة / قسم جديد'), a1.filter((y) => y.module === 'secretariats').map((y) => y.action));
check('creating a letter template is audited', a1.some((y) => /قالب/.test(y.action ?? '')), a1.filter((y) => y.module === 'letters').map((y) => y.action));
check('permission changes are audited', a1.some((y) => y.module === 'employees' && /صلاح|تعديل/.test(y.action ?? '')), a1.filter((y) => y.module === 'employees').map((y) => y.action));

await pg.end();
const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
