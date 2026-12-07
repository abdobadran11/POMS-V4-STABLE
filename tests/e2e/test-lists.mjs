// Server-side lists (phase 3.5): /api/lists/* and the core/heavy scopes of /api/data.   node test-lists.mjs <base> <pg-url> <state.json {user,pass}>
// Totals come from SQL, search/sort/filters run in the database, permissions are enforced per endpoint, LIKE wildcards and SQL text are inert, reading lists writes no audit rows.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const [BASE, PGURL, STATE] = process.argv.slice(2); const { user: USER, pass: PASS } = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 300)}` : ''}`); };
async function api(method, p, body, token) { const h = { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }; const r = await fetch(BASE + p, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined }); const t = await r.text(); let data; try { data = JSON.parse(t); } catch { data = t; } return { status: r.status, data }; }
const login = async (u, p) => (await api('POST', '/api/auth/login', { username: u, password: p })).data?.token;
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
const A = await login(USER, PASS); const q = (o) => Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
const pw = () => crypto.randomBytes(8).toString('hex'); const P = { ls_viewer: pw(), ls_reqonly: pw(), ls_nobody: pw(), ls_arch: pw(), ls_noarch: pw(), ls_audit: pw(), ls_rep: pw(), ls_repnone: pw() };
const mkU = async (u, perms) => { const r = await api('POST', '/api/employees', { username: u, password: P[u], fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role: 'employee', permissions: perms, status: 'active' }, A); if (r.status !== 200) throw new Error(JSON.stringify(r.data)); return login(u, P[u]); };
const viewer = await mkU('ls_viewer', ['citizens.view', 'requests.view', 'ministries.view']); const reqonly = await mkU('ls_reqonly', ['requests.view']); const nobody = await mkU('ls_nobody', ['archive.view']);

for (const t of ['archive_docs', 'requests', 'citizens']) await pg.query(`DELETE FROM ${t} WHERE id LIKE 'lst-%'`); // leftovers of an interrupted run
// ---- data: a few records through the API (links, history), many through SQL
const mk = async (name, code) => (await api('POST', '/api/ministries', { name, code }, A)).data.ministry;
const mA = await mk('وزارة اختبار القوائم أ', 'LST-A'); const mB = await mk('وزارة اختبار القوائم ب', 'LST-B');
const cit = async (fullName, nid) => (await api('POST', '/api/citizens', { fullName, nationalId: nid, phone: '01012345678', governorate: 'القاهرة', district: 'الهرم', address: 'شارع تجريبي' }, A)).data.citizen;
const cx = await cit('مواطن قوائم رابط', '29501010101019');
const rLink = (await api('POST', '/api/requests', { citizenId: cx.id, ministryIds: [mA.id, mB.id], title: 'طلب مرتبط بجهتين', description: 'اختبار الربط', requestType: 'علاج', priority: 'عادي', direction: 'وارد' }, A)).data.request;
check('setup: a request linked to two ministries exists', rLink?.id && mA?.id && mB?.id, rLink);
await pg.query(`INSERT INTO citizens (id, seq_number, registration_number, full_name, age, national_id, phone, whatsapp, governorate, center, village, detailed_address, review_status, registration_source, registered_by_uid, registered_by_name, version, created_at, updated_at)
  SELECT 'lst-c-' || g, 70000 + g, 'LST-' || g, CASE WHEN g = 7 THEN 'خصم 100% كامل' WHEN g = 8 THEN 'تحت_خط سفلي' WHEN g = 9 THEN 'مسار\\عكسي' ELSE 'مواطن قائمة ' || g END, 20 + g % 50, lpad((8000000 + g)::text, 14, '3'), '012' || lpad(g::text, 8, '0'), '', (ARRAY['القاهرة','الجيزة','أسيوط'])[1 + g % 3], 'مركز', '', 'عنوان', CASE WHEN g % 10 = 0 THEN 'بانتظار المراجعة' ELSE 'معتمد' END, 'staff', 'lst', 'lst', 1, now() - (g || ' minutes')::interval, now() FROM generate_series(1, 120) g`);
await pg.query(`INSERT INTO requests (id, request_number, direction, request_type, title, description, citizen_id, citizen_name, citizen_national_id, citizen_phone, ministry_id, ministry_name, status, priority, created_by_uid, created_by_name, submission_date, created_at, updated_at, version)
  SELECT 'lst-r-' || g, 'LST-REQ-' || g, CASE WHEN g % 3 = 0 THEN 'صادر' ELSE 'وارد' END, 'طلب', 'طلب قائمة رقم ' || g, 'وصف ' || g, 'lst-c-' || (1 + g % 120), 'مواطن قائمة ' || (1 + g % 120), lpad((8000000 + 1 + g % 120)::text, 14, '3'), '012' || lpad((1 + g % 120)::text, 8, '0'), $1, 'وزارة اختبار القوائم أ', CASE WHEN g % 4 = 0 THEN 'منتهي' ELSE 'جديد' END, 'عادي', 'lst', 'lst', '2026-01-01', now() - (g || ' minutes')::interval, now(), 1 FROM generate_series(1, 90) g`, [mA.id]);
await pg.query(`INSERT INTO citizens (id, seq_number, registration_number, full_name, age, national_id, phone, whatsapp, governorate, center, village, detailed_address, review_status, registration_source, registered_by_uid, registered_by_name, version, created_at, updated_at)
  SELECT 'lst-c-s' || n, 80000 + n, 'LSTS-' || n, nm, 30, lpad((7000000 + n)::text, 14, '4'), '013' || lpad(n::text, 8, '0'), '', 'القاهرة', 'مركز', '', 'عنوان', 'معتمد', 'staff', 'lst', 'lst', 1, now(), now() FROM unnest(ARRAY['أيمن سورت','ابراهيم سورت','إسلام سورت','بسمة سورت']) WITH ORDINALITY AS t(nm, n)`);
const N = { cit: Number((await sql(`SELECT count(*) n FROM citizens`))[0].n), req: Number((await sql(`SELECT count(*) n FROM requests`))[0].n), lstCit: 121 };

// ---- unauthenticated / permissions
for (const p of ['/api/lists/citizens', '/api/lists/requests', '/api/lists/ministries', '/api/lists/counts', '/api/lists/dashboard/role', '/api/lists/lookup/citizens?q=a', '/api/data?scope=core']) check(`no token: ${p.split('?')[0]} → 401`, (await api('GET', p)).status === 401);
check('without citizens.view: citizens list → 403', (await api('GET', '/api/lists/citizens', undefined, reqonly)).status === 403 && (await api('GET', '/api/lists/citizens', undefined, nobody)).status === 403);
check('without citizens.view: citizen picker lookup and by-ids → 403', (await api('GET', '/api/lists/lookup/citizens?q=قائمة', undefined, reqonly)).status === 403 && (await api('POST', '/api/lists/citizens/by-ids', { ids: ['lst-c-1'] }, reqonly)).status === 403);
check('without requests.view: requests list, detail and by-ids → 403', (await api('GET', '/api/lists/requests', undefined, nobody)).status === 403 && (await api('GET', `/api/lists/requests/${rLink.id}`, undefined, nobody)).status === 403 && (await api('POST', '/api/lists/requests/by-ids', { ids: [rLink.id] }, nobody)).status === 403);
check('without ministries.view: ministries list → 403', (await api('GET', '/api/lists/ministries', undefined, reqonly)).status === 403);
check('with the three permissions: all three lists answer 200', (await api('GET', '/api/lists/citizens', undefined, viewer)).status === 200 && (await api('GET', '/api/lists/requests', undefined, viewer)).status === 200 && (await api('GET', '/api/lists/ministries', undefined, viewer)).status === 200);
const cnt = (await api('GET', '/api/lists/counts', undefined, reqonly)).data; check('counts for a requests-only user: citizens 0, requests real', cnt.citizens === 0 && cnt.pendingReview === 0 && cnt.requests === N.req, cnt);
const cntA = (await api('GET', '/api/lists/counts', undefined, A)).data; const pend = Number((await sql(`SELECT count(*) n FROM citizens WHERE review_status = 'بانتظار المراجعة'`))[0].n);
check('counts for the manager equal the SQL totals (not the size of any page)', cntA.citizens === N.cit && cntA.requests === N.req && cntA.pendingReview === pend, [cntA, N, pend]);

// ---- citizens: paging, search, sort, filters, totals
const L = async (p, t = A) => (await api('GET', p, undefined, t)).data;
let r = await L(`/api/lists/citizens?${q({ page: 1, pageSize: 25, q: 'مواطن قائمة' })}`);
const likeCnt = Number((await sql(`SELECT count(*) n FROM citizens WHERE full_name ILIKE '%مواطن قائمة%' OR national_id ILIKE '%مواطن قائمة%' OR phone ILIKE '%مواطن قائمة%' OR whatsapp ILIKE '%مواطن قائمة%' OR registration_number ILIKE '%مواطن قائمة%' OR governorate ILIKE '%مواطن قائمة%' OR center ILIKE '%مواطن قائمة%'`))[0].n);
check(`search finds ALL matching records, not the page: total ${r.total} = SQL ${likeCnt}, 25 rows`, r.total === likeCnt && r.items.length === 25 && r.page === 1, [r.total, likeCnt, r.items?.length]);
r = await L(`/api/lists/citizens?${q({ page: 5, pageSize: 25, q: 'مواطن قائمة' })}`); check('the last partial page has the remainder', r.items.length === likeCnt - 100, [r.items.length, likeCnt]);
r = await L(`/api/lists/citizens?${q({ page: 99, pageSize: 25, q: 'مواطن قائمة' })}`); check('a page past the end is empty with the real total', r.items.length === 0 && r.total === likeCnt);
r = await L(`/api/lists/citizens?${q({ pageSize: 100000, q: 'مواطن قائمة' })}`); check('pageSize is capped at 200', r.pageSize <= 200 && r.items.length <= 200, r.pageSize);
r = await L(`/api/lists/citizens?${q({ page: 0, pageSize: 10, q: 'مواطن قائمة' })}`); check('page 0 / junk values fall back to page 1', r.page === 1 && r.items.length === 10);
r = await L(`/api/lists/citizens?${q({ sort: 'name', dir: 'asc', q: 'سورت' })}`); check('name sort follows the Arabic alphabet (alef forms together), whatever the database collation', r.items.map((c) => c.fullName).join('|') === 'ابراهيم سورت|إسلام سورت|أيمن سورت|بسمة سورت', r.items.map((c) => c.fullName));
r = await L(`/api/lists/citizens?${q({ sort: 'seq', dir: 'asc', pageSize: 50, q: 'LST-' })}`); const seqs = r.items.map((c) => c.seqNumber); check('sort by sequence ascending is really ordered by the database', seqs.length > 5 && seqs.every((v, i) => i === 0 || v >= seqs[i - 1]), seqs.slice(0, 8));
r = await L(`/api/lists/citizens?${q({ sort: 'seq', dir: 'desc', pageSize: 50, q: 'LST-' })}`); const seqd = r.items.map((c) => c.seqNumber); check('sort descending', seqd.every((v, i) => i === 0 || v <= seqd[i - 1]));
r = await L(`/api/lists/citizens?${q({ sort: 'DROP TABLE citizens', dir: 'sideways', q: 'LST-' })}`); check('an unknown sort key/direction is ignored (200, default order)', Array.isArray(r.items) && r.items.length > 0);
const gov = Number((await sql(`SELECT count(*) n FROM citizens WHERE governorate = 'الجيزة'`))[0].n); r = await L(`/api/lists/citizens?${q({ governorate: 'الجيزة', pageSize: 5 })}`); check(`governorate filter total ${r.total} = SQL ${gov}`, r.total === gov);
r = await L(`/api/lists/citizens?${q({ pending: 1, pageSize: 5 })}`); check(`pending-review filter total ${r.total} = SQL ${pend}`, r.total === pend && r.items.every((c) => c.reviewStatus === 'بانتظار المراجعة'));
r = await L(`/api/lists/citizens?${q({ q: 'مواطن قائمة', ids: 1 })}`); check('ids=1 returns every matching id (select-all across pages)', Array.isArray(r.ids) && r.ids.length === likeCnt && new Set(r.ids).size === likeCnt, [r.ids?.length, likeCnt]);
r = await L(`/api/lists/citizens?${q({ q: 'مواطن قائمة', all: 1 })}`); check('all=1 returns every matching row (export)', Array.isArray(r.items) && r.items.length === likeCnt, r.items?.length);
r = await api('POST', '/api/lists/citizens/by-ids', { ids: ['lst-c-3', 'lst-c-4', 'does-not-exist'] }, A); check('by-ids returns only the existing selected rows', r.status === 200 && r.data.items.length === 2, r.data);
// wildcards and injection
r = await L(`/api/lists/citizens?${q({ q: '%' })}`); check('a "%" search matches only names that contain a literal %', r.total === 1 && /100%/.test(r.items[0].fullName), [r.total, r.items?.map((c) => c.fullName)]);
r = await L(`/api/lists/citizens?${q({ q: '_' })}`); const us = Number((await sql(`SELECT count(*) n FROM citizens WHERE strpos(full_name || national_id || phone || whatsapp || registration_number || governorate || center, '_') > 0`))[0].n); check(`a "_" search matches only a literal underscore (${r.total} = ${us})`, r.total === us && r.total >= 1);
r = await L(`/api/lists/citizens?${q({ q: '\\' })}`); check('a backslash search matches only the literal backslash', r.total >= 1 && r.items.every((c) => c.fullName.includes('\\')), r.total);
const tricky = ["'; DROP TABLE citizens; --", "' OR '1'='1", '") OR 1=1 --', 'a'.repeat(3000)]; let inert = true; for (const t of tricky) { const x = await api('GET', `/api/lists/citizens?${q({ q: t })}`, undefined, A); if (x.status !== 200 || x.data.total !== 0) inert = false; }
check('SQL text and a 3000-character term are inert (200, no rows)', inert); check('the citizens table survived', Number((await sql(`SELECT count(*) n FROM citizens`))[0].n) === N.cit);
// payload content
r = await L(`/api/lists/citizens?${q({ pageSize: 20 })}`); const keys = new Set(r.items.flatMap((c) => Object.keys(c))); check('citizen rows carry no ID-card images / attachments', ![...keys].some((k) => /card|image|photo|scan/i.test(k)), [...keys]);

// ---- requests
r = await L(`/api/lists/requests?${q({ q: 'LST-REQ', pageSize: 20 })}`); check(`requests search total ${r.total} = 90`, r.total === 90 && r.items.length === 20, r.total);
const inc = Number((await sql(`SELECT count(*) n FROM requests WHERE request_number LIKE 'LST-REQ-%' AND direction = 'صادر'`))[0].n); r = await L(`/api/lists/requests?${q({ q: 'LST-REQ', direction: 'صادر', pageSize: 5 })}`); check(`direction filter total ${r.total} = SQL ${inc}`, r.total === inc);
const done = Number((await sql(`SELECT count(*) n FROM requests WHERE request_number LIKE 'LST-REQ-%' AND status = 'منتهي'`))[0].n); r = await L(`/api/lists/requests?${q({ q: 'LST-REQ', status: 'منتهي', pageSize: 5 })}`); check(`status filter total ${r.total} = SQL ${done}`, r.total === done);
r = await L(`/api/lists/requests?${q({ ministryId: mB.id })}`); check('ministry filter includes requests LINKED to the ministry (not only the primary one)', r.total === 1 && r.items[0].id === rLink.id, r.total);
r = await L(`/api/lists/requests?${q({ citizenId: 'lst-c-5', pageSize: 50 })}`); const byC = Number((await sql(`SELECT count(*) n FROM requests WHERE citizen_id = 'lst-c-5'`))[0].n); check(`requests of one citizen: ${r.total} = SQL ${byC}`, r.total === byC && byC > 0);
r = await L(`/api/lists/requests?${q({ q: 'LST-REQ', pageSize: 5 })}`); check('rows carry ministryLinks (for the WhatsApp button) as an array', r.items.every((x) => Array.isArray(x.ministryLinks)));
r = await L(`/api/lists/requests?${q({ ministryId: mA.id, pageSize: 200 })}`); check('rows of the two-ministry request list both ministries in ministryLinks', (await L(`/api/lists/requests?${q({ ministryId: mB.id })}`)).items[0].ministryLinks.length === 2);
let d = await api('GET', `/api/lists/requests/${rLink.id}`, undefined, A); check('request detail returns request + history + links', d.status === 200 && d.data.request?.id === rLink.id && Array.isArray(d.data.history) && d.data.links?.length === 2, d.data && Object.keys(d.data));
check('unknown request id → 404', (await api('GET', '/api/lists/requests/nope', undefined, A)).status === 404);
r = await L(`/api/lists/requests?${q({ q: 'LST-REQ', ids: 1 })}`); check('requests ids=1 returns all 90 ids', r.ids?.length === 90);
r = await L(`/api/lists/requests?${q({ q: "x' OR 1=1 --" })}`); check('requests: SQL text in the search box is inert', r.total === 0);

// ---- ministries (request counts come from SQL)
r = await L(`/api/lists/ministries?${q({ q: 'اختبار القوائم', pageSize: 10 })}`); const ma = r.items?.find((m) => m.id === mA.id);
const aCount = Number((await sql(`SELECT count(DISTINCT r.id) n FROM requests r WHERE r.ministry_id = $1 OR EXISTS (SELECT 1 FROM request_ministries l WHERE l.request_id = r.id AND l.ministry_id = $1)`, [mA.id]))[0].n);
check(`ministry request count comes from the database (${ma?.requestCount} vs SQL ${aCount})`, r.total === 2 && ma && Number(ma.requestCount) >= 90 && Math.abs(Number(ma.requestCount) - aCount) <= 0, [ma?.requestCount, aCount]);
check('ministries list reports sector facets', Array.isArray(r.facets?.sectors));
r = await L(`/api/lists/ministries?${q({ all: 1 })}`); check('ministries all=1 returns every ministry', r.items.length === Number((await sql(`SELECT count(*) n FROM ministries`))[0].n));

// ---- citizen picker + role dashboard
r = await L(`/api/lists/lookup/citizens?${q({ q: 'خصم', limit: 5 })}`); check('picker lookup finds by text with a small payload', r.items?.length === 1 && r.total === 1, r);
const dash = await api('GET', '/api/lists/dashboard/role', undefined, A); check('role dashboard summary: totals equal SQL totals (not page sizes)', dash.status === 200 && dash.data.citizens?.total === N.cit && dash.data.requests?.total === N.req && dash.data.citizens?.pendingReview === pend, dash.data && [dash.data.citizens, dash.data.requests]);
check('role dashboard carries no letter bodies', !JSON.stringify(dash.data).includes('"renderedContent":"'));

// ---- classic archive index + ministry follow-ups (phase 4)
await pg.query(`INSERT INTO archive_docs (id, archive_path, rel_file_path, month_folder, request_type, ministry_id, ministry_name, request_id, request_number, citizen_id, citizen_name, file_name, file_format, mime_type, file_size, uploaded_by_uid, uploaded_by_name, notes, source_type, created_at)
  SELECT 'lst-a-' || g, 'أرشيف/قائمة/' || (CASE WHEN g % 2 = 0 THEN '2026-01' ELSE '2026-02' END), 'lst/' || g || '.pdf', CASE WHEN g % 2 = 0 THEN '2026-01' ELSE '2026-02' END, 'طلب', '', CASE WHEN g % 3 = 0 THEN 'وزارة اختبار القوائم أ' ELSE 'وزارة اختبار القوائم ب' END, '', 'LST-AR-' || g, '', '', 'مستند قائمة ' || g || CASE WHEN g = 7 THEN ' 100% جاهز' ELSE '' END, 'pdf', 'application/pdf', g * 10, 'u', 'u', '', CASE WHEN g % 5 = 0 THEN 'legacy_import' ELSE 'manual' END, now() - (g || ' minutes')::interval FROM generate_series(1, 60) g`);
check('archive-docs: no token → 401; without archive.view → 403', (await api('GET', '/api/lists/archive-docs')).status === 401 && (await api('GET', '/api/lists/archive-docs', undefined, reqonly)).status === 403 && (await api('GET', '/api/lists/archive-docs', undefined, viewer)).status === 403);
const archU = await mkU('ls_arch', ['archive.view']); const ad = async (o, t = A) => (await api('GET', `/api/lists/archive-docs?${q(o)}`, undefined, t)).data;
check('archive-docs: allowed with archive.view', (await api('GET', '/api/lists/archive-docs', undefined, archU)).status === 200);
r = await ad({ q: 'مستند قائمة', pageSize: 25 }); check(`archive-docs: search total ${r.total} = 60, 25 rows, facets for the filter menus`, r.total === 60 && r.items.length === 25 && r.facets.months.includes('2026-01') && r.facets.all >= 60 && r.facets.sourceCounts.manual >= 1, [r.total, r.facets]);
r = await ad({ q: 'مستند قائمة', month: '2026-01', pageSize: 100 }); check('archive-docs: month filter = 30', r.total === 30 && r.items.every((x) => x.monthFolder === '2026-01'), r.total);
r = await ad({ q: 'مستند قائمة', source: 'legacy_import', pageSize: 100 }); check('archive-docs: source filter = 12 (legacy)', r.total === 12);
r = await ad({ q: 'مستند قائمة', source: 'manual', pageSize: 100 }); check('archive-docs: "manual" source counts rows with the default source = 48', r.total === 48, r.total);
r = await ad({ q: 'مستند قائمة', ministry: 'وزارة اختبار القوائم أ', pageSize: 100 }); check('archive-docs: ministry filter = 20', r.total === 20);
r = await ad({ q: 'LST-AR-4', pageSize: 100 }); check('archive-docs: search by request number', r.total === 11, r.total);
r = await ad({ q: '%' }); check('archive-docs: "%" matches only a literal percent sign', r.total === 1, r.total);
r = await ad({ q: "'; DROP TABLE archive_docs; --" }); check('archive-docs: SQL text is inert', r.total === 0 && Number((await sql(`SELECT count(*) n FROM archive_docs WHERE id LIKE 'lst-a-%'`))[0].n) === 60);
r = await ad({ q: 'مستند قائمة', sort: 'size', dir: 'desc', pageSize: 5 }); check('archive-docs: sort by size descending runs in the database', r.items.map((x) => x.fileSize).join() === '600,590,580,570,560', r.items.map((x) => x.fileSize));
r = await ad({ q: 'مستند قائمة', ids: 1 }); check('archive-docs: ids=1 returns every matching id', r.ids.length === 60); r = await ad({ q: 'مستند قائمة', all: 1 }); check('archive-docs: all=1 returns every matching row (export)', r.items.length === 60);
check('archive-docs: rows carry no file bytes', !Object.keys((await ad({ pageSize: 5 })).items[0]).some((k) => /dataurl|base64|content/i.test(k)));
const a1 = Number((await sql(`SELECT count(*) n FROM audit_logs`))[0].n); await ad({ pageSize: 5 }); check('archive-docs: listing writes no audit rows', Number((await sql(`SELECT count(*) n FROM audit_logs`))[0].n) === a1);
const ml = async (o, t = A) => (await api('GET', `/api/lists/ministry-links?${q(o)}`, undefined, t)).data;
check('ministry-links: 401 without a token, 403 without requests.view', (await api('GET', '/api/lists/ministry-links')).status === 401 && (await api('GET', '/api/lists/ministry-links', undefined, nobody)).status === 403 && (await api('GET', '/api/lists/ministry-links', undefined, reqonly)).status === 200);
const NLk = Number((await sql(`SELECT count(*) n FROM request_ministries`))[0].n); r = await ml({ pageSize: 50 }); check(`ministry-links: total ${r.total} = SQL ${NLk}; facets.all and ministry names`, r.total === NLk && r.facets.all === NLk && r.facets.ministries.includes('وزارة اختبار القوائم أ'), [r.total, NLk]);
r = await ml({ ministry: 'وزارة اختبار القوائم ب' }); check('ministry-links: ministry filter + joined request fields', r.total === 1 && r.items[0].request.requestNumber === rLink.requestNumber && r.items[0].request.citizenName === 'مواطن قوائم رابط', r.items?.[0]?.request);
r = await ml({ q: 'مواطن قوائم رابط' }); check('ministry-links: search reaches the citizen name of the request', r.total === 2, r.total);
r = await ml({ groups: 1 }); check('ministry-links: groups=1 counts per status and ministry', Array.isArray(r.groups) && r.groups.reduce((n, g) => n + g.n, 0) === NLk && r.groups.some((g) => g.status === 'not_sent'), r.groups);
r = await ml({ status: 'not_sent', ministry: 'وزارة اختبار القوائم أ', pageSize: 100 }); check('ministry-links: status + ministry rows of one folder', r.items.length >= 1 && r.items.every((x) => x.dispatchStatus === 'not_sent'));
r = await ml({ q: "x' OR 1=1 --" }); check('ministry-links: SQL text is inert', r.total === 0);
check('ministry-links: reply attachments carry no storage path', !JSON.stringify((await ml({ pageSize: 50 })).items).includes('relFilePath'));

// ---- smart archive: a folder with many files is paged by the server with the TRUE totals (phase 4)
await pg.query(`DELETE FROM dms_documents WHERE archive_no LIKE 'LST-DMS-%'`);
await pg.query(`INSERT INTO dms_documents (id, archive_no, folder_id, folder_path, name, ext, mime, size, sha256, owner_uid, owner_name, index_status, created_at, updated_at)
  SELECT gen_random_uuid(), 'LST-DMS-' || g, NULL, '/', 'ملف اختبار ' || lpad(g::text, 4, '0') || '.pdf', 'pdf', 'application/pdf', 1000 + g, md5(g::text), 'u', 'u', 'done', now() - (g || ' minutes')::interval, now() FROM generate_series(1, 650) g`);
const rootCount = Number((await sql(`SELECT count(*) n FROM dms_documents WHERE folder_id IS NULL AND deleted_at IS NULL`))[0].n); const rootSize = Number((await sql(`SELECT coalesce(sum(size),0) n FROM dms_documents WHERE folder_id IS NULL AND deleted_at IS NULL`))[0].n);
let br = (await api('GET', '/api/dms/browse?folder=root&sort=name&dir=asc', undefined, A)).data;
check(`dms browse: first page is 300 of ${rootCount} files, totals are the TRUE folder totals (not the page)`, br.documents.length === 300 && br.totals.files === rootCount && br.totals.size === rootSize && br.hasMore === true, [br.documents.length, br.totals]);
const br2 = (await api('GET', '/api/dms/browse?folder=root&sort=name&dir=asc&offset=300', undefined, A)).data; const ids1 = new Set(br.documents.map((d) => d.id));
check('dms browse: the next page continues without overlap and is in order', br2.documents.length === 300 && br2.documents.every((d) => !ids1.has(d.id)) && br.documents[299].name <= br2.documents[0].name, [br2.documents.length]);
const br3 = (await api('GET', `/api/dms/browse?folder=root&sort=name&dir=asc&offset=${rootCount - 10}`, undefined, A)).data; check('dms browse: the last page has the remainder and hasMore=false', br3.documents.length === 10 && br3.hasMore === false);
check('dms browse: limit is bounded (≤ 2000) and junk values are safe', (await api('GET', '/api/dms/browse?folder=root&limit=999999&offset=-5', undefined, A)).data.documents.length <= 2000 && (await api('GET', '/api/dms/browse?folder=root&limit=abc', undefined, A)).data.documents.length === 300);
check('dms browse: 401 without a token', (await api('GET', '/api/dms/browse?folder=root')).status === 401);
const noArch = await mkU('ls_noarch', ['requests.view']); check('dms browse: 403 without archive.view', (await api('GET', '/api/dms/browse?folder=root', undefined, noArch)).status === 403);
await pg.query(`DELETE FROM dms_documents WHERE archive_no LIKE 'LST-DMS-%'`);

// ---- phase 5: trash, audit log, employee performance, report rows
await pg.query(`DELETE FROM trash_items WHERE id LIKE 'lst-t-%'`);
await pg.query(`INSERT INTO trash_items (id, entity_type, entity_id, title, subtitle, payload, deleted_by_uid, deleted_by_name, deleted_by_job_title, deleted_by_role, deleted_at)
  SELECT 'lst-t-' || g, (ARRAY['citizen','request','ministry','archive'])[1 + g % 4], 'x-' || g, 'محذوف قائمة ' || g || CASE WHEN g = 5 THEN ' 100% نهائي' ELSE '' END, 'فرعي ' || g, jsonb_build_object('big', repeat('x', 2000)), 'u1', 'موظف الحذف', 'مسمى', 'employee', now() - (g || ' minutes')::interval FROM generate_series(1, 90) g`);
const trashAll = Number((await sql(`SELECT count(*) n FROM trash_items`))[0].n);
const tl = async (o, t = A) => (await api('GET', `/api/lists/trash?${q(o)}`, undefined, t));
check('trash: 401 without a token; 403 for a non-admin without trash.restore', (await api('GET', '/api/lists/trash')).status === 401 && (await tl({}, viewer)).status === 403 && (await tl({}, reqonly)).status === 403);
r = (await tl({ q: 'محذوف قائمة', pageSize: 25 })).data; check(`trash: search total ${r.total} = 90, 25 rows, payload NOT sent, facets from the whole table`, r.total === 90 && r.items.length === 25 && !r.items.some((x) => 'payload' in x) && r.facets.all === trashAll && r.facets.byType.citizen >= 1, [r.total, r.facets]);
r = (await tl({ q: 'محذوف قائمة', type: 'ministry', pageSize: 100 })).data; check('trash: type filter', r.total === 23 && r.items.every((x) => x.entityType === 'ministry'), r.total);
r = (await tl({ q: '%' })).data; check('trash: "%" matches a literal percent only', r.total === 1);
r = (await tl({ q: "x'; DROP TABLE trash_items; --" })).data; check('trash: SQL text is inert', r.total === 0 && Number((await sql(`SELECT count(*) n FROM trash_items`))[0].n) === trashAll);
r = (await tl({ q: 'محذوف قائمة', pageSize: 5, dir: 'asc' })).data; check('trash: oldest first when asked', r.items[0].title.includes('90'), r.items.map((x) => x.title));
await pg.query(`DELETE FROM trash_items WHERE id LIKE 'lst-t-%'`);
const auditU = await mkU('ls_audit', ['settings.manage']);
check('audit-logs: 401 / 403 without settings.manage', (await api('GET', '/api/lists/audit-logs')).status === 401 && (await api('GET', '/api/lists/audit-logs', undefined, viewer)).status === 403 && (await api('GET', '/api/lists/audit-logs', undefined, auditU)).status === 200);
const auditTotal = Number((await sql(`SELECT count(*) n FROM audit_logs`))[0].n); r = (await api('GET', `/api/lists/audit-logs?${q({ pageSize: 25 })}`, undefined, A)).data;
check(`audit-logs: total ${r.total} = SQL ${auditTotal} (all rows, not the newest 500), newest first, modules facet`, r.total >= auditTotal - 1 && r.total <= auditTotal + 5 && r.items.length === 25 && r.items[0].createdAt >= r.items[24].createdAt && r.facets.modules.length >= 1, [r.total, auditTotal]);
const act = r.items[0].action; r = (await api('GET', `/api/lists/audit-logs?${q({ q: act, pageSize: 100 })}`, undefined, A)).data; check('audit-logs: search finds the action text', r.total >= 1 && r.items.every((x) => (x.action + x.module + x.actorName + x.details + x.targetType + (x.actorUsername ?? '')).toLowerCase().includes(act.toLowerCase())));
r = (await api('GET', `/api/lists/audit-logs?${q({ q: "'; DROP TABLE audit_logs; --" })}`, undefined, A)).data; check('audit-logs: SQL text is inert', r.total === 0 && Number((await sql(`SELECT count(*) n FROM audit_logs`))[0].n) >= auditTotal);
const bossUid = (await sql(`SELECT uid FROM employees WHERE username = 'boss'`))[0].uid;
check('employee performance: 403 without employees.manage', (await api('GET', '/api/lists/employees/performance', undefined, viewer)).status === 403);
const perf = (await api('GET', '/api/lists/employees/performance', undefined, A)).data; const pb = perf.rows.find((x) => x.uid === bossUid);
const recvSql = Number((await sql(`SELECT count(*) n FROM requests WHERE assigned_to_uid = $1 OR created_by_uid = $1`, [bossUid]))[0].n); const doneSql = Number((await sql(`SELECT count(*) n FROM requests WHERE (assigned_to_uid = $1 OR created_by_uid = $1) AND status = 'مكتمل'`, [bossUid]))[0].n);
check(`employee performance: boss received ${pb?.received} = SQL ${recvSql}, completed ${pb?.completed} = ${doneSql}; one row per employee`, pb && pb.received === recvSql && pb.completed === doneSql && perf.rows.length === Number((await sql(`SELECT count(*) n FROM employees`))[0].n), [pb, recvSql]);
const perfFuture = (await api('GET', '/api/lists/employees/performance?from=2999-01-01', undefined, A)).data.rows.find((x) => x.uid === bossUid); check('employee performance: the date range filters requests', perfFuture.received === 0);
const repU = await mkU('ls_rep', ['reports.view', 'requests.view']); const repNone = await mkU('ls_repnone', ['reports.view']);
const rr = async (o, t = A) => (await api('GET', `/api/lists/reports/rows?${q(o)}`, undefined, t));
check('reports: 401 / 403 without reports.view; 400 for an unknown type', (await api('GET', '/api/lists/reports/rows?type=requests')).status === 401 && (await rr({ type: 'requests' }, reqonly)).status === 403 && (await rr({ type: 'nope' })).status === 400);
const reqAll = Number((await sql(`SELECT count(*) n FROM requests`))[0].n); const reqIn = Number((await sql(`SELECT count(*) n FROM requests WHERE direction = 'وارد'`))[0].n); const reqOut = Number((await sql(`SELECT count(*) n FROM requests WHERE direction = 'صادر'`))[0].n);
const reqOver = Number((await sql(`SELECT count(*) n FROM requests WHERE status NOT IN ('مكتمل','مرفوض') AND submission_date ~ '^\\d{4}-\\d{2}-\\d{2}$' AND submission_date::date < current_date - 7`))[0].n);
r = (await rr({ type: 'requests', pageSize: 20 })).data; check(`reports: requests total ${r.total} = SQL ${reqAll}, a page of 20`, r.total === reqAll && r.items.length === 20);
check('reports: incoming / outgoing / overdue totals = SQL', (await rr({ type: 'incoming' })).data.total === reqIn && (await rr({ type: 'outgoing' })).data.total === reqOut && (await rr({ type: 'overdue' })).data.total === reqOver, [reqIn, reqOut, reqOver]);
r = (await rr({ type: 'requests', all: 1 })).data; check('reports: all=1 returns every row (export)', r.items.length === reqAll);
check('reports: attachments carry no storage path', !JSON.stringify((await rr({ type: 'requests', pageSize: 50 })).data.items).includes('relFilePath'));
r = (await rr({ type: 'citizens', pageSize: 10 }, repNone)).data; check('reports: citizens report is empty without citizens.view', r.total === 0 && r.items.length === 0);
r = (await rr({ type: 'requests', pageSize: 10 }, repNone)).data; check('reports: requests report is empty without requests.view', r.total === 0);
r = (await rr({ type: 'citizens', pageSize: 10 }, A)).data; check('reports: citizens total = SQL', r.total === Number((await sql(`SELECT count(*) n FROM citizens`))[0].n));
r = (await rr({ type: 'ministries', all: 1 }, A)).data; const mrow = r.items.find((m) => m.id === mA.id); check('reports: ministries carry request totals from SQL (primary ministry)', mrow && mrow.total === Number((await sql(`SELECT count(*) n FROM requests WHERE ministry_id = $1`, [mA.id]))[0].n), mrow);
r = (await rr({ type: 'employees' }, A)).data; check('reports: employees report returns the completed count per employee uid', r.items.some((x) => x.uid === bossUid && x.done === doneSql), r.items.slice(0, 2));
const a2 = Number((await sql(`SELECT count(*) n FROM audit_logs`))[0].n); await rr({ type: 'requests', pageSize: 5 }); await tl({}); check('reading reports and trash writes no audit rows', Number((await sql(`SELECT count(*) n FROM audit_logs`))[0].n) === a2);
void repU;

// ---- /api/data scopes (old answer kept for compatibility)
const full = (await api('GET', '/api/data', undefined, A)).data; check('/api/data without scope still answers with everything (compatibility)', Array.isArray(full.citizens) && full.citizens.length === N.cit && Array.isArray(full.requests) && full.requests.length === N.req && Array.isArray(full.ministries));
const core = (await api('GET', '/api/data?scope=core', undefined, A)).data; check('scope=core carries reference data only (no citizens/requests/archive/audit)', Array.isArray(core.ministries) && !('citizens' in core) && !('requests' in core) && !('archiveDocs' in core) && !('auditLogs' in core) && !('printedDocs' in core), Object.keys(core));
const hv = (await api('GET', '/api/data?scope=heavy&keys=citizens', undefined, A)).data; check('scope=heavy returns exactly the requested keys', Array.isArray(hv.citizens) && hv.citizens.length === N.cit && !('requests' in hv) && !('ministries' in hv), Object.keys(hv));
const hv2 = (await api('GET', '/api/data?scope=heavy&keys=nonsense,requests', undefined, A)).data; check('unknown heavy keys are ignored', Array.isArray(hv2.requests) && !('nonsense' in hv2));
const hvNo = (await api('GET', '/api/data?scope=heavy&keys=citizens,requests', undefined, reqonly)).data; check('heavy citizens for a user without citizens.view stay empty; requests allowed', Array.isArray(hvNo.citizens) && hvNo.citizens.length === 0 && hvNo.requests.length === N.req, [hvNo.citizens?.length, hvNo.requests?.length]);
const hvAud = (await api('GET', '/api/data?scope=heavy&keys=auditLogs,trashItems,backups', undefined, viewer)).data; check('audit log / trash stay hidden from a user without those permissions', (hvAud.auditLogs ?? []).length === 0 && (hvAud.trashItems ?? []).length === 0);
const coreSize = JSON.stringify(core).length; check(`core answer stays small (${(coreSize / 1024).toFixed(0)} KB raw) next to the all-in-one answer (${(JSON.stringify(full).length / 1024).toFixed(0)} KB)`, coreSize < JSON.stringify(full).length / 3);

// ---- reading lists must not write audit rows; creating through the API must still do so
const a0 = Number((await sql(`SELECT count(*) n FROM audit_logs`))[0].n);
for (const p of ['/api/lists/citizens?pageSize=5', '/api/lists/requests?pageSize=5', '/api/lists/ministries', '/api/lists/counts', '/api/data?scope=core', '/api/lists/dashboard/role']) await api('GET', p, undefined, A);
check('listing screens write no audit rows', Number((await sql(`SELECT count(*) n FROM audit_logs`))[0].n) === a0);
await cit('مواطن قوائم تدقيق', '29601010101018'); check('creating a citizen still writes its audit row', Number((await sql(`SELECT count(*) n FROM audit_logs`))[0].n) > a0);
const after = await L(`/api/lists/citizens?${q({ q: 'قوائم تدقيق' })}`); check('a newly added citizen shows up in the server list immediately', after.total === 1);
const newId = after.items[0].id; await api('DELETE', `/api/citizens/${newId}`, undefined, A); check('a deleted citizen leaves the list', (await L(`/api/lists/citizens?${q({ q: 'قوائم تدقيق' })}`)).total === 0);

await pg.query(`DELETE FROM archive_docs WHERE id LIKE 'lst-a-%'`); await pg.query(`DELETE FROM requests WHERE id LIKE 'lst-r-%'`); await pg.query(`DELETE FROM citizens WHERE id LIKE 'lst-c-%'`); await pg.end();
const ok = results.filter(Boolean).length; console.log(`\n${ok}/${results.length} passed`); process.exit(ok === results.length ? 0 : 1);
