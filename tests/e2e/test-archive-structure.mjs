// Organised electronic archive — API suite. Legacy citizens / ministries / requests (created BEFORE migration 0024) are back-filled; new citizens / ministries / requests get folders;
// the step log grows by versions; retry after a forced failure; daily archive with an injected clock; permissions; e-form replies.
//   node test-archive-structure.mjs <base> <pg-url> <state.json> <fail-file> <now-file> <office-dir>        Synthetic data only.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const [BASE, PGURL, STATE, FAIL, NOWF, OFFICE] = process.argv.slice(2);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 500)}` : ''}`); };
async function api(method, p, body, token, raw = false) {
  const isBuf = Buffer.isBuffer(body);
  const h = { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined && !isBuf ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  const r = await fetch(BASE + p, { method, headers: h, body: body === undefined ? undefined : isBuf ? body : JSON.stringify(body) });
  if (raw) return { status: r.status, bytes: Buffer.from(await r.arrayBuffer()), headers: r.headers };
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { status: r.status, data: d };
}
const login = async (u, p) => (await api('POST', '/api/auth/login', { username: u, password: p })).data?.token;
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
const pw = () => crypto.randomBytes(8).toString('hex'); const P = { boss: pw(), owner: pw(), clerk: pw(), reqonly: pw(), archonly: pw(), citonly: pw(), arcadm: pw(), eformg: pw(), reports: pw() };
await api('POST', '/api/auth/setup-admin', { username: 'boss', password: P.boss, fullName: 'مدير النظام' }); const A = await login('boss', P.boss);
fs.writeFileSync(STATE, JSON.stringify({ user: 'boss', pass: P.boss, clerk: ['clerk', P.clerk], citonly: ['citonly', P.citonly], archonly: ['archonly', P.archonly], owner: ['owner', P.owner] }));
const mkU = async (u, perms, role = 'employee') => { const r = await api('POST', '/api/employees', { username: u, password: P[u], fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role, permissions: perms, status: 'active' }, A); if (r.status !== 200) throw new Error(`${u}: ${JSON.stringify(r.data)}`); return login(u, P[u]); };
const ALLREQ = ['requests.view', 'requests.create', 'requests.update', 'requests.assign'];
const clerk = await mkU('clerk', ['citizens.view', 'citizens.create', 'citizens.edit', 'ministries.view', ...ALLREQ, 'archive.view', 'archive.download', 'archive.edit', 'archive.upload', 'letters.design']);
const citonly = await mkU('citonly', ['citizens.view', 'archive.view', 'archive.download']);
const reqonly = await mkU('reqonly', ['requests.view']);
const archonly = await mkU('archonly', ['archive.view', 'archive.download']);
const arcadm = await mkU('arcadm', ['archive.view', 'archive.download', 'archive.admin', 'archive.confidential', 'citizens.view', 'requests.view', 'reports.view']);   // archive administrator, NOT the owner
const reports = await mkU('reports', ['archive.view', 'reports.view']);
const eformg = await mkU('eformg', ['archive.view', 'eforms.graduates.view']);
const owner = await mkU('owner', ['archive.view'], 'office_owner');
const setFault = (step) => { fs.writeFileSync(FAIL, step ?? ''); };
const setNow = (iso) => { fs.writeFileSync(NOWF, iso); };
const run = async (body = {}) => (await api('POST', '/api/archive-structure/run', body, A));
const status = async () => (await api('GET', '/api/archive-structure/status', undefined, A)).data;
const browse = async (token, folder) => api('GET', `/api/dms/browse?view=folder&folder=${folder ?? 'root'}&limit=2000`, undefined, token);
const kids = async (token, folder) => { const r = await browse(token, folder); return { status: r.status, folders: r.data.folders ?? [], docs: r.data.documents ?? [] }; };
const rootId = async (name, token = A) => (await kids(token, null)).folders.find((f) => f.name === name)?.id;
const child = async (parent, name, token = A) => (await kids(token, parent)).folders.find((f) => f.name === name)?.id;
const pathTo = async (names, token = A) => { let cur = null; for (const n of names) { cur = cur === null ? await rootId(n, token) : await child(cur, n, token); if (!cur) return null; } return cur; };
const docIn = async (folder, name, token = A) => (await kids(token, folder)).docs.find((d) => d.name === name);
const sig = async () => crypto.createHash('sha256').update(JSON.stringify([
  await sql(`SELECT kind, ref, folder_id, document_id, sha256, version, status FROM archive_items ORDER BY kind, ref`), await sql(`SELECT id, parent_id, name FROM dms_folders ORDER BY id`),
  await sql(`SELECT id, archive_no, sha256, version, name, folder_id FROM dms_documents ORDER BY id`), await sql(`SELECT document_id, target_type, target_id FROM dms_links ORDER BY document_id, target_type, target_id`),
  await sql(`SELECT document_id, version, sha256 FROM dms_versions ORDER BY document_id, version`)])).digest('hex');
const legacySnap = async () => crypto.createHash('sha256').update(JSON.stringify([await sql('SELECT * FROM citizens ORDER BY id'), await sql('SELECT * FROM ministries ORDER BY id'), await sql('SELECT * FROM requests ORDER BY id'),
  await sql('SELECT * FROM request_ministries ORDER BY id'), await sql('SELECT * FROM request_history ORDER BY id'), await sql('SELECT * FROM archive_docs ORDER BY id')])).digest('hex');
const blobFile = (sha) => path.join(OFFICE, '.system_db_dms', 'blobs', sha.slice(0, 2), sha.slice(2, 4), sha);
const cname = (c) => `${c.full_name} — ${c.national_id}`;
setFault(null);

// ================================================================ A) legacy data (before the migration): no archive structure yet
const before = await legacySnap();
check('legacy office: 12 citizens, 6 ministries, 10 requests, 2 scans and NO organised-archive state yet', JSON.stringify((await sql(`SELECT (SELECT count(*)::int FROM citizens) c, (SELECT count(*)::int FROM ministries) m, (SELECT count(*)::int FROM requests) r, (SELECT count(*)::int FROM archive_docs) a, (SELECT count(*)::int FROM archive_items) i`))[0]) === '{"c":12,"m":6,"r":10,"a":2,"i":0}');
check('migration 0024 created archive_items and request_steps (journal entry present)', (await sql(`SELECT count(*)::int n FROM information_schema.tables WHERE table_name IN ('archive_items','request_steps')`))[0].n === 2);
check('request_steps is append-only (an UPDATE is refused by the database)', await pg.query(`INSERT INTO request_steps (id, request_id, step_key, kind, label) VALUES (gen_random_uuid(), 'x', 'k', 'k', 'l')`).then(() => pg.query(`UPDATE request_steps SET label = 'changed' WHERE request_id = 'x'`)).then(() => false, () => true));
await pg.query(`DELETE FROM request_steps WHERE request_id = 'x'`);
check('backup policy of the new tables is declared next to the tables (replace)', (await sql(`SELECT count(*)::int n FROM pg_description d JOIN pg_class c ON c.oid = d.objoid WHERE c.relname IN ('archive_items','request_steps') AND d.description = 'poms:backup=replace'`))[0].n === 2);

// ================================================================ B) back-fill of the legacy data (run 1)
const r1 = await run({ daily: false });
check('back-fill: 12 citizens, 6 ministries, 10 requests get their folders (nothing remaining, nothing failed)', r1.status === 200 && r1.data.report.citizens === 12 && r1.data.report.ministries === 6 && r1.data.report.requests === 10 && r1.data.report.failed === 0 && Object.values(r1.data.report.remaining).every((x) => x === 0), r1.data);
const ROOTS = ['المواطنون', 'الوزارات والجهات', 'الصادر', 'الوارد', 'الاستمارات الإلكترونية', 'التقارير اليومية', 'حركة الموظفين', 'السجل الأمني'];
const rootNames = (await kids(A, null)).folders.map((f) => f.name);
check('the eight root folders exist (fixed Arabic names) next to the existing «المستندات الآلية»', ROOTS.every((n) => rootNames.includes(n)) && rootNames.includes('المستندات الآلية'), rootNames);
const cits = await sql('SELECT id, full_name, national_id FROM citizens ORDER BY id'); const mins = await sql('SELECT id, name FROM ministries ORDER BY id');
const citRoot = await rootId('المواطنون'); const citKids = (await kids(A, citRoot)).folders.map((f) => f.name);
check('one folder per citizen named «الاسم — الرقم القومي»', cits.length === 12 && cits.every((c) => citKids.includes(cname(c))) && citKids.length === 12, citKids.slice(0, 3));
const c2 = cits.find((c) => c.id === 'as-c2'); const c2f = await child(citRoot, cname(c2));
const c2Kids = await kids(A, c2f);
check('each citizen folder holds «بطاقة البيانات» + «الطلبات (وارد وصادر)» + «الأوراق التي قدّمها»', c2Kids.docs.some((d) => d.name === 'بطاقة البيانات.pdf') && ['الطلبات (وارد وصادر)', 'الأوراق التي قدّمها'].every((n) => c2Kids.folders.some((f) => f.name === n)), [c2Kids.docs.map((d) => d.name), c2Kids.folders.map((f) => f.name)]);
const minRoot = await rootId('الوزارات والجهات'); const minKids = (await kids(A, minRoot)).folders.map((f) => f.name);
check('one folder per ministry / body (6)', mins.every((m) => minKids.includes(m.name)) && minKids.length === 6);
const m2 = mins.find((m) => m.id === 'as-m2'); const m2f = await child(minRoot, m2.name); const m2Kids = await kids(A, m2f);
check('each ministry folder holds «بطاقة الجهة» + «الصادر إليها» + «الوارد منها والردود»', m2Kids.docs.some((d) => d.name === 'بطاقة الجهة.pdf') && ['الصادر إليها', 'الوارد منها والردود'].every((n) => m2Kids.folders.some((f) => f.name === n)));
const outRoot = await rootId('الصادر'); const outKids = (await kids(A, outRoot)).folders.map((f) => f.name);
check('«الصادر» has a folder for every ministry', mins.every((m) => outKids.includes(m.name)), outKids);
// request files
const reqRows = await sql('SELECT id, request_number, direction, citizen_id, ministry_id, status, title FROM requests ORDER BY id');
const r1row = reqRows.find((r) => r.id === 'as-r1'); // incoming, citizen as-c2, ministry as-m2, with two scans
const c2Req = await child(c2f, 'الطلبات (وارد وصادر)'); const c2ReqKids = await kids(A, c2Req);
check('the citizen «الطلبات (وارد وصادر)» folder shows the request file folder AND the request PDF (by link)', c2ReqKids.folders.some((f) => f.name.startsWith(r1row.request_number)) && c2ReqKids.docs.some((d) => d.name === `${r1row.request_number}.pdf`), [c2ReqKids.folders.map((f) => f.name), c2ReqKids.docs.map((d) => d.name)]);
const fileFolderId = c2ReqKids.folders.find((f) => f.name.startsWith(r1row.request_number)).id; const fileKids = await kids(A, fileFolderId);
check('the request file holds the step log (v1), the ministry reply scan and the request PDF link', fileKids.docs.some((d) => d.name === 'سجل الخطوات.pdf') && fileKids.docs.some((d) => d.name.includes('رد_الوزارة')) && fileKids.docs.some((d) => d.name === `${r1row.request_number}.pdf`), fileKids.docs.map((d) => d.name));
const papers = await kids(A, await child(c2f, 'الأوراق التي قدّمها'));
check('the paper the citizen brought with the request is shown in «الأوراق التي قدّمها»', papers.docs.some((d) => d.name.includes('طلب_يدوي')), papers.docs.map((d) => d.name));
const incRoot = await rootId('الوارد'); const incDocs = (await kids(A, incRoot)).docs.map((d) => d.name);
const inReqs = reqRows.filter((r) => r.direction === 'وارد'); const outReqs = reqRows.filter((r) => r.direction === 'صادر');
check('«الوارد» lists every incoming request once (by link), none of the outgoing ones', inReqs.every((r) => incDocs.filter((n) => n === `${r.request_number}.pdf`).length === 1) && outReqs.every((r) => !incDocs.includes(`${r.request_number}.pdf`)), incDocs.length);
const oreq = outReqs[0]; const oMin = mins.find((m) => m.id === oreq.ministry_id); const oOutFolder = await child(outRoot, oMin.name);
check('an outgoing request appears in «الصادر/<الوزارة>» and in the ministry «الصادر إليها», the same document (one stored file)', (await docIn(oOutFolder, `${oreq.request_number}.pdf`)) && (await docIn(await child(await child(minRoot, oMin.name), 'الصادر إليها'), `${oreq.request_number}.pdf`))?.id === (await docIn(oOutFolder, `${oreq.request_number}.pdf`))?.id);
check('one PDF per request in the whole archive (links, not copies): 10 request PDFs, 10 logs', JSON.stringify((await sql(`SELECT (SELECT count(*)::int FROM dms_documents WHERE category = 'تسجيل طلب') a, (SELECT count(*)::int FROM dms_documents WHERE category = 'سجل طلب' AND doc_type = 'سجل خطوات') b`))[0]) === '{"a":10,"b":10}');
const closed = reqRows.filter((r) => r.status === 'مكتمل'); const clFolder = await sql(`SELECT folder_id FROM archive_items WHERE kind = 'request' AND ref = $1`, [closed[0].id]);
check('closed requests (2) got a closing summary; open ones did not', closed.length === 2 && (await sql(`SELECT count(*)::int n FROM archive_items WHERE kind = 'request-final' AND status = 'archived'`))[0].n === 2 && (await docIn(clFolder[0].folder_id, 'الملخص الختامي.pdf')));
const steps1 = await sql(`SELECT step_key, kind, label FROM request_steps WHERE request_id = 'as-r5' ORDER BY occurred_at, step_key`);
check('legacy history became steps: registration + closing, in time order', steps1.length === 2 && steps1[0].kind === 'registered' && steps1[1].kind === 'closed', steps1);
const state1 = await sig();
check('legacy data (citizens, ministries, requests, history, scans) is byte-identical after the back-fill', await legacySnap() === before);

// ================================================================ C) running the back-fill again changes nothing (same counts, same fingerprints)
const r2 = await run({ daily: false });
check('second back-fill run creates nothing', r2.data.report.citizens === 0 && r2.data.report.ministries === 0 && r2.data.report.requests === 0 && r2.data.report.submissions === 0 && r2.data.report.failed === 0, r2.data.report);
check('same counts and same fingerprints (folders, documents, versions, links, hashes)', await sig() === state1);
const r3 = await run({ daily: false });
check('third run: still identical', await sig() === state1 && r3.data.report.citizens === 0);
await sql(`DELETE FROM archive_items WHERE kind IN ('citizen','ministry','request') AND ref IN ('as-c3','as-m3','as-r3')`); // forget three records: the back-fill must find the existing folders / documents again instead of duplicating
const r4 = await run({ daily: false });
check('forgotten bookkeeping rows are rebuilt WITHOUT duplicate folders or documents', (await sql(`SELECT count(*)::int n FROM dms_folders f WHERE f.parent_id = $1 AND f.deleted_at IS NULL`, [citRoot]))[0].n === 12 && (await sql(`SELECT count(*)::int n FROM dms_documents WHERE name = 'بطاقة البيانات.pdf'`))[0].n === 12 && r4.data.report.failed === 0, r4.data.report);


// ================================================================ D) a NEW citizen and a NEW ministry get their folders at once; an edit adds a card version (old ones stay)
const empUid = async (u) => (await sql('SELECT uid FROM employees WHERE username = $1', [u]))[0].uid;
const mkCit = async (n, extra = {}) => api('POST', '/api/citizens', { fullName: `مواطن جديد ${n}`, nationalId: `2950101${String(1230000 + n).padStart(7, '0')}`, age: 33, phone: `0111000${String(1000 + n)}`, governorate: 'الجيزة', center: 'الحوامدية', detailedAddress: 'عنوان اختبار', ...extra }, clerk);
const nc = await mkCit(1); const NC = nc.data.citizen;
check('a new citizen is registered', nc.status === 200 && NC?.id, nc.data);
const ncFolder = await child(citRoot, `${NC.fullName} — ${NC.nationalId}`);
const ncKids = await kids(A, ncFolder);
check('new citizen ⇒ a folder «الاسم — الرقم القومي» with the card and the two sub-folders, at once', ncFolder && ncKids.docs.some((d) => d.name === 'بطاقة البيانات.pdf') && ncKids.folders.length === 2, [ncKids.docs.map((d) => d.name), ncKids.folders.map((f) => f.name)]);
const cardId = ncKids.docs.find((d) => d.name === 'بطاقة البيانات.pdf').id;
const cv1 = await sql('SELECT version, sha256 FROM dms_versions WHERE document_id = $1 ORDER BY version', [cardId]);
check('the card is final and locked, version 1, in the Smart Archive', cv1.length === 1 && (await sql('SELECT locked, status FROM dms_documents WHERE id = $1', [cardId]))[0].locked === true);
const ed = await api('PUT', `/api/citizens/${NC.id}`, { phone: '01222222222', detailedAddress: 'عنوان جديد بعد التعديل', expectedVersion: NC.version }, clerk);
check('the citizen is edited', ed.status === 200, ed.data);
const cv2 = await sql('SELECT version, sha256 FROM dms_versions WHERE document_id = $1 ORDER BY version', [cardId]);
check('edit ⇒ a NEW card version (2), the same document, the old version and its stored file are kept', cv2.length === 2 && cv2[0].sha256 === cv1[0].sha256 && cv2[1].sha256 !== cv1[0].sha256 && fs.existsSync(blobFile(cv1[0].sha256)) && (await sql(`SELECT count(*)::int n FROM dms_documents WHERE name = 'بطاقة البيانات.pdf' AND folder_id = $1`, [ncFolder]))[0].n === 1, cv2);
const ed2 = await api('PUT', `/api/citizens/${NC.id}`, { fullName: 'مواطن جديد معدّل الاسم', expectedVersion: ed.data.citizen.version }, clerk);
check('a renamed citizen: the SAME folder is renamed (no second folder) and the card gets version 3', ed2.status === 200 && (await sql('SELECT name FROM dms_folders WHERE id = $1', [ncFolder]))[0].name === `مواطن جديد معدّل الاسم — ${NC.nationalId}` && (await sql('SELECT count(*)::int n FROM dms_versions WHERE document_id = $1', [cardId]))[0].n === 3);
const nm = await api('POST', '/api/ministries', { name: 'جهة اصطناعية جديدة', code: 'ASNEW-1', sector: 'خدمي' }, A); const NM = nm.data.ministry;
const nmFolder = await child(minRoot, NM.name); const nmKids = await kids(A, nmFolder);
check('new ministry ⇒ a folder with «بطاقة الجهة» + «الصادر إليها» + «الوارد منها والردود», and a folder under «الصادر»', nm.status === 200 && nmKids.docs.some((d) => d.name === 'بطاقة الجهة.pdf') && nmKids.folders.length === 2 && await child(outRoot, NM.name));
const mcard = nmKids.docs.find((d) => d.name === 'بطاقة الجهة.pdf').id;
await api('PUT', `/api/ministries/${NM.id}`, { phone: '0233333333', notes: 'ملاحظة بعد التعديل' }, A);
check('ministry edit ⇒ a new card version (2), old kept', (await sql('SELECT count(*)::int n FROM dms_versions WHERE document_id = $1', [mcard]))[0].n === 2);

// ================================================================ E) incoming and outgoing requests: stored once, shown by link in the citizen, ministry, «الصادر/<وزارة>» / «الوارد»
const mkReq = (extra, token = clerk) => api('POST', '/api/requests', { direction: 'وارد', requestType: 'علاج', priority: 'عادي', title: 'طلب علاج اصطناعي', description: 'وصف الطلب الاصطناعي', citizenId: NC.id, ministryIds: [NM.id], ...extra }, token);
const inc = await mkReq({}); const out = await mkReq({ direction: 'صادر', requestType: 'شكوى', title: 'شكوى صادرة اصطناعية' });
const I = inc.data.request; const O = out.data.request;
check('an incoming and an outgoing request are registered', inc.status === 200 && out.status === 200, [inc.data, out.data]);
const nmIn = await child(nmFolder, 'الوارد منها والردود'); const nmOut = await child(nmFolder, 'الصادر إليها'); const nmOutRoot = await child(outRoot, NM.name); const ncReq = await child(ncFolder, 'الطلبات (وارد وصادر)');
const pdfI = await docIn(ncReq, `${I.requestNumber}.pdf`); const pdfO = await docIn(ncReq, `${O.requestNumber}.pdf`);
check('both PDFs are shown in the citizen «الطلبات (وارد وصادر)» folder', pdfI && pdfO);
check('incoming: the SAME document is also in the ministry «الوارد منها والردود» and in «الوارد», and not in the outgoing places', (await docIn(nmIn, `${I.requestNumber}.pdf`))?.id === pdfI.id && (await docIn(incRoot, `${I.requestNumber}.pdf`))?.id === pdfI.id && !(await docIn(nmOut, `${I.requestNumber}.pdf`)) && !(await docIn(nmOutRoot, `${I.requestNumber}.pdf`)));
check('outgoing: the SAME document is in the ministry «الصادر إليها» and «الصادر/<الوزارة>», and not in «الوارد»', (await docIn(nmOut, `${O.requestNumber}.pdf`))?.id === pdfO.id && (await docIn(nmOutRoot, `${O.requestNumber}.pdf`))?.id === pdfO.id && !(await docIn(incRoot, `${O.requestNumber}.pdf`)) && !(await docIn(nmIn, `${O.requestNumber}.pdf`)));
check('no duplicate: exactly ONE stored document per request PDF', (await sql(`SELECT count(*)::int n FROM dms_documents WHERE name = ANY($1)`, [[`${I.requestNumber}.pdf`, `${O.requestNumber}.pdf`]]))[0].n === 2);
const fileOf = async (rid) => (await sql(`SELECT folder_id FROM archive_items WHERE kind = 'request' AND ref = $1`, [rid]))[0].folder_id;
const logVersions = async (rid) => sql(`SELECT v.version, v.sha256, v.note FROM dms_versions v JOIN archive_items i ON i.document_id = v.document_id WHERE i.kind = 'request-log' AND i.ref = $1 ORDER BY v.version`, [rid]);
const stepKinds = async (rid) => (await sql(`SELECT kind FROM request_steps WHERE request_id = $1 ORDER BY occurred_at, created_at, step_key`, [rid])).map((x) => x.kind);

// ================================================================ F) every step moves the log forward by a new version (old versions stay, nobody edits them)
let lv = await logVersions(I.id); let lastCount = lv.length;
const grew = async (label, kind) => { const v = await logVersions(I.id); const ok = v.length === lastCount + 1 && v.slice(0, lastCount).every((x, k) => x.sha256 === lv[k].sha256) && (!kind || (await stepKinds(I.id)).includes(kind)); lv = v; lastCount = v.length; check(`step «${label}» ⇒ a new log version (${v.length}); every older version is unchanged`, ok, v.map((x) => x.version)); };
check('registration alone: log version 1 with the «registered» step', lv.length === 1 && (await stepKinds(I.id)).join() === 'registered', [lv, await stepKinds(I.id)]);
const u1 = await api('PUT', `/api/requests/${I.id}`, { status: 'قيد المراجعة', actionNote: 'بدء المراجعة', expectedVersion: I.version }, clerk); await grew('تغيير الحالة', 'status');
const reqonlyUid = await empUid('reqonly');
const u2 = await api('PUT', `/api/requests/${I.id}`, { assignedToUid: reqonlyUid, actionNote: 'تحويل للمتابعة', expectedVersion: u1.data.request.version }, clerk);
check('status change + reassignment succeeded', u1.status === 200 && u2.status === 200, [u1.data, u2.data]);
lv = await logVersions(I.id); lastCount = lv.length; check('reassignment ⇒ log version with an «assign» step (with the history «update»)', (await stepKinds(I.id)).includes('assign') && lv.length >= 3);
const tinyPdf = Buffer.from(Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n')).toString('base64');
const paper = await api('POST', `/api/requests/${I.id}/attachments`, { kind: 'handwritten_request', attachments: [{ fileName: 'scan.pdf', mimeType: 'application/pdf', dataUrl: `data:application/pdf;base64,${tinyPdf}` }] }, clerk);
lv = await logVersions(I.id); lastCount = lv.length;
const fileI = await fileOf(I.id); const papersI = await child(ncFolder, 'الأوراق التي قدّمها');
check('attach a paper ⇒ stored once with the request, shown in the citizen «الأوراق التي قدّمها»; step «attachment»', paper.status === 200 && (await stepKinds(I.id)).includes('attachment') && (await docIn(papersI, (await kids(A, papersI)).docs.find((d) => d.name.includes('طلب_يدوي'))?.name))?.name.includes('طلب_يدوي') && (await kids(A, fileI)).docs.some((d) => d.name.includes('طلب_يدوي')), (await kids(A, papersI)).docs.map((d) => d.name));
const rep = await api('POST', `/api/requests/${I.id}/attachments`, { kind: 'ministry_reply', attachments: [{ fileName: 'reply.pdf', mimeType: 'application/pdf', dataUrl: `data:application/pdf;base64,${tinyPdf}` }] }, clerk);
check('a scanned reply of the ministry lands in the request file, the ministry «الوارد منها والردود» and «الوارد»', rep.status === 200 && (await kids(A, fileI)).docs.some((d) => d.name.includes('رد_الوزارة')) && (await kids(A, nmIn)).docs.some((d) => d.name.includes('رد_الوزارة')) && (await kids(A, incRoot)).docs.some((d) => d.name.includes('رد_الوزارة')));
const detail = (await api('GET', `/api/lists/requests/${I.id}`, undefined, clerk)).data;
lv = await logVersions(I.id); lastCount = lv.length;
const issue = await api('POST', '/api/letter-issues', { issueKey: crypto.randomUUID(), title: 'مخاطبة رسمية للجهة', body: 'نرجو التكرم بالنظر في الطلب {{reference_number}}', requestId: I.id, ministryLinkId: detail.links[0].id }, A);
check('an official letter is issued', issue.status === 201 && issue.data.document_id, issue.data); await grew('إصدار الخطاب', 'letter');
const letterName = `${issue.data.tracking_number}.pdf`;
check('the letter is shown in the request file, the ministry «الصادر إليها» and «الصادر/<الوزارة>» (one stored file)', (await docIn(fileI, letterName)) && (await docIn(nmOut, letterName))?.id === issue.data.document_id && (await docIn(nmOutRoot, letterName))?.id === issue.data.document_id);
const copy = await api('POST', `/api/letter-issues/${issue.data.id}/copies`, {}, A, true);
check('a printed copy of the letter is issued and stored in the request file', copy.status === 200 && (await kids(A, fileI)).docs.some((d) => d.name.startsWith('الخطاب المطبوع')), copy.status); await grew('طباعة الخطاب', 'printed');
const disp = await api('POST', `/api/letter-issues/${issue.data.id}/dispatch`, { method: 'تسليم باليد', note: 'استلمه المندوب' }, A); await grew('الإرسال', 'sent');
const del = await api('POST', `/api/letter-issues/${issue.data.id}/delivery`, { file: tinyPdf }, A);
check('sending and delivery proof are recorded', disp.status === 200 && del.status === 200, [disp.data, del.data]); await grew('إثبات التسليم', 'delivered');
check('the delivery proof is stored in the request file and shown in the ministry «الصادر إليها»', (await kids(A, fileI)).docs.some((d) => d.name.includes('delivery')) && (await kids(A, nmOut)).docs.some((d) => d.name.includes('delivery')));
const fu1 = await api('PUT', `/api/letter-issues/${issue.data.id}/follow-up`, { dueOn: '2026-12-30' }, A); await grew('موعد المتابعة (1)', 'followup');
await new Promise((r) => setTimeout(r, 20)); const fu2 = await api('PUT', `/api/letter-issues/${issue.data.id}/follow-up`, { dueOn: '2027-01-15' }, A); await grew('موعد المتابعة (2)', 'followup');
check('both follow-up changes are separate steps (the first one is not lost)', fu1.status === 200 && fu2.status === 200 && (await sql(`SELECT count(*)::int n FROM request_steps WHERE request_id = $1 AND kind = 'followup'`, [I.id]))[0].n === 2);
const up = await api('POST', '/api/dms/upload?name=' + encodeURIComponent('رد الجهة.pdf'), Buffer.from('%PDF-1.4\nreply of the body\n%%EOF\n'), A);
const appr = await api('POST', '/api/corr/approve', { documentId: up.data.document?.id, direction: 'incoming', requestId: I.id, replyToOutgoing: [issue.data.document_id], number: 'IN-AS-1', receivedAt: new Date(Date.now() - 3600_000).toISOString() }, A);
check('the reply of the body is registered', up.status === 200 && appr.status === 200, [up.data, appr.data]); await grew('رد الجهة', 'reply');
check('the reply is shown in the request file, the ministry «الوارد منها والردود» and «الوارد»', (await docIn(fileI, 'رد الجهة.pdf')) && (await docIn(nmIn, 'رد الجهة.pdf')) && (await docIn(incRoot, 'رد الجهة.pdf')));
const link = (await api('GET', `/api/lists/requests/${I.id}`, undefined, clerk)).data.links[0];
const ml = await api('PUT', `/api/requests/${I.id}/ministries/${link.id}`, { dispatchStatus: 'completed', officialResponse: 'تمت الموافقة', actionNote: 'رد الجهة نهائي', expectedVersion: link.version }, clerk);
check('the ministry follow-up is updated', ml.status === 200, ml.data); await grew('تحديث متابعة الجهة', 'ministry');
const cur = (await api('GET', `/api/lists/requests/${I.id}`, undefined, clerk)).data.request;
const close = await api('PUT', `/api/requests/${I.id}`, { status: 'مكتمل', actionNote: 'تم الإنجاز', officialResponse: 'تم', expectedVersion: cur.version }, clerk);
check('the request is closed', close.status === 200, close.data); await grew('الإغلاق', 'closed');
const fin = await docIn(fileI, 'الملخص الختامي.pdf');
check('closing ⇒ a «الملخص الختامي» PDF in the request file (once)', fin && (await sql(`SELECT count(*)::int n FROM dms_documents WHERE name = 'الملخص الختامي.pdf' AND folder_id = $1`, [fileI]))[0].n === 1);
const syncAfter = await sig();
await run({ daily: false });
check('running the archive again after all these steps changes nothing', await sig() === syncAfter);
const allKinds = await stepKinds(I.id);
check('the step log covers: registered, status, assign, attachment, letter, printed, sent, delivered, followup ×2, reply, ministry, closed (time-ordered, with the employee name)', ['registered', 'status', 'assign', 'attachment', 'letter', 'printed', 'sent', 'delivered', 'followup', 'reply', 'ministry', 'closed'].every((k) => allKinds.includes(k)) && (await sql(`SELECT count(*)::int n FROM request_steps WHERE request_id = $1 AND actor_name <> ''`, [I.id]))[0].n >= 10, allKinds);
check('every older log version is still stored and distinct (immutable history of the file)', new Set(lv.map((x) => x.sha256)).size === lv.length && lv.every((x) => fs.existsSync(blobFile(x.sha256))), lv.length);
// delete / restore
const dl = await api('DELETE', `/api/requests/${I.id}`, undefined, A);
check('the request is deleted (moved to the trash)', dl.status === 200 && dl.data.trashedId, dl.data);
check('deleted ⇒ the request file, its documents and its links disappear from the folders (404)', (await api('GET', `/api/dms/browse?view=folder&folder=${fileI}`, undefined, A)).status === 404 && !(await docIn(ncReq, `${I.requestNumber}.pdf`)) && !(await docIn(nmIn, `${I.requestNumber}.pdf`)) && !(await kids(A, ncReq)).folders.some((f) => f.id === fileI));
const rs = await api('POST', `/api/trash/${dl.data.trashedId}/restore`, {}, A);
check('restore ⇒ the SAME file folder and documents come back (same ids), with «deleted» and «restored» steps', rs.status === 200 && (await kids(A, ncReq)).folders.some((f) => f.id === fileI) && (await docIn(fileI, 'سجل الخطوات.pdf')) && (await docIn(ncReq, `${I.requestNumber}.pdf`))?.id === pdfI.id && (await stepKinds(I.id)).includes('deleted') && (await stepKinds(I.id)).includes('restored'), [rs.data, await stepKinds(I.id)]);
check('after the restore the log has the extra versions and still exactly one log document', (await logVersions(I.id)).length > lastCount && (await sql(`SELECT count(*)::int n FROM dms_documents WHERE name = 'سجل الخطوات.pdf' AND folder_id = $1`, [fileI]))[0].n === 1);

// ================================================================ G) a failure while archiving never loses the step; the retry finishes it without duplicates
setFault('request-log');
const u3 = await api('PUT', `/api/requests/${O.id}`, { status: 'قيد التنفيذ', actionNote: 'خطوة أثناء تعطل الأرشفة', expectedVersion: O.version }, clerk);
const failedItem = (await sql(`SELECT status, attempts, last_error FROM archive_items WHERE kind = 'request' AND ref = $1`, [O.id]))[0]; const lvO = await logVersions(O.id);
check('forced failure: the business action succeeds, the step is saved, the item is «failed» with an attempt counter and the reason', u3.status === 200 && failedItem.status === 'failed' && failedItem.attempts >= 1 && failedItem.last_error.includes('تعطل') && (await stepKinds(O.id)).includes('status') && lvO.length === 1, [failedItem, lvO.length]);
setFault(null);
const rr = await run({ daily: false }); const lvO2 = await logVersions(O.id);
check('retry after the fault: the log shows the step (version 2), nothing is duplicated, the item is archived again', rr.data.report.requests >= 1 && lvO2.length === 2 && (await sql(`SELECT status FROM archive_items WHERE kind = 'request' AND ref = $1`, [O.id]))[0].status === 'archived' && (await sql(`SELECT count(*)::int n FROM dms_documents WHERE name = 'سجل الخطوات.pdf' AND folder_id = $1`, [await fileOf(O.id)]))[0].n === 1, rr.data.report);
setFault('citizen-card'); const nc2 = await mkCit(2); setFault(null);
const ci2 = (await sql(`SELECT status, attempts FROM archive_items WHERE kind = 'citizen' AND ref = $1`, [nc2.data.citizen.id]))[0];
check('forced failure while creating a citizen: the citizen is saved, the card item is «failed»', nc2.status === 200 && ci2.status === 'failed' && ci2.attempts >= 1, ci2);
await run({ daily: false });
check('retry: the card exists once, the item is archived', (await sql(`SELECT count(*)::int n FROM dms_documents WHERE name = 'بطاقة البيانات.pdf' AND title LIKE $1`, [`%${nc2.data.citizen.fullName}%`]))[0].n === 1 && (await sql(`SELECT status FROM archive_items WHERE kind = 'citizen' AND ref = $1`, [nc2.data.citizen.id]))[0].status === 'archived');
check('audit: automatic archive actions are recorded (folder creation, card update, step log)', (await sql(`SELECT count(DISTINCT action)::int n FROM audit_logs WHERE action IN ('إنشاء مجلد مواطن في الأرشيف','تحديث بطاقة مواطن في الأرشيف','إنشاء سجل خطوات طلب','تحديث سجل خطوات طلب','إصدار ملخص ختامي لطلب','إنشاء مجلد جهة في الأرشيف')`))[0].n >= 5);

// ================================================================ H) daily archive at 00:05 Cairo with an injected clock, catch-up of missed days, closing of a day
const R = (await sql(`SELECT to_char(now() AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD') d`))[0].d;
const addDay = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const at = async (day, hhmm) => (await sql(`SELECT to_char(((($1::date)::timestamp + $2::interval) AT TIME ZONE 'Africa/Cairo') AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') t`, [day, `${hhmm}:00`]))[0].t;
const epoch0 = Number((await sql(`SELECT extract(epoch FROM ($1::date)::timestamp AT TIME ZONE 'Africa/Cairo')::bigint e`, [R]))[0].e);
for (const [u, a, b, c, d] of [['clerk', 9 * 3600, 11 * 3600, 12 * 3600, 13 * 3600], ['reqonly', 10 * 3600, 12 * 3600 + 1800, 0, 0]]) {
  const uid = await empUid(u); const act = [[epoch0 + a, epoch0 + b], ...(c ? [[epoch0 + c, epoch0 + d]] : [])]; const sec = act.reduce((x, [s, e]) => x + e - s, 0);
  await sql(`INSERT INTO app_activity_days (employee_uid, local_day, active_seconds, idle_seconds, active_ranges, idle_ranges) VALUES ($1,$2,$3,0,$4::jsonb,'[]'::jsonb) ON CONFLICT (employee_uid, local_day) DO UPDATE SET active_seconds = $3, active_ranges = $4::jsonb`, [uid, R, sec, JSON.stringify(act)]);
}
const dailyItems = async (day) => sql(`SELECT kind, ref, status, document_id FROM archive_items WHERE kind LIKE 'daily-%' ${day ? `AND ref = '${day}'` : ''} ORDER BY kind, ref`);
setNow(await at(addDay(R, 1), '00:04')); const d0 = await run();
check('at 00:04 the previous day is NOT archived yet (nothing created)', d0.data.report.daily.created === 0 && (await dailyItems()).length === 0, d0.data.report.daily);
setNow(await at(addDay(R, 1), '00:05')); const d1 = await run();
check('at 00:05 (Cairo) the previous day is archived: three documents', d1.data.report.daily.created === 3 && (await dailyItems(R)).filter((x) => x.status === 'archived').length === 3, d1.data.report.daily);
const [Y, M] = R.split('-');
const repF = await pathTo(['التقارير اليومية', Y, M]); const stf = await pathTo(['حركة الموظفين', Y, M]); const sec = await pathTo(['السجل الأمني', Y, M]);
const repDoc = await docIn(repF, `${R}.pdf`); const stfDoc = await docIn(stf, `${R}.pdf`); const secDoc = await docIn(sec, `${R}.pdf`);
check('organised by year / month: «التقارير اليومية/YYYY/MM/YYYY-MM-DD.pdf» and the same for staff movement and the security log', repDoc && stfDoc && secDoc, [Y, M]);
check('the daily documents are final and locked', (await sql(`SELECT count(*)::int n FROM dms_documents WHERE id = ANY($1::uuid[]) AND locked AND status = 'final'`, [[repDoc.id, stfDoc.id, secDoc.id]]))[0].n === 3);
const figs = (await api('GET', `/api/archive-structure/day-figures?day=${R}`, undefined, A)).data; const t05 = (await api('GET', `/api/reports/activity?period=daily&date=${R}`, undefined, A)).data;
check('the daily figures equal the T05 activity report of that day (all employees)', figs.totals.activeSeconds === t05.totals.activeSeconds && figs.totals.activeSeconds === 2 * 3600 + 3600 + 2.5 * 3600 && figs.totals.observed === t05.totals.observedEmployees, [figs.totals, t05.totals]);
const shaDay = (await sql('SELECT sha256, version FROM dms_documents WHERE id = ANY($1::uuid[]) ORDER BY id', [[repDoc.id, stfDoc.id, secDoc.id]]));
setNow(await at(addDay(R, 3), '00:10')); const d2 = await run();
check('catch-up: the server was «down» for two days ⇒ the missed days (R+1, R+2) are made up, day R is not touched', d2.data.report.daily.created === 6 && (await dailyItems()).length === 9, d2.data.report.daily);
const d3 = await run();
check('running again creates nothing; closed days keep the same bytes and version', d3.data.report.daily.created === 0 && JSON.stringify(shaDay) === JSON.stringify(await sql('SELECT sha256, version FROM dms_documents WHERE id = ANY($1::uuid[]) ORDER BY id', [[repDoc.id, stfDoc.id, secDoc.id]])));
setFault('daily'); setNow(await at(addDay(R, 4), '00:05')); const d4 = await run();
check('forced failure of a daily archive: the day is «failed» with attempts, other work is not blocked', d4.data.report.daily.failed === 3 && (await dailyItems(addDay(R, 3))).every((x) => x.status === 'failed'), d4.data.report.daily);
setFault(null); const d5 = await run();
check('after the fault the day is created once (no duplicates)', d5.data.report.daily.created === 3 && (await sql(`SELECT count(*)::int n FROM dms_documents WHERE name = $1`, [`${addDay(R, 3)}.pdf`]))[0].n === 3);

// ================================================================ I) permissions: «حركة الموظفين» and «السجل الأمني» only for the owner and the system administrator; everything else follows the existing permissions
const rootsOf = async (t) => (await kids(t, null)).folders.map((f) => f.name);
const secRoot = await rootId('السجل الأمني'); const stfRoot = await rootId('حركة الموظفين');
const asOwner = await rootsOf(owner); const asBoss = await rootsOf(A); const asAdm = await rootsOf(arcadm);
check('the owner (role) and the system administrator see both owner-only folders', ['حركة الموظفين', 'السجل الأمني'].every((n) => asOwner.includes(n) && asBoss.includes(n)), [asOwner, asBoss]);
check('an ARCHIVE ADMINISTRATOR who is not the owner does not see them (listing)', !asAdm.includes('حركة الموظفين') && !asAdm.includes('السجل الأمني'), asAdm);
const probes = { folderRoot: (await api('GET', `/api/dms/browse?view=folder&folder=${secRoot}`, undefined, arcadm)).status, folderSub: (await api('GET', `/api/dms/browse?view=folder&folder=${sec}`, undefined, arcadm)).status, doc: (await api('GET', `/api/dms/documents/${secDoc.id}`, undefined, arcadm)).status,
  content: (await api('GET', `/api/dms/documents/${stfDoc.id}/content`, undefined, arcadm, true)).status, search: JSON.stringify((await api('GET', `/api/dms/search?q=${encodeURIComponent('السجل الأمني')}`, undefined, arcadm)).data).includes(secDoc.id),
  tree: JSON.stringify((await api('GET', '/api/dms/tree', undefined, arcadm)).data).includes(secRoot), global: JSON.stringify((await api('GET', '/api/search?q=' + encodeURIComponent('السجل الأمني'), undefined, arcadm)).data).includes(secDoc.id) };
check('…and gets 404 on the folder, the sub-folders, the documents (view / content), the global search and the tree', probes.folderRoot === 404 && probes.folderSub === 404 && probes.doc === 404 && probes.content === 404 && !probes.search && !probes.tree && !probes.global, probes);
check('the owner opens the documents (200)', (await api('GET', `/api/dms/documents/${secDoc.id}`, undefined, owner)).status === 200 && (await api('GET', `/api/dms/documents/${stfDoc.id}`, undefined, A)).status === 200);
check('the owner-only folders also carry an explicit ACL (role office_owner / super_admin)', (await sql(`SELECT count(*)::int n FROM dms_acl WHERE folder_id = ANY($1::uuid[])`, [[secRoot, stfRoot]]))[0].n === 4);
const asRep = await rootsOf(reports); const asArch = await rootsOf(archonly);
check('«التقارير اليومية» needs the reports permission; an account without it does not see it', asRep.includes('التقارير اليومية') && !asArch.includes('التقارير اليومية') && (await api('GET', `/api/dms/documents/${repDoc.id}`, undefined, archonly)).status === 404);
// citizens / ministries / requests
const cardDoc = (await docIn(await child(citRoot, `${c2.full_name} — ${c2.national_id}`), 'بطاقة البيانات.pdf'));
check('an account without «citizens.view» (archive only): no «المواطنون» / «الوزارات والجهات» / «الصادر» / «الوارد», and 404 on a citizen card, its folder and in the search', !asArch.some((n) => ['المواطنون', 'الوزارات والجهات', 'الصادر', 'الوارد'].includes(n))
  && (await api('GET', `/api/dms/documents/${cardDoc.id}`, undefined, archonly)).status === 404 && (await api('GET', `/api/dms/browse?view=folder&folder=${c2f}`, undefined, archonly)).status === 404 && !JSON.stringify((await api('GET', `/api/dms/search?q=${encodeURIComponent(c2.full_name)}`, undefined, archonly)).data).includes(cardDoc.id), asArch);
const citRoots = await rootsOf(citonly); const citReqKids = await kids(citonly, ncReq); const reqPdfAsCit = await api('GET', `/api/dms/documents/${pdfO.id}`, undefined, citonly); const logDoc = await docIn(await fileOf(O.id), 'سجل الخطوات.pdf');
check('an account that sees citizens but NOT requests: the citizen folder and card are visible, but no request file, no request PDF, no log (404, absent from lists / links / search)', citRoots.includes('المواطنون') && (await docIn(ncFolder, 'بطاقة البيانات.pdf', citonly)) && citReqKids.status === 200 && citReqKids.folders.length === 0 && citReqKids.docs.length === 0 && reqPdfAsCit.status === 404
  && (await api('GET', `/api/dms/documents/${logDoc.id}`, undefined, citonly)).status === 404 && (await api('GET', `/api/dms/browse?view=folder&folder=${await fileOf(O.id)}`, undefined, citonly)).status === 404
  && !JSON.stringify((await api('GET', `/api/dms/linked/request/${O.id}`, undefined, citonly)).data).includes(pdfO.id) && !JSON.stringify((await api('GET', `/api/dms/search?q=${encodeURIComponent(O.requestNumber)}`, undefined, citonly)).data).includes(pdfO.id), [citRoots, citReqKids.folders.length, reqPdfAsCit.status]);
check('the clerk (citizens + requests + archive) sees the request file, the log and the request PDF', (await kids(clerk, ncReq)).folders.some((f) => f.id === fileI) && (await api('GET', `/api/dms/documents/${logDoc.id}`, undefined, clerk)).status === 200 && (await api('GET', `/api/dms/documents/${pdfO.id}`, undefined, clerk)).status === 200);
check('an account with requests but without archive permission gets no archive at all', (await api('GET', '/api/dms/tree', undefined, reqonly)).status >= 400 && (await api('GET', '/api/archive-structure/status', undefined, clerk)).status >= 400 && (await api('POST', '/api/archive-structure/run', {}, clerk)).status >= 400);
check('the archive status / run routes need the archive administrator', (await api('GET', '/api/archive-structure/status', undefined, arcadm)).status === 200 && (await api('GET', `/api/archive-structure/day-figures?day=${R}`, undefined, arcadm)).status === 404);
check('the audit log never carries citizen data from the daily security PDF itself (it is built FROM the audit log only): no citizen national id in its title / name', !secDoc.title.includes('29'));

// ================================================================ J) e-form replies: one document per reply, per-section permissions
const typeOf = async (section) => (await sql('SELECT id FROM ef_types WHERE section = $1 ORDER BY sort LIMIT 1', [section]))[0].id;
const mapping = JSON.stringify([{ key: 'name', label: 'الاسم', header: 'الاسم', type: 'text', title: true, id: true }, { key: 'file', label: 'المرفق', header: 'المرفق', type: 'text' }, { key: 'note', label: 'ملاحظة', header: 'ملاحظة', type: 'longtext' }]);
for (const [fid, name, section] of [['ef-g', 'استمارة الخريجين الاصطناعية', 'graduates'], ['ef-c', 'استمارة الشكاوى الاصطناعية', 'complaints']]) await sql(`INSERT INTO ef_forms (id, type_id, name, spreadsheet_id, sheet_title, mapping) VALUES ($1,$2,$3,'sheet','Form',$4::jsonb)`, [fid, await typeOf(section), name, mapping]);
let n = 0; const mkSub = async (fid, section, nm) => { n++; await sql(`INSERT INTO ef_submissions (id, form_id, type_id, source_key, row_hash, source_row, source_ts, data, search_text) VALUES ($1,$2,$3,$4,'h1',$5,'2026-12-01 10:00',$6::jsonb,'')`, [`es-${n}`, fid, await typeOf(section), `k${n}`, n + 1, JSON.stringify({ name: nm, file: 'https://drive.google.com/open?id=ABC123', note: 'ملاحظة اصطناعية' })]); return `es-${n}`; };
const s1 = await mkSub('ef-g', 'graduates', 'خريج أول'); await mkSub('ef-g', 'graduates', 'خريج ثان'); const s3 = await mkSub('ef-c', 'complaints', 'شكوى أولى');
const e1 = await run({ daily: false });
check('e-form replies: each reply becomes ONE document under «الاستمارات الإلكترونية/<الاستمارة>/<السنة-الشهر>»', e1.data.report.submissions === 3 && (await sql(`SELECT count(*)::int n FROM archive_items WHERE kind = 'eform' AND status = 'archived'`))[0].n === 3, e1.data.report);
const efRoot = await rootId('الاستمارات الإلكترونية'); const gForm = await child(efRoot, 'استمارة الخريجين الاصطناعية'); const gMonth = (await kids(A, gForm)).folders[0];
check('the form folder holds a month folder with the reply PDFs', gMonth && /^\d{4}-\d{2}$/.test(gMonth.name) && (await kids(A, gMonth.id)).docs.length === 2, gMonth);
const sigE = await sig(); const e2 = await run({ daily: false });
check('syncing again (no new replies) archives nothing and changes nothing', e2.data.report.submissions === 0 && await sig() === sigE);
await sql(`UPDATE ef_submissions SET row_hash = 'h2', data = jsonb_set(data, '{note}', '"ملاحظة معدلة"'), version = version + 1 WHERE id = $1`, [s1]);
const e3 = await run({ daily: false }); const sdoc = (await sql(`SELECT document_id FROM archive_items WHERE kind = 'eform' AND ref = $1`, [s1]))[0].document_id;
check('an edited reply becomes a new VERSION of the same document (no second document)', e3.data.report.submissions === 1 && (await sql('SELECT count(*)::int n FROM dms_versions WHERE document_id = $1', [sdoc]))[0].n === 2 && (await sql(`SELECT count(*)::int n FROM dms_documents WHERE folder_id = $1`, [gMonth.id]))[0].n === 2);
const asEf = await kids(eformg, efRoot); const cForm = await child(efRoot, 'استمارة الشكاوى الاصطناعية'); const cDoc = (await sql(`SELECT document_id FROM archive_items WHERE kind = 'eform' AND ref = $1`, [s3]))[0].document_id;
check('per-section permission: a graduates reviewer sees the graduates form but gets 404 on the complaints folder and its reply', asEf.folders.some((f) => f.name === 'استمارة الخريجين الاصطناعية') && !asEf.folders.some((f) => f.name === 'استمارة الشكاوى الاصطناعية') && (await api('GET', `/api/dms/browse?view=folder&folder=${cForm}`, undefined, eformg)).status === 404 && (await api('GET', `/api/dms/documents/${cDoc}`, undefined, eformg)).status === 404 && (await api('GET', `/api/dms/documents/${sdoc}`, undefined, eformg)).status === 200);

console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
await pg.end(); process.exit(results.every(Boolean) ? 0 : 1);
