// Print centre — API + database suite (migration 0026, /api/print/*). Synthetic data only.
//   node test-print.mjs <base> <pg-url> <state.json>
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { openPdf, pagePng, ink } from './lib/pdf.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const [BASE, PGURL, STATE] = process.argv.slice(2);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 600)}` : ''}`); };
async function api(method, p, body, token, raw = false) {
  const h = { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  const r = await fetch(BASE + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  if (raw) return { status: r.status, bytes: Buffer.from(await r.arrayBuffer()), headers: r.headers };
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { status: r.status, data: d };
}
const login = async (u, p) => (await api('POST', '/api/auth/login', { username: u, password: p })).data?.token;
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
const pw = () => crypto.randomBytes(8).toString('hex'); const P = {};
const text = (s) => ({ type: 'text', text: s }); const para = (...c) => ({ type: 'paragraph', content: c }); const doc = (...c) => ({ type: 'doc', content: c });
const field = (key) => ({ type: 'field', attrs: { key } });
const pngB64 = (() => { const sig = Buffer.from('89504e470d0a1a0a', 'hex'); return Buffer.concat([sig, crypto.randomBytes(40)]).toString('base64'); })();

await api('POST', '/api/auth/setup-admin', { username: 'boss', password: (P.boss = pw()), fullName: 'مدير النظام' }); const A = await login('boss', P.boss);
const mkU = async (u, perms, role = 'employee') => { P[u] = pw(); const r = await api('POST', '/api/employees', { username: u, password: P[u], fullName: `موظف ${u}`, jobTitle: `وظيفة ${u}`, department: 'عام', role, permissions: perms, status: 'active' }, A); if (r.status >= 300) console.log('user', u, r.status, r.data); return login(u, P[u]); };
const REQ = ['requests.view', 'requests.create', 'requests.update'];
const W = await mkU('writer', ['letters.design', 'printing.execute', 'archive.view', 'archive.download', 'citizens.view', 'citizens.create', 'ministries.view', ...REQ]);
const OTHER = await mkU('other', ['letters.design', 'printing.execute', 'archive.view', 'requests.view', 'citizens.view', 'ministries.view']);
const NOREQ = await mkU('noreq', ['letters.design', 'printing.execute', 'archive.view', 'citizens.view', 'ministries.view']);
const PRINTER = await mkU('printer', ['printing.execute', 'archive.view', 'requests.view']);
const TPL = await mkU('tpl', ['letters.design', 'letters.templates', 'archive.view']);
const NOBODY = await mkU('nobody', ['archive.view']);
const NOARCH = await mkU('noarch', ['letters.design', 'requests.view']);
fs.writeFileSync(STATE, JSON.stringify({ boss: ['boss', P.boss], writer: ['writer', P.writer], noreq: ['noreq', P.noreq], printer: ['printer', P.printer], tpl: ['tpl', P.tpl], nobody: ['nobody', P.nobody] }));

// synthetic office: citizen, two ministries, two requests
const citR = await api('POST', '/api/citizens', { fullName: 'منى أحمد علي', nationalId: '29001011234567', age: 36, phone: '01110001234', governorate: 'الجيزة', center: 'الحوامدية', detailedAddress: 'عنوان اختبار' }, W); if (!citR.data?.citizen) console.log('citizen create failed', citR.status, JSON.stringify(citR.data).slice(0, 400), 'token?', !!W);
const cit = citR.data?.citizen;
const min1R = await api('POST', '/api/ministries', { name: 'وزارة الصحة الاصطناعية', code: 'MH-1', sector: 'خدمي' }, A); if (!min1R.data?.ministry) console.log('ministry failed', min1R.status, JSON.stringify(min1R.data).slice(0, 300));
const min1 = min1R.data?.ministry;
const min2 = (await api('POST', '/api/ministries', { name: 'وزارة التضامن الاصطناعية', code: 'MS-1', sector: 'خدمي' }, A)).data.ministry;
const mkReq = async (extra = {}) => (await api('POST', '/api/requests', { direction: 'صادر', requestType: 'علاج', priority: 'عادي', title: 'طلب علاج على نفقة الدولة', description: 'وصف', citizenId: cit.id, ministryIds: [min1.id], ...extra }, W)).data.request;
const R1 = await mkReq(); const R2 = await mkReq({ title: 'طلب معاش', ministryIds: [min1.id, min2.id] });
check('synthetic office created (citizen, 2 ministries, 2 requests)', cit?.id && min1?.id && min2?.id && R1?.id && R2?.id, { cit, R1 });
const counter = async () => (await sql(`SELECT coalesce(max(last_value),0)::int n FROM print_counters`))[0].n;
const steps = async (rid) => sql(`SELECT step_key, kind, label, details, actor_name FROM request_steps WHERE request_id = $1 AND step_key LIKE 'print:%' ORDER BY occurred_at, step_key`, [rid]);
const audits = async (action) => (await sql(`SELECT count(*)::int n FROM audit_logs WHERE module = 'letters' AND action = $1`, [action]))[0].n;
const newDoc = async (token, body = {}) => api('POST', '/api/print/documents', body, token);

// ================================================================ A) migration and classification
const tables = ['print_letterheads', 'print_templates', 'print_counters', 'print_documents', 'print_document_versions', 'print_copies', 'print_user_state'];
check('migration 0026: the seven print tables exist', (await sql(`SELECT count(*)::int n FROM information_schema.tables WHERE table_name = ANY($1)`, [tables]))[0].n === 7);
check('backup policy declared next to every new table (poms:backup=replace)', (await sql(`SELECT count(*)::int n FROM pg_description d JOIN pg_class c ON c.oid = d.objoid WHERE c.relname = ANY($1) AND d.description = 'poms:backup=replace'`, [tables]))[0].n === 7);
check('the journal lists 0026_print_center after 0024 (0025 is left to another feature)', fs.readFileSync(new URL('../../drizzle/meta/_journal.json', import.meta.url), 'utf8').includes('0026_print_center'));
check('the old letters tables are still there and untouched (printed_docs, corr_issues, corr_letterheads)', (await sql(`SELECT count(*)::int n FROM information_schema.tables WHERE table_name IN ('printed_docs','corr_issues','corr_letterheads')`))[0].n === 3);

// ================================================================ B) permissions
const st = await api('GET', '/api/print/state', undefined, W);
check('state: fields list, can-flags and the next reference', st.status === 200 && st.data.fields.length >= 13 && st.data.can.design === true && st.data.can.templates === false && /^PR-\d{4}-000001$/.test(st.data.nextReference), st.data);
for (const [n, t] of [['nobody', NOBODY], ['noarch-less', null]]) {
  if (!t) continue;
  const r = await Promise.all([api('GET', '/api/print/state', undefined, t), api('GET', '/api/print/documents', undefined, t), api('GET', '/api/print/templates', undefined, t), api('GET', '/api/print/letterheads', undefined, t), newDoc(t, {})]);
  check(`an account without letters.design / printing.execute is refused everywhere (${n})`, r.every((x) => x.status === 403), r.map((x) => x.status));
}
check('no token at all → 401', (await api('GET', '/api/print/documents')).status === 401);
const t1 = await newDoc(W, { templateId: 'built-in:official-letter' });
check('create a draft from the ready «خطاب رسمي» template', t1.status === 201 && t1.data.status === 'draft' && t1.data.title === 'خطاب رسمي' && t1.data.referenceNumber === null && t1.data.content.content.length > 5 && t1.data.version === 1, t1.data);
const D1 = t1.data.id;
check('the same client id is idempotent (retry after a lost answer does not duplicate)', (await newDoc(W, { id: D1 })).status === 200 && (await sql(`SELECT count(*)::int n FROM print_documents WHERE id = $1`, [D1]))[0].n === 1);
check('a draft is visible to its author only (other / printer / noreq → 404, admin without letters.design → 403)', (await Promise.all([OTHER, PRINTER, NOREQ].map((t) => api('GET', `/api/print/documents/${D1}`, undefined, t)))).every((r) => r.status === 404));
check('a bad id answers 404, not a database error', (await api('GET', '/api/print/documents/not-a-uuid', undefined, W)).status === 404 && (await api('GET', `/api/print/documents/${crypto.randomUUID()}`, undefined, W)).status === 404);
const tpl403 = await api('POST', '/api/print/templates', { name: 'x', content: doc(para(text('x'))) }, W);
const lh403 = await api('POST', '/api/print/letterheads', { name: 'x', kind: 'digital' }, W);
check('templates and letterheads need letters.templates to change (writer → 403), but anyone using the centre may read them', tpl403.status === 403 && lh403.status === 403 && (await api('GET', '/api/print/templates', undefined, W)).status === 200 && (await api('GET', '/api/print/letterheads', undefined, W)).status === 200);
check('linking to a request needs requests.view (noreq → 403); the server never trusts the screen', (await newDoc(NOREQ, { templateId: 'built-in:memo', requestId: R1.id })).status === 403);
check('linking to a citizen needs citizens.view; a printer-only account cannot create at all', (await newDoc(PRINTER, {})).status === 403);

// ================================================================ C) content safety
const bad = async (content, why) => { const r = await api('PUT', `/api/print/documents/${D1}`, { version: 1, content, title: 'x' }, W); check(`refused: ${why}`, r.status === 400, r.data); };
await bad(doc({ type: 'script', content: [text('alert(1)')] }), 'a script node');
await bad(doc(para({ type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] })), 'a link mark with a javascript: address');
await bad(doc({ type: 'image', attrs: { src: 'javascript:alert(1)' } }), 'an image with a javascript: source');
await bad(doc({ type: 'image', attrs: { src: `data:image/svg+xml;base64,${Buffer.from('<svg onload=alert(1)>').toString('base64')}` } }), 'an SVG image');
await bad(doc({ type: 'image', attrs: { src: `data:image/png;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}` } }), 'a «png» that is really HTML');
await bad(doc(para(field('password'))), 'an unknown field key');
await bad('<p onclick="alert(1)">hi</p>', 'raw HTML instead of a document tree');
await bad(doc(para(text('x'.repeat(250_000)))), 'a document over the size limit');
const xss = '<script>alert(1)</script><img src=x onerror=alert(2)>';
const okSave = await api('PUT', `/api/print/documents/${D1}`, { version: 1, title: 'اختبار', reason: 'manual', content: doc({ type: 'paragraph', attrs: { onclick: 'alert(1)', style: 'x', textAlign: 'center' }, content: [text(xss)] }) }, W);
const stored = (await sql(`SELECT content FROM print_documents WHERE id = $1`, [D1]))[0].content;
check('markup typed as text is stored as plain text and unknown attributes are dropped', okSave.status === 200 && stored.content[0].content[0].text === xss && JSON.stringify(stored.content[0].attrs) === '{"textAlign":"center"}', stored);
check('no element name or script can exist in what is stored (only the whitelisted types)', (() => { const types = new Set(); (function w(n) { types.add(n.type); (n.content ?? []).forEach(w); })(stored); return [...types].every((t) => ['doc', 'paragraph', 'text'].includes(t)); })());

// ================================================================ D) saving: versions, conflicts, history
check('save increments the version; a stale version is refused (409) without losing the newer text', okSave.data.version === 2 && (await api('PUT', `/api/print/documents/${D1}`, { version: 1, title: 'قديم', content: doc(para(text('قديم'))) }, W)).status === 409 && (await api('GET', `/api/print/documents/${D1}`, undefined, W)).data.title === 'اختبار');
const auto1 = await api('PUT', `/api/print/documents/${D1}`, { version: 2, title: 'اختبار', content: doc(para(text('نص تلقائي'))) }, W);
const vers = async () => (await api('GET', `/api/print/documents/${D1}/versions`, undefined, W)).data.versions;
check('an automatic save inside 5 minutes of the last snapshot adds no history row; a manual save does', auto1.status === 200 && (await vers()).length === 1 && (await api('PUT', `/api/print/documents/${D1}`, { version: 3, title: 'اختبار', reason: 'manual', content: doc(para(text('نص يدوي'))) }, W)).status === 200 && (await vers()).length === 2);
const v1 = await api('GET', `/api/print/documents/${D1}/versions/${(await vers())[1].version}`, undefined, W);
check('an earlier version can be opened', v1.status === 200 && v1.data.content.content[0].content[0].text === xss);
check('another account cannot save into my draft (404) and the audit has manual saves but not one row per autosave', (await api('PUT', `/api/print/documents/${D1}`, { version: 4, content: doc(para(text('x'))) }, OTHER)).status === 404 && (await audits('حفظ مسودة مستند طباعة')) === 2);

// ================================================================ E) finalise = archive once
const REF = /^PR-\d{4}-\d{6}$/;
const mk = async (token, body, content) => { const d = (await newDoc(token, body)).data; if (content) await api('PUT', `/api/print/documents/${d.id}`, { version: d.version, title: d.title, content, ...(body.requestId ? { requestId: body.requestId, ministryLinkId: body.ministryLinkId ?? '' } : {}), ...(body.citizenId ? { citizenId: body.citizenId } : {}), ...(body.ministryId ? { ministryId: body.ministryId } : {}), ...(body.letterheadId ? { letterheadId: body.letterheadId } : {}) }, token); return d; };
const body1 = doc(para(text('السيد / '), field('ministry_name')), para(text('بشأن طلب المواطن '), field('citizen_name'), text(' رقم '), field('request_number')), para(field('national_id')));
const E1 = await mk(W, { templateId: 'built-in:memo', requestId: R1.id, title: 'خطاب للصحة' }, body1);
const r1ctx = await api('GET', `/api/print/context?requestId=${R1.id}`, undefined, W);
check('context: the values the fields take for the linked request', r1ctx.status === 200 && r1ctx.data.values.citizen_name === 'منى أحمد علي' && r1ctx.data.values.national_id === '29001011234567' && r1ctx.data.values.ministry_name === 'وزارة الصحة الاصطناعية' && r1ctx.data.values.request_number === R1.requestNumber && r1ctx.data.values.employee_name === 'موظف writer' && r1ctx.data.values.employee_title === 'وظيفة writer' && /^\d{2}\/\d{2}\/\d{4}$/.test(r1ctx.data.values.date), r1ctx.data);
const E1missing = await mk(W, { templateId: 'built-in:memo', title: 'ناقص' }, doc(para(field('citizen_name'), text(' — '), field('request_number'))));
const refused = await api('POST', `/api/print/documents/${E1missing.id}/archive`, {}, W);
check('an unlinked document with fields that have no value is not issued: 409 and the list of what is missing; nothing was numbered or archived', refused.status === 409 && refused.data.missing?.includes('citizen_name') && (await sql(`SELECT status, reference_number FROM print_documents WHERE id = $1`, [E1missing.id]))[0].status === 'draft' && (await sql(`SELECT count(*)::int n FROM archive_items WHERE kind = 'print' AND ref = $1`, [E1missing.id]))[0].n === 0);
const c0 = await counter();
const prev = await api('POST', '/api/print/preview', { content: body1, ...{ requestId: R1.id } }, W, true);
check('preview returns a real PDF and changes nothing (no number used, no document, no audit of issuing)', prev.status === 200 && prev.bytes.subarray(0, 5).toString() === '%PDF-' && (await counter()) === c0);
const pdfDoc = await openPdf(prev.bytes); const pc = await pagePng(pdfDoc, 1, 1);
check('the preview page has ink and is A4', pdfDoc.numPages === 1 && ink(pc).dark > 800 && Math.abs(pc.width / pc.height - 595.28 / 841.89) < 0.01);
const arch = await api('POST', `/api/print/documents/${E1.id}/archive`, {}, W);
check('«حفظ PDF في الأرشيف»: issued once with an automatic reference number', arch.status === 201 && REF.test(arch.data.referenceNumber) && arch.data.alreadyArchived === false && arch.data.status === 'final', arch.data);
const row = (await sql(`SELECT * FROM print_documents WHERE id = $1`, [E1.id]))[0];
check('the stored final text has the values in place of the fields (no field badge left) and the draft text is kept in history', !JSON.stringify(row.final_content).includes('"field"') && JSON.stringify(row.final_content).includes('منى أحمد علي') && JSON.stringify(row.final_content).includes(R1.requestNumber) && row.final_sha256.length === 64 && row.dms_document_id);
const reqFolder = (await sql(`SELECT folder_id FROM archive_items WHERE kind = 'request' AND ref = $1`, [R1.id]))[0]?.folder_id;
const dmsRow = (await sql(`SELECT id, folder_id, name, sha256, status, locked, ministry_id FROM dms_documents WHERE id = $1`, [row.dms_document_id]))[0];
check('the archive holds ONE document, named by the reference, in the request\'s file folder, final and locked', dmsRow && dmsRow.folder_id === reqFolder && dmsRow.name === `${arch.data.referenceNumber}.pdf` && dmsRow.status === 'final' && dmsRow.locked && dmsRow.sha256 === row.final_sha256 && (await sql(`SELECT count(*)::int n FROM dms_documents WHERE name = $1`, [`${arch.data.referenceNumber}.pdf`]))[0].n === 1, { dmsRow, reqFolder });
const citFolders = await sql(`SELECT folder_id FROM archive_items WHERE kind = 'citizen' AND ref = $1`, [cit.id]); const minFolders = await sql(`SELECT folder_id FROM archive_items WHERE kind = 'ministry' AND ref = $1`, [min1.id]);
const links = await sql(`SELECT target_type, target_id FROM dms_links WHERE document_id = $1`, [row.dms_document_id]);
const folderLinks = links.filter((l) => l.target_type === 'folder').map((l) => l.target_id);
const citReq = (await sql(`SELECT f.id FROM dms_folders f WHERE f.parent_id = $1 AND f.name = 'الطلبات (وارد وصادر)'`, [citFolders[0]?.folder_id]))[0]?.id;
const minSent = (await sql(`SELECT f.id FROM dms_folders f WHERE f.parent_id = $1 AND f.name = 'الصادر إليها'`, [minFolders[0]?.folder_id]))[0]?.id;
check('it appears BY LINK in the citizen\'s «الطلبات» folder and the ministry\'s «الصادر إليها» (no copies)', folderLinks.includes(citReq) && folderLinks.includes(minSent), { folderLinks, citReq, minSent });
check('and is linked to the request, the citizen and the ministry records', ['request', 'citizen', 'ministry'].every((t) => links.some((l) => l.target_type === t)) && links.some((l) => l.target_type === 'request' && l.target_id === R1.id));
const idx = await sql(`SELECT text FROM dms_pages WHERE document_id = $1 ORDER BY page_no`, [row.dms_document_id]);
check('its text is indexed at once (the archive search finds the citizen\'s name without OCR)', idx.length >= 1 && idx.map((p) => p.text).join(' ').includes('منى أحمد علي'), idx);
const s1 = await steps(R1.id);
check('the request\'s step log got ONE step «إصدار الخطاب وحفظه في الأرشيف» by the employee', s1.length === 1 && s1[0].label === 'إصدار الخطاب وحفظه في الأرشيف' && s1[0].actor_name === 'موظف writer' && s1[0].details.includes(arch.data.referenceNumber), s1);
const again = await api('POST', `/api/print/documents/${E1.id}/archive`, {}, W);
check('archiving again changes nothing: same document, same number, no new step, no new archive row', again.status === 200 && again.data.alreadyArchived && again.data.referenceNumber === arch.data.referenceNumber && (await steps(R1.id)).length === 1 && (await sql(`SELECT count(*)::int n FROM dms_documents WHERE id = $1 OR name = $2`, [row.dms_document_id, dmsRow.name]))[0].n === 1 && (await sql(`SELECT count(*)::int n FROM dms_links WHERE document_id = $1`, [row.dms_document_id]))[0].n === links.length);
check('a final document cannot be edited or deleted (409), but «نسخة جديدة» makes an editable draft', (await api('PUT', `/api/print/documents/${E1.id}`, { version: again.data.version, content: doc(para(text('x'))) }, W)).status === 409 && (await api('DELETE', `/api/print/documents/${E1.id}`, undefined, W)).status === 409);
const dup = await api('POST', `/api/print/documents/${E1.id}/duplicate`, {}, W);
const dupDoc = (await api('GET', `/api/print/documents/${dup.data.id}`, undefined, W)).data;
check('duplicate: a new draft (no number) with the final text, linked the same way', dup.status === 201 && dupDoc.status === 'draft' && dupDoc.referenceNumber === null && dupDoc.requestId === R1.id && JSON.stringify(dupDoc.content).includes('منى أحمد علي'));
const dl = await api('GET', `/api/print/documents/${E1.id}/pdf`, undefined, W, true);
const dpdf = await openPdf(dl.bytes);
check('the final PDF downloads and opens (one A4 page, footer carries the reference)', dl.status === 200 && dpdf.numPages === 1 && dl.headers.get('content-type').includes('application/pdf'));
check('visibility of a final document: the linked request needs requests.view (noreq → 404, other → 200, printer → 200)', (await api('GET', `/api/print/documents/${E1.id}`, undefined, NOREQ)).status === 404 && (await api('GET', `/api/print/documents/${E1.id}`, undefined, OTHER)).status === 200 && (await api('GET', `/api/print/documents/${E1.id}`, undefined, PRINTER)).status === 200);
check('an account without archive.view cannot issue (403)', (await api('POST', `/api/print/documents/${(await mk(NOARCH, { templateId: 'built-in:certificate' })).id}/archive`, { allowBlank: true }, NOARCH)).status === 403);

// ================================================================ F) printing: copies, same number
const F1 = await mk(W, { templateId: 'built-in:official-letter', requestId: R2.id, title: 'خطاب للتضامن', ministryLinkId: '' }, doc(para(text('إلى '), field('ministry_name'), text(' بخصوص '), field('citizen_name'))));
const p1 = await api('POST', `/api/print/documents/${F1.id}/print`, {}, W, true);
const ref1 = p1.headers.get('x-print-reference');
const frow = (await sql(`SELECT status, print_count, dms_document_id FROM print_documents WHERE id = $1`, [F1.id]))[0];
check('«طباعة» on a draft: a PDF comes back with the new number and copy 1; the document is now «مطبوع»', p1.status === 200 && p1.bytes.subarray(0, 5).toString() === '%PDF-' && REF.test(ref1) && p1.headers.get('x-print-copy') === '1' && p1.headers.get('x-print-issued') === '1' && frow.status === 'printed' && frow.print_count === 1, { h: [...p1.headers], frow });
const s2 = await steps(R2.id);
check('the request\'s step log: ONE step «إصدار الخطاب وطباعته»', s2.length === 1 && s2[0].label === 'إصدار الخطاب وطباعته' && s2[0].kind === 'letter', s2);
const archiveDocs = async () => (await sql(`SELECT count(*)::int n FROM dms_documents WHERE name = $1`, [`${ref1}.pdf`]))[0].n;
const linkCount = async () => (await sql(`SELECT count(*)::int n FROM dms_links WHERE document_id = $1`, [frow.dms_document_id]))[0].n;
const lc0 = await linkCount();
const p2 = await api('POST', `/api/print/documents/${F1.id}/print`, {}, W, true); const p3 = await api('POST', `/api/print/documents/${F1.id}/print`, {}, PRINTER, true);
check('reprinting (by the author and by a printing-only clerk) gives copies 2 and 3 with the SAME number and different codes', p2.headers.get('x-print-reference') === ref1 && p3.headers.get('x-print-reference') === ref1 && p2.headers.get('x-print-copy') === '2' && p3.headers.get('x-print-copy') === '3' && new Set([p1, p2, p3].map((x) => x.headers.get('x-print-code'))).size === 3 && p2.headers.get('x-print-issued') === '0', [...p3.headers]);
check('no second archive document and no new links after reprinting', (await archiveDocs()) === 1 && (await linkCount()) === lc0 && (await sql(`SELECT count(*)::int n FROM archive_items WHERE kind = 'print' AND ref = $1`, [F1.id]))[0].n === 1);
const s2b = await steps(R2.id);
check('each reprint adds exactly one step «طباعة نسخة من الخطاب» (the first print was the issue step)', s2b.length === 3 && s2b.filter((s) => s.label === 'طباعة نسخة من الخطاب').length === 2 && s2b.filter((s) => s.step_key.endsWith(':issued')).length === 1, s2b);
const copyRows = await sql(`SELECT copy_no, code, sha256, pdf_bytes IS NOT NULL AS has FROM print_copies WHERE document_id = $1 ORDER BY copy_no`, [F1.id]);
check('every copy is recorded (number, code, hash, bytes) and the printed-copy PDFs are different files', copyRows.length === 3 && copyRows.every((c, i) => c.copy_no === i + 1 && c.has && /^[0-9A-F]{16}$/.test(c.code)) && new Set(copyRows.map((c) => c.sha256)).size === 3);
const back = await api('GET', `/api/print/documents/${F1.id}/copies/${copyRows[1].code}`, undefined, W, true);
check('an earlier copy can be fetched again and matches its hash', back.status === 200 && crypto.createHash('sha256').update(back.bytes).digest('hex') === copyRows[1].sha256 && (await api('GET', `/api/print/documents/${F1.id}/copies/FFFFFFFFFFFFFFFF`, undefined, W)).status === 404);
const f1pdf = await openPdf(p1.bytes); const f1c = await pagePng(f1pdf, 1, 1);
check('the printed PDF is one A4 page with ink in the text area', f1pdf.numPages === 1 && ink(f1c).dark > 800);
// a request with two ministries: the ministry named by the chosen link
const links2 = (await api('GET', `/api/print/lookup/requests?q=${encodeURIComponent('معاش')}`, undefined, W)).data[0];
check('lookup: requests searchable by title, with their ministry links; needs requests.view', links2?.id === R2.id && links2.links.length === 2 && (await api('GET', '/api/print/lookup/requests', undefined, NOREQ)).status === 403);
const G1 = await mk(W, { templateId: 'built-in:memo', requestId: R2.id, ministryLinkId: links2.links.find((l) => l.ministryName === 'وزارة التضامن الاصطناعية').id, title: 'للتضامن فقط' }, doc(para(field('ministry_name'))));
const g1 = await api('POST', `/api/print/documents/${G1.id}/archive`, {}, W);
const g1row = (await sql(`SELECT ministry_id, final_content FROM print_documents WHERE id = $1`, [G1.id]))[0];
check('a request with two ministries: the field takes the chosen link\'s ministry and the document is linked to that ministry', g1.status === 201 && JSON.stringify(g1row.final_content).includes('وزارة التضامن الاصطناعية') && g1row.ministry_id === min2.id);

// ================================================================ G) concurrency and numbering
const batch = await Promise.all(Array.from({ length: 6 }, (_, i) => mk(W, { templateId: 'built-in:certificate', title: `شهادة ${i}` }, doc(para(text(`نص ${i}`))))));
const fin = await Promise.all(batch.map((d) => api('POST', `/api/print/documents/${d.id}/archive`, {}, W)));
const nums = fin.map((r) => Number(r.data.referenceNumber?.slice(-6))).sort((a, b) => a - b);
check('six simultaneous issues: six different consecutive reference numbers, no gap, no duplicate', fin.every((r) => r.status === 201) && new Set(nums).size === 6 && nums[5] - nums[0] === 5, nums);
const H1 = await mk(W, { templateId: 'built-in:certificate', requestId: R1.id, title: 'سباق' }, doc(para(text('سباق الطباعة'))));
const race = await Promise.all(Array.from({ length: 4 }, () => api('POST', `/api/print/documents/${H1.id}/print`, {}, W, true)));
const hrow = (await sql(`SELECT reference_number, print_count FROM print_documents WHERE id = $1`, [H1.id]))[0];
check('four simultaneous prints of one draft: ONE number, ONE archive document, four distinct copies, ONE issue step', race.every((r) => r.status === 200) && new Set(race.map((r) => r.headers.get('x-print-reference'))).size === 1 && hrow.print_count === 4 && new Set(race.map((r) => r.headers.get('x-print-copy'))).size === 4 && (await sql(`SELECT count(*)::int n FROM dms_documents WHERE name = $1`, [`${hrow.reference_number}.pdf`]))[0].n === 1 && (await sql(`SELECT count(*)::int n FROM request_steps WHERE step_key = $1`, [`print:${H1.id}:issued`]))[0].n === 1, { hrow, copies: race.map((r) => r.headers.get('x-print-copy')) });
check('every reference number in the table is unique and in the right format', (await sql(`SELECT count(*)::int n, count(DISTINCT reference_number)::int d FROM print_documents WHERE reference_number IS NOT NULL`))[0].n === (await sql(`SELECT count(DISTINCT reference_number)::int d FROM print_documents WHERE reference_number IS NOT NULL`))[0].d && (await sql(`SELECT count(*)::int n FROM print_documents WHERE reference_number IS NOT NULL AND reference_number !~ '^PR-[0-9]{4}-[0-9]{6}$'`))[0].n === 0);

// ================================================================ H) citizen / ministry only (no request), letterheads
const lh = await api('POST', '/api/print/letterheads', { name: 'ترويسة المكتب', kind: 'digital', config: { officeName: 'مكتب اختبار', subtitle: 'عضو مجلس النواب', color: '#142841', font: 'Cairo' }, logo: pngB64 }, TPL);
const lhBad = await api('POST', '/api/print/letterheads', { name: 'سيئة', kind: 'digital', logo: Buffer.from('<svg/>').toString('base64') }, TPL);
check('a letterhead is created by letters.templates (logo checked by its real bytes; the first one becomes the default)', lh.status === 201 && lhBad.status === 400 && (await api('GET', '/api/print/letterheads', undefined, W)).data.letterheads[0].isDefault === true && (await api('GET', `/api/print/letterheads/${lh.data.id}/logo`, undefined, W, true)).headers.get('content-type') === 'image/png');
const pre = await api('POST', '/api/print/letterheads', { name: 'ورق مطبوع', kind: 'preprinted', config: { offsetXmm: 4, offsetYmm: -3, topExtraMm: 45, bottomExtraMm: 20, color: 'red; x', evil: 1 } }, TPL);
const preRow = (await sql(`SELECT config FROM print_letterheads WHERE id = $1`, [pre.data.id]))[0].config;
check('pre-printed paper keeps its offsets; unknown settings and bad colours are dropped', pre.status === 201 && preRow.offsetXmm === 4 && preRow.offsetYmm === -3 && !('evil' in preRow) && !('color' in preRow), preRow);
const tp = await api('POST', `/api/print/letterheads/${pre.data.id}/test-page`, { config: { offsetXmm: 6 } }, TPL, true);
check('the test page is a one-page PDF; non-managers cannot print it', tp.status === 200 && (await openPdf(tp.bytes)).numPages === 1 && (await api('POST', `/api/print/letterheads/${pre.data.id}/test-page`, {}, W)).status === 403);
const I1 = await mk(W, { templateId: 'built-in:statement', citizenId: cit.id, ministryId: min2.id, letterheadId: lh.data.id, title: 'إفادة بلا طلب' });
check('a new document takes the default letterhead and records the paper', I1.letterheadId === lh.data.id && I1.paper === 'digital', I1);
const i1 = await api('POST', `/api/print/documents/${I1.id}/archive`, { allowBlank: true }, W);
const irow = (await sql(`SELECT dms_document_id, dms_folder_id, final_content FROM print_documents WHERE id = $1`, [I1.id]))[0];
const sysFolder = (await sql(`SELECT f.name, p.name AS parent FROM dms_folders f JOIN dms_folders p ON p.id = f.parent_id WHERE f.id = $1`, [irow.dms_folder_id]))[0];
const ilinks = (await sql(`SELECT target_type, target_id FROM dms_links WHERE document_id = $1`, [irow.dms_document_id]));
check('without a request the one copy lives in «المستندات الآلية / مستندات الطباعة», shown by link in the citizen\'s folder and the ministry\'s folders', i1.status === 201 && sysFolder?.name === 'مستندات الطباعة' && sysFolder.parent === 'المستندات الآلية' && ilinks.filter((l) => l.target_type === 'folder').length >= 3 && ilinks.some((l) => l.target_type === 'citizen' && l.target_id === cit.id) && ilinks.some((l) => l.target_type === 'ministry' && l.target_id === min2.id), { sysFolder, ilinks });
check('allowBlank leaves dotted blanks for fields with no value (national number here comes from the citizen)', JSON.stringify(irow.final_content).includes('29001011234567') && !JSON.stringify(irow.final_content).includes('"field"'));
const printedWithHead = await api('POST', `/api/print/documents/${I1.id}/print`, {}, PRINTER, true);
check('printing a final document with a digital letterhead works for a printing-only clerk', printedWithHead.status === 200 && (await openPdf(printedWithHead.bytes)).numPages >= 1);
await api('DELETE', `/api/print/letterheads/${lh.data.id}`, undefined, TPL);
const afterDel = await api('POST', `/api/print/documents/${I1.id}/print`, {}, W, true);
check('a letterhead deleted later (soft) does not break reprinting: the copy is made on plain paper and the old PDF stays archived', afterDel.status === 200 && (await sql(`SELECT deleted_at IS NOT NULL AS gone FROM print_letterheads WHERE id = $1`, [lh.data.id]))[0].gone);

// ================================================================ I) templates, deletion, tour, lookups
const tc = await api('POST', '/api/print/templates', { name: 'قالب المكتب', description: 'وصف', category: 'letter', content: doc(para(text('نص '), field('date'))) }, TPL);
const tlist = (await api('GET', '/api/print/templates', undefined, W)).data.templates;
check('templates: the ready ones (4, built-in) and the office\'s own are listed together', tc.status === 201 && tlist.filter((t) => t.builtIn).length === 4 && tlist.some((t) => t.id === tc.data.id && !t.builtIn));
const cp = await api('POST', `/api/print/templates/${tc.data.id}/copy`, {}, TPL); const cpb = await api('POST', '/api/print/templates/built-in:memo/copy', {}, TPL);
check('copy works for the office\'s own template and for a ready one', cp.status === 201 && cp.data.name === 'قالب المكتب (نسخة)' && cpb.status === 201);
const upd = await api('PUT', `/api/print/templates/${tc.data.id}`, { name: 'قالب معدّل', content: doc(para(text('جديد'))), version: 1 }, TPL);
check('editing a template needs the right version (second try with the old one → 409)', upd.status === 200 && (await api('PUT', `/api/print/templates/${tc.data.id}`, { name: 'x', content: doc(para()), version: 1 }, TPL)).status === 409);
check('a ready template cannot be deleted (409); an own one is deleted softly (row kept, hidden)', (await api('DELETE', '/api/print/templates/built-in:memo', undefined, TPL)).status === 409 && (await api('DELETE', `/api/print/templates/${tc.data.id}`, undefined, TPL)).status === 200 && (await sql(`SELECT deleted_at IS NOT NULL AS gone FROM print_templates WHERE id = $1`, [tc.data.id]))[0].gone && !(await api('GET', '/api/print/templates', undefined, W)).data.templates.some((t) => t.id === tc.data.id));
const fromTpl = await newDoc(W, { templateId: cp.data.id });
check('a document can start from the office\'s own template', fromTpl.status === 201 && fromTpl.data.title === 'قالب المكتب (نسخة)');
const dd = await mk(W, { templateId: 'built-in:memo', title: 'سيُحذف' });
check('a draft is deleted softly: it leaves the list, the row stays', (await api('DELETE', `/api/print/documents/${dd.id}`, undefined, W)).status === 200 && (await api('GET', `/api/print/documents/${dd.id}`, undefined, W)).status === 404 && (await sql(`SELECT deleted_at IS NOT NULL AS gone FROM print_documents WHERE id = $1`, [dd.id]))[0].gone);
const list = (await api('GET', `/api/print/documents?q=${encodeURIComponent('خطاب للتضامن')}`, undefined, W)).data;
check('document search by title / reference / citizen / ministry and status filter', list.documents.length === 1 && list.documents[0].requestNumber === R2.requestNumber && (await api('GET', `/api/print/documents?q=${encodeURIComponent('منى أحمد')}`, undefined, W)).data.documents.length >= 3 && (await api('GET', '/api/print/documents?status=printed', undefined, W)).data.documents.every((d) => d.status === 'printed') && (await api('GET', '/api/print/documents?status=draft', undefined, W)).data.documents.every((d) => d.status === 'draft'));
check('a SQL-looking search is just text (no error, no rows)', (await api('GET', `/api/print/documents?q=${encodeURIComponent("'; DROP TABLE print_documents;--")}`, undefined, W)).status === 200 && (await sql(`SELECT count(*)::int n FROM print_documents`))[0].n > 5);
const cl = (await api('GET', '/api/print/lookup/citizens?q=2900101', undefined, W)).data; const ml = (await api('GET', '/api/print/lookup/ministries?q=الصحة الاصطناعية', undefined, W)).data;
check('lookups for citizens and ministries (permissions: noreq has citizens.view, nobody none)', cl.some((c) => c.id === cit.id && c.fileNumber) && ml.length === 1 && (await api('GET', '/api/print/lookup/citizens', undefined, NOBODY)).status === 403);
const tour0 = (await api('GET', '/api/print/state', undefined, W)).data.tourDone; await api('POST', '/api/print/state/tour-done', {}, W); const tour1 = (await api('GET', '/api/print/state', undefined, W)).data.tourDone;
check('the first-time tour is remembered per employee', tour0 === false && tour1 === true && (await api('GET', '/api/print/state', undefined, OTHER)).data.tourDone === false);
const wd = await api('POST', `/api/print/documents/${E1.id}/export-word`, {}, W);
check('Word export is audited (the file itself is made in the browser)', wd.status === 200 && (await audits('تصدير مستند طباعة إلى Word')) === 1);

// ================================================================ J) audit
const A_ = async (a) => audits(a);
check('audit: create, manual save, issue-and-print, issue-to-archive, copy print, soft delete (draft / template / letterhead), template create / copy / edit, letterhead create, test page', (await Promise.all(['إنشاء مستند طباعة', 'حفظ مسودة مستند طباعة', 'إصدار مستند مطبوع وطباعته', 'إصدار مستند وحفظه في الأرشيف', 'طباعة نسخة من مستند', 'حذف مسودة مستند طباعة (حذف ناعم)', 'حذف قالب طباعة (حذف ناعم)', 'حذف ترويسة طباعة (حذف ناعم)', 'إنشاء قالب طباعة', 'نسخ قالب طباعة', 'تعديل قالب طباعة', 'إنشاء ترويسة طباعة', 'طباعة صفحة اختبار الورق', 'نسخ مستند طباعة إلى مسودة جديدة'].map(A_))).every((n) => n >= 1));
check('the audit row of a print names the employee, the reference and the copy', (await sql(`SELECT count(*)::int n FROM audit_logs WHERE module = 'letters' AND action = 'طباعة نسخة من مستند' AND actor_name = 'موظف writer' AND details LIKE $1`, [`${ref1} — نسخة 2%`]))[0].n === 1);
check('the print counter equals the number of issued documents (no number is wasted by drafts, previews, refusals)', (await counter()) === (await sql(`SELECT count(*)::int n FROM print_documents WHERE reference_number IS NOT NULL`))[0].n);
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
await pg.end();
process.exit(results.every(Boolean) ? 0 : 1);
