// Citizen portal security (phase 9): an anonymous visitor must not be able to learn whether a national id is registered — through the old check-nid route, the registration answer,
// error messages, status codes, response size/shape, response time, rate-limit answers, the audit log or the server log — while legitimate registrations still work.
// All data is synthetic (patterned ids such as 2900101…, names «اصطناعي»). Needs a FRESH throw-away database (the test creates its administrator).
// node test-portal-security.mjs <base-url> <pg-url> [server-log-file] [state.json written by pw-portal.mjs: reuse its administrator]       (the server must run with POMS_TRUST_TUNNEL=true so the test can present many visitor addresses from loopback)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const [BASE, PGURL, LOG, STATE] = process.argv.slice(2);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 400)}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
let ipN = 0; const freshIp = () => { ipN++; return `203.0.${Math.floor(ipN / 250) % 250}.${(ipN % 250) + 1}`; };   // a new visitor address each time (the server trusts CF-Connecting-IP only from loopback with POMS_TRUST_TUNNEL=true)
async function http(method, p, body, { token, ip, raw = false } = {}) {
  const t0 = performance.now();
  const res = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(ip ? { 'CF-Connecting-IP': ip } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text(); const ms = performance.now() - t0; let data = null; try { data = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, text, data, ms, headers: [...res.headers.keys()].filter((h) => !['date', 'etag', 'content-length', 'keep-alive', 'connection'].includes(h)).sort().join(','), len: text.length };
}
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const rnd = () => String(crypto.randomInt(0, 1e8)).padStart(8, '0');
const mkNid = () => `29001011${rnd().slice(0, 6)}`;                         // synthetic: born 1990-01-01, patterned, never a real person
const phoneOf = () => `0100${rnd().slice(0, 7)}`;
const IMG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
const payload = (o = {}) => ({ fullName: 'اختبار اصطناعي رباعي كامل', age: 40, nationalId: mkNid(), phone: phoneOf(), whatsapp: '', governorate: 'القاهرة', center: 'مركز اختبار', village: '', detailedAddress: 'عنوان اصطناعي للاختبار', requestType: 'طلب', requestDescription: 'وصف طلب اصطناعي للاختبار الأمني للبوابة', frontIdDataUrl: IMG, backIdDataUrl: IMG, ...o });
const settled = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(150); } return false; };

// ---- a fresh server: first administrator, one registered citizen (the "existing" id) created by staff
let adminUser = 'boss'; let adminPw = crypto.randomBytes(8).toString('hex');
if (STATE && fs.existsSync(STATE)) ({ user: adminUser, pass: adminPw } = JSON.parse(fs.readFileSync(STATE, 'utf8'))); else await http('POST', '/api/auth/setup-admin', { username: adminUser, password: adminPw, fullName: 'المدير العام' });
const A = (await http('POST', '/api/auth/login', { username: adminUser, password: adminPw })).data?.token;
check('test setup: administrator signed in on the fresh database', !!A);
const EXISTING = mkNid(); const EXISTING_PHONE = '01011112222'; const EXISTING_NAME = 'مواطن موجود اصطناعي سابق';
const created = await http('POST', '/api/citizens', { fullName: EXISTING_NAME, nationalId: EXISTING, phone: EXISTING_PHONE, governorate: 'الجيزة', center: 'الحوامدية', detailedAddress: 'عنوان المكتب الأصلي', age: 52 }, { token: A });
check('test setup: the existing citizen (synthetic id) was created by staff', created.status === 200 || created.status === 201, created.text.slice(0, 120));
const citizenRow = async (nid) => (await sql('SELECT id, full_name, phone, governorate, center, detailed_address, age, updated_at, review_status FROM citizens WHERE national_id = $1', [nid]));
const before = (await citizenRow(EXISTING))[0]; const UNKNOWN = mkNid();

// ================= 1) the old oracle is gone =================
const o1 = await http('GET', `/api/public/check-nid/${EXISTING}`, undefined, { ip: freshIp() }); const o2 = await http('GET', `/api/public/check-nid/${UNKNOWN}`, undefined, { ip: freshIp() });
check('GET /api/public/check-nid/:nid no longer answers «exists» for a registered id', !/"exists"/.test(o1.text) && o1.data?.exists === undefined, o1.text.slice(0, 100));
check('…and its answer for a registered id and an unregistered id is byte-for-byte the same (status, headers, body)', o1.status === o2.status && o1.text === o2.text && o1.headers === o2.headers, { a: o1.status, b: o2.status });
const src = fs.readFileSync(path.join(new URL('../../', import.meta.url).pathname, 'server/app.ts'), 'utf8');
check('regression guard: no route named check-nid is registered in the server source', !/\.(get|post|put|all)\(\s*['"`]\/api\/public\/check-nid/.test(src) && !/api\/public\/check-nid/.test(fs.readFileSync(path.join(new URL('../../', import.meta.url).pathname, 'src/components/portal/CitizenRegisterPortal.tsx'), 'utf8')));

// ================= 2) the registration answer is the same for registered and unregistered ids =================
const ref = /^PRT-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/;
const rNew = await http('POST', '/api/public/register', payload(), { ip: freshIp() });
const rExisting = await http('POST', '/api/public/register', payload({ nationalId: EXISTING, fullName: 'منتحل اصطناعي لا علاقة له بالملف', phone: '01099990000' }), { ip: freshIp() });
check('a new id and a registered id both get HTTP 200', rNew.status === 200 && rExisting.status === 200, [rNew.status, rExisting.status]);
check('the answer is exactly { reference } — nothing else (no registration/request number, no name, no flag)', JSON.stringify(Object.keys(rNew.data ?? {})) === '["reference"]' && JSON.stringify(Object.keys(rExisting.data ?? {})) === '["reference"]', [rNew.text, rExisting.text]);
check('the reference is random (PRT- + 8 unambiguous characters), different each time', ref.test(rNew.data?.reference) && ref.test(rExisting.data?.reference) && rNew.data.reference !== rExisting.data.reference);
check('same body length and same response headers for both (shape cannot tell them apart)', rNew.len === rExisting.len && rNew.headers === rExisting.headers, [rNew.len, rExisting.len]);
check('the answer to a registered id never mentions registration, duplicates, the citizen\'s name/phone or the file number', !/(مسجل|مكرر|موجود|exists|duplicate|REG-|REQ-)/i.test(rExisting.text) && !rExisting.text.includes(EXISTING_NAME) && !rExisting.text.includes(EXISTING_PHONE));
// validation answers do not depend on the id either
const bad = async (nid, patch) => http('POST', '/api/public/register', payload({ nationalId: nid, ...patch }), { ip: freshIp() });
for (const [label, patch] of [['phone too short', { phone: '0100' }], ['name too short', { fullName: 'اب' }], ['age out of range', { age: 3 }]]) { const x = await bad(EXISTING, patch); const y = await bad(UNKNOWN, patch); check(`validation error «${label}»: identical answer for a registered and an unregistered id`, x.status === 400 && x.status === y.status && x.text === y.text, [x.text, y.text]); }
const m1 = await bad('2900101123456', {}); const m2 = await bad('29001011234abc', {}); check('a malformed id gets the same 400 whatever it is', m1.status === 400 && m2.status === 400 && m1.text === m2.text);

// ================= 3) what really happened to the data (processed after the answer) =================
const RN = payload({ nationalId: mkNid(), fullName: 'مواطن جديد اصطناعي بالكامل', phone: phoneOf() }); const rN = await http('POST', '/api/public/register', RN, { ip: freshIp() });
const gotNew = await settled(async () => (await citizenRow(RN.nationalId)).length === 1 && (await sql("SELECT 1 FROM requests WHERE title LIKE $1", [`%${rN.data.reference}%`])).length === 1);
check('a NEW id: one citizen «بانتظار المراجعة» + its first request carrying the reference (as before)', gotNew && (await citizenRow(RN.nationalId))[0].review_status === 'بانتظار المراجعة');
check('…and its two ID-card images were stored', (await sql("SELECT count(*)::int n FROM citizen_docs WHERE citizen_id = $1", [(await citizenRow(RN.nationalId))[0].id]))[0].n === 2);
const exReqs = async () => sql("SELECT request_number, title, description, citizen_phone, citizen_name, created_by_uid FROM requests WHERE citizen_id = $1 AND created_by_uid = 'public' ORDER BY created_at", [before.id]);
await settled(async () => (await exReqs()).length >= 1);
const exRows = await exReqs();
check('a REGISTERED id: still exactly one citizen row (no duplicate created)', (await citizenRow(EXISTING)).length === 1);
const after = (await citizenRow(EXISTING))[0];
check('…and the existing file is untouched: name, phone, address, age, status and updated_at identical', ['full_name', 'phone', 'governorate', 'center', 'detailed_address', 'age', 'review_status'].every((k) => after[k] === before[k]) && String(after.updated_at) === String(before.updated_at), { before, after });
check('…no ID-card images were attached to the existing file', (await sql("SELECT count(*)::int n FROM citizen_docs WHERE citizen_id = $1", [before.id]))[0].n === 0);
check('…the submission became ONE new request on that file, marked «هوية غير موثّقة», with the reference', exRows.length === 1 && /هوية غير موثّقة/.test(exRows[0].title) && exRows[0].title.includes(rExisting.data.reference), exRows);
check('…its contact phone is the OFFICE\'s number (the typed one is only inside the text for staff to review, so messages cannot be redirected)', exRows[0].citizen_phone === EXISTING_PHONE && exRows[0].citizen_name === EXISTING_NAME && /01099990000/.test(exRows[0].description) && /الهوية غير موثَّقة/.test(exRows[0].description));
// cap: 3 per 24 h per id; the 4th/5th are dropped but answered exactly the same
const answers = [rExisting]; for (let i = 0; i < 4; i++) answers.push(await http('POST', '/api/public/register', payload({ nationalId: EXISTING }), { ip: freshIp() }));
await sleep(1500); await settled(async () => (await exReqs()).length >= 3);
check('five submissions for one registered id: all answered identically (200, one key)', answers.every((a) => a.status === 200 && a.len === rExisting.len && JSON.stringify(Object.keys(a.data)) === '["reference"]'));
check('…but only 3 requests were added to that file in 24 h (flood cap), the rest dropped', (await exReqs()).length === 3, (await exReqs()).length);
// concurrency: the same new id sent 8 times at once
const CN = mkNid(); const burst = await Promise.all(Array.from({ length: 8 }, () => http('POST', '/api/public/register', payload({ nationalId: CN }), { ip: freshIp() })));
await sleep(2500);
check('8 simultaneous submissions of one new id: all answered 200 with the same shape (no 5xx, no message differences)', burst.every((b) => b.status === 200 && b.len === burst[0].len && ref.test(b.data?.reference)), burst.map((b) => b.status));
check('…exactly ONE citizen row exists for it (no unique-violation, no duplicates)', (await citizenRow(CN)).length === 1);
check('…and at most 1 + 3 requests were created', (await sql('SELECT count(*)::int n FROM requests WHERE citizen_id = $1', [(await citizenRow(CN))[0]?.id]))[0].n <= 4);
check('all request numbers stay unique', (await sql('SELECT count(*)::int a, count(DISTINCT request_number)::int b FROM requests'))[0].a === (await sql('SELECT count(DISTINCT request_number)::int b FROM requests'))[0].b);

// ================= 4) timing: no measurable difference between the paths =================
const tNew = []; const tEx = []; const tCap = [];
for (let i = 0; i < 18; i++) { tNew.push((await http('POST', '/api/public/register', payload(), { ip: freshIp() })).ms); tEx.push((await http('POST', '/api/public/register', payload({ nationalId: EXISTING }), { ip: freshIp() })).ms); tCap.push((await http('POST', '/api/public/register', payload({ nationalId: EXISTING }), { ip: freshIp() })).ms); }
const mN = median(tNew), mE = median(tEx), mC = median(tCap);
check(`response time: new ${mN.toFixed(1)} ms · registered ${mE.toFixed(1)} ms · capped ${mC.toFixed(1)} ms — medians within 30 ms of each other (the work happens after the answer)`, Math.abs(mN - mE) < 30 && Math.abs(mN - mC) < 30 && Math.abs(mE - mC) < 30, { mN, mE, mC });
check('…and every answer is fast (< 150 ms median) — the database work does not delay it', mN < 150 && mE < 150 && mC < 150);

// ================= 5) audit log and server log never contain the national id or typed identity =================
await sleep(1500);
const audits = await sql("SELECT action, details, target_id FROM audit_logs WHERE actor_uid = 'public'");
check(`the audit log has entries for the three cases (${audits.length}) and none contains a 14-digit id or the typed names`, audits.length >= 3 && audits.every((a) => !/\d{14}/.test(a.details) && !/(منتحل|اصطناعي)/.test(a.details)), audits.filter((a) => /\d{14}/.test(a.details)).slice(0, 2));
check('an audit entry records the «registered id, identity not verified» case and the cap (staff can see attempts)', audits.some((a) => /هوية غير موثقة/.test(a.action)) && audits.some((a) => /تجاوز حد طلبات/.test(a.action)));
if (LOG && fs.existsSync(LOG)) { const log = fs.readFileSync(LOG, 'utf8'); check('the server log contains none of the national ids used in this test', ![EXISTING, UNKNOWN, RN.nationalId, CN].some((n) => log.includes(n)) && !/\d{14}/.test(log.replace(/\d{14}\.(jpg|png)/g, '')), (log.match(/\d{14}/g) ?? []).slice(0, 3)); }

// ================= 6) limits: per visitor and for the whole portal, answered the same =================
const same = freshIp(); const lim = []; for (let i = 0; i < 17; i++) lim.push(await http('POST', '/api/public/register', payload({ nationalId: i % 2 ? EXISTING : mkNid() }), { ip: same }));
const first429 = lim.findIndex((x) => x.status === 429);
check('one visitor address: the 16th submission is refused with 429 (limit 15 per 15 minutes)', first429 === 15, lim.map((x) => x.status).join(','));
const refused = lim.filter((x) => x.status === 429); check('…and the 429 text/headers are identical whether the refused id was registered or not', refused.length >= 1 && new Set(refused.map((x) => x.text)).size === 1 && new Set(refused.map((x) => x.headers)).size === 1);
let gl = 0; for (let i = 0; i < 400 && !gl; i++) { const x = await http('POST', '/api/public/register', { fullName: 'اب' }, { ip: freshIp() }); if (x.status === 429) gl = i + 1; }
check(`the whole-portal ceiling (300 per 15 minutes) stops a botnet that uses many addresses (429 after ${gl || '>400'} extra requests)`, gl > 0 && gl <= 330, gl);
const g429 = await http('POST', '/api/public/register', payload({ nationalId: EXISTING }), { ip: freshIp() }); const g429b = await http('POST', '/api/public/register', payload({ nationalId: mkNid() }), { ip: freshIp() });
check('…and while it holds, registered and unregistered ids get the same 429', g429.status === 429 && g429b.status === 429 && g429.text === g429b.text);
await pg.end(); const pass = results.filter(Boolean).length; console.log(`\n${pass}/${results.length} passed`); process.exit(pass === results.length ? 0 : 1);
