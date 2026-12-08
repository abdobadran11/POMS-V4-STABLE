// Spreadsheet imports in REAL Google Chrome: the file the employee picks is parsed on the server (isolated worker), never inside the application page. A good file imports; a hostile one is refused
// with a clear message and the page stays clean.
//   node pw-functional.mjs <base> <screenshots-dir> <state.json>
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core'); const XLSX = require('xlsx'); const JSZip = require('jszip');
const [BASE, OUT, STATE] = process.argv.slice(2); const { user: USER, pass: PASS } = JSON.parse(fs.readFileSync(STATE, 'utf8'));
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
} catch (e) { check('suite did not crash', false, String(e).slice(0, 300)); await page.screenshot({ path: path.join(OUT, 'func-crash.png') }).catch(() => undefined); }
await browser.close();
const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
