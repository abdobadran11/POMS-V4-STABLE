// Spreadsheet imports in REAL Google Chrome: the file the employee picks is parsed on the server (isolated worker), never inside the application page. A good file imports; a hostile one is refused
// with a clear message and the page stays clean.
//   node pw-functional.mjs <base> <screenshots-dir> <state.json>
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core'); const XLSX = require('xlsx'); const JSZip = require('jszip');
const [BASE, OUT, STATE] = process.argv.slice(2); const { user: USER, pass: PASS } = JSON.parse(fs.readFileSync(STATE, 'utf8'));
import { enableLegacyUi } from './lib/legacy.mjs'; await enableLegacyUi(BASE, JSON.parse(fs.readFileSync(STATE, 'utf8')).user, JSON.parse(fs.readFileSync(STATE, 'utf8')).pass);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 300)}` : ''}`); };
const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([{ 'اسم الوزارة': 'وزارة مستوردة ألف' }, { 'اسم الوزارة': 'وزارة مستوردة باء' }, { 'اسم الوزارة': 'وزارة مستوردة جيم' }]), 'ورقة1'); const good = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
const zEvil = await JSZip.loadAsync(good); zEvil.file('xl/workbook.xml', (await zEvil.file('xl/workbook.xml').async('string')).replace('name="ورقة1"', 'name="__proto__"')); const evil = await zEvil.generateAsync({ type: 'nodebuffer' });
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 1000 }, locale: 'ar-EG' }); const page = await ctx.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
let TOKEN = ''; const calls = []; page.on('request', (r) => { if (/\/api\/spreadsheets\/rows/.test(r.url())) calls.push(r.method()); });
const apiGet = (p) => page.evaluate(async ([u, tk]) => { const r = await fetch(u, { credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest', Authorization: `Bearer ${tk}` } }); const j = await r.json().catch(() => ({})); return { status: r.status, ...j }; }, [p, TOKEN]);
const ministries = async () => { const d = await apiGet('/api/data'); if (!Array.isArray(d.ministries)) throw new Error(`data feed answered ${d.status}: ${JSON.stringify(Object.keys(d)).slice(0, 120)} ${d.error ?? ''}`); return d.ministries; };
try {
  await page.goto(BASE + '/'); const lg = await page.evaluate(async ([u, p]) => { const r = await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: u, password: p }) }); const j = await r.json().catch(() => ({})); return [r.status, j.token ?? '']; }, [USER, PASS]); TOKEN = lg[1]; if (lg[0] !== 200) throw new Error(`sign-in answered ${lg[0]} ${lg[1]}`);
  await page.goto(BASE + '/#ministries'); await page.reload(); const input = page.locator('input[type=file][accept*=".xlsx"]').first(); await input.waitFor({ state: 'attached', timeout: 20000 });
  console.log('--- a good workbook');
  await input.setInputFiles({ name: 'وزارات.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: good });
  await page.getByText(/تم استيراد 3 وزارة/).waitFor({ timeout: 20000 }).then(() => check('the ministries are imported and the success message is shown', true), async () => check('the ministries are imported and the success message is shown', false, (await page.innerText('body')).slice(0, 200)));
  const names = (await ministries()).map((m) => m.name); check('the three ministries exist on the server', ['ألف', 'باء', 'جيم'].every((x) => names.includes(`وزارة مستوردة ${x}`)), names.slice(-5));
  check('the file went to the server reader (POST /api/spreadsheets/rows), not parsed in the page', calls.length === 1 && calls[0] === 'POST', calls);
  await page.screenshot({ path: path.join(OUT, 'import-good.png') });
  console.log('--- a hostile workbook');
  const n1 = (await ministries()).length;
  await input.setInputFiles({ name: 'evil.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: evil });
  await page.getByText(/تعذر قراءة ملف الوزارات|أسماء الأوراق/).first().waitFor({ timeout: 20000 }).then(() => check('a clear refusal message is shown', true), () => check('a clear refusal message is shown', false, 'no toast'));
  check('nothing was imported from the hostile file', (await ministries()).length === n1);
  check('the page is clean: no polluted Object.prototype, no page errors, still responsive', await page.evaluate(() => Object.keys(Object.prototype).length === 0 && ({}).polluted === undefined && ({}).isAdmin === undefined) && errors.length === 0, errors);
  check('the second file also went through the server reader', calls.length === 2, calls);

  console.log('--- citizens: the classic screen import button (Excel, CSV, duplicates, hostile) and the Excel export');
  const nid = (n) => `2990202${String(n).padStart(7, '0')}`; const ph = (n) => `0111000${String(n).padStart(4, '0')}`;
  const cRows = [1, 2, 3].map((n) => ({ 'الاسم الرباعي': `مستورد واجهة ${n} اختبار ثلاثي`, 'الرقم القومي': nid(n), 'الهاتف': ph(n), 'المحافظة': 'الجيزة' }));
  const cwb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(cwb, XLSX.utils.json_to_sheet(cRows), 'ورقة1'); const cGood = XLSX.write(cwb, { type: 'buffer', bookType: 'xlsx' });
  const cz = await JSZip.loadAsync(cGood); cz.file('xl/workbook.xml', (await cz.file('xl/workbook.xml').async('string')).replace('name="ورقة1"', 'name="__proto__"')); const cEvil = await cz.generateAsync({ type: 'nodebuffer' });
  const csv = Buffer.from(`\ufeffالاسم,الرقم القومي,الهاتف\nمستورد سي اس في اختبار رباعي,${nid(11)},${ph(11)}\n`);
  await page.goto(BASE + '/#citizens'); await page.reload(); await page.getByText('السجل التقليدي', { exact: false }).first().click();
  const cIn = page.locator('label:has-text("استيراد Excel / CSV") input[type=file]').first(); await cIn.waitFor({ state: 'attached', timeout: 20000 });
  const citizensNow = async () => { const d = await apiGet('/api/data'); if (!Array.isArray(d.citizens)) throw new Error(`data feed answered ${d.status}`); return d.citizens; };
  const c0 = (await citizensNow()).length; const callsBefore = calls.length;
  await cIn.setInputFiles({ name: 'مواطنون.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: cGood });
  await page.getByText(/تم استيراد 3 مواطن بنجاح/).waitFor({ timeout: 20000 }).then(() => check('classic screen: an Excel file of three citizens imports and the success message is shown', true), async () => check('classic screen: an Excel file of three citizens imports and the success message is shown', false, (await page.innerText('body')).slice(0, 160)));
  const c1 = await citizensNow(); check('the three citizens exist on the server with their national ids and phones', [1, 2, 3].every((n) => c1.some((c) => c.nationalId === nid(n) && c.phone === ph(n))) && c1.length === c0 + 3, [c0, c1.length]);
  check('the whole path went through the server reader (one POST /api/spreadsheets/rows)', calls.length === callsBefore + 1, calls.length - callsBefore);
  await cIn.setInputFiles({ name: 'مواطنون.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: cGood });
  await page.getByText(/تم استيراد 0 مواطن بنجاح \(تم تخطي 3\)/).waitFor({ timeout: 20000 }).then(() => check('importing the same file again adds nobody and reports the three skipped duplicates', true), async () => check('importing the same file again adds nobody and reports the three skipped duplicates', false, (await page.innerText('body')).slice(0, 160)));
  check('no duplicate citizens after the second import', (await citizensNow()).length === c0 + 3);
  await cIn.setInputFiles({ name: 'قائمة.csv', mimeType: 'text/csv', buffer: csv });
  await page.getByText(/تم استيراد 1 مواطن بنجاح/).waitFor({ timeout: 20000 }).then(() => check('a CSV with a byte-order mark and Arabic headers imports', true), async () => check('a CSV with a byte-order mark and Arabic headers imports', false, (await page.innerText('body')).slice(0, 160)));
  const c2n = (await citizensNow()).length; await cIn.setInputFiles({ name: 'evil.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: cEvil });
  await page.getByText(/تعذر قراءة ملف Excel/).first().waitFor({ timeout: 20000 }).then(() => check('a hostile workbook shows the clear error message', true), async () => check('a hostile workbook shows the clear error message', false, (await page.innerText('body')).slice(0, 160)));
  check('nothing was imported from it and the page is clean (no polluted prototype, no page errors)', (await citizensNow()).length === c2n && await page.evaluate(() => Object.keys(Object.prototype).length === 0 && ({}).polluted === undefined) && errors.length === 0, errors);
  await page.screenshot({ path: path.join(OUT, 'import-citizens.png') });
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.getByRole('button', { name: /تصدير Excel/ }).first().click()]);
  const dlPath = path.join(OUT, 'citizens-export.xlsx'); await dl.saveAs(dlPath); const xb = fs.readFileSync(dlPath); const xw = XLSX.read(xb, { type: 'buffer' }); const xr = XLSX.utils.sheet_to_json(xw.Sheets[xw.SheetNames[0]], { defval: '' });
  check('the browser Excel export (written by SheetJS 0.20.3 in the page) downloads a valid workbook with every citizen, Arabic intact', xb.subarray(0, 2).toString() === 'PK' && xr.length === (await citizensNow()).length && xr.some((r) => Object.values(r).some((v) => /مستورد واجهة 1/.test(String(v)))), [xr.length]);
  check('and the workbook keeps the right-to-left view setting', JSON.stringify(xw.Workbook?.Views ?? []).includes('"RTL":true') || JSON.stringify(xw.Workbook?.Views ?? []).includes('RTL'), xw.Workbook?.Views);
} catch (e) { check('suite did not crash', false, String(e).slice(0, 300)); await page.screenshot({ path: path.join(OUT, 'func-crash.png') }).catch(() => undefined); }
await browser.close();
const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
