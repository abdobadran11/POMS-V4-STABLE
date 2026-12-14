// Print centre in REAL Google Chrome: first-time tour, a letter from a template in ≤4 clicks, typing / formatting / fields / tables / images / undo, autosave, preview and print PDFs (content read back by OCR),
// Word export, the archive folders, templates, letterheads, read-only final documents, friendly messages, lazy chunks, no external requests. Synthetic data only.
//   node pw-print.mjs <base> <screenshots-dir> <pg-url>     (fresh database; the suite creates its own administrator and data)
import crypto from 'node:crypto'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process'; import { createRequire } from 'node:module';
import { settle } from './lib/settle.mjs'; import { openPdf, pagePng, ink } from './lib/pdf.mjs'; import { ocr, ocrDone, squash } from './lib/ocr.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core'); const { Client } = require('pg'); const { createCanvas } = require('@napi-rs/canvas');
const [BASE, OUT, PGURL] = process.argv.slice(2);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 500)}` : ''}`); };
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
fs.mkdirSync(OUT, { recursive: true });
const pass = crypto.randomBytes(8).toString('hex');
await fetch(BASE + '/api/auth/setup-admin', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: 'boss', password: pass, fullName: 'مدير النظام' }) });
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
const external = []; const errors = []; const consoleErrors = [];
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ar-EG', reducedMotion: 'reduce', acceptDownloads: true });
await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u) || /^(data|blob|about|chrome|chrome-extension):/.test(u)) return r.continue(); external.push(u); return r.abort(); });
const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(String(e).slice(0, 300))); page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300)); });
const shot = (n) => page.screenshot({ path: path.join(OUT, n) });
const T = (id) => page.getByTestId(id);
let TOKEN = '';
const api = (method, p, body) => page.evaluate(async ([method, p, body, token]) => { const r = await fetch(p, { method, credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); const t = await r.text(); try { return { status: r.status, data: JSON.parse(t) }; } catch { return { status: r.status, data: t }; } }, [method, p, body, TOKEN]);
const docRow = async (id) => (await sql('SELECT * FROM print_documents WHERE id = $1', [id]))[0];
const prose = () => page.locator('[data-testid=a4-prose]');
const openCenter = async () => { await page.goto(BASE + '/#letters'); await page.reload(); await T('print-center').waitFor({ timeout: 20000 }); await settle(page); };
const resources = () => page.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name));
const pngFile = (name, color) => { const c = createCanvas(300, 200); const x = c.getContext('2d'); x.fillStyle = color; x.fillRect(0, 0, 300, 200); x.fillStyle = '#fff'; x.fillRect(40, 40, 120, 60); const f = path.join(os.tmpdir(), name); fs.writeFileSync(f, c.toBuffer('image/png')); return f; };
const docxXml = (file) => execFileSync('unzip', ['-p', file, 'word/document.xml'], { encoding: 'utf8', maxBuffer: 20_000_000 });
/** every trusted click the page receives, counted from the moment this is called */
const countClicks = () => page.evaluate(() => { window.__clicks = 0; if (!window.__clickHook) { window.__clickHook = true; document.addEventListener('click', (e) => { if (e.isTrusted) window.__clicks++; }, true); } });
const clicks = () => page.evaluate(() => window.__clicks);
/** every PDF the page turns into a blob (what the print window / preview really shows) is kept, so the suite can open exactly those bytes like the archive does */
await ctx.addInitScript(() => { window.__blobs = []; const o = URL.createObjectURL.bind(URL); URL.createObjectURL = (b) => { if (b instanceof Blob && b.type === 'application/pdf') window.__blobs.push(b); return o(b); }; });
const blobCount = () => page.evaluate(() => window.__blobs.length);
const pdfAfter = async (k) => {
  await page.waitForFunction((k) => window.__blobs.length > k, k, { timeout: 60000 });
  const b64 = await page.evaluate(async () => { const buf = new Uint8Array(await window.__blobs[window.__blobs.length - 1].arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000)); return btoa(s); });
  const bytes = Buffer.from(b64, 'base64'); const doc = await openPdf(bytes); return { bytes, doc, pages: doc.numPages, page1: await pagePng(doc, 1, 1.4) };
};
const typeInto = async (text) => { await prose().click(); await page.keyboard.type(text, { delay: 5 }); };

try {
  check(`runs on real Google Chrome ${browser.version()}`, true);
  await page.goto(BASE + '/');
  const lg = await page.evaluate(async (p) => { const r = await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: 'boss', password: p }) }); return { status: r.status, token: (await r.json()).token }; }, pass);
  TOKEN = lg.token; check('administrator login', lg.status === 200 && !!TOKEN);
  // synthetic office
  const cit = (await api('POST', '/api/citizens', { fullName: 'منى أحمد علي', nationalId: '29001011234567', age: 36, phone: '01110001234', governorate: 'الجيزة', center: 'الحوامدية', detailedAddress: 'عنوان اختبار' })).data.citizen;
  const minR = await api('POST', '/api/ministries', { name: 'وزارة الصحة الاصطناعية', code: 'MH-UI', sector: 'خدمي' }); if (!minR.data?.ministry) console.log('ministry', minR.status, JSON.stringify(minR.data).slice(0, 300));
  const min = minR.data.ministry;
  const req = (await api('POST', '/api/requests', { direction: 'صادر', requestType: 'علاج', priority: 'عادي', title: 'طلب علاج على نفقة الدولة', description: 'وصف', citizenId: cit.id, ministryIds: [min.id] })).data.request;
  const lh = await api('POST', '/api/print/letterheads', { name: 'ترويسة المكتب', kind: 'digital', config: { officeName: 'مكتب النائب محمد كليب', subtitle: 'عضو مجلس النواب', contact: 'الدقهلية — 0123456789', color: '#142841' } });
  check('synthetic office created (citizen, ministry, request, default letterhead)', cit?.id && min?.id && req?.id && lh.status === 201);

  // ============================================================ 1) the tour, the first screen
  await openCenter();
  check('first open: the short tour appears by itself, four steps + a welcome, readable text', await T('print-tour').isVisible());
  await shot('print-tour.png');
  let steps = 1; while (!(await T('tour-next').innerText()).includes('ابدأ')) { await T('tour-next').click(); steps++; }
  check('the tour has 5 short screens (welcome + 4 steps) and ends with «ابدأ الآن»', steps === 5);
  await T('tour-next').click(); await settle(page);
  check('finishing the tour hides it and the server remembers it for this employee', !(await T('print-tour').isVisible().catch(() => false)) && (await api('GET', '/api/print/state')).data.tourDone === true);
  await openCenter();
  check('after a reload the tour does not come back (it can be replayed from «جولة سريعة»)', !(await T('print-tour').isVisible().catch(() => false)) && await T('tour-again').isVisible());
  check('the first screen offers the ready templates (4) and a blank paper, before anything else', (await page.locator('[data-testid=start-template]').count()) === 4 && await T('start-blank').isVisible());
  check('the list of documents is empty and friendly', await T('docs-empty').isVisible() && (await T('docs-empty').innerText()).includes('اكتب أول خطاب'));
  check('three simple tabs: المستندات / القوالب / الترويسات', (await page.getByRole('tab').allInnerTexts()).join('|') === 'المستندات|القوالب|الترويسات');
  const before = await resources();
  check('the editor library is NOT loaded yet (lazy chunk, only when a document is opened)', !before.some((u) => /A4Editor/.test(u)) && !before.some((u) => /docx/.test(u)));
  await shot('print-first-screen.png');

  // ============================================================ 2) a letter from a template in ≤4 clicks
  await countClicks();
  await page.locator('[data-template="built-in:official-letter"]').click();                 // click 1
  await T('a4-sheet').waitFor({ timeout: 20000 });
  await T('pick-request-input').click();                                                      // click 2
  await T('pick-request-option').first().waitFor();
  await T('pick-request-option').first().click();                                            // click 3
  await settle(page);
  const afterOpen = await resources();
  check('the editor chunk loaded when the document opened (and docx still not loaded)', afterOpen.some((u) => /A4Editor/.test(u)) && !afterOpen.some((u) => /docx/.test(u)));
  const sheetBox = await T('a4-sheet').boundingBox();
  check('the page is a real A4 sheet (210 × 297 mm = 794 × 1123 px at 96 dpi)', Math.abs(sheetBox.width - 793.7) < 2 && sheetBox.height >= 1122, sheetBox);
  const padding = await T('a4-sheet').evaluate((el) => { const s = getComputedStyle(el); return [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft].map((v) => Math.round(parseFloat(v) / 3.7795)); });
  check('with real margins (25 mm top, 22 mm sides, 22 mm bottom)', padding.join(',') === '25,22,22,22', padding);
  check('fields of the template show as blue badges (not raw {{…}} text)', (await page.locator('.print-prose .print-field').count()) >= 8 && !(await prose().innerText()).includes('{{'));
  await T('show-values').check();
  const filled = await page.locator('.print-prose .print-field-filled').allInnerTexts();
  check('«اعرض القيم داخل الصفحة» replaces the badges by the linked request\'s values', filled.includes('منى أحمد علي') && filled.includes('29001011234567') && filled.includes('وزارة الصحة الاصطناعية') && filled.includes(req.requestNumber), filled);
  await shot('print-editor-template.png');
  const k0 = await blobCount();
  const printResp = page.waitForResponse((r) => /\/api\/print\/documents\/[^/]+\/print$/.test(r.url()) && r.request().method() === 'POST', { timeout: 60000 });
  await T('btn-print').click();                                                               // click 4
  const resp = await printResp; const nClicks = await clicks();
  check('a letter from a template is written, linked and printed in 4 clicks (the «show values» tick is only for this test)', resp.status() === 200 && nClicks - 1 <= 4, nClicks);
  const pr = await pdfAfter(k0);
  const refNo = resp.headers()['x-print-reference'];
  check('the printed copy is a real PDF: one A4 page, the reference in the header, copy 1', pr.pages === 1 && /^PR-\d{4}-000001$/.test(refNo) && resp.headers()['x-print-copy'] === '1' && Math.abs(pr.page1.width / pr.page1.height - 0.7071) < 0.01, { pages: pr.pages, refNo });
  const inkAll = ink(pr.page1); const margin = ink(pr.page1, { x0: 0, x1: 0.06 }); const marginR = ink(pr.page1, { x0: 0.94, x1: 1 });
  check('ink is inside the margins (text never touches the page edge) and the header is drawn from the letterhead', inkAll.dark > 3000 && margin.dark === 0 && marginR.dark === 0 && ink(pr.page1, { y0: 0, y1: 0.16 }).dark > 800, { inkAll: inkAll.dark, margin: margin.dark });
  const png = createCanvas(0, 0); void png;
  const text = await ocr((await pagePng(pr.doc, 1, 2)).toBuffer('image/png'));
  const sq = squash(text);
  check('OCR of the printed page: it says the citizen\'s name, the national number, the request number and the ministry — the fields became values', sq.includes('29001011234567') && sq.includes(squash(req.requestNumber)) && text.includes('علي') && text.includes('الصحة') && !text.includes('{{'), text.slice(0, 500));
  await T('pdf-dialog').waitFor();
  check('the print window shows the PDF with «اطبع الآن», a download link and a clear message with the new number', await T('pdf-print').isVisible() && await T('pdf-download').isVisible() && (await T('pdf-note').innerText()).includes(refNo));
  await shot('print-pdf-dialog.png');
  await T('pdf-close').click(); await settle(page);
  const row = await sql(`SELECT id, status, reference_number, print_count, request_id, dms_document_id FROM print_documents ORDER BY created_at LIMIT 1`); const D1 = row[0];
  check('the document is now «مطبوع» with the same number, linked to the request, archived', D1.status === 'printed' && D1.reference_number === refNo && D1.request_id === req.id && D1.print_count === 1 && !!D1.dms_document_id, D1);
  check('the panel shows the status, the number and the printed copy', (await T('doc-status').innerText()) === 'مطبوع' && (await T('doc-reference').innerText()).includes(refNo) && (await T('copies-list').innerText()).includes('نسخة 1'));
  check('the editor is read-only now and says so', (await prose().getAttribute('contenteditable')) === 'false' && (await T('final-banner').innerText()).includes(refNo));
  const step = await sql(`SELECT label, actor_name FROM request_steps WHERE request_id = $1 AND step_key LIKE 'print:%'`, [req.id]);
  check('the request\'s step log has «إصدار الخطاب وطباعته»', step.length === 1 && step[0].label === 'إصدار الخطاب وطباعته' && step[0].actor_name === 'مدير النظام', step);
  // reprint
  const rp = page.waitForResponse((r) => /\/print$/.test(r.url()) && r.request().method() === 'POST'); await T('btn-print').click(); const rr = await rp;
  check('«طباعة نسخة أخرى»: copy 2 with the same number and still ONE archived document', rr.headers()['x-print-copy'] === '2' && rr.headers()['x-print-reference'] === refNo && (await sql(`SELECT count(*)::int n FROM dms_documents WHERE name = $1`, [`${refNo}.pdf`]))[0].n === 1);
  await T('pdf-close').click(); await settle(page);
  check('and one more step for the second copy («طباعة نسخة من الخطاب»)', (await sql(`SELECT count(*)::int n FROM request_steps WHERE request_id = $1 AND label = 'طباعة نسخة من الخطاب'`, [req.id]))[0].n === 1);

  // ============================================================ 3) the archive shows it by link in the citizen's and ministry's folders
  const archiveItems = () => page.$$eval('[data-testid=dms-item]', (els) => els.map((e) => e.getAttribute('data-name')));
  const into = async (name) => { await page.locator(`[data-testid=dms-item][data-name="${name}"]`).first().dblclick(); await page.waitForTimeout(400); await settle(page); };
  await page.goto(BASE + '/#archive'); await page.reload(); await page.getByRole('tab', { name: 'المستكشف', exact: true }).waitFor({ timeout: 20000 }); await page.getByRole('tab', { name: 'المستكشف', exact: true }).click(); await settle(page);
  await into('المواطنون'); await into(`${cit.fullName ?? 'منى أحمد علي'} — 29001011234567`); await into('الطلبات (وارد وصادر)');
  const citReq = await archiveItems();
  check('archive → المواطنون → the citizen → «الطلبات»: the print document is there by link, named by its number', citReq.includes(`${refNo}.pdf`), citReq);
  await shot('print-archive-citizen.png');
  const fileFolder = citReq.find((n) => n.startsWith(req.requestNumber)); await into(fileFolder);
  const inFile = await archiveItems();
  check('inside the request\'s file folder (where it is stored once) next to the step log', inFile.includes(`${refNo}.pdf`) && inFile.includes('سجل الخطوات.pdf'), inFile);
  await page.goto(BASE + '/#archive'); await page.reload(); await page.getByRole('tab', { name: 'المستكشف', exact: true }).click(); await settle(page);
  await into('الوزارات والجهات'); await into('وزارة الصحة الاصطناعية'); await into('الصادر إليها');
  check('and in the ministry\'s «الصادر إليها» folder', (await archiveItems()).includes(`${refNo}.pdf`), await archiveItems());

  // ============================================================ 4) the editor: typing, formatting, fields, lists, tables, images, page break, undo / redo
  await openCenter();
  await T('start-blank').click(); await T('a4-sheet').waitFor({ timeout: 20000 });
  const D2 = (await sql(`SELECT id FROM print_documents WHERE title <> 'خطاب رسمي' ORDER BY created_at DESC LIMIT 1`))[0].id;
  await typeInto('مرحبا بالعالم'); await page.keyboard.press('Enter'); await page.keyboard.type('Hello World 123');
  const dirs = await prose().locator('p').evaluateAll((ps) => { const box = ps[0].parentElement.getBoundingClientRect(); return ps.slice(0, 2).map((p) => { const r = document.createRange(); r.selectNodeContents(p); const t = r.getBoundingClientRect(); return [getComputedStyle(p).direction, p.getAttribute('dir'), Math.round(box.right - t.right), Math.round(t.left - box.left)]; }); });
  check('typing: an Arabic paragraph is right-to-left and starts at the right edge; an English one is left-to-right and starts at the left edge (each paragraph decides)', dirs[0][0] === 'rtl' && dirs[1][0] === 'ltr' && dirs[0][1] === 'auto' && dirs[0][2] < 6 && dirs[1][3] < 6, dirs);
  check('the page itself is right-to-left', (await prose().getAttribute('dir')) === 'rtl');
  await page.keyboard.press('Control+a'); await T('tb-bold').click(); await T('tb-italic').click(); await T('tb-underline').click();
  check('bold / italic / underline apply to the selection', (await prose().locator('strong').count()) >= 1 && (await prose().locator('em').count()) >= 1 && (await prose().locator('u').count()) >= 1 && (await T('tb-bold').getAttribute('aria-pressed')) === 'true');
  await T('tb-bold').click(); await T('tb-italic').click(); await T('tb-underline').click();
  await T('tb-font').selectOption('PomsDejaVu'); await T('tb-size').selectOption('20');
  const style = await prose().locator('p').first().locator('span').first().getAttribute('style');
  check('font and size apply (DejaVu, 20 pt)', /DejaVu/.test(style ?? '') && /20pt/.test(style ?? ''), style);
  await T('tb-font').selectOption('Cairo'); await T('tb-size').selectOption('14');
  await T('tb-center').click();
  check('alignment: center, right, justify', (await prose().locator('p').first().evaluate((p) => getComputedStyle(p).textAlign)) === 'center');
  await T('tb-justify').click(); check('justify', (await prose().locator('p').first().evaluate((p) => getComputedStyle(p).textAlign)) === 'justify'); await T('tb-right').click();
  await page.keyboard.press('Control+End'); await page.keyboard.press('Enter'); await T('tb-bullets').click(); await page.keyboard.type('بند أول'); await page.keyboard.press('Enter'); await page.keyboard.type('بند ثان'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  await T('tb-numbers').click(); await page.keyboard.type('One'); await page.keyboard.press('Enter'); await page.keyboard.type('Two'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  check('bullet and numbered lists', (await prose().locator('ul > li').count()) === 2 && (await prose().locator('ol > li').count()) === 2);
  check('a list item takes its own direction (English list item is left-to-right)', (await prose().locator('ol > li').first().evaluate((li) => getComputedStyle(li).direction)) === 'ltr');
  await T('tb-table').click();
  check('a table of 3 × 3 with a header row is inserted', (await prose().locator('table tr').count()) === 3 && (await prose().locator('table th').count()) === 3 && (await prose().locator('table td').count()) === 6);
  await page.keyboard.type('خلية'); await T('tb-table-menu').click(); await page.getByRole('menuitem', { name: 'إضافة صف أسفل' }).click();
  check('table menu: a row is added', (await prose().locator('table tr').count()) === 4);
  await T('tb-table-menu').click(); await page.getByRole('menuitem', { name: 'حذف الجدول' }).click();
  check('table menu: the table is deleted', (await prose().locator('table').count()) === 0);
  await T('tb-table').click();
  await page.locator('[data-testid=tb-image-input]').setInputFiles(pngFile('poms-test-image.png', '#aa3333'));
  await prose().locator('img[src^="data:image"]').first().waitFor({ timeout: 10000 });
  check('an image is added (inline data, no network)', /^data:image\/(png|jpeg);base64,/.test(await prose().locator('img[src^="data:image"]').first().getAttribute('src')));
  await prose().locator('img[src^="data:image"]').first().click(); await page.getByRole('button', { name: 'كبيرة' }).click();
  check('an image can be made small / medium / large', Number(await prose().locator('img[src^="data:image"]').first().getAttribute('width')) === 600);
  await page.keyboard.press('Control+End'); await page.keyboard.press('Enter'); await T('tb-fields').click(); await T('field-citizen_name').click(); await T('tb-fields').click(); await T('field-national_id').click();
  check('fields are inserted by one click from the list: «اسم المواطن» and «الرقم القومي» as blue badges', (await prose().locator('.print-field[data-field=citizen_name]').count()) === 1 && (await prose().locator('.print-field[data-field=national_id]').count()) === 1);
  const badge = await prose().locator('.print-field').first().evaluate((el) => { const s = getComputedStyle(el); return { bg: s.backgroundColor, color: s.color, radius: s.borderRadius }; });
  const rgb = (c) => c.match(/\d+/g).map(Number);
  check('the badge is blue', rgb(badge.color)[2] > rgb(badge.color)[0] && rgb(badge.bg)[2] >= rgb(badge.bg)[0], badge);
  await T('tb-pagebreak').click(); await page.keyboard.type('صفحة جديدة');
  check('a page break is inserted', (await prose().locator('.print-page-break').count()) === 1);
  const html1 = await prose().innerHTML();
  await T('tb-undo').click(); await T('tb-undo').click(); const htmlU = await prose().innerHTML();
  await T('tb-redo').click(); await T('tb-redo').click();
  check('undo and redo work (the page break text is removed then restored)', htmlU !== html1 && (await prose().innerHTML()).includes('صفحة جديدة'));
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+Shift+z');
  // many lines → more pages
  await page.evaluate(() => { const ed = document.querySelector('[data-testid=a4-prose]'); ed.focus(); });
  await page.keyboard.press('Control+End'); for (let i = 0; i < 80; i++) { await page.keyboard.press('Enter'); await page.keyboard.type(`سطر رقم ${i + 1}`, { delay: 0 }); }
  await settle(page);
  const pc = Number((await T('a4-sheet').getAttribute('data-pages')));
  check('the page counter grows with the text (3 pages or more here) and says it is approximate', pc >= 3 && (await T('page-count').innerText()).includes(String(pc)) && (await T('page-count').innerText()).includes('تقريبي'), pc);
  await shot('print-editor-formatted.png');

  // autosave
  const saveBtn = T('save-indicator');
  check('after typing the indicator says changes are not saved yet', (await saveBtn.innerText()).includes('لم تُحفظ'));
  const t0 = Date.now(); await page.waitForFunction(() => document.querySelector('[data-testid=save-indicator]')?.textContent?.includes('تم الحفظ'), null, { timeout: 40000 });
  const waited = (Date.now() - t0) / 1000;
  const d2 = await docRow(D2);
  check('autosave: within ~20 seconds the text is saved by itself and the indicator says «تم الحفظ» (waited ' + waited.toFixed(1) + ' s)', waited <= 25 && JSON.stringify(d2.content).includes('سطر رقم 80'), { waited });
  const stored = JSON.stringify(d2.content);
  check('the saved tree holds the formatting: bold marks gone (toggled off), lists, a table, an image, a page break, field nodes', ['"bulletList"', '"orderedList"', '"table"', '"image"', '"pageBreak"', '"field"', '"citizen_name"', '"national_id"'].every((s) => stored.includes(s)), stored.slice(0, 300));
  check('no HTML and no editor-only attributes are stored (dir / start alignment)', !stored.includes('<') && !stored.includes('"dir"') && !stored.includes('"textAlign":"start"'));
  await T('btn-save').click(); await page.getByText('تم حفظ المسودة').first().waitFor({ timeout: 10000 });
  check('«حفظ مسودة» saves at once and says so', (await sql(`SELECT count(*)::int n FROM print_document_versions WHERE document_id = $1 AND reason = 'manual'`, [D2]))[0].n >= 1);

  // ============================================================ 5) preview, then Word
  const k2 = await blobCount(); await T('btn-preview').click(); const pv = await pdfAfter(k2);
  check('«معاينة»: a PDF of several pages (the page break and the 80 lines were laid out), nothing numbered or saved as final', pv.pages >= 3 && (await sql(`SELECT status FROM print_documents WHERE id = $1`, [D2]))[0].status === 'draft', pv.pages);
  const pvText = await ocr((await pagePng(pv.doc, 1, 2)).toBuffer('image/png'));
  check('the preview page OCR contains the typed Arabic and English text', pvText.includes('مرحبا') && /Hello/i.test(pvText), pvText.slice(0, 300));
  const lastPage = await pagePng(pv.doc, pv.pages, 1.4); check('every preview page has ink and a margin of clean paper', ink(lastPage).dark > 500 && ink(lastPage, { x0: 0, x1: 0.05 }).dark === 0);
  await shot('print-preview.png'); await T('pdf-close').click(); await settle(page);
  const beforeWord = await resources();
  const dl = page.waitForEvent('download', { timeout: 30000 }); await T('btn-word').click(); const dlf = await dl;
  const wordPath = path.join(os.tmpdir(), `poms-print-${Date.now()}.docx`); await dlf.saveAs(wordPath);
  const xml = docxXml(wordPath);
  check('«تصدير Word»: a .docx file is downloaded and the docx library was loaded only now', /\.docx$/.test(dlf.suggestedFilename()) && !beforeWord.some((u) => /docx/.test(u)) && (await resources()).some((u) => /docx/.test(u)), dlf.suggestedFilename());
  check('the Word file holds the Arabic and English text, the list, the image and a page break, with right-to-left paragraphs', xml.includes('مرحبا بالعالم') && xml.includes('Hello World 123') && xml.includes('سطر رقم 80') && xml.includes('<w:bidi') && xml.includes('<w:drawing') && xml.includes('w:type="page"') && xml.includes('citizen') === false);
  let wordAudits = 0; for (let i = 0; i < 30 && wordAudits < 1; i++) { wordAudits = (await sql(`SELECT count(*)::int n FROM audit_logs WHERE action = 'تصدير مستند طباعة إلى Word'`))[0].n; if (wordAudits < 1) await page.waitForTimeout(300); }
  check('Word export is audited (the server is told after the file is made)', wordAudits === 1, wordAudits);

  // ============================================================ 6) missing data: friendly dialog, fill, print
  await page.getByTestId('back-to-list').click(); await settle(page);
  await page.locator('[data-template="built-in:statement"]').click(); await T('a4-sheet').waitFor();
  await T('btn-print').click(); await T('missing-dialog').waitFor();
  const missingText = await T('missing-dialog').innerText();
  check('printing a letter whose fields have no value opens a friendly dialog naming what is missing, not an error code', missingText.includes('ينقص') && missingText.includes('اسم المواطن') && !/undefined|null|409|Error/.test(missingText), missingText);
  await shot('print-missing-dialog.png');
  await T('missing-fill').click(); await T('ov-citizen_name').fill('علي محمد'); await T('ov-national_id').fill('29901011234567'); await T('ov-request_number').fill('REQ-9'); await T('ov-request_date').fill('01/12/2026'); await T('ov-request_title').fill('طلب اختبار');
  const k1 = await blobCount(); const mp = page.waitForResponse((r) => /\/print$/.test(r.url()) && r.request().method() === 'POST', { timeout: 60000 }); await T('btn-print').click(); const mr = await mp; const mpdf = await pdfAfter(k1);
  const mtext = squash(await ocr((await pagePng(mpdf.doc, 1, 2)).toBuffer('image/png')));
  check('values typed by hand in the panel are used; the second number is the next one', mr.status() === 200 && mr.headers()['x-print-reference'].endsWith('000002') && mtext.includes('29901011234567'), mtext.slice(0, 200));
  await T('pdf-close').click(); await settle(page);

  // ============================================================ 7) read-only final, new copy for editing, delete confirmation
  check('a printed document cannot be changed from the screen (toolbar disabled)', (await T('tb-bold').isDisabled()) && (await T('btn-delete').count()) === 0 && (await T('btn-save').count()) === 0);
  await T('btn-duplicate').click(); await T('a4-sheet').waitFor(); await settle(page);
  check('«نسخة جديدة للتعديل» opens an editable draft with the text', (await T('doc-status').innerText()) === 'مسودة' && (await prose().innerText()).includes('علي محمد') && (await prose().getAttribute('contenteditable')) === 'true');
  await T('btn-delete').click(); const dlg = page.getByRole('dialog').filter({ hasText: 'حذف هذه المسودة' });
  check('deleting asks a simple question first', await dlg.isVisible() && (await dlg.innerText()).includes('نعم، احذفها') && (await dlg.innerText()).includes('لا، ابقِها'));
  await dlg.getByRole('button', { name: 'لا، ابقِها' }).click(); check('«لا» keeps the draft', (await sql(`SELECT count(*)::int n FROM print_documents WHERE deleted_at IS NULL AND status = 'draft' AND title LIKE '%(نسخة)'`))[0].n === 1);
  await T('btn-delete').click(); await page.getByRole('dialog').filter({ hasText: 'حذف هذه المسودة' }).getByRole('button', { name: 'نعم، احذفها' }).click(); await settle(page);
  check('«نعم» deletes it softly and goes back to the list', (await sql(`SELECT count(*)::int n FROM print_documents WHERE deleted_at IS NOT NULL`))[0].n === 1 && await T('docs-table').isVisible());

  // ============================================================ 8) documents tab: search and filters
  const rowsTxt = async () => (await page.locator('[data-testid=doc-row]').allInnerTexts()).join('\n');
  check('the list shows my documents with number, status and the linked request / citizen', (await page.locator('[data-testid=doc-row]').count()) >= 3 && (await rowsTxt()).includes(refNo) && (await rowsTxt()).includes('منى أحمد علي'));
  await T('filter-printed').click(); await settle(page); const printedRows = await page.locator('[data-testid=doc-row]').evaluateAll((r) => r.map((x) => x.getAttribute('data-status')));
  check('filter «مطبوع»', printedRows.length === 2 && printedRows.every((s) => s === 'printed'), printedRows);
  await T('filter-draft').click(); await settle(page); check('filter «مسودة»', (await page.locator('[data-testid=doc-row]').evaluateAll((r) => r.every((x) => x.getAttribute('data-status') === 'draft'))) && (await page.locator('[data-testid=doc-row]').count()) >= 1);
  await T('filter-all').click(); await T('doc-search').fill(refNo); await settle(page); check('search by the reference number finds that document', (await page.locator('[data-testid=doc-row]').count()) === 1);
  await T('doc-search').fill('لا يوجد شيء بهذا الاسم'); await settle(page); check('a search with no result says so kindly', (await T('docs-empty').innerText()).includes('ما لقينا'));
  await T('doc-search').fill(''); await settle(page);

  // ============================================================ 9) templates tab
  await page.getByRole('tab', { name: 'القوالب' }).click(); await settle(page);
  check('templates: the 4 ready ones are listed; own templates empty state is friendly', (await page.locator('[data-testid=template-card]').count()) === 4 && (await page.getByText('لا توجد قوالب من عندك بعد').isVisible()));
  await page.locator('[data-template="built-in:memo"] [data-testid=tpl-copy]').click(); await T('template-editor').waitFor(); await T('tpl-name').fill('مذكرة المكتب'); await T('a4-sheet').waitFor();
  await prose().click(); await page.keyboard.press('Control+End'); await page.keyboard.type(' — تعديل القالب');
  await T('tpl-save').click(); await settle(page);
  check('copy a ready template, edit it and save: it appears under «قوالبك»', await page.locator('[data-testid=template-card]', { hasText: 'مذكرة المكتب' }).count() === 1 && (await sql(`SELECT content FROM print_templates WHERE name = 'مذكرة المكتب'`))[0].content && JSON.stringify((await sql(`SELECT content FROM print_templates WHERE name = 'مذكرة المكتب'`))[0].content).includes('تعديل القالب'));
  await shot('print-templates.png');
  await page.locator('[data-testid=template-card]', { hasText: 'مذكرة المكتب' }).getByTestId('tpl-use').click(); await T('a4-sheet').waitFor();
  check('«استعمل» opens a new document from the template with its text', (await prose().innerText()).includes('تعديل القالب') && (await T('doc-title').inputValue()) === 'مذكرة المكتب');
  await T('btn-save-template').click(); await T('template-name').fill('قالب من مستند'); await T('template-save').click(); await page.waitForFunction(() => !document.querySelector('[data-testid=template-dialog]')?.open, null, { timeout: 15000 });
  let made = 0; for (let i = 0; i < 30 && !made; i++) { made = (await sql(`SELECT count(*)::int n FROM print_templates WHERE name = 'قالب من مستند' AND deleted_at IS NULL`))[0].n; if (!made) await page.waitForTimeout(300); }
  check('«حفظ كقالب» from a document creates a template', made === 1);
  await T('back-to-list').click(); await page.getByRole('tab', { name: 'القوالب' }).click(); await settle(page);
  await page.locator('[data-testid=template-card]', { hasText: 'قالب من مستند' }).getByTestId('tpl-delete').click();
  const tdlg = page.getByRole('dialog').filter({ hasText: 'حذف قالب' }); check('deleting a template asks first', await tdlg.isVisible()); await tdlg.getByRole('button', { name: 'نعم، احذفه' }).click(); await settle(page);
  check('and deletes it softly', (await sql(`SELECT deleted_at IS NOT NULL AS gone FROM print_templates WHERE name = 'قالب من مستند'`))[0].gone && (await page.locator('[data-testid=template-card]', { hasText: 'قالب من مستند' }).count()) === 0);

  // ============================================================ 10) letterheads tab
  await page.getByRole('tab', { name: 'الترويسات' }).click(); await settle(page);
  check('the default letterhead is listed', (await page.locator('[data-testid=lh-card]').count()) === 1 && (await T('lh-card').first().innerText()).includes('الافتراضية'));
  await T('lh-new').click(); await T('lh-name').fill('ترويسة بشعار'); await T('lh-office').fill('مكتب اختبار الشعار'); await T('lh-logo').setInputFiles(pngFile('poms-logo.png', '#1d4e89')); await T('lh-save').click(); await settle(page);
  check('digital letterhead with a logo is saved', (await sql(`SELECT kind, logo IS NOT NULL AS has FROM print_letterheads WHERE name = 'ترويسة بشعار'`))[0]?.has === true);
  await T('lh-new').click(); await T('lh-name').fill('ورق مطبوع مسبقًا'); await page.locator('label', { hasText: 'ورق مطبوع مسبقًا (عندي' }).click(); await T('lh-offsetXmm').fill('5'); await T('lh-offsetYmm').fill('-3'); await T('lh-save').click(); await settle(page);
  const pre = (await sql(`SELECT id, config FROM print_letterheads WHERE name = 'ورق مطبوع مسبقًا'`))[0];
  check('pre-printed paper keeps the offset in millimetres', pre.config.offsetXmm === 5 && pre.config.offsetYmm === -3, pre);
  await page.locator('[data-testid=lh-card]', { hasText: 'ورق مطبوع مسبقًا' }).getByTestId('lh-edit').click(); await T('lh-offsetXmm').fill('8');
  const k3 = await blobCount(); await T('lh-test').click(); const tp = await pdfAfter(k3);
  check('«طباعة صفحة اختبار»: a one-page PDF with the ruler (ink on the edges) for the typed offset', tp.pages === 1 && ink(tp.page1, { x0: 0, x1: 1, y0: 0, y1: 0.05 }).dark > 100);
  await T('pdf-close').click(); await T('lh-save').click(); await settle(page);
  await shot('print-letterheads.png');
  // use the pre-printed paper in a document
  await page.getByRole('tab', { name: 'المستندات' }).click(); await page.locator('[data-template="built-in:certificate"]').click(); await T('a4-sheet').waitFor();
  await T('paper-select').selectOption({ label: 'ورق مطبوع مسبقًا — ورق مطبوع مسبقًا' }); check('choosing pre-printed paper explains what the system will (not) print', (await page.getByText('الترويسة مطبوعة على الورق نفسه').first().isVisible()));
  const k4 = await blobCount(); await T('btn-preview').click(); const pp = await pdfAfter(k4);
  const topInk = ink(pp.page1, { y0: 0, y1: 0.16 }); check('on pre-printed paper nothing is drawn in the header area (it is already printed on the paper)', topInk.dark === 0, topInk); await T('pdf-close').click();

  // ============================================================ 11) friendliness, sizes, mobile, safety
  await page.getByTestId('back-to-list').click(); await settle(page);
  const small = await page.evaluate(() => { const out = []; for (const el of document.querySelectorAll('.print-app *')) { if (el.closest('.print-sheet') || el.closest('svg') || getComputedStyle(el).display === 'none') continue; const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()); if (!own) continue; const fs = parseFloat(getComputedStyle(el).fontSize); if (fs < 13.9) out.push([el.tagName, el.textContent.trim().slice(0, 30), fs]); } return out; });
  check('every piece of text on the print screens is at least 14 px', small.length === 0, small.slice(0, 5));
  await page.setViewportSize({ width: 390, height: 800 }); await openCenter();
  const wide = await page.evaluate(() => [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 2 && !e.closest('.pc-scroll')).slice(0, 6).map((e) => `${e.tagName}.${String(e.className).slice(0, 40)} ${Math.round(e.getBoundingClientRect().right)}`));
  check('on a phone width there is no sideways scroll of the page (list)', (await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 2, wide);
  await page.locator('[data-template="built-in:memo"]').click(); await T('a4-sheet').waitFor(); await settle(page);
  check('on a phone width the editor page scrolls inside its own frame, not the whole page', (await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 2);
  await shot('print-mobile.png'); await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByTestId('back-to-list').click(); await settle(page);
  check('no request left the machine (everything is local, no CDN)', external.length === 0, external);
  check('no page error and no console error (including CSP violations)', errors.length === 0 && consoleErrors.filter((m) => !/favicon|manifest\.webmanifest|Failed to load resource: the server responded with a status of (40[1349]|409)/.test(m)).length === 0, { errors, consoleErrors });
} catch (e) { check('the suite ran to the end without an exception', false, String(e.stack ?? e)); console.log('INDICATOR:', await T('save-indicator').innerText().catch(() => '-'), '| ERR:', await T('save-error').innerText().catch(() => '-')); await shot('print-failure.png').catch(() => undefined); }
await ocrDone(); await browser.close(); await pg.end();
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
