// Smart Archive completion tests: scanned-PDF OCR, searchable PDF, unified search engine, scan bridge security.
// node test-completion.mjs <base-url> <work-dir> <state.json>
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
// ASYNC child process: execFileSync froze this process's event loop for as long as Chrome took (27 s on a cold CI runner). The pooled keep-alive connection sat idle meanwhile, the server closed it
// (Node's default keep-alive timeout is 5 s) and the next request was written to the dead socket: «UND_ERR_SOCKET other side closed» (GitHub Actions run 48058233314, 26.7 s idle, 7 ms to fail).
const execFileP = promisify(execFile);
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { PDFDocument, StandardFonts } = require('pdf-lib');
const [BASE, WORK, STATE] = process.argv.slice(2);
const results = [];
const check = (name, cond, detail = '') => { results.push([name, !!cond]); console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${!cond && detail !== '' ? `  -> ${JSON.stringify(detail).slice(0, 300)}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastApiEnd = Date.now();
async function api(method, p, body, token, opts = {}) {
  const headers = { 'X-Requested-With': 'XMLHttpRequest', ...(token ? { Authorization: `Bearer ${token}` } : {}) }; let payload;
  if (Buffer.isBuffer(body)) { headers['Content-Type'] = 'application/octet-stream'; payload = body; } else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const t0 = Date.now(); let res;
  try { res = await fetch(BASE + p, { method, headers, body: payload }); }
  catch (e) { throw new Error(`${method} ${p.split('?')[0]} failed: ${e.cause?.code ?? e.message} after ${Date.now() - t0} ms (client idle for ${t0 - lastApiEnd} ms before it, ${payload ? payload.length : 0} bytes sent)`, { cause: e }); }   // CI diagnosis: which request, how long the connection sat idle
  lastApiEnd = Date.now();
  if (opts.raw) return { status: res.status, buf: Buffer.from(await res.arrayBuffer()), headers: res.headers };
  const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = text; } return { status: res.status, data };
}
const login = async (u, p) => (await api('POST', '/api/auth/login', { username: u, password: p })).data?.token;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const upload = async (t, name, buf, folder = 'root') => (await api('POST', `/api/dms/upload?folder=${folder}&name=${encodeURIComponent(name)}`, buf, t)).data?.document;
const waitIndexed = async (id, t, ms = 240000) => { const end = Date.now() + ms; let d; while (Date.now() < end) { d = (await api('GET', `/api/dms/documents/${id}`, undefined, t)).data?.document; if (d && !['pending', 'processing'].includes(d.index_status)) return d; await sleep(500); } return d; };

fs.mkdirSync(WORK, { recursive: true });
const pw = () => crypto.randomBytes(8).toString('hex'); const P = { boss: pw(), viewer: pw(), editor: pw(), plain: pw() };
await api('POST', '/api/auth/setup-admin', { username: 'boss', password: P.boss, fullName: 'المدير العام' });
const admin = await login('boss', P.boss); if (STATE) fs.writeFileSync(STATE, JSON.stringify({ user: 'boss', pass: P.boss }));
const mk = async (u, perms) => { const r = await api('POST', '/api/employees', { username: u, password: P[u], fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role: 'employee', permissions: perms, status: 'active' }, admin); if (r.status !== 200) throw new Error(JSON.stringify(r.data)); return login(u, P[u]); };
const viewer = await mk('viewer', ['requests.view', 'archive.view']);
const editor = await mk('editor', ['requests.view', 'archive.view', 'archive.upload', 'archive.edit', 'archive.download', 'archive.folders', 'archive.scan']);
const plain = await mk('plain', ['requests.view']);

// ------------------------------------------------------------------ scanned PDFs: render a page with Arabic + English text exactly like a scanner would
const html = path.join(WORK, 'scan.html'); const png = path.join(WORK, 'scan.png');
fs.writeFileSync(html, '<meta charset="utf-8"><body style="margin:0;background:#fff"><div style="font:44px DejaVu Sans;padding:40px;color:#000;direction:rtl;width:1000px">وزارة الكهرباء والطاقة المتجددة<br>إدارة الشؤون المالية والإدارية<br><span style="direction:ltr;display:block;text-align:left">Electricity Contract 2026 Budget</span></div>');
await execFileP('google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', `--screenshot=${png}`, '--window-size=1100,420', `file://${html}`], { timeout: 120000 });
const img = fs.readFileSync(png);
const mkPdf = async (kinds) => { const pdf = await PDFDocument.create(); const f = await pdf.embedFont(StandardFonts.Helvetica); const im = await pdf.embedPng(img); let i = 0;
  for (const k of kinds) { i++; if (k === 't') pdf.addPage([400, 300]).drawText(`Typed page number ${i} with a real text layer`, { x: 20, y: 150, size: 14, font: f }); else pdf.addPage([550, 210]).drawImage(im, { x: 0, y: 0, width: 550, height: 210 }); } return Buffer.from(await pdf.save()); };
const mixed = await mkPdf(['t', 's', 't', 's']); const mixedDoc = await upload(editor, 'ملف مختلط.pdf', mixed);
const md = await waitIndexed(mixedDoc.id, editor);
const pages = (await api('GET', `/api/dms/documents/${mixedDoc.id}/pages`, undefined, editor)).data.pages;
check('mixed PDF: typed pages read from the text layer, scanned pages OCR-ed (real page numbers kept)', md.index_status === 'done' && pages.map((p) => p.page_no).join() === '1,2,3,4' && pages[0].source === 'pdf.js' && pages[1].source === 'tesseract' && pages[3].source === 'tesseract', pages.map((p) => [p.page_no, p.source]));
check('scanned page OCR: English text recognised', /Electricity/i.test(pages[1].text) && /Contract/i.test(pages[1].text), pages[1].text);
check('scanned page OCR: Arabic text recognised', /الكهرباء/.test(pages[1].text) && /الطاقة/.test(pages[1].text), pages[1].text);
const hit = (await api('GET', `/api/dms/search?q=Electricity`, undefined, editor)).data.results.find((r) => r.id === mixedDoc.id);
check('search finds scanned-PDF content and reports the page', hit?.where?.page === 2 || hit?.where?.page === 4, hit?.where);
check('partial Arabic word finds scanned-PDF content', (await api('GET', `/api/dms/search?q=${encodeURIComponent('الكهرب')}`, undefined, editor)).data.results.some((r) => r.id === mixedDoc.id));
check('page-level text of typed pages is still searchable', (await api('GET', `/api/dms/search?q=${encodeURIComponent('Typed page number 3')}`, undefined, editor)).data.results.find((r) => r.id === mixedDoc.id)?.where?.page === 3);
const info = (await api('GET', `/api/dms/documents/${mixedDoc.id}`, undefined, editor)).data; check('document reports that a searchable copy exists', info.hasSearchable === true);
const sp = await api('GET', `/api/dms/documents/${mixedDoc.id}/searchable`, undefined, editor, { raw: true });
const pdfjs = await import(new URL('../../node_modules/pdfjs-dist/legacy/build/pdf.mjs', import.meta.url).href);
const sdoc = await pdfjs.getDocument({ data: new Uint8Array(sp.buf), verbosity: 0 }).promise; const stext = []; for (let i = 1; i <= sdoc.numPages; i++) stext.push((await (await sdoc.getPage(i)).getTextContent()).items.map((x) => x.str).join(' '));
check('searchable PDF keeps the page count and typed text', sp.status === 200 && sdoc.numPages === 4 && stext[0].includes('Typed page number 1'), stext);
check('searchable PDF now carries the hidden OCR text (English + Arabic) on scanned pages', /Electricity/.test(stext[1]) && /الكهرباء|الطاقة/.test(stext[1]) && /Electricity/.test(stext[3]), stext[1]);
const origDl = await api('GET', `/api/dms/documents/${mixedDoc.id}/content`, undefined, editor, { raw: true });
check('the original PDF is untouched (byte-identical download)', sha(origDl.buf) === sha(mixed));
check('searchable copy needs archive.download and archive.view', (await api('GET', `/api/dms/documents/${mixedDoc.id}/searchable`, undefined, viewer)).status === 403);

// ------------------------------------------------------------------ large scanned PDF: bounded memory, API stays responsive
const big = await mkPdf(Array(14).fill('s')); const t0 = Date.now(); const bigDoc = await upload(editor, 'مسح كبير ١٤ صفحة.pdf', big);
let maxLat = 0; let peakRss = 0; let done = null;
for (const end = Date.now() + 300000; Date.now() < end;) {
  const a = Date.now(); const h = await fetch(BASE + '/api/health'); await h.text(); maxLat = Math.max(maxLat, Date.now() - a);
  const qs = (await api('GET', '/api/dms/queue', undefined, editor)).data; peakRss = Math.max(peakRss, qs.rssMb ?? 0);
  const d = (await api('GET', `/api/dms/documents/${bigDoc.id}`, undefined, editor)).data.document; if (!['pending', 'processing'].includes(d.index_status)) { done = d; break; } await sleep(700);
}
const bigPages = (await api('GET', `/api/dms/documents/${bigDoc.id}/pages`, undefined, editor)).data.pages;
check(`14-page scanned PDF fully OCR-ed in the background (${((Date.now() - t0) / 1000).toFixed(0)}s)`, done?.index_status === 'done' && bigPages.length === 14 && bigPages.every((p) => /Electricity/i.test(p.text)), { st: done?.index_status, n: bigPages.length });
check(`API stayed responsive during OCR (slowest health check ${maxLat} ms)`, maxLat < 2000, maxLat);
check(`server memory stayed bounded (peak RSS ${peakRss} MB, limit 1500 MB)`, peakRss > 0 && peakRss < 1500, peakRss);

// ------------------------------------------------------------------ unified search engine
const src = (await api('GET', '/api/search/sources', undefined, viewer)).data.sources.map((s) => s.name);
check('search sources follow permissions (viewer: documents + requests, not citizens/ministries)', src.includes('documents') && src.includes('requests') && !src.includes('citizens') && !src.includes('ministries'), src);
check('user without archive.view gets no document source', !(await api('GET', '/api/search/sources', undefined, plain)).data.sources.some((s) => s.name === 'documents'));
const u1 = (await api('GET', '/api/search?q=Electricity', undefined, editor)).data;
check('unified search returns document hits with snippet, page and reference', (u1.sections.documents?.hits ?? []).some((h) => h.id === mixedDoc.id && h.snippet && h.where?.page && h.ref?.documentId === mixedDoc.id) && u1.tokens.includes('electricity'), u1.sections);
check('unified search honours the sources filter', Object.keys((await api('GET', '/api/search?q=Electricity&sources=documents', undefined, editor)).data.sections).join() === 'documents');
const secret = (await api('POST', '/api/dms/folders', { name: 'سري للبحث' }, admin)).data.folder; await api('PUT', '/api/dms/acl', { folderId: secret.id, entries: [{ subjectType: 'user', subject: 'nobody', level: 'view' }] }, admin);
const sd = await upload(admin, 'خطة.txt', Buffer.from('محتوى كلمةفريدةللبحثالمركزي'), secret.id); await waitIndexed(sd.id, admin);
check('unified search never leaks documents the user cannot access (hits, snippets, counts)', (await api('GET', `/api/search?q=${encodeURIComponent('كلمةفريدةللبحثالمركزي')}`, undefined, editor)).data.total === 0 && (await api('GET', `/api/search?q=${encodeURIComponent('كلمةفريدةللبحثالمركزي')}`, undefined, admin)).data.sections.documents.hits.length === 1);
check('filter by file type', (await api('GET', '/api/search?q=Electricity&type=txt', undefined, editor)).data.sections.documents === undefined && (await api('GET', '/api/search?q=Electricity&type=pdf', undefined, editor)).data.sections.documents.hits.length >= 2);
await api('PATCH', `/api/dms/documents/${mixedDoc.id}`, { category: 'عقود الكهرباء', docDate: '2024-03-10' }, editor);
check('filter by category and by date range', (await api('GET', `/api/search?q=Typed&category=${encodeURIComponent('عقود الكهرباء')}`, undefined, editor)).data.sections.documents.hits.length === 1 && (await api('GET', '/api/search?q=Typed&from=2024-01-01&to=2024-12-31', undefined, editor)).data.sections.documents.hits.some((h) => h.id === mixedDoc.id) && !((await api('GET', '/api/search?q=Typed&from=2025-01-01', undefined, editor)).data.sections.documents?.hits ?? []).some((h) => h.id === mixedDoc.id));
check('short queries are refused cleanly', (await api('GET', '/api/search?q=a', undefined, editor)).status === 400 && (await api('GET', '/api/search?q=abc')).status === 401);

// ------------------------------------------------------------------ scan bridge security (fake scanner driver: no hardware involved)
const { createBridge } = await import(new URL('../../tools/scan-bridge/poms-scan-bridge.mjs', import.meta.url).href);
const ORIGIN = 'http://poms.office.test:3000'; const bridge = createBridge({ port: 18765, origins: [ORIGIN], fake: true, pairingCode: '123456' }); await bridge.start();
const B = 'http://127.0.0.1:18765'; const bf = (p, o = {}) => fetch(B + p, { ...o, headers: { ...(o.headers ?? {}) } });
const raw = (hostHeader, p = '/hello', headers = {}) => new Promise((resolve) => { const r = http.request({ host: '127.0.0.1', port: 18765, path: p, headers: { Host: hostHeader, ...headers } }, (res) => { res.resume(); resolve(res.statusCode); }); r.end(); });
check('bridge refuses a foreign Host header (DNS-rebinding)', (await raw('evil.example.com')) === 421 && (await raw('127.0.0.1:18765')) === 200);
check('bridge refuses requests from other websites (no CORS access)', (await bf('/hello', { headers: { Origin: 'https://evil.example' } })).status === 403);
const ok = await bf('/hello', { headers: { Origin: ORIGIN } }); check('allowed POMS origin gets CORS access', ok.status === 200 && ok.headers.get('access-control-allow-origin') === ORIGIN);
check('bridge needs pairing: no token / bad token refused', (await bf('/devices', { headers: { Origin: ORIGIN } })).status === 401 && (await bf('/devices', { headers: { Origin: ORIGIN, Authorization: 'Bearer nope' } })).status === 401);
let last; for (let i = 0; i < 6; i++) last = await bf('/pair', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: '000000' }) });
check('wrong pairing codes are rate-limited', last.status === 429, last.status);
bridge.stop(); const b2 = createBridge({ port: 18766, origins: [ORIGIN], fake: true, pairingCode: '123456' }); await b2.start(); const B2 = 'http://127.0.0.1:18766'; const f2 = (p, o = {}) => fetch(B2 + p, o);
const tok = (await (await f2('/pair', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: '123456' }) })).json()).token;
const H = { Origin: ORIGIN, Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' };
check('pairing with the right code works and lists devices', tok && (await (await f2('/devices', { headers: H })).json()).devices.length === 1);
check('token is bound to its origin', (await f2('/devices', { headers: { Authorization: `Bearer ${tok}`, Origin: 'https://evil.example' } })).status === 403);
check('scan without the user\'s consent is refused', (await f2('/scan', { method: 'POST', headers: H, body: JSON.stringify({ device: 'fake:0' }) })).status === 403);
const cons = (await (await f2('/consent', { method: 'POST', headers: H, body: '{}' })).json()).consent;
const sc = await f2('/scan', { method: 'POST', headers: H, body: JSON.stringify({ device: 'fake:0', dpi: 200, mode: 'gray', consent: cons }) }); const scBuf = Buffer.from(await sc.arrayBuffer());
check('with consent the scan returns an image', sc.status === 200 && scBuf.subarray(1, 4).toString() === 'PNG');
check('consent is single-use', (await f2('/scan', { method: 'POST', headers: H, body: JSON.stringify({ device: 'fake:0', consent: cons }) })).status === 403);
const ss = (await api('POST', '/api/dms/scanner/sessions', undefined, editor)).data.sessionId; const pg = await api('POST', `/api/dms/scanner/sessions/${ss}/pages`, scBuf, editor);
check('bridge image can be added to a scan session and saved to the archive', pg.status === 200 && (await api('POST', `/api/dms/scanner/sessions/${ss}/save`, { format: 'pdf', name: 'من الجسر', ocr: false }, editor)).data.documents?.[0]?.archiveNo);
await b2.stop();

const failed = results.filter(([, ok]) => !ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
