// The print editor on Firefox and WebKit (Safari's engine) through Playwright — the same behaviour as in Chrome: typing, per-paragraph direction, formatting, lists, tables, images, fields, page break,
// undo / redo, page counter, autosave, preview + print PDFs (opened and drawn like the archive does), Word export, no console / CSP errors, nothing leaves the machine. Synthetic data only.
//   node pw-print-browsers.mjs <base> <screenshots-dir> <pg-url>     (needs `npx playwright-core install firefox webkit`; PRINT_REQUIRE_BROWSERS=1 makes a missing browser a failure)
import crypto from 'node:crypto'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process'; import { createRequire } from 'node:module';
import { settle } from './lib/settle.mjs'; import { openPdf, pagePng, ink } from './lib/pdf.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const pw = require('playwright-core'); const { Client } = require('pg'); const { createCanvas } = require('@napi-rs/canvas');
const [BASE, OUT, PGURL] = process.argv.slice(2);
const results = []; let skipped = 0; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 400)}` : ''}`); };
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
fs.mkdirSync(OUT, { recursive: true });
const pass = crypto.randomBytes(8).toString('hex');
await fetch(BASE + '/api/auth/setup-admin', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: 'bossb', password: pass, fullName: 'مدير المتصفحات' }) });
const login = await (await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: 'bossb', password: pass }) })).json();
const TOKEN = login.token;
const call = async (method, p, body) => { const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', Authorization: `Bearer ${TOKEN}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); const t = await r.text(); try { return { status: r.status, data: JSON.parse(t) }; } catch { return { status: r.status, data: t }; } };
await call('POST', '/api/print/state/tour-done', {});
const pngFile = (name) => { const c = createCanvas(300, 200); const x = c.getContext('2d'); x.fillStyle = '#336699'; x.fillRect(0, 0, 300, 200); const f = path.join(os.tmpdir(), name); fs.writeFileSync(f, c.toBuffer('image/png')); return f; };
const cit = (await call('POST', '/api/citizens', { fullName: 'سعاد محمود حسن', nationalId: '28801011234567', age: 40, phone: '01110005555', governorate: 'الجيزة', center: 'الحوامدية', detailedAddress: 'عنوان اختبار' })).data.citizen;
const min = (await call('POST', '/api/ministries', { name: 'وزارة التعليم الاصطناعية', code: 'ED-UI', sector: 'خدمي' })).data.ministry;
const req = (await call('POST', '/api/requests', { direction: 'صادر', requestType: 'علاج', priority: 'عادي', title: 'طلب نقل طالب', description: 'وصف', citizenId: cit.id, ministryIds: [min.id] })).data.request;

async function suite(name, type, launchOpts = {}) {
  let browser;
  try { browser = await type.launch({ headless: true, ...launchOpts }); } catch (e) { skipped++; console.log(`SKIP ${name}: the browser could not start here — ${String(e.message).split('\n')[0].slice(0, 200)}`); if (process.env.PRINT_REQUIRE_BROWSERS === '1') check(`${name} starts`, false); return; }
  const external = []; const errors = []; const consoleErrors = [];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'ar-EG', reducedMotion: 'reduce', acceptDownloads: true });
  await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u) || /^(data|blob|about|moz-extension):/.test(u)) return r.continue(); external.push(u); return r.abort(); });
  await ctx.addInitScript(() => { window.__blobs = []; const o = URL.createObjectURL.bind(URL); URL.createObjectURL = (b) => { if (b instanceof Blob && b.type === 'application/pdf') window.__blobs.push(b); return o(b); }; });
  const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(String(e).slice(0, 300))); page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300)); });
  const T = (id) => page.getByTestId(id); const prose = () => page.locator('[data-testid=a4-prose]');
  const blobCount = () => page.evaluate(() => window.__blobs.length);
  const pdfAfter = async (k) => { await page.waitForFunction((k) => window.__blobs.length > k, k, { timeout: 60000 }); const b64 = await page.evaluate(async () => { const buf = new Uint8Array(await window.__blobs[window.__blobs.length - 1].arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000)); return btoa(s); }); const doc = await openPdf(Buffer.from(b64, 'base64')); return { doc, pages: doc.numPages, page1: await pagePng(doc, 1, 1.4) }; };
  const tag = (s) => `[${name}] ${s}`;
  try {
    await page.goto(BASE + '/');
    const lg = await page.evaluate(async (p) => { const r = await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: 'bossb', password: p }) }); return r.status; }, pass);
    check(tag(`engine ${browser.version()}, login`), lg === 200);
    await page.goto(BASE + '/#letters'); await page.reload(); await T('print-center').waitFor({ timeout: 30000 }); await settle(page);
    check(tag('the print screen opens: templates first, three tabs'), (await page.locator('[data-testid=start-template]').count()) === 4 && (await page.getByRole('tab').count()) === 3);
    await page.locator('[data-template="built-in:official-letter"]').click(); await T('a4-sheet').waitFor({ timeout: 30000 });
    await T('pick-request-input').click(); await T('pick-request-option').first().click(); await settle(page);
    const box = await T('a4-sheet').boundingBox();
    check(tag('the A4 page is 794 px wide with real margins'), Math.abs(box.width - 793.7) < 2 && box.height >= 1122, box);
    check(tag('the page is right-to-left, fields are blue badges'), (await prose().getAttribute('dir')) === 'rtl' && (await prose().locator('.print-field').count()) >= 8);
    await T('show-values').check();
    check(tag('«اعرض القيم» fills the badges from the linked request'), (await prose().locator('.print-field-filled').allInnerTexts()).includes('سعاد محمود حسن'));
    await T('show-values').uncheck();
    // typing and direction
    await T('btn-delete').count();
    await prose().click(); await page.keyboard.press('Control+a'); await page.keyboard.press('Delete');
    await page.keyboard.type('نص عربي للتجربة'); await page.keyboard.press('Enter'); await page.keyboard.type('English text here 2026');
    const dirs = await prose().locator('p').evaluateAll((ps) => { const box = ps[0].parentElement.getBoundingClientRect(); return ps.slice(0, 2).map((p) => { const r = document.createRange(); r.selectNodeContents(p); const t = r.getBoundingClientRect(); return [getComputedStyle(p).direction, Math.round(box.right - t.right), Math.round(t.left - box.left)]; }); });
    check(tag('each paragraph decides its direction: Arabic starts at the right edge, English at the left edge'), dirs[0][0] === 'rtl' && dirs[1][0] === 'ltr' && dirs[0][1] < 8 && dirs[1][2] < 8, dirs);
    await page.keyboard.press('Control+a'); await T('tb-bold').click(); await T('tb-italic').click(); await T('tb-underline').click();
    check(tag('bold / italic / underline'), (await prose().locator('strong').count()) >= 1 && (await prose().locator('em').count()) >= 1 && (await prose().locator('u').count()) >= 1);
    await T('tb-bold').click(); await T('tb-italic').click(); await T('tb-underline').click();
    await T('tb-font').selectOption('PomsDejaVu'); await T('tb-size').selectOption('18');
    const st = await prose().locator('p').first().locator('span').first().getAttribute('style');
    check(tag('font family and size'), /DejaVu/.test(st ?? '') && /18pt/.test(st ?? ''), st);
    await T('tb-font').selectOption('Cairo'); await T('tb-size').selectOption('14');
    await T('tb-center').click(); check(tag('centre alignment'), (await prose().locator('p').first().evaluate((p) => getComputedStyle(p).textAlign)) === 'center'); await T('tb-justify').click(); await T('tb-right').click();
    await page.keyboard.press('Control+End'); await page.keyboard.press('Enter'); await T('tb-bullets').click(); await page.keyboard.type('بند'); await page.keyboard.press('Enter'); await page.keyboard.type('بند ثان'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
    await T('tb-numbers').click(); await page.keyboard.type('One'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
    check(tag('bullet and numbered lists'), (await prose().locator('ul > li').count()) === 2 && (await prose().locator('ol > li').count()) === 1);
    await page.keyboard.press('Control+End'); await page.keyboard.press('Enter'); await T('tb-fields').click(); await T('field-ministry_name').click();
    check(tag('a field is inserted from the menu with one click'), (await prose().locator('.print-field[data-field=ministry_name]').count()) >= 1);
    await T('tb-pagebreak').click(); await page.keyboard.type('صفحة ثانية');
    check(tag('a page break is inserted'), (await prose().locator('.print-page-break').count()) === 1, { count: await prose().locator('.print-page-break').count(), tail: (await prose().innerHTML()).slice(-300) });
    const h1 = await prose().innerHTML(); await T('tb-undo').click(); const h2 = await prose().innerHTML(); await T('tb-redo').click();
    check(tag('undo / redo'), h1 !== h2 && (await prose().innerHTML()).includes('صفحة ثانية'));
    await T('tb-table').click(); await page.keyboard.type('خلية'); await T('tb-table-menu').click(); await page.getByRole('menuitem', { name: 'إضافة عمود' }).click();
    check(tag('a table is inserted and a column added'), (await prose().locator('table tr').first().locator('th').count()) === 4);
    await page.locator('[data-testid=tb-image-input]').setInputFiles(pngFile(`poms-${name}.png`)); await prose().locator('img[src^="data:image"]').first().waitFor({ timeout: 15000 });
    check(tag('an image is added as inline data'), /^data:image\//.test(await prose().locator('img[src^="data:image"]').first().getAttribute('src')));
    await prose().locator('img[src^="data:image"]').first().click(); await page.getByRole('button', { name: 'متوسطة' }).click(); check(tag('image size'), Number(await prose().locator('img[src^="data:image"]').first().getAttribute('width')) === 360);
    await page.keyboard.press('Control+End');
    for (let i = 0; i < 60; i++) { await page.keyboard.press('Enter'); await page.keyboard.type(`سطر ${i + 1}`, { delay: 0 }); }
    await prose().locator('table td').first().click(); await T('tb-pagebreak').click();
    check(tag('a page break asked for inside a table cell is put right after the table, never inside it'), (await prose().locator('.print-page-break').count()) === 2 && (await prose().locator('td .print-page-break').count()) === 0 && (await prose().evaluate((el) => [...el.querySelectorAll('.print-page-break')].some((b) => !!b.previousElementSibling?.querySelector('table')))), (await prose().innerHTML()).slice(-500));
    await settle(page);
    check(tag('the page counter follows the text'), Number(await T('a4-sheet').getAttribute('data-pages')) >= 2);
    await T('btn-save').click(); await page.getByText('تم حفظ المسودة').first().waitFor({ timeout: 15000 });
    const D = (await sql(`SELECT id, content FROM print_documents WHERE created_by_name = 'مدير المتصفحات' ORDER BY created_at DESC LIMIT 1`))[0]; const s = JSON.stringify(D.content);
    check(tag('the saved document holds lists, a table, an image, a field, a page break'), ['"bulletList"', '"orderedList"', '"table"', '"image"', '"field"', '"pageBreak"'].every((x) => s.includes(x)), s.slice(0, 200));
    // autosave
    await prose().click(); await page.keyboard.press('Control+End'); await page.keyboard.type(' وكلمة-الحفظ-التلقائي');
    await page.waitForFunction(() => document.querySelector('[data-testid=save-indicator]')?.textContent?.includes('لم تُحفظ'));
    const t0 = Date.now(); await page.waitForFunction(() => document.querySelector('[data-testid=save-indicator]')?.textContent?.includes('تم الحفظ'), null, { timeout: 40000 });
    check(tag(`autosave stored the new text by itself in ${((Date.now() - t0) / 1000).toFixed(1)} s`), JSON.stringify((await sql(`SELECT content FROM print_documents WHERE id = $1`, [D.id]))[0].content).includes('وكلمة-الحفظ-التلقائي') && (Date.now() - t0) <= 25000);
    // preview and print
    const k = await blobCount(); await T('btn-preview').click(); const pv = await pdfAfter(k);
    check(tag('preview: a PDF of 2 pages or more with ink and clean margins'), pv.pages >= 2 && ink(pv.page1).dark > 2000 && ink(pv.page1, { x0: 0, x1: 0.05 }).dark === 0, pv.pages);
    await T('pdf-close').click(); await settle(page);
    const k2 = await blobCount(); await T('btn-print').click(); const pr = await pdfAfter(k2);
    const row = (await sql(`SELECT status, reference_number FROM print_documents WHERE id = $1`, [D.id]))[0];
    check(tag('print: a numbered PDF, the document is now «مطبوع» and stored in the archive'), pr.pages >= 2 && row.status === 'printed' && /^PR-\d{4}-\d{6}$/.test(row.reference_number) && (await sql(`SELECT count(*)::int n FROM dms_documents WHERE name = $1`, [`${row.reference_number}.pdf`]))[0].n === 1, row);
    await T('pdf-close').click(); await settle(page);
    const dl = page.waitForEvent('download', { timeout: 30000 }); await T('btn-word').click(); const f = await dl; const wp = path.join(os.tmpdir(), `poms-${name}-${Date.now()}.docx`); await f.saveAs(wp);
    const xml = execFileSync('unzip', ['-p', wp, 'word/document.xml'], { encoding: 'utf8', maxBuffer: 20_000_000 });
    check(tag('Word export: a .docx with the text, the table and a page break'), /\.docx$/.test(f.suggestedFilename()) && xml.includes('نص عربي للتجربة') && xml.includes('English text here 2026') && xml.includes('<w:tbl>') && xml.includes('w:type="page"'));
    await shot(page, `print-${name}.png`);
    check(tag('nothing left the machine and there is no page or console error (CSP included)'), external.length === 0 && errors.filter((m) => !/manifest\.webmanifest/.test(m)).length === 0 && consoleErrors.filter((m) => !/favicon|manifest\.webmanifest|status of (40[1349]|409)/.test(m)).length === 0, { external, errors, consoleErrors });
  } catch (e) { check(tag('the suite ran to the end without an exception'), false, String(e.stack ?? e)); await shot(page, `print-${name}-failure.png`).catch(() => undefined); }
  await browser.close();
}
const shot = (page, n) => page.screenshot({ path: path.join(OUT, n) });
await suite('Firefox', pw.firefox);
await suite('WebKit', pw.webkit);
await pg.end();
console.log(`\n${results.filter(Boolean).length}/${results.length} passed${skipped ? `, ${skipped} browser(s) SKIPPED` : ''}`);
process.exit(results.every(Boolean) && (skipped === 0 || process.env.PRINT_REQUIRE_BROWSERS !== '1') ? 0 : 1);
