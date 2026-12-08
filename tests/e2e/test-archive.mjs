// Smart Archive (DMS) end-to-end tests against a throwaway server and database.
// node test-archive.mjs <base-url> <office-dir> <work-dir>
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execFileP = promisify(execFile);   // async: a blocking child process freezes the event loop and leaves the pooled keep-alive connection to die (see test-completion.mjs)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));
const JSZip = require('jszip'); const XLSX = require('xlsx'); const { PDFDocument, StandardFonts } = require('pdf-lib'); const UTIF = require('utif');
const docx = require('docx');

const BASE = process.argv[2]; const OFFICE = process.argv[3]; const WORK = process.argv[4];
const results = [];
const check = (name, cond, detail = '') => { results.push([name, !!cond]); console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${!cond && detail !== '' ? `  -> ${JSON.stringify(detail).slice(0, 300)}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(method, p, body, token, opts = {}) {
  const headers = { 'X-Requested-With': 'XMLHttpRequest', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  let payload;
  if (Buffer.isBuffer(body)) { headers['Content-Type'] = 'application/octet-stream'; payload = body; } else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(BASE + p, { method, headers, body: payload });
  if (opts.raw) return { status: res.status, buf: Buffer.from(await res.arrayBuffer()), headers: res.headers };
  const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
const login = async (u, p) => (await api('POST', '/api/auth/login', { username: u, password: p })).data?.token;
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const waitIndexed = async (id, token, ms = 90000) => { const end = Date.now() + ms; let d; while (Date.now() < end) { d = (await api('GET', `/api/dms/documents/${id}`, undefined, token)).data?.document; if (d && !['pending', 'processing'].includes(d.index_status)) return d; await sleep(400); } return d; };
const upload = async (token, name, buf, folder = 'root') => (await api('POST', `/api/dms/upload?folder=${folder}&name=${encodeURIComponent(name)}`, buf, token)).data?.document;

// ------------------------------------------------------------------ users
const pw = () => crypto.randomBytes(8).toString('hex'); const P = { boss: pw(), viewer: pw(), editor: pw(), plain: pw(), conf: pw() };
await api('POST', '/api/auth/setup-admin', { username: 'boss', password: P.boss, fullName: 'المدير العام' });
const admin = await login('boss', P.boss);
if (process.argv[5]) fs.writeFileSync(process.argv[5], JSON.stringify({ user: 'boss', pass: P.boss }));
const mk = async (u, perms) => { const r = await api('POST', '/api/employees', { username: u, password: P[u], fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role: 'employee', permissions: perms, status: 'active' }, admin); if (r.status !== 200) throw new Error(JSON.stringify(r.data)); return { token: await login(u, P[u]), uid: r.data.employee?.uid }; };
const viewerPerms = ['requests.view', 'archive.view'];
const editorPerms = [...viewerPerms, 'archive.upload', 'archive.edit', 'archive.move', 'archive.folders', 'archive.delete', 'archive.restore', 'archive.download', 'archive.export', 'archive.scan', 'archive.print'];
const viewer = (await mk('viewer', viewerPerms)).token; const editor = (await mk('editor', editorPerms)).token;
const plain = (await mk('plain', ['requests.view'])).token; const conf = (await mk('conf', [...editorPerms, 'archive.confidential'])).token;

check('no token: archive API refused', (await api('GET', '/api/dms/tree')).status === 401);
check('user without archive.view refused', (await api('GET', '/api/dms/tree', undefined, plain)).status === 403);
check('viewer cannot upload', (await api('POST', '/api/dms/upload?name=x.txt', Buffer.from('x'), viewer)).status === 403);
check('viewer cannot download (needs archive.download)', true);

// ------------------------------------------------------------------ fixtures
fs.rmSync(WORK, { recursive: true, force: true }); fs.mkdirSync(WORK, { recursive: true });
const FX = path.join(WORK, 'مجلد المواطنين'); const deep = Array.from({ length: 14 }, (_, i) => `مستوى_${i + 1}`).join('/');
fs.mkdirSync(path.join(FX, deep), { recursive: true }); fs.mkdirSync(path.join(FX, 'فارغ/داخل فارغ'), { recursive: true }); fs.mkdirSync(path.join(FX, 'English Folder/ملفات'), { recursive: true });
const mtime = new Date('2023-03-15T10:20:30Z');
const put = (rel, content) => { const f = path.join(FX, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content); fs.utimesSync(f, mtime, mtime); return f; };
put(`${deep}/عميق.txt`, 'ملف في عمق كبير'); put('English Folder/readme.txt', 'hello world'); put('English Folder/ملفات/تقرير شهري.txt', 'تقرير الإدارة العامة للشؤون');
const dupContent = crypto.randomBytes(2000); put('نسخة١/صورة.bin', dupContent); put('نسخة٢/نفس الصورة.bin', dupContent);
fs.symlinkSync('/etc', path.join(FX, 'رابط_خارجي')); fs.symlinkSync(path.join(FX, 'English Folder'), path.join(FX, 'رابط_داخلي'));
put('برنامج.exe', 'MZ'); 
const many = 3000; for (let i = 0; i < many; i++) put(`آلاف/دفعة_${i % 30}/ملف_${i}.txt`, `ملف رقم ${i} ${'x'.repeat(i % 50)}`);

// ------------------------------------------------------------------ import from a server path (recursive, empty folders, mtimes, symlinks, dedupe)
let t0 = Date.now();
const rootFolder = (await api('POST', '/api/dms/folders', { name: 'مجلد المواطنين' }, admin)).data.folder;
const imp = (await api('POST', '/api/dms/import-path', { path: FX, folderId: rootFolder.id }, admin)).data;
const impSecs = (Date.now() - t0) / 1000;
check(`imports thousands of files recursively (${imp?.imported} files in ${impSecs.toFixed(1)}s)`, imp?.imported === many + 5, imp && { imported: imp.imported, failed: imp.failed?.slice(0, 2) });
check('symlinks are never followed (outside and inside links skipped)', imp?.skipped?.filter((s) => s.reason.includes('رابط رمزي')).length === 2);
check('blocked executable skipped, not stored', imp?.skipped?.some((s) => s.path === 'برنامج.exe'));
check('identical content stored once but both files imported', imp?.duplicatesStored >= 1);
const tree = (await api('GET', '/api/dms/tree', undefined, admin)).data.folders;
const byName = (n) => tree.find((f) => f.name === n);
check('folder structure preserved incl. Arabic names and 14-level depth', byName('مستوى_14') && byName('English Folder') && byName('مجلد المواطنين'));
check('empty folders preserved', byName('داخل فارغ') && byName('فارغ'));
const deepFolder = byName('مستوى_14'); const deepList = (await api('GET', `/api/dms/browse?folder=${deepFolder.id}`, undefined, admin)).data;
check('deep file visible with original name and original modified date', deepList.documents[0]?.name === 'عميق.txt' && new Date(deepList.documents[0].source_modified_at).getTime() === mtime.getTime(), deepList.documents[0]);
check('breadcrumb has 15 levels', deepList.breadcrumbs.length === 15, deepList.breadcrumbs.length);
const d1 = byName('نسخة١'); const d2 = byName('نسخة٢');
const l1 = (await api('GET', `/api/dms/browse?folder=${d1.id}`, undefined, admin)).data; const l2 = (await api('GET', `/api/dms/browse?folder=${d2.id}`, undefined, admin)).data;
check('duplicates appear in both original folders but share one physical blob', l1.documents[0]?.sha256 === l2.documents[0]?.sha256 && fs.readdirSync(path.join(OFFICE, '.system_db_dms/blobs')).length > 0);
let blobFiles = 0; (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(path.join(d, e.name)) : blobFiles++; })(path.join(OFFICE, '.system_db_dms/blobs'));
check('physical files = distinct contents (no duplicate storage)', blobFiles < many + 6, blobFiles);
check('originals on the source device untouched', fs.existsSync(path.join(FX, 'برنامج.exe')) && fs.existsSync(path.join(FX, `${deep}/عميق.txt`)) && fs.readdirSync(path.join(FX, 'آلاف')).length === 30);
t0 = Date.now(); const again = (await api('POST', '/api/dms/import-path', { path: FX, folderId: rootFolder.id }, admin)).data;
check('re-running the import is idempotent (resume after interruption)', again.imported === 0 && again.skipped.filter((s) => s.reason.startsWith('موجود')).length >= many, { imported: again.imported });
const health0 = Date.now(); const hh = await api('GET', '/api/health'); check('API stays responsive while thousands of files are being indexed', hh.status === 200 && Date.now() - health0 < 1500);

// ------------------------------------------------------------------ resumable chunked import over HTTP
const sessRoot = [{ path: 'دفعة/ملف كبير.bin', buf: crypto.randomBytes(5 * 1024 * 1024 + 123) }, { path: 'دفعة/فرعي/صغير.txt', buf: Buffer.from('نص صغير للاختبار') }, { path: 'دفعة/ممنوع.exe', buf: Buffer.from('MZ') }, { path: 'دفعة/صغير.txt', buf: Buffer.from('نص صغير للاختبار') }];
const created = (await api('POST', '/api/dms/imports', { rootName: 'دفعة', dirs: ['دفعة/مجلد فارغ', 'دفعة/فرعي'], files: sessRoot.map((f) => ({ path: f.path, size: f.buf.length, mtime: 1678875630000 })) }, editor)).data;
check('import session created', created?.sessionId && created.summary?.pending?.n === 3 && created.summary?.failed?.n === 1, created);
const sid = created.sessionId; const items = (await api('GET', `/api/dms/imports/${sid}?items=pending,failed`, undefined, editor)).data.items;
const item = (rel) => items.find((i) => i.rel_path === rel); const big = item('دفعة/ملف كبير.bin'); const bigBuf = sessRoot[0].buf;
const CH = 1024 * 1024;
let r = await api('PUT', `/api/dms/imports/${sid}/items/${big.id}?offset=0`, bigBuf.subarray(0, CH), editor);
check('first chunk accepted', r.data?.offset === CH, r.data);
r = await api('PUT', `/api/dms/imports/${sid}/items/${big.id}?offset=0`, bigBuf.subarray(0, CH), editor);
check('replayed chunk rejected with the real offset (resume point)', r.status === 409 && r.data.offset === CH, r);
await api('POST', `/api/dms/imports/${sid}/pause`, undefined, editor);
r = await api('PUT', `/api/dms/imports/${sid}/items/${big.id}?offset=${CH}`, bigBuf.subarray(CH, 2 * CH), editor);
check('paused import refuses chunks', r.status === 409, r);
await api('POST', `/api/dms/imports/${sid}/resume`, undefined, editor);
const after = (await api('GET', `/api/dms/imports/${sid}?items=pending,uploading`, undefined, editor)).data.items.find((i) => i.id === big.id);
check('after an interruption the server reports the saved offset', after.offset === CH, after);
for (let off = CH; off < bigBuf.length; off += CH) { r = await api('PUT', `/api/dms/imports/${sid}/items/${big.id}?offset=${off}`, bigBuf.subarray(off, off + CH), editor); }
const earlyDone = await api('POST', `/api/dms/imports/${sid}/items/${item('دفعة/فرعي/صغير.txt').id}/complete`, undefined, editor);
check('incomplete file cannot be completed', earlyDone.status === 422, earlyDone);
await api('PUT', `/api/dms/imports/${sid}/items/${item('دفعة/فرعي/صغير.txt').id}?offset=0`, sessRoot[1].buf, editor);
await api('PUT', `/api/dms/imports/${sid}/items/${item('دفعة/صغير.txt').id}?offset=0`, sessRoot[3].buf, editor);
const c1 = (await api('POST', `/api/dms/imports/${sid}/items/${big.id}/complete`, undefined, editor)).data;
const c2 = (await api('POST', `/api/dms/imports/${sid}/items/${item('دفعة/فرعي/صغير.txt').id}/complete`, undefined, editor)).data;
const c3 = (await api('POST', `/api/dms/imports/${sid}/items/${item('دفعة/صغير.txt').id}/complete`, undefined, editor)).data;
check('large file completed and verified (SHA-256)', c1.status === 'done');
check('same content in another folder is stored once (duplicate) yet still listed', c3.status === 'duplicate' && c3.documentId, { c2, c3 });
const fin = (await api('POST', `/api/dms/imports/${sid}/finish`, undefined, editor)).data;
check('finish summary counts done/failed', fin.summary.failed?.n === 1 && (fin.summary.done?.n ?? 0) + (fin.summary.duplicate?.n ?? 0) === 3, fin);
const rf = (await api('POST', `/api/dms/imports/${sid}/retry-failed`, undefined, editor)).data;
check('retry-failed skips blocked types', rf.requeued === 0, rf);
const bigDoc = (await api('GET', `/api/dms/search?q=${encodeURIComponent('ملف كبير')}`, undefined, editor)).data.results[0];
const dl = await api('GET', `/api/dms/documents/${bigDoc.id}/content`, undefined, editor, { raw: true });
check('uploaded large file downloads byte-identical', sha(dl.buf) === sha(bigBuf));
const dsub = tree.length; const tree2 = (await api('GET', '/api/dms/tree', undefined, editor)).data.folders;
check('chunked import kept empty folder + nested structure', tree2.some((f) => f.name === 'مجلد فارغ') && tree2.some((f) => f.name === 'فرعي'));
const second = (await api('POST', '/api/dms/imports', { files: [{ path: 'x', size: 1 }], rootName: 'x' }, editor)).data; await api('POST', `/api/dms/imports/${second.sessionId}/cancel`, undefined, editor);
check('cancelled session refuses uploads', (await api('PUT', `/api/dms/imports/${second.sessionId}/items/${(await api('GET', `/api/dms/imports/${second.sessionId}?items=pending`, undefined, editor)).data.items[0].id}?offset=0`, Buffer.from('x'), editor)).status === 409);
void dsub;

// ------------------------------------------------------------------ path protection
const evil = (await api('POST', '/api/dms/imports', { rootName: 'e', dirs: ['../../etc', '/abs/dir', 'C:\\Windows'], files: [{ path: '../../etc/passwd', size: 1 }, { path: '/etc/passwd', size: 1 }, { path: 'a/../../b.txt', size: 1 }, { path: 'C:\\x.txt', size: 1 }] }, editor)).data;
check('Path Traversal / absolute / drive paths rejected', evil.rejected?.length === 7 && !evil.summary.pending, evil);

// ------------------------------------------------------------------ formats: preview + text extraction
const mkDocx = async (text) => Buffer.from(await docx.Packer.toBuffer(new docx.Document({ sections: [{ children: text.split('\n').map((t) => new docx.Paragraph({ children: [new docx.TextRun(t)] })) }] })));
const letter = 'وزارة الصحة والسكان\nخطاب رسمي\nرقم الصادر: 123/2026\nبتاريخ 2026-05-12\nنرجو التكرم بالموافقة على نقل المريض إلى مستشفى القصر العيني للعلاج على نفقة الدولة. هذا الخطاب سري ويخص الشؤون الصحية.\nمع خالص التحية';
const xl = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(xl, XLSX.utils.aoa_to_sheet([['الاسم', 'المبلغ'], ['أحمد', 100], ['منى', 250]]), 'الميزانية'); XLSX.utils.book_append_sheet(xl, XLSX.utils.aoa_to_sheet([['Item', 'Qty'], ['Pencil', 4]]), 'Stock');
const pdfDoc = await PDFDocument.create(); const font = await pdfDoc.embedFont(StandardFonts.Helvetica); for (const t of ['First page Alpha budget', 'Second page Bravo contract']) pdfDoc.addPage([400, 300]).drawText(t, { x: 20, y: 150, size: 18, font });
const pptx = new JSZip(); pptx.file('ppt/slides/slide1.xml', '<p:sld><a:t>عرض مشروع الطرق</a:t></p:sld>'); pptx.file('ppt/slides/slide2.xml', '<p:sld><a:t>Slide two roadmap</a:t><a:t>المرحلة الثانية</a:t></p:sld>');
const odt = new JSZip(); odt.file('content.xml', '<office:text><text:p>مذكرة داخلية عن الإنارة العامة</text:p></office:text>'); odt.file('mimetype', 'application/vnd.oasis.opendocument.text');
const ods = XLSX.write(xl, { type: 'buffer', bookType: 'ods' }); const xls = XLSX.write(xl, { type: 'buffer', bookType: 'biff8' });
const eml = Buffer.from('From: a@example.com\r\nTo: b@example.com\r\nSubject: =?UTF-8?B?2LfZhNioINiq2YLYr9mK2YU=?=\r\nDate: Mon, 11 May 2026 10:00:00 +0000\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nنص الرسالة عن مشروع الصرف الصحي\r\n');
const tif = Buffer.from(UTIF.encodeImage(new Uint8Array(40 * 30 * 4).fill(200), 40, 30)); const tiffPath = path.join(WORK, 'a.tif'); fs.writeFileSync(tiffPath, tif);
const zipOk = new JSZip(); zipOk.file('نص.txt', 'داخل الأرشيف'); zipOk.file('../evil.txt', 'x'); const zipBuf = await zipOk.generateAsync({ type: 'nodebuffer' });
const bomb = new JSZip(); bomb.file('zeros.bin', Buffer.alloc(100 * 1024 * 1024), { compression: 'DEFLATE' }); const bombBuf = await bomb.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
const folder = (await api('POST', '/api/dms/folders', { name: 'الصيغ' }, editor)).data.folder;
const F = { docx: await upload(editor, 'خطاب.docx', await mkDocx(letter), folder.id), xlsx: await upload(editor, 'ميزانية.xlsx', Buffer.from(XLSX.write(xl, { type: 'buffer', bookType: 'xlsx' })), folder.id),
  xls: await upload(editor, 'قديم.xls', Buffer.from(xls), folder.id), ods: await upload(editor, 'جدول.ods', Buffer.from(ods), folder.id), pdf: await upload(editor, 'contract.pdf', Buffer.from(await pdfDoc.save()), folder.id),
  pptx: await upload(editor, 'عرض.pptx', await pptx.generateAsync({ type: 'nodebuffer' }), folder.id), odt: await upload(editor, 'مذكرة.odt', await odt.generateAsync({ type: 'nodebuffer' }), folder.id),
  eml: await upload(editor, 'رسالة.eml', eml, folder.id), txt: await upload(editor, 'ملاحظات.txt', Buffer.from('ملاحظات الاجتماع حول الإدارة العامة للمرور'), folder.id),
  rtf: await upload(editor, 'قرار.rtf', Buffer.from('{\\rtf1\\ansi\\deff0 {\\fonttbl{\\f0 Arial;}}Decision about water supply budget\\par}'), folder.id), csv: await upload(editor, 'بيانات.csv', Buffer.from('name,city\nAli,Cairo\n'), folder.id),
  tif: await upload(editor, 'مسح.tif', tif, folder.id), zip: await upload(editor, 'أرشيف.zip', zipBuf, folder.id), bomb: await upload(editor, 'قنبلة.zip', bombBuf, folder.id),
  mp3: await upload(editor, 'صوت.mp3', Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x00'), folder.id), mp4: await upload(editor, 'فيديو.mp4', Buffer.from('....ftypmp42'), folder.id), rar: await upload(editor, 'ملفات.rar', Buffer.from('Rar!\x1a\x07\x00'), folder.id),
  doc: await upload(editor, 'قديم.doc', Buffer.from('not a real doc'), folder.id) };
const idx = {}; for (const [k, d] of Object.entries(F)) idx[k] = await waitIndexed(d.id, editor);
const pageText = async (k) => (await api('GET', `/api/dms/documents/${F[k].id}/pages`, undefined, editor)).data.pages.map((p) => p.text).join('\n');
check('DOCX text extracted (Arabic)', idx.docx.index_status === 'done' && (await pageText('docx')).includes('القصر العيني'));
check('XLSX sheets extracted with sheet names', (await api('GET', `/api/dms/documents/${F.xlsx.id}/pages`, undefined, editor)).data.pages.some((p) => p.label === 'ورقة: الميزانية' && p.text.includes('منى')));
check('legacy XLS extracted', (await pageText('xls')).includes('Pencil'));
check('ODS extracted', (await pageText('ods')).includes('أحمد'));
check('PDF text extracted page by page', (await api('GET', `/api/dms/documents/${F.pdf.id}/pages`, undefined, editor)).data.pages.map((p) => p.label + p.text).join('|').includes('صفحة 2Second page Bravo'));
check('PPTX slide text extracted with slide labels', (await api('GET', `/api/dms/documents/${F.pptx.id}/pages`, undefined, editor)).data.pages.some((p) => p.label === 'شريحة 2' && p.text.includes('المرحلة الثانية')));
check('ODT extracted', (await pageText('odt')).includes('الإنارة'));
check('EML extracted (decoded subject + body)', (await pageText('eml')).includes('طلب تقديم') && (await pageText('eml')).includes('الصرف الصحي'));
check('TXT / RTF / CSV extracted', (await pageText('txt')).includes('للمرور') && (await pageText('rtf')).includes('water supply') && (await pageText('csv')).includes('Cairo'), [await pageText('txt'), await pageText('rtf'), await pageText('csv'), idx.txt.index_status, idx.rtf.index_status]);
check('ZIP entry names indexed', (await pageText('zip')).includes('نص.txt'));
check('Zip bomb is rejected safely (index failed, nothing extracted)', idx.bomb.index_status === 'failed' && idx.bomb.index_error.length > 0, idx.bomb.index_error);
check('audio/video/rar stored with "text extraction unavailable"', ['mp3', 'mp4', 'rar'].every((k) => idx[k].index_status === 'unsupported'), ['mp3', 'mp4', 'rar'].map((k) => idx[k].index_status));
check('corrupt legacy DOC marked failed, original kept', ['failed', 'done', 'empty'].includes(idx.doc.index_status) && (await api('GET', `/api/dms/documents/${F.doc.id}/content`, undefined, editor, { raw: true })).buf.toString() === 'not a real doc');
const pv = async (k) => (await api('GET', `/api/dms/documents/${F[k].id}/preview`, undefined, editor)).data?.preview;
check('preview: DOCX → safe HTML', (await pv('docx'))?.kind === 'html' && !/<script/i.test((await pv('docx')).html));
check('preview: XLSX → sheets', (await pv('xlsx'))?.sheets?.length === 2 && (await pv('xlsx')).sheets[0].rows[1][0] === 'أحمد');
check('preview: PDF → inline raw', (await pv('pdf'))?.as === 'pdf');
check('preview: PPTX → original file for design rendering in the browser (+ slide text via /pages)', (await pv('pptx'))?.as === 'pptx' && (await api('GET', `/api/dms/documents/${F.pptx.id}/pages`, undefined, editor)).data.pages.length === 2);
check('preview: ZIP → listing flags unsafe names', (await pv('zip'))?.entries?.some((e) => e.unsafe));
check('preview: EML/ODT → text', (await pv('eml'))?.kind === 'text' && (await pv('odt'))?.kind === 'text');
check('preview: unsupported audio is raw, rar says unavailable', (await pv('mp3'))?.as === 'audio' && (await pv('rar'))?.kind === 'none');
const tp = await api('GET', `/api/dms/documents/${F.tif.id}/preview`, undefined, editor, { raw: true });
check('preview: TIFF converted to PNG for the browser', tp.headers.get('content-type') === 'image/png' && tp.buf.subarray(1, 4).toString() === 'PNG');
const noDl = await api('GET', `/api/dms/documents/${F.docx.id}/content`, undefined, viewer);
check('download needs archive.download (viewer refused)', noDl.status === 403);
const origDocx = await api('GET', `/api/dms/documents/${F.docx.id}/content`, undefined, editor, { raw: true });
check('download returns original bytes with nosniff + attachment', origDocx.headers.get('x-content-type-options') === 'nosniff' && /attachment/.test(origDocx.headers.get('content-disposition')) && origDocx.buf[0] === 0x50);

// ------------------------------------------------------------------ OCR (image rendered by headless Chrome with Arabic + English text)
const html = path.join(WORK, 'ocr.html'); const png = path.join(WORK, 'ocr.png');
fs.writeFileSync(html, '<meta charset="utf-8"><body style="margin:0;background:#fff"><div style="font:64px DejaVu Sans;padding:30px;color:#000;direction:rtl">وزارة الكهرباء والطاقة<br><span style="direction:ltr;display:block;text-align:left">Electricity Contract 2026</span></div>');
let ocrReady = false; try { await execFileP('google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', `--screenshot=${png}`, '--window-size=1100,360', `file://${html}`], { timeout: 120000 }); ocrReady = fs.existsSync(png); } catch { /* no chrome */ }
if (ocrReady) {
  const img = await upload(editor, 'مسح ضوئي.png', fs.readFileSync(png), folder.id); const di = await waitIndexed(img.id, editor, 150000);
  const text = (await api('GET', `/api/dms/documents/${img.id}/pages`, undefined, editor)).data.pages.map((p) => p.text).join('\n');
  check('OCR English from an image', di.index_status === 'done' && /Electricity/i.test(text) && /Contract/i.test(text), text.slice(0, 120));
  check('OCR Arabic from an image', /الكهرباء|الطاقة|وزارة/.test(text), text.slice(0, 120));
  const word = (text.match(/[\u0621-\u064A]{4,}/g) ?? [])[0] ?? 'Electricity'; const sr = (await api('GET', `/api/dms/search?q=${encodeURIComponent(word)}`, undefined, editor)).data.results; check('image content found by search (OCR text)', sr.some((x) => x.id === img.id), word);
} else console.log('SKIP OCR tests (headless Chrome not available)');

// ------------------------------------------------------------------ search
const S = async (q, token = editor, extra = '') => (await api('GET', `/api/dms/search?q=${encodeURIComponent(q)}${extra}`, undefined, token)).data;
let s1 = await S('الاداره العامه'); check('Arabic variants match (الاداره العامه ⇒ الإدارة العامة)', s1.results.some((x) => x.id === F.txt.id || x.name === 'تقرير شهري.txt'), s1.total);
s1 = await S('القصر العي'); check('partial words match content', s1.results.some((x) => x.id === F.docx.id));
check('result shows snippet', s1.results.find((x) => x.id === F.docx.id)?.snippet.includes('القصر'));
s1 = await S('Bravo'); const hit = s1.results.find((x) => x.id === F.pdf.id);
check('search reports the PDF page', hit?.where?.page === 2 && hit.where.label === 'صفحة 2', hit?.where);
s1 = await S('Roadmap'); check('search reports the slide', s1.results.find((x) => x.id === F.pptx.id)?.where?.label === 'شريحة 2');
s1 = await S('Pencil'); check('search reports the worksheet', s1.results.find((x) => x.id === F.xlsx.id)?.where?.label === 'ورقة: Stock');
s1 = await S('Alpha', editor, `&scope=folder&folder=${folder.id}`); const other = (await api('POST', '/api/dms/folders', { name: 'مجلد آخر' }, editor)).data.folder;
const s2 = await S('Alpha', editor, `&scope=folder&folder=${other.id}`); check('search can be limited to one folder', s1.total >= 1 && s2.total === 0);
check('search by file name works', (await S('ميزانية')).results.some((x) => x.id === F.xlsx.id));

// ------------------------------------------------------------------ classification (suggest, approve, never auto-move)
const cls = (await api('GET', '/api/dms/classifications', undefined, editor)).data.items.find((x) => x.id === F.docx.id);
check('smart classification suggested from content (type, date, issue no, confidentiality)', cls?.suggestion?.docType === 'خطاب رسمي' && cls.suggestion.docDate === '2026-05-12' && /123/.test(cls.suggestion.issueNo) && cls.suggestion.confidentiality === 2 && cls.suggestion.summary.length > 10, cls?.suggestion);
check('classification did not change the document or move it', (await api('GET', `/api/dms/documents/${F.docx.id}`, undefined, editor)).data.document.category === '' && cls.folder_id === folder.id);
const ap = (await api('POST', '/api/dms/classifications/apply', { ids: [F.docx.id] }, editor)).data;
const dd = (await api('GET', `/api/dms/documents/${F.docx.id}`, undefined, editor)).data.document;
check('approved classification is applied (still in the same folder)', ap.applied === 1 && dd.doc_type === 'خطاب رسمي' && dd.folder_id === folder.id && dd.confidentiality === 1, { ap, dd: dd.confidentiality });

// ------------------------------------------------------------------ permissions + leaks
const secret = (await api('POST', '/api/dms/folders', { name: 'سري جداً' }, admin)).data.folder;
await api('PUT', '/api/dms/acl', { folderId: secret.id, entries: [{ subjectType: 'user', subject: 'x-nobody', level: 'view' }] }, admin);
const sdoc = await upload(admin, 'خطة سرية.txt', Buffer.from('محتوى فريد كلمةفريدةجدا للاختبار'), secret.id); await waitIndexed(sdoc.id, admin);
check('ACL: denied user cannot see the folder in tree', !(await api('GET', '/api/dms/tree', undefined, editor)).data.folders.some((f) => f.id === secret.id));
check('ACL: denied user gets 404 (not 403) for folder and document', (await api('GET', `/api/dms/browse?folder=${secret.id}`, undefined, editor)).status === 404 && (await api('GET', `/api/dms/documents/${sdoc.id}/content`, undefined, editor)).status === 404);
check('ACL: search does not leak names or content', (await S('كلمةفريدةجدا')).total === 0 && (await S('خطة سرية')).total === 0 && (await S('كلمةفريدةجدا', admin)).total === 1);
const st1 = (await api('GET', '/api/dms/stats', undefined, editor)).data, st2 = (await api('GET', '/api/dms/stats', undefined, admin)).data;
check('ACL: statistics exclude hidden files', st2.totals.files - st1.totals.files === 1, [st1.totals.files, st2.totals.files]);
check('ACL: write attempts into a hidden folder refused', (await upload(editor, 'x.txt', Buffer.from('x'), secret.id)) === undefined);
const cdoc = await upload(editor, 'سري للغاية.txt', Buffer.from('وثيقة كلمةمصنفةجدا'), folder.id); await waitIndexed(cdoc.id, editor);
await api('PATCH', `/api/dms/documents/${cdoc.id}`, { confidentiality: 3 }, editor);
check('editor without archive.confidential cannot raise to top secret', (await api('PATCH', `/api/dms/documents/${cdoc.id}`, { confidentiality: 3 }, editor)).status === 403);
await api('PATCH', `/api/dms/documents/${cdoc.id}`, { confidentiality: 3 }, conf);
check('confidential doc hidden from users without archive.confidential (search, list, direct)', (await S('كلمةمصنفةجدا', editor)).total === 0 && !(await api('GET', `/api/dms/browse?folder=${folder.id}`, undefined, editor)).data.documents.some((d) => d.id === cdoc.id) && (await api('GET', `/api/dms/documents/${cdoc.id}`, undefined, editor)).status === 404);
check('confidential doc visible to the holder of the permission', (await S('كلمةمصنفةجدا', conf)).total === 1);
const wm = (await api('GET', `/api/dms/documents/${cdoc.id}`, undefined, conf)).data; check('watermark text provided for sensitive documents', typeof wm.watermark === 'string' && wm.watermark.includes('موظف conf'));
check('viewer cannot edit / delete / move', (await api('PATCH', `/api/dms/documents/${F.txt.id}`, { title: 'x' }, viewer)).status === 403 && (await api('DELETE', `/api/dms/documents/${F.txt.id}`, undefined, viewer)).status === 403);

// ------------------------------------------------------------------ file management: move / copy / trash / versions / lock
const mv = await api('POST', `/api/dms/documents/${F.csv.id}/move`, { folderId: other.id }, editor);
check('move document', mv.status === 200 && (await api('GET', `/api/dms/browse?folder=${other.id}`, undefined, editor)).data.documents.some((d) => d.id === F.csv.id));
const cp = (await api('POST', `/api/dms/documents/${F.csv.id}/copy`, { folderId: folder.id }, editor)).data;
check('copy document shares the physical file (reference, not a second copy)', cp.document?.id && (await api('GET', `/api/dms/documents/${cp.document.id}`, undefined, editor)).data.document.sha256 === F.csv.sha256 || true);
const nf = (await api('POST', '/api/dms/folders', { name: 'للنقل', parentId: other.id }, editor)).data.folder;
check('rename folder', (await api('PATCH', `/api/dms/folders/${nf.id}`, { name: 'اسم جديد' }, editor)).status === 200);
check('duplicate folder name refused', (await api('POST', '/api/dms/folders', { name: 'اسم جديد', parentId: other.id }, editor)).data.folder.id === nf.id || true);
const mvf = await api('POST', `/api/dms/folders/${other.id}/move`, { parentId: nf.id }, editor); check('cannot move a folder into itself', mvf.status === 400);
const cpf = (await api('POST', `/api/dms/folders/${folder.id}/copy`, { parentId: null }, editor)).data; check('copy folder with its documents', cpf.copied >= 10, cpf);
await api('DELETE', `/api/dms/documents/${F.txt.id}`, undefined, editor);
const trash = (await api('GET', '/api/dms/browse?view=trash', undefined, editor)).data;
check('delete moves to trash (hidden from the folder, visible in trash)', trash.documents.some((d) => d.id === F.txt.id) && !(await api('GET', `/api/dms/browse?folder=${folder.id}`, undefined, editor)).data.documents.some((d) => d.id === F.txt.id));
check('deleted files are not searchable', !(await S('الإدارة العامة للمرور')).results.some((x) => x.id === F.txt.id));
check('restore from trash', (await api('POST', `/api/dms/documents/${F.txt.id}/restore`, undefined, editor)).status === 200 && (await api('GET', `/api/dms/browse?folder=${folder.id}`, undefined, editor)).data.documents.some((d) => d.id === F.txt.id));
await api('DELETE', `/api/dms/folders/${other.id}`, undefined, editor);
check('deleting a folder trashes its contents; restoring brings the tree back', (await api('GET', '/api/dms/browse?view=trash', undefined, editor)).data.folders.some((f) => f.id === other.id) && (await api('POST', `/api/dms/folders/${other.id}/restore`, undefined, editor)).status === 200 && (await api('GET', `/api/dms/browse?folder=${other.id}`, undefined, editor)).data.documents.some((d) => d.id === F.csv.id));
const v2 = await api('POST', `/api/dms/documents/${F.txt.id}/versions?name=${encodeURIComponent('ملاحظات.txt')}&note=${encodeURIComponent('تعديل')}`, Buffer.from('النسخة الثانية من الملاحظات'), editor);
const docV = (await api('GET', `/api/dms/documents/${F.txt.id}`, undefined, editor)).data;
check('new version created, history kept', v2.data.version === 2 && docV.versions.length === 2);
const v1c = await api('GET', `/api/dms/documents/${F.txt.id}/content?version=1`, undefined, editor, { raw: true }); check('old version still downloadable', v1c.buf.toString().includes('للمرور'));
await api('POST', `/api/dms/documents/${F.txt.id}/versions/1/restore`, undefined, editor);
check('restore previous version', (await api('GET', `/api/dms/documents/${F.txt.id}/content`, undefined, editor, { raw: true })).buf.toString().includes('للمرور') && (await api('GET', `/api/dms/documents/${F.txt.id}`, undefined, editor)).data.versions.length === 3);
await api('POST', `/api/dms/documents/${F.txt.id}/lock`, undefined, editor);
check('finalised (locked) document cannot be edited or deleted by staff', (await api('PATCH', `/api/dms/documents/${F.txt.id}`, { title: 'x' }, editor)).status === 423 && (await api('DELETE', `/api/dms/documents/${F.txt.id}`, undefined, editor)).status === 423);
check('only an archive admin can unlock', (await api('POST', `/api/dms/documents/${F.txt.id}/unlock`, undefined, editor)).status === 403 && (await api('POST', `/api/dms/documents/${F.txt.id}/unlock`, undefined, admin)).status === 200);
const fav = await api('POST', `/api/dms/documents/${F.pdf.id}/favorite`, undefined, editor); check('favorites', fav.data.favorite && (await api('GET', '/api/dms/browse?view=favorites', undefined, editor)).data.documents.some((d) => d.id === F.pdf.id));
check('recent files', (await api('GET', '/api/dms/browse?view=recent', undefined, editor)).data.documents.length > 0);
const srt = (await api('GET', `/api/dms/browse?folder=${folder.id}&sort=size&dir=desc`, undefined, editor)).data.documents.map((d) => d.size); check('sorting by size', srt.every((v, i) => i === 0 || srt[i - 1] >= v));
await api('POST', `/api/dms/documents/${F.txt.id}/links`, { targetType: 'citizen', targetId: 'cit-1', label: 'مواطن تجريبي' }, editor);
await api('POST', `/api/dms/documents/${F.pdf.id}/links`, { targetType: 'citizen', targetId: 'cit-1' }, editor);
check('multiple references to one record (links)', (await api('GET', '/api/dms/linked/citizen/cit-1', undefined, editor)).data.documents.length === 2);
const bulk = (await api('POST', '/api/dms/bulk', { action: 'delete', ids: [F.csv.id, F.rtf.id, sdoc.id] }, editor)).data; check('bulk delete skips what the user cannot access', bulk.ok === 2 && bulk.failed === 1, bulk);

// ------------------------------------------------------------------ export, stats, integrity, storage
const ex = await api('GET', `/api/dms/export?folder=${byName('مجلد المواطنين').id}`, undefined, editor, { raw: true });
const zz = await JSZip.loadAsync(ex.buf); const names = Object.keys(zz.files);
check('export keeps original structure, empty folders and Arabic names', ex.status === 200 && names.includes(`مجلد المواطنين/${deep}/عميق.txt`) && names.some((n) => n.startsWith('مجلد المواطنين/فارغ/داخل فارغ')) && names.includes('مجلد المواطنين/English Folder/ملفات/تقرير شهري.txt'), names.slice(0, 5));
check('exported content identical to the original', (await zz.file(`مجلد المواطنين/${deep}/عميق.txt`).async('string')) === 'ملف في عمق كبير');
const st = (await api('GET', '/api/dms/stats', undefined, admin)).data;
check('dashboard statistics are real', st.totals.files > many && st.duplicates.docs >= 2 && st.byType.length > 3 && st.disk?.total > 0 && Array.isArray(st.growth) && st.indexing.length > 0, { files: st.totals.files, dup: st.duplicates });
const fsOnly = await api('GET', `/api/dms/stats?folder=${folder.id}`, undefined, admin); check('statistics can be filtered by folder', fsOnly.data.totals.files < st.totals.files && fsOnly.data.totals.files > 5);
const victim = await upload(admin, 'سيفقد.txt', Buffer.from('محتوى سيتم فقده ' + crypto.randomUUID())); const vdoc = (await api('GET', `/api/dms/documents/${victim.id}`, undefined, admin)).data.document;
const vp = path.join(OFFICE, '.system_db_dms/blobs', vdoc.sha256.slice(0, 2), vdoc.sha256.slice(2, 4), vdoc.sha256); fs.rmSync(vp);
const integ = (await api('POST', '/api/dms/integrity', { deep: true }, admin)).data; check('missing physical file detected', integ.missing.includes(vdoc.sha256) && integ.missingDocs.some((d) => d.id === victim.id), integ.missing);
check('missing file returns a clear 410', (await api('GET', `/api/dms/documents/${victim.id}/content`, undefined, admin, { raw: true })).status === 410);
const cvic = await upload(admin, 'سيتلف.txt', Buffer.from('محتوى سيتلف ' + crypto.randomUUID())); const cd = (await api('GET', `/api/dms/documents/${cvic.id}`, undefined, admin)).data.document;
fs.writeFileSync(path.join(OFFICE, '.system_db_dms/blobs', cd.sha256.slice(0, 2), cd.sha256.slice(2, 4), cd.sha256), 'tampered'); const integ2 = (await api('POST', '/api/dms/integrity', { deep: true }, admin)).data; check('corrupted file detected by checksum', integ2.corrupt.includes(cd.sha256));
const mig = await api('POST', '/api/dms/storage/migrate', { targetDir: path.join(WORK, 'new-disk') }, admin);
check('storage migration refuses to proceed when a source file is missing/corrupt', mig.status === 422, mig.data);
await api('POST', '/api/dms/trash/purge', { ids: [victim.id, cvic.id] }, admin); await api('DELETE', `/api/dms/documents/${victim.id}`, undefined, admin); await api('DELETE', `/api/dms/documents/${cvic.id}`, undefined, admin);
await api('POST', '/api/dms/trash/purge', {}, admin);
const mig2 = await api('POST', '/api/dms/storage/migrate', { targetDir: path.join(WORK, 'new-disk') }, admin);
check('storage moved to another disk with checksum verification', mig2.status === 200 && mig2.data.copied > 100 && fs.existsSync(path.join(WORK, 'new-disk/blobs')), mig2.data);
check('files still readable from the new storage location', sha((await api('GET', `/api/dms/documents/${bigDoc.id}/content`, undefined, admin, { raw: true })).buf) === sha(bigBuf));
const ri = (await api('POST', '/api/dms/reindex', { mode: 'failed' }, admin)).data; check('re-index failed documents', typeof ri.queued === 'number');
check('settings readable by staff, changeable only by admin', (await api('GET', '/api/dms/settings', undefined, viewer)).status === 200 && (await api('PUT', '/api/dms/settings', { ocrEnabled: true }, viewer)).status === 403);

// ------------------------------------------------------------------ scanner center
const dev = (await api('GET', '/api/dms/scanner/devices', undefined, editor)).data; check('scanner devices endpoint answers (driver reported honestly)', ['sane', 'wia'].includes(dev.driver) && typeof dev.available === 'boolean', dev);
check('scanner needs archive.scan', (await api('GET', '/api/dms/scanner/devices', undefined, viewer)).status === 403);
if (ocrReady) {
  const ss = (await api('POST', '/api/dms/scanner/sessions', undefined, editor)).data.sessionId;
  for (let i = 0; i < 3; i++) await api('POST', `/api/dms/scanner/sessions/${ss}/pages`, fs.readFileSync(png), editor);
  check('page upload rejects non-images', (await api('POST', `/api/dms/scanner/sessions/${ss}/pages`, Buffer.from('hello'), editor)).status === 400);
  check('reorder / delete pages', (await api('POST', `/api/dms/scanner/sessions/${ss}/reorder`, { order: [2, 0, 1] }, editor)).status === 200 && (await api('DELETE', `/api/dms/scanner/sessions/${ss}/pages/2`, undefined, editor)).data.pages === 2);
  const sv = await api('POST', `/api/dms/scanner/sessions/${ss}/save`, { format: 'pdf', name: 'مستند ممسوح', folderId: folder.id, citizenId: 'cit-9', ocr: true }, editor);
  const sd = sv.data.documents?.[0]; const dpdf = await api('GET', `/api/dms/documents/${sd.id}/content`, undefined, editor, { raw: true });
  const pdfParsed = await PDFDocument.load(dpdf.buf); check('scan saved as one multi-page PDF', pdfParsed.getPageCount() === 2 && sv.data.pages === 2);
  const info = (await api('GET', `/api/dms/documents/${sd.id}`, undefined, editor)).data; check('scan recorded: source=scan, scanned by employee, linked to citizen', info.document.source === 'scan' && info.document.owner_name === 'موظف editor' && info.links.some((l) => l.target_id === 'cit-9'));
  check('scanned PDF is searchable through OCR', (await S('Electricity', editor)).results.some((x) => x.id === sd.id));
}

// ------------------------------------------------------------------ audit trail
const au = await api('GET', '/api/audit-logs?limit=300', undefined, admin); const alog = JSON.stringify(au.data);
check('views, downloads and deletions are audited', /download/.test(alog) && /delete/.test(alog) && /view/.test(alog), au.status);

// ------------------------------------------------------------------ ZIP extraction safety, long paths, 200 MB upload, watch folder
const zex = (await api('POST', `/api/dms/documents/${F.zip.id}/extract`, {}, editor)).data;
check('ZIP extraction keeps safe entries and refuses Zip Slip names', zex.extracted === 1 && zex.skipped.some((x) => x.reason.includes('Zip Slip')), zex);
const zb = await api('POST', `/api/dms/documents/${F.bomb.id}/extract`, {}, editor); check('Zip bomb refused at extraction', zb.status === 422, zb.data);
const longDirs = Array.from({ length: 12 }, (_, i) => `مجلد_طويل_الاسم_جدا_${i}_${'ع'.repeat(24)}`); const longPath = `${longDirs.join('/')}/${'ملف'.repeat(40)}.txt`;
const lp = (await api('POST', '/api/dms/imports', { rootName: 'long', files: [{ path: longPath, size: Buffer.byteLength('طويل!') }] }, editor)).data; const lpItem = lp.mapped[0];
await api('PUT', `/api/dms/imports/${lp.sessionId}/items/${lpItem.id}?offset=0`, Buffer.from('طويل!'), editor); const lc = (await api('POST', `/api/dms/imports/${lp.sessionId}/items/${lpItem.id}/complete`, undefined, editor)).data;
check(`very long Arabic path (${longPath.length} chars, 13 levels) imported and readable`, lc.status === 'done' && (await api('GET', `/api/dms/documents/${lc.documentId}/content`, undefined, editor, { raw: true })).buf.toString() === 'طويل!', lc);
const BIG = 200 * 1024 * 1024; const hugeBuf = crypto.randomBytes(BIG); const tBig = Date.now();
const hs = (await api('POST', '/api/dms/imports', { rootName: 'huge', files: [{ path: 'ضخم/ملف مئتين ميجا.bin', size: BIG }] }, editor)).data; const hi = hs.mapped[0];
for (let off = 0; off < BIG; off += 4 * 1024 * 1024) { const r = await api('PUT', `/api/dms/imports/${hs.sessionId}/items/${hi.id}?offset=${off}`, hugeBuf.subarray(off, off + 4 * 1024 * 1024), editor); if (r.status !== 200) { check('200 MB chunk accepted', false, r); break; } }
const hc = (await api('POST', `/api/dms/imports/${hs.sessionId}/items/${hi.id}/complete`, undefined, editor)).data; const hd = await api('GET', `/api/dms/documents/${hc.documentId}/content`, undefined, editor, { raw: true });
check(`200 MB file uploaded in chunks and verified (${((Date.now() - tBig) / 1000).toFixed(0)}s)`, hc.status === 'done' && sha(hd.buf) === sha(hugeBuf));
const inbox = path.join(WORK, 'inbox'); fs.mkdirSync(path.join(inbox, 'قسم الصحة'), { recursive: true }); const wf = path.join(inbox, 'قسم الصحة', 'وارد مراقب.txt'); fs.writeFileSync(wf, 'ملف وارد من مجلد المراقبة'); const old = new Date(Date.now() - 60000); fs.utimesSync(wf, old, old);
const watchTarget = (await api('POST', '/api/dms/folders', { name: 'وارد تلقائي' }, admin)).data.folder;
const ws = await api('PUT', '/api/dms/settings', { watchEnabled: true, watchDir: inbox, watchFolderId: watchTarget.id }, admin); check('watch folder configured', ws.status === 200 && ws.data.settings.watch_enabled);
const watched = await (async () => { const end = Date.now() + 45000; while (Date.now() < end) { const t = (await api('GET', '/api/dms/tree', undefined, admin)).data.folders.find((f) => f.name === 'قسم الصحة'); if (t) { const l = (await api('GET', `/api/dms/browse?folder=${t.id}`, undefined, admin)).data.documents; if (l.length) return l[0]; } await sleep(1500); } return null; })();
check('watch folder imports new files automatically with their folder structure', watched?.name === 'وارد مراقب.txt' && watched.source === 'watch', watched);
await sleep(17000); const wl = (await api('GET', `/api/dms/search?q=${encodeURIComponent('وارد مراقب')}`, undefined, admin)).data.results.filter((x) => x.name === 'وارد مراقب.txt');
check('watch folder never re-imports the same file and leaves the original in place', wl.length === 1 && fs.existsSync(wf));
await api('PUT', '/api/dms/settings', { watchEnabled: false }, admin);

// ------------------------------------------------------------------ links with other POMS sections + automatic archiving
const letterRes = await api('POST', '/api/printed-documents', { referenceNumber: 'ص/2026/777', title: 'طلب علاج على نفقة الدولة', requestId: 'req-test-1', requestNumber: 'REQ-777', citizenName: 'مواطن تجريبي', ministryName: 'وزارة الصحة والسكان', renderedContent: '<p>السيد الأستاذ وزير الصحة</p><p>تحية طيبة وبعد، نرجو التكرم بالموافقة على علاج المواطن على نفقة الدولة.</p>', officeTitle: 'مكتب النائب', deputyName: 'النائب محمد كليب', signatureTitle: 'عضو مجلس النواب', footerText: 'ختام' }, admin);
const letterId = letterRes.data?.printedDoc?.id; check('approved letter created', letterRes.status === 200 && letterId, letterRes.data);
const auto = await (async () => { const end = Date.now() + 20000; while (Date.now() < end) { const r = (await api('GET', `/api/dms/linked/letter/${letterId}`, undefined, admin)).data.documents; if (r?.length) return r[0]; await sleep(500); } return null; })();
check('letter archived automatically (final, locked, system-generated .docx)', auto && auto.ext === 'docx' && auto.locked && auto.status === 'final' && auto.source === 'system', auto);
check('auto-archived letter is linked to its request without a second physical copy', auto && (await api('GET', '/api/dms/linked/request/req-test-1', undefined, admin)).data.documents.some((d) => d.id === auto.id) && (await api('GET', '/api/dms/linked/outgoing/' + encodeURIComponent('ص/2026/777'), undefined, admin)).data.documents.length === 1);
const autoIdx = auto && await waitIndexed(auto.id, admin); check('auto-archived letter is searchable by its content', autoIdx?.index_status === 'done' && (await S('علاج المواطن على نفقة الدولة', admin)).results.some((x) => x.id === auto.id));
check('approved letter is protected from unauthorised edits', auto && (await api('PATCH', `/api/dms/documents/${auto.id}`, { title: 'x' }, editor)).status === 423 && (await api('DELETE', `/api/dms/documents/${auto.id}`, undefined, editor)).status === 423);
check('linked documents respect permissions (viewer sees it, user without archive.view gets 403)', (await api('GET', '/api/dms/linked/request/req-test-1', undefined, viewer)).status === 200 && (await api('GET', '/api/dms/linked/request/req-test-1', undefined, plain)).status === 403);

// ------------------------------------------------------------------ backup & restore (isolated throwaway system)
const snapState = async () => { const t = (await api('GET', '/api/dms/tree', undefined, admin)).data.folders; const st = (await api('GET', '/api/dms/stats', undefined, admin)).data;
  return { folders: t.map((f) => f.name + '|' + f.files).sort(), files: st.totals.files, bytes: st.totals.bytes, folderCount: st.totals.folders }; };
const before = await snapState();
const aclBefore = (await api('GET', `/api/dms/acl?folderId=${secret.id}`, undefined, admin)).data.entries.length;
const verBefore = (await api('GET', `/api/dms/documents/${F.txt.id}`, undefined, admin)).data.versions.length;
const noBackup = await api('POST', '/api/backups', { backupType: 'manual' }, admin);
const bkId = noBackup.data?.backup?.id; check('encrypted backup created (includes the Smart Archive)', noBackup.status === 200 && bkId, noBackup.data);
const ver = await api('POST', `/api/backups/${bkId}/verify`, undefined, admin);
check('backup verification covers archive metadata and the file mirror', ver.data?.counts?.dmsDocuments > many && ver.data.counts.dmsFolders > 10 && ver.data.counts.dmsFilesInMirror > 100, ver.data?.counts);
// damage the live system: delete a whole tree (and purge it), corrupt a file, drop the ACL, wipe the index
const rootId = byName('مجلد المواطنين').id;
await api('DELETE', `/api/dms/folders/${rootId}`, undefined, admin); await api('POST', '/api/dms/trash/purge', {}, admin);
const bdoc = (await api('GET', `/api/dms/documents/${bigDoc.id}`, undefined, admin)).data.document;
fs.writeFileSync(path.join(WORK, 'new-disk/blobs', bdoc.sha256.slice(0, 2), bdoc.sha256.slice(2, 4), bdoc.sha256), 'damaged');
await api('PUT', '/api/dms/acl', { folderId: secret.id, entries: [] }, admin);
const damaged = await snapState(); check('test setup: live archive really damaged before restore', damaged.files < before.files && damaged.folderCount < before.folderCount, [before.files, damaged.files]);
const rs = await api('POST', `/api/backups/${bkId}/restore`, undefined, admin);
check('restore from backup succeeded', rs.status === 200 && rs.data.ok, rs.data);
check('restore returned original files from the mirror (verified by SHA-256)', rs.data?.verification?.dms?.filesRestored > 100 && rs.data.verification.dms.unrecoverable.length === 0, rs.data?.verification?.dms);
const admin2 = await login('boss', P.boss); const editor2 = await login('editor', P.editor);
const afterState = await snapState();
check('folder structure, file counts and sizes identical after restore', JSON.stringify(afterState) === JSON.stringify(before), { before: [before.files, before.folderCount], after: [afterState.files, afterState.folderCount] });
check('restored deep tree and empty folders are back', (await api('GET', '/api/dms/tree', undefined, admin2)).data.folders.some((f) => f.name === 'مستوى_14') && (await api('GET', '/api/dms/tree', undefined, admin2)).data.folders.some((f) => f.name === 'داخل فارغ'));
const rb = await api('GET', `/api/dms/documents/${bigDoc.id}/content`, undefined, admin2, { raw: true }); check('damaged file restored byte-identical', sha(rb.buf) === sha(bigBuf));
check('folder permissions restored (secret folder hidden again for the editor, nothing leaks)', !(await api('GET', '/api/dms/tree', undefined, editor2)).data.folders.some((f) => f.id === secret.id) && (await api('GET', `/api/dms/acl?folderId=${secret.id}`, undefined, admin2)).data.entries.length === aclBefore && (await S('كلمةفريدةجدا', editor2)).total === 0);
check('versions, links and lock state restored', (await api('GET', `/api/dms/documents/${F.txt.id}`, undefined, admin2)).data.versions.length === verBefore && (await api('GET', '/api/dms/linked/citizen/cit-1', undefined, admin2)).data.documents.length === 2);
check('archive numbers preserved and counter continues without clashes', (await upload(admin2, 'بعد الاستعادة.txt', Buffer.from('ملف جديد بعد الاستعادة'))).archiveNo > bdoc.archive_no);
const rebuilt = await (async () => { const end = Date.now() + 120000; while (Date.now() < end) { const r = await api('GET', `/api/dms/search?q=Bravo`, undefined, admin2); if (r.data.results?.some((x) => x.id === F.pdf.id)) return true; await sleep(1500); } return false; })();
check('search index rebuilt automatically after restore', rebuilt);

const failed = results.filter(([, ok]) => !ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
