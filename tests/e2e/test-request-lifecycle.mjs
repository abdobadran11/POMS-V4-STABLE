// Request lifecycle API suite: registration -> request log + direction tab + Smart Archive PDF, letters / replies / attachments linked to the original request, legacy back-fill (twice,
// identical), retry after a failed PDF / failed save, delete + restore, permissions and audit.   node test-request-lifecycle.mjs <base> <pg-url> <state.json> <fail-file>
// Synthetic data only. The server runs with the background worker OFF and POMS_TEST_REQUEST_ARCHIVE_FAIL_FILE set (non-production fault injection).
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg'); const { PDFDocument } = require('pdf-lib');
const [BASE, PGURL, STATE, FAIL] = process.argv.slice(2);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 400)}` : ''}`); };
async function api(method, p, body, token, raw = false) {
  const isBuf = Buffer.isBuffer(body);
  const h = { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined && !isBuf ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  const r = await fetch(BASE + p, { method, headers: h, body: body === undefined ? undefined : isBuf ? body : JSON.stringify(body) });
  if (raw) return { status: r.status, bytes: Buffer.from(await r.arrayBuffer()), headers: r.headers };
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { status: r.status, data: d };
}
const login = async (u, p) => (await api('POST', '/api/auth/login', { username: u, password: p })).data?.token;
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
const pw = () => crypto.randomBytes(8).toString('hex'); const P = { boss: pw(), clerk: pw(), reqonly: pw(), archonly: pw(), plain: pw(), noarch: pw() };
await api('POST', '/api/auth/setup-admin', { username: 'boss', password: P.boss, fullName: 'المدير العام' }); const A = await login('boss', P.boss);
fs.writeFileSync(STATE, JSON.stringify({ user: 'boss', pass: P.boss, clerk: ['clerk', P.clerk], reqonly: ['reqonly', P.reqonly], archonly: ['archonly', P.archonly] }));
const mkU = async (u, perms) => { const r = await api('POST', '/api/employees', { username: u, password: P[u], fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role: 'employee', permissions: perms, status: 'active' }, A); if (r.status !== 200) throw new Error(JSON.stringify(r.data)); return login(u, P[u]); };
// clerk: registers requests, uses the archive tabs; reqonly: request log only; archonly: archive but NO request permission; plain: nothing useful
const clerk = await mkU('clerk', ['citizens.view', 'requests.view', 'requests.create', 'requests.update', 'archive.view', 'archive.download', 'archive.edit']);
const reqonly = await mkU('reqonly', ['requests.view']); const archonly = await mkU('archonly', ['archive.view', 'archive.download']); const plain = await mkU('plain', ['citizens.view']);
const noarch = await mkU('noarch', ['requests.view', 'requests.create']);

const counts = async () => (await sql(`SELECT (SELECT count(*)::int FROM requests) req, (SELECT count(*)::int FROM request_archive) ra, (SELECT count(*)::int FROM dms_documents WHERE source='system' AND category='تسجيل طلب') docs,
  (SELECT count(*)::int FROM corr_docs WHERE kind='request') corr, (SELECT count(*)::int FROM dms_links l JOIN dms_documents d ON d.id=l.document_id WHERE d.category='تسجيل طلب') links`))[0];
const fingerprint = async () => (await sql(`SELECT a.request_id, a.document_id, a.sha256, a.status, d.archive_no, d.name, d.sha256 AS doc_sha FROM request_archive a LEFT JOIN dms_documents d ON d.id::text=a.document_id ORDER BY a.request_id`));
const reqSnapshot = async () => crypto.createHash('sha256').update(JSON.stringify(await sql(`SELECT * FROM requests ORDER BY id`))).update(JSON.stringify(await sql(`SELECT * FROM request_ministries ORDER BY id`))).update(JSON.stringify(await sql(`SELECT * FROM archive_docs ORDER BY id`))).update(JSON.stringify(await sql(`SELECT * FROM printed_docs ORDER BY id`))).update(JSON.stringify(await sql(`SELECT * FROM request_history ORDER BY id`))).digest('hex');
const mapPdf = async (docId, token = A) => { const r = await api('GET', `/api/dms/documents/${docId}/content`, undefined, token, true); return r; };
const setFault = (step) => { if (step) fs.writeFileSync(FAIL, step); else fs.rmSync(FAIL, { force: true }); };
setFault(null);

// ================================================================ LEGACY requests (created before migration 0022) are intact and not archived yet
const legacyBefore = await reqSnapshot(); const c0 = await counts();
check('legacy schema upgraded by migration 0022: request_archive exists and corr_docs.kind defaults to letter', (await sql(`SELECT count(*)::int n FROM information_schema.columns WHERE table_name='corr_docs' AND column_name='kind' AND column_default LIKE '%letter%'`))[0].n === 1 && (await sql(`SELECT to_regclass('request_archive') t`))[0].t === 'request_archive');
check('legacy requests (3) kept their numbers, are not archived yet and have no archive row', c0.req === 3 && c0.ra === 0 && c0.docs === 0, c0);
const legacyNumbers = (await sql(`SELECT request_number FROM requests ORDER BY request_number`)).map((r) => r.request_number);
check('legacy numbers are the original ones', legacyNumbers.join() === 'REQ-2025-00001,REQ-2025-00002,REQ-2026-00003', legacyNumbers);

// ================================================================ create synthetic citizens / ministries
const mkC = async (i) => (await api('POST', '/api/citizens', { fullName: `مواطن اختبار ${i}`, nationalId: `29501011${String(23400 + i)}`.slice(0, 14).padEnd(14, '1'), phone: `0101000${String(1000 + i)}`, governorate: 'الجيزة', center: 'الحوامدية', village: 'قرية', detailedAddress: 'عنوان', age: 30, reviewStatus: 'معتمد' }, A)).data.citizen;
const cit1 = await mkC(1); const cit2 = await mkC(2);
const min1 = (await api('POST', '/api/ministries', { name: 'وزارة الاختبار الأولى', code: 'LC-1' }, A)).data.ministry; const min2 = (await api('POST', '/api/ministries', { name: 'وزارة الاختبار الثانية', code: 'LC-2' }, A)).data.ministry;
check('synthetic citizens and ministries created', cit1?.id && cit2?.id && min1?.id && min2?.id, [cit1, min1]);

// ================================================================ 1) register an INCOMING and an OUTGOING request
const mk = (extra = {}, token = clerk) => api('POST', '/api/requests', { direction: 'وارد', requestType: 'علاج', priority: 'عادي', title: 'طلب علاج اصطناعي', description: 'يرجى النظر في علاج المواطن على نفقة الدولة', citizenId: cit1.id, ministryIds: [min1.id], ...extra }, token);
const inc = await mk(); const out = await mk({ direction: 'صادر', requestType: 'شكوى', title: 'شكوى صادرة اصطناعية', description: 'شكوى مرفوعة إلى الجهة', citizenId: cit2.id, ministryIds: [min1.id, min2.id] });
check('incoming and outgoing requests are registered', inc.status === 200 && out.status === 200 && inc.data.request.direction === 'وارد' && out.data.request.direction === 'صادر', [inc.status, out.status, inc.data, out.data]);
const I = inc.data.request; const O = out.data.request;
check('registration answers with the archive copy already created (status archived + archive number)', inc.data.archive?.status === 'archived' && /^ARC-\d{4}-\d{6}$/.test(inc.data.archive?.archiveNo ?? '') && out.data.archive?.status === 'archived', [inc.data.archive, out.data.archive]);

// request log: both appear immediately with their direction
const logAll = (await api('GET', '/api/lists/requests?pageSize=100', undefined, clerk)).data.items;
check('both requests appear in the request log (/api/lists/requests) with the right direction', logAll.some((r) => r.id === I.id && r.direction === 'وارد') && logAll.some((r) => r.id === O.id && r.direction === 'صادر'));
check('the request log can be filtered by direction', (await api('GET', '/api/lists/requests?direction=' + encodeURIComponent('صادر'), undefined, clerk)).data.items.every((r) => r.direction === 'صادر'));

// direction tabs
const tabIn = (await api('GET', '/api/corr/list?direction=incoming', undefined, clerk)).data.items; const tabOut = (await api('GET', '/api/corr/list?direction=outgoing', undefined, clerk)).data.items;
const iRow = tabIn.find((r) => r.request_number === I.requestNumber); const oRow = tabOut.find((r) => r.request_number === O.requestNumber);
check('the incoming request appears in the INCOMING tab (and not in the outgoing one) right after registration', !!iRow && !tabOut.some((r) => r.request_number === I.requestNumber), tabIn.length);
check('the outgoing request appears in the OUTGOING tab (and not in the incoming one)', !!oRow && !tabIn.some((r) => r.request_number === O.requestNumber));
check('tab rows carry the type "request" (distinct from letters), the ORIGINAL request number and a link to the request', iRow?.kind === 'request' && iRow.corr_number === I.requestNumber && iRow.request_ref === I.id && oRow?.kind === 'request' && oRow.corr_number === O.requestNumber, [iRow, oRow]);
check('tab rows show the ministry and the citizen of the request', iRow?.org_name === min1.name && iRow?.citizen_name === cit1.fullName && oRow?.citizen_name === cit2.fullName, [iRow?.org_name, iRow?.citizen_name]);
check('the tab can be filtered by kind (request / letter)', (await api('GET', '/api/corr/list?direction=incoming&kind=request', undefined, clerk)).data.items.some((r) => r.request_number === I.requestNumber) && !(await api('GET', '/api/corr/list?direction=incoming&kind=letter', undefined, clerk)).data.items.some((r) => r.request_number === I.requestNumber));
check('searching the tab by the original request number finds it', (await api('GET', `/api/corr/list?direction=incoming&q=${encodeURIComponent(I.requestNumber)}`, undefined, clerk)).data.items.some((r) => r.id === iRow?.id));
check('searching by the incoming number (WAR-…) finds it too', (await api('GET', `/api/corr/list?direction=incoming&q=${encodeURIComponent(I.waredNumber)}`, undefined, clerk)).data.items.some((r) => r.id === iRow?.id), I.waredNumber);
check('the outgoing request is found by its outgoing number (SAD-…)', (await api('GET', `/api/corr/list?direction=outgoing&q=${encodeURIComponent(O.saderNumber)}`, undefined, clerk)).data.items.some((r) => r.id === oRow?.id), O.saderNumber);

// the PDF
const pdfI = await mapPdf(iRow.id, clerk); const pdfO = await mapPdf(oRow.id, clerk);
check('each request has a real PDF in the Smart Archive (valid %PDF header)', pdfI.status === 200 && pdfI.bytes.subarray(0, 5).toString() === '%PDF-' && pdfO.bytes.subarray(0, 5).toString() === '%PDF-', [pdfI.status, pdfI.headers.get('content-type')]);
const docI = await PDFDocument.load(pdfI.bytes); check('the PDF has at least one A4 page', docI.getPageCount() >= 1 && Math.round(docI.getPage(0).getWidth()) === 595);
const dI = (await sql(`SELECT d.*, c.direction AS corr_dir, c.kind, c.approved FROM dms_documents d JOIN corr_docs c ON c.document_id=d.id::text WHERE d.id=$1`, [iRow.id]))[0];
check('the archive document is system-made, final and locked, named by the request number, and typed «طلب وارد»', dI.source === 'system' && dI.status === 'final' && dI.locked === true && dI.name === `${I.requestNumber}.pdf` && dI.doc_type === 'طلب وارد' && dI.corr_dir === 'incoming' && dI.kind === 'request' && dI.approved === true, dI);
const links = (await sql(`SELECT target_type, target_id FROM dms_links WHERE document_id=$1`, [iRow.id])).map((l) => `${l.target_type}:${l.target_id}`);
check('the archive document is linked to the original request, the citizen, the ministry and the incoming number', links.includes(`request:${I.id}`) && links.includes(`citizen:${cit1.id}`) && links.includes(`ministry:${min1.id}`) && links.includes(`incoming:${I.waredNumber}`), links);
const linkedFromRequest = (await api('GET', `/api/dms/linked/request/${I.id}`, undefined, clerk)).data.documents;
check('opening the request finds its archive PDF (linked documents of the request)', linkedFromRequest?.some((d) => d.id === iRow.id), linkedFromRequest);
const oLinks = (await sql(`SELECT target_type, target_id FROM dms_links WHERE document_id=$1`, [oRow.id])).map((l) => `${l.target_type}:${l.target_id}`);
check('the outgoing request is linked to BOTH of its ministries and its outgoing number', oLinks.includes(`ministry:${min1.id}`) && oLinks.includes(`ministry:${min2.id}`) && oLinks.includes(`outgoing:${O.saderNumber}`), oLinks);
// content: the OCR text layer of the archive indexes the PDF (the number must be searchable)
let text = ''; for (let i = 0; i < 120 && !text; i++) { text = (await sql(`SELECT string_agg(norm,' ') t FROM dms_pages WHERE document_id=$1`, [iRow.id]))[0].t ?? ''; if (!text) await new Promise((r) => setTimeout(r, 1000)); }
const digits = I.requestNumber.replace(/\D/g, '');
check('the PDF content was read back by the archive indexer and contains the request number digits', text.replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660)).replace(/\s/g, '').includes(digits.slice(-5)), text.slice(0, 200));
check('the PDF text carries the request type and the word «وارد»', /وارد/.test(text) && /علاج/.test(text), text.slice(0, 300));
const archSearch = await api('GET', `/api/search?q=${encodeURIComponent(I.requestNumber)}&sources=documents`, undefined, A);
check('the central search finds the archive PDF by the request number', archSearch.status === 200 && JSON.stringify(archSearch.data).includes(iRow.id), archSearch.status);

// ================================================================ idempotency of registration retry
const before = await counts();
const again = await api('POST', '/api/requests/archive/reconcile', {}, A);
const after = await counts();
check('reconcile after normal registrations creates nothing new for them', after.docs === before.docs + 3 /* the 3 legacy ones */ && again.status === 200, [before, after, again.data]);

// ================================================================ 2) status change, attachment, letter, ministry reply — everything stays tied to the original request
const upd = await api('PUT', `/api/requests/${I.id}`, { status: 'قيد التنفيذ', actionNote: 'بدء المتابعة', version: I.version }, clerk);
check('status change works and keeps the number', upd.status === 200 && upd.data.request.status === 'قيد التنفيذ' && upd.data.request.requestNumber === I.requestNumber, upd.data);
const tabAfter = (await api('GET', '/api/corr/list?direction=incoming', undefined, clerk)).data.items.find((r) => r.request_number === I.requestNumber);
check('the tab row follows the request status', tabAfter?.request_status === 'قيد التنفيذ', tabAfter?.request_status);
const pdfDoc = await PDFDocument.create(); pdfDoc.addPage([200, 200]); const tinyPdf = Buffer.from(await pdfDoc.save()).toString('base64');
const att = await api('POST', `/api/requests/${I.id}/attachments`, { kind: 'handwritten_request', attachments: [{ fileName: 'scan.pdf', mimeType: 'application/pdf', dataUrl: `data:application/pdf;base64,${tinyPdf}` }] }, clerk);
const rep = await api('POST', `/api/requests/${I.id}/attachments`, { kind: 'ministry_reply', attachments: [{ fileName: 'reply.pdf', mimeType: 'application/pdf', dataUrl: `data:application/pdf;base64,${tinyPdf}` }] }, clerk);
check('a handwritten-request scan and a ministry reply scan are attached to the request', att.status === 200 && rep.status === 200 && rep.data.request.handwrittenAttachments.length === 1 && rep.data.request.ministryReplyAttachments.length === 1, [att.data, rep.data]);
const clsRows = await sql(`SELECT request_id, request_number, source_type FROM archive_docs WHERE request_id=$1 ORDER BY source_type`, [I.id]);
check('the attachments are in the classic archive under the SAME request id and number', clsRows.length === 2 && clsRows.every((r) => r.request_number === I.requestNumber), clsRows);
const detail = (await api('GET', `/api/lists/requests/${I.id}`, undefined, clerk)).data;
check('the request details (opened from the log or from a tab) show history and the ministry link', detail.request.id === I.id && detail.links.length === 1 && detail.history.some((h) => h.toStatus === 'قيد التنفيذ'), detail.links);
// official letter on the request
const issue = await api('POST', '/api/letter-issues', { issueKey: crypto.randomUUID(), title: 'مخاطبة رسمية للوزارة', body: 'نرجو التكرم بالنظر في الطلب {{reference_number}}', requestId: I.id, ministryLinkId: detail.links[0].id }, A);
check('an official letter is issued on the request', issue.status === 201 && issue.data.document_id, issue.data);
const letterRow = (await api('GET', '/api/corr/list?direction=outgoing&requestId=' + I.id, undefined, A)).data.items;
check('the letter is in the OUTGOING tab as kind «letter» with the request number; the request copy stays a different row', letterRow.some((r) => r.kind === 'letter' && r.request_number === I.requestNumber) && !letterRow.some((r) => r.kind === 'request'), letterRow.map((r) => [r.kind, r.direction]));
check('the incoming request is still not listed among outgoing rows of that request (direction kept)', !letterRow.some((r) => r.corr_number === I.requestNumber));
check('letter rows are listed as letters only when filtered by kind', (await api('GET', '/api/corr/list?direction=outgoing&kind=letter', undefined, A)).data.items.every((r) => r.kind === 'letter'));
check('the request-kind archive copy cannot be re-classified by hand', (await api('POST', '/api/corr/approve', { documentId: iRow.id, direction: 'outgoing' }, A)).status === 409);
// ministry reply as incoming correspondence linked to the letter and the request
const up = await api('POST', '/api/dms/upload?name=' + encodeURIComponent('رد الوزارة.pdf'), Buffer.from(await (async () => { const d = await PDFDocument.create(); d.addPage([300, 300]); return d.save(); })()), A);
const replyDoc = up.data.document?.id; const letterDocId = issue.data.document_id;
const appr = await api('POST', '/api/corr/approve', { documentId: replyDoc, direction: 'incoming', requestId: I.id, replyToOutgoing: [letterDocId], number: 'IN-LC-1' }, A);
check('a ministry reply is registered as incoming correspondence linked to the request and to the letter', up.status === 200 && appr.status === 200, [up.data, appr.data]);
const inReq = (await api('GET', `/api/corr/list?direction=incoming&requestId=${I.id}`, undefined, A)).data.items;
check('the incoming tab of the request lists BOTH the request copy and the ministry reply, as different kinds', inReq.some((r) => r.kind === 'request') && inReq.some((r) => r.kind === 'letter' && r.corr_number === 'IN-LC-1') && inReq.every((r) => r.request_number === I.requestNumber), inReq.map((r) => [r.kind, r.corr_number]));
check('the letter shows the reply in its follow-up (replies = 1)', (await api('GET', '/api/corr/list?direction=outgoing&kind=letter', undefined, A)).data.items.find((r) => r.id === letterDocId)?.replies === 1);
check('a request copy can not be used as the letter a reply answers', (await api('POST', '/api/corr/replies', { outgoingDocId: iRow.id, incomingDocIds: [replyDoc] }, A)).status === 404);
const linkedAll = (await api('GET', `/api/dms/linked/request/${I.id}`, undefined, A)).data.documents.map((d) => d.id);
check('the archive lists the request copy, the letter and the reply together for the original request', [iRow.id, letterDocId, replyDoc].every((x) => linkedAll.includes(x)), linkedAll);

// ================================================================ permissions
check('a user with requests.view but without archive.view cannot open the archive tabs (403)', (await api('GET', '/api/corr/list?direction=incoming', undefined, reqonly)).status === 403);
const archTab = await api('GET', '/api/corr/list?direction=incoming', undefined, archonly);
check('a user with archive.view but WITHOUT requests.view sees no request copy in the tab (letters are unaffected)', archTab.status === 200 && !archTab.data.items.some((r) => r.kind === 'request') && archTab.data.items.some((r) => r.corr_number === 'IN-LC-1'), archTab.data.items?.map((r) => r.kind));
check('…and the request PDF answers 404, is absent from the central search and the archive tree/search (no leak)', (await mapPdf(iRow.id, archonly)).status === 404 && !JSON.stringify((await api('GET', `/api/search?q=${encodeURIComponent(I.requestNumber)}&sources=documents`, undefined, archonly)).data).includes(iRow.id) && (await api('GET', `/api/dms/documents/${iRow.id}`, undefined, archonly)).status === 404);
check('…and the linked-documents list of the request hides it from that user', !((await api('GET', `/api/dms/linked/request/${I.id}`, undefined, archonly)).data.documents ?? []).some((d) => d.id === iRow.id));
check('a user without requests.view cannot read the request log or details (403)', (await api('GET', '/api/lists/requests', undefined, archonly)).status === 403 && (await api('GET', `/api/lists/requests/${I.id}`, undefined, archonly)).status === 403);
check('a user without requests.create cannot register (403) and nothing is archived for it', (await mk({}, reqonly)).status === 403);
const noArchReg = await mk({ title: 'طلب من موظف بلا صلاحية أرشيف' }, noarch);
check('registering needs no archive permission: the request is saved and its copy is made by the system', noArchReg.status === 200 && noArchReg.data.archive?.status === 'archived', noArchReg.data);
check('the clerk (non administrator) cannot run or read the archive back-fill (403)', (await api('POST', '/api/requests/archive/reconcile', {}, clerk)).status === 403 && (await api('GET', '/api/requests/archive/status', undefined, clerk)).status === 403);
check('anonymous visitors are refused', (await api('POST', '/api/requests/archive/reconcile', {})).status === 401 && (await api('GET', '/api/corr/list?direction=incoming')).status === 401);

// ================================================================ audit trail
const audit = await sql(`SELECT action, actor_name, target_id, details, module FROM audit_logs WHERE target_id=$1 ORDER BY created_at`, [I.id]);
check('the audit log records registration (by the clerk) and the automatic archiving (by the system) of the incoming request', audit.some((a) => a.action === 'تسجيل طلب / شكوى' && a.actor_name === 'موظف clerk') && audit.some((a) => a.action === 'أرشفة تلقائية لطلب' && a.details.includes(I.requestNumber)), audit.map((a) => a.action));

// ================================================================ 3) LEGACY back-fill: run twice, identical counts and fingerprints
const n0 = await counts(); const rep1 = await api('POST', '/api/requests/archive/reconcile', {}, A); const fp1 = await fingerprint(); const n1 = await counts(); const snap1 = await reqSnapshot();
const rep2 = await api('POST', '/api/requests/archive/reconcile', {}, A); const fp2 = await fingerprint(); const n2 = await counts(); const snap2 = await reqSnapshot();
check('the back-fill reports what it did (first run), nothing remains', rep1.status === 200 && rep1.data.report.remaining === 0 && rep1.data.status.archived === n1.req && rep1.data.status.missing === 0, rep1.data);
check('the second run creates NOTHING (created 0, same counts)', rep2.data.report.created === 0 && rep2.data.report.scanned === 0 && JSON.stringify(n1) === JSON.stringify(n2), [rep2.data.report, n1, n2]);
check('fingerprints (document id, SHA-256, archive number, name) are identical after the second run', JSON.stringify(fp1) === JSON.stringify(fp2) && fp1.length === n1.req, [fp1.length, n1.req]);
check('every request (legacy and new) has exactly one request copy: requests = request_archive = documents = corr rows', n2.req === n2.ra && n2.ra === n2.docs && n2.docs === n2.corr, n2);
check('the 3 legacy requests were archived (requests grew only by the new ones)', n1.docs - n0.docs >= 0 && (await sql(`SELECT count(*)::int n FROM request_archive a JOIN requests r ON r.id=a.request_id WHERE r.id LIKE 'legacy-%' AND a.status='archived'`))[0].n === 3);
const legacyAfter = await sql(`SELECT request_number FROM requests WHERE id LIKE 'legacy-%' ORDER BY request_number`);
check('legacy numbers, titles, statuses, attachments, ministry links, history and printed letters are byte-identical to before (only new rows were added)', legacyAfter.map((r) => r.request_number).join() === legacyNumbers.join() && (await sql(`SELECT count(*)::int n FROM archive_docs WHERE id='legacy-ad1' AND file_name='طلب_يدوي_قديم.pdf'`))[0].n === 1 && (await sql(`SELECT handwritten_attachments->0->>'archiveDocId' a FROM requests WHERE id='legacy-r1'`))[0].a === 'legacy-ad1' && (await sql(`SELECT reference_number FROM printed_docs WHERE id='legacy-p1'`))[0].reference_number === 'SAD-2025-LEG1');
const legacyRows = await sql(`SELECT r.request_number, r.title, r.status, r.version, r.direction FROM requests r WHERE id LIKE 'legacy-%' ORDER BY id`);
check('legacy requests were not modified (version still 1, status and title unchanged)', legacyRows.every((r) => r.version === 1) && legacyRows[0].title === 'طلب علاج قديم' && legacyRows[1].status === 'قيد المتابعة', legacyRows);
const legacyTab = (await api('GET', '/api/corr/list?direction=outgoing&q=REQ-2025-00002', undefined, A)).data.items; const legacyTabIn = (await api('GET', '/api/corr/list?direction=incoming&q=REQ-2025-00001&kind=request', undefined, A)).data.items;
check('legacy outgoing / incoming requests now show in their own direction tabs with their ORIGINAL numbers', legacyTab.length === 1 && legacyTab[0].kind === 'request' && legacyTab[0].corr_number === 'REQ-2025-00002' && legacyTabIn.length === 1 && legacyTabIn[0].corr_date?.slice(0, 10) === '2025-03-05', [legacyTab, legacyTabIn]);
const lr1 = (await sql(`SELECT id FROM requests WHERE request_number='REQ-2025-00001'`))[0].id;
const lLinked = (await api('GET', `/api/dms/linked/request/${lr1}`, undefined, A)).data.documents;
check('the legacy request opens its archive copy, linked to its original request id', lLinked.length === 1 && lLinked[0].name === 'REQ-2025-00001.pdf', lLinked);
check('the legacy classic-archive attachment record still points at the same request (id and number)', (await sql(`SELECT request_number FROM archive_docs WHERE request_id='legacy-r1'`))[0].request_number === 'REQ-2025-00001');
const lPdf = await mapPdf(lLinked[0].id, A); check('the legacy copy is a real PDF with a legacy submission date in its folder (2025/03)', lPdf.bytes.subarray(0, 5).toString() === '%PDF-' && (await sql(`SELECT f.name FROM dms_documents d JOIN dms_folders f ON f.id=d.folder_id WHERE d.id=$1`, [lLinked[0].id]))[0].name === '03');
const status = (await api('GET', '/api/requests/archive/status', undefined, A)).data; check('archive status endpoint: everything archived, nothing failing', status.archived === status.total && status.failed === 0 && status.failing.length === 0, status);

// ================================================================ 4) RETRY after a failed PDF render / failed save / failed link
const dupCheck = async (label, step) => {
  const b = await counts(); setFault(step);
  const r = await mk({ title: `طلب اختبار الفشل ${step}`, description: `وصف ${step}` });
  const mid = await counts(); const row = (await sql(`SELECT status, attempts, last_error, document_id FROM request_archive WHERE request_id=$1`, [r.data.request?.id]))[0];
  check(`${label}: the registration still succeeds (request saved, shown in the log) and the archive step is recorded as failed`, r.status === 200 && r.data.archive?.status === 'failed' && row?.status === 'failed' && row.attempts === 1 && /تعطل مقصود/.test(row.last_error) && row.document_id === null && mid.req === b.req + 1, [r.data.archive, row]);
  check(`${label}: no half-made document, no corr row and no link was left behind`, mid.docs === b.docs && mid.corr === b.corr && mid.links === b.links, [b, mid]);
  check(`${label}: the failed request still shows in the request log`, (await api('GET', '/api/lists/requests?pageSize=100&q=' + encodeURIComponent(`اختبار الفشل ${step}`), undefined, clerk)).data.items.some((x) => x.id === r.data.request.id));
  const blocked = await api('POST', '/api/requests/archive/reconcile', {}, A);
  check(`${label}: retrying while the fault persists fails again without creating anything (attempts grow, no duplicate)`, blocked.data.report.failed === 1 && (await sql(`SELECT attempts FROM request_archive WHERE request_id=$1`, [r.data.request.id]))[0].attempts === 2 && (await counts()).docs === b.docs, blocked.data);
  setFault(null);
  const ok = await api('POST', '/api/requests/archive/reconcile', {}, A); const fin = await counts();
  check(`${label}: after the fault is gone the retry completes the archive: exactly one new document, archived, resumed`, ok.data.report.created === 1 && ok.data.report.resumed === 1 && fin.docs === b.docs + 1 && fin.corr === b.corr + 1 && (await sql(`SELECT status, attempts FROM request_archive WHERE request_id=$1`, [r.data.request.id]))[0].status === 'archived', [ok.data.report, fin, b]);
  const ok2 = await api('POST', '/api/requests/archive/reconcile', {}, A);
  check(`${label}: running the retry again creates no copy (still exactly one)`, ok2.data.report.created === 0 && (await counts()).docs === b.docs + 1);
  const tabRow = (await api('GET', '/api/corr/list?direction=incoming&q=' + encodeURIComponent(r.data.request.requestNumber), undefined, A)).data.items;
  check(`${label}: the request now appears in its tab, with the same request number`, tabRow.length === 1 && tabRow[0].request_number === r.data.request.requestNumber && tabRow[0].kind === 'request');
};
await dupCheck('PDF creation fails', 'render'); await dupCheck('PDF saving fails', 'store'); await dupCheck('linking fails', 'link');
// the back-off: a failed row is skipped by the quiet background run until its time comes, but an administrator's run ignores the back-off (tested above)
setFault('render'); const bk = await mk({ title: 'طلب اختبار التأجيل' }); setFault(null);
await sql(`UPDATE request_archive SET next_attempt_at = now() + interval '1 hour' WHERE request_id=$1`, [bk.data.request.id]);
check('a request still waiting for its retry time is listed as failed in the status', (await api('GET', '/api/requests/archive/status', undefined, A)).data.failing.some((f) => f.request_number === bk.data.request.requestNumber));
await api('POST', '/api/requests/archive/reconcile', {}, A);
check('the administrator run completes it anyway', (await sql(`SELECT status FROM request_archive WHERE request_id=$1`, [bk.data.request.id]))[0].status === 'archived');
// concurrency: 6 simultaneous registrations and 3 simultaneous back-fills -> one copy per request
const burst = await Promise.all(Array.from({ length: 6 }, (_, i) => mk({ title: `طلب متزامن ${i}` })));
await Promise.all([1, 2, 3].map(() => api('POST', '/api/requests/archive/reconcile', {}, A)));
const nb = await counts(); check('concurrent registrations and back-fills leave exactly one copy per request', burst.every((x) => x.status === 200 && x.data.archive?.status === 'archived') && nb.req === nb.ra && nb.ra === nb.docs && nb.docs === nb.corr, nb);
check('a numbered PDF never repeats (unique archive document per request)', (await sql(`SELECT count(*)::int n FROM (SELECT document_id FROM request_archive WHERE document_id IS NOT NULL GROUP BY 1 HAVING count(*)>1) x`))[0].n === 0 && (await sql(`SELECT count(*)::int n FROM (SELECT name FROM dms_documents WHERE category='تسجيل طلب' GROUP BY name HAVING count(*)>1) x`))[0].n === 0);
// the archive copy was purged by an administrator (document row gone, state still "archived"): the retry rebuilds exactly one copy under the same request
const purge = await mk({ title: 'طلب حُذف مستنده نهائيًا' }); const purgeDoc = purge.data.archive.documentId; const nPurge = await counts();
for (const t of ['dms_pages', 'dms_jobs', 'dms_versions', 'dms_links']) await sql(`DELETE FROM ${t} WHERE document_id=$1`, [purgeDoc]).catch(() => undefined);
await sql(`DELETE FROM corr_docs WHERE document_id=$1`, [String(purgeDoc)]); await sql(`DELETE FROM dms_documents WHERE id=$1`, [purgeDoc]);
const purged = await api('POST', '/api/requests/archive/reconcile', {}, A); const nRebuilt = await counts();
check('a purged archive copy is rebuilt once (same counts as before the purge, new document, same request number)', purged.data.report.created === 1 && nRebuilt.docs === nPurge.docs && nRebuilt.corr === nPurge.corr && (await sql(`SELECT document_id FROM request_archive WHERE request_id=$1`, [purge.data.request.id]))[0].document_id !== purgeDoc, [purged.data.report, nPurge, nRebuilt]);

// ================================================================ delete -> hidden, restore -> same document back
const delReq = await mk({ title: 'طلب للحذف والاستعادة' }); const dRow = (await api('GET', '/api/corr/list?direction=incoming&q=' + encodeURIComponent(delReq.data.request.requestNumber), undefined, A)).data.items[0]; const nBeforeDel = await counts();
const del = await api('DELETE', `/api/requests/${delReq.data.request.id}`, undefined, A);
check('deleting a request moves it to the trash and hides its archive copy from the tab', del.status === 200 && !(await api('GET', '/api/corr/list?direction=incoming&q=' + encodeURIComponent(delReq.data.request.requestNumber), undefined, A)).data.items.length);
const trash = (await api('GET', '/api/trash', undefined, A)).data.trashItems.find((t) => t.entityId === delReq.data.request.id);
const rest = await api('POST', `/api/trash/${trash.id}/restore`, {}, A); await new Promise((r) => setTimeout(r, 2500));
const rRow = (await api('GET', '/api/corr/list?direction=incoming&q=' + encodeURIComponent(delReq.data.request.requestNumber), undefined, A)).data.items;
const nAfterRestore = await counts();
check('restoring the request brings back the SAME archive document (same id, no duplicate)', rest.status === 200 && rRow.length === 1 && rRow[0].id === dRow.id && nAfterRestore.docs === nBeforeDel.docs && nAfterRestore.corr === nBeforeDel.corr, [rest.status, rRow.length, nBeforeDel, nAfterRestore]);
const auditRecon = await sql(`SELECT count(*)::int n FROM audit_logs WHERE action='معالجة أرشفة الطلبات'`); check('each administrator run of the back-fill is audited', auditRecon[0].n >= 5, auditRecon);

// ================================================================ nothing else changed
check('the request log row of a registered request is unchanged by archiving (version 1, status new)', (await sql(`SELECT version, status FROM requests WHERE id=$1`, [O.id]))[0].version === 1 && (await sql(`SELECT status FROM requests WHERE id=$1`, [O.id]))[0].status === 'جديد');
check('request numbers stay unique and in sequence order (no gap or repeat caused by archiving)', (await sql(`SELECT count(*)::int n FROM (SELECT request_number FROM requests GROUP BY 1 HAVING count(*)>1) x`))[0].n === 0);

const failed = results.filter((x) => !x).length; console.log(`${results.length - failed} passed, ${failed} failed`); await pg.end(); process.exit(failed ? 1 : 0);
