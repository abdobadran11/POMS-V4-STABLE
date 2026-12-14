// Premium UI phase 2 in REAL Google Chrome: everything that now loads on demand still works — Excel export/import, Word export, QR codes, dashboard charts, lazy screens, idle prefetch.
// node pw-perf.mjs <base> <screenshots-dir> <state.json {user,pass}>   (admin of the test database; runs against a development server, where lazy imports are separate module requests)
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { createRequire } from 'node:module';
import { settle } from './lib/settle.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core'); const XLSX = require('xlsx');
const [BASE, OUT, STATE] = process.argv.slice(2); const { user: USER, pass: PASS } = JSON.parse(fs.readFileSync(STATE, 'utf8'));
fs.mkdirSync(OUT, { recursive: true });
let fails = 0; let total = 0; const check = (n, c, d = '') => { total++; if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 500)}` : ''}`); };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'ar-EG', reducedMotion: 'reduce', acceptDownloads: true }); const external = []; const errors = [];
await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u) || /^(data|blob|about):/.test(u)) return r.continue(); external.push(u); return r.abort(); });
const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'poms-perf-'));
const open = async (hash) => { await page.goto('about:blank'); await page.goto(`${BASE}/#${hash}`); await page.locator('#main-content').waitFor({ timeout: 25000 }); await settle(page); };
const toast = (re) => page.waitForFunction((s) => [...document.querySelectorAll('[aria-live=polite]')].some((e) => new RegExp(s).test(e.textContent ?? '')), re.source, { timeout: 20000 }).then(() => true, () => false);
const download = async (click) => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), click()]); const f = path.join(tmp, d.suggestedFilename()); await d.saveAs(f); return { name: d.suggestedFilename(), buf: fs.readFileSync(f) }; };
const resources = () => page.evaluate(() => performance.getEntriesByType('resource').map((e) => e.name));
try {
  await page.goto(BASE + '/'); const lg = await page.evaluate(async ([u, p]) => { const r = await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: u, password: p }) }); return { status: r.status, token: (await r.json()).token }; }, [USER, PASS]);
  check('admin login', lg.status === 200);
  const api = (method, p, body) => page.evaluate(async ([m, u, b, t]) => { const r = await fetch(u, { method: m, credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest', Authorization: 'Bearer ' + t, ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, data: await r.json().catch(() => ({})) }; }, [method, p, body, lg.token]);

  // ---- dashboard: charts arrive after the numbers, no placeholder is left behind
  await open('dashboard');
  const dash = await page.waitForFunction(() => document.querySelectorAll('.recharts-surface').length >= 2, null, { timeout: 25000 }).then(() => true, () => false);
  check('dashboard: the lazy charts render (≥ 2 Recharts surfaces)', dash);
  check('dashboard: no loading placeholder is left once the charts are drawn', await page.evaluate(() => ![...document.querySelectorAll('[aria-hidden=true].animate-pulse')].some((e) => e.closest('.recharts-responsive-container, .h-56, .h-60, .h-48') && !e.closest('.recharts-wrapper'))));
  await page.screenshot({ path: path.join(OUT, 'perf-dashboard.png') });
  // ---- idle prefetch warmed the likely screens
  await page.waitForTimeout(4000); const res = await resources();
  check('idle prefetch: citizens hub, requests, archive hub and chat modules were fetched without being opened', ['CitizensHub', 'RequestsView', 'ArchiveHub', 'ChatWindow'].every((n) => res.some((u) => u.includes(n))), res.filter((u) => /CitizensHub|RequestsView|ArchiveHub|ChatWindow/.test(u)).map((u) => u.split('/').pop()));
  check('Excel / Word / QR libraries were NOT fetched just by opening the dashboard', !res.some((u) => /\/xlsx|node_modules\/\.vite\/deps\/(xlsx|docx|qrcode)/.test(u)), res.filter((u) => /xlsx|docx|qrcode/.test(u)));

  // ---- Excel export (ministries) loads the library on click and produces a real workbook
  await open('ministries');
  const before = await resources(); check('ministries screen open: xlsx still not loaded', !before.some((u) => /xlsx/.test(u)));
  const ex = await download(() => page.getByRole('button', { name: 'تصدير Excel' }).first().click());
  check('Excel export: a .xlsx file is downloaded (zip header)', ex.name.endsWith('.xlsx') && ex.buf.subarray(0, 2).toString() === 'PK', ex.name);
  const wb = XLSX.read(ex.buf); const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
  check('Excel export: the workbook opens, is right-to-left and keeps the Arabic headers', wb.SheetNames.length === 1 && (wb.Workbook?.Views?.[0]?.RTL === true) && (rows.length === 0 || 'الكود' in rows[0]), { sheet: wb.SheetNames, view: wb.Workbook?.Views, first: rows[0] });
  check('Excel export: the library is now loaded (on demand)', (await resources()).some((u) => /xlsx/.test(u)));

  // ---- Excel import (ministries) through the lazy library
  const mkXlsx = (rows, file) => { const b = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(b, XLSX.utils.json_to_sheet(rows), 'Sheet1'); XLSX.writeFile(b, file); return file; };
  const mname = 'وزارة اختبار الأداء ' + Date.now().toString(36);
  const f1 = mkXlsx([{ 'اسم الوزارة': mname, 'الكود': 'PERF-' + Date.now().toString(36).slice(-5).toUpperCase(), 'القطاع': 'حكومي' }], path.join(tmp, 'ministries.xlsx'));
  await page.locator('input[type=file][accept*=xlsx]').first().setInputFiles(f1);
  check('Excel import (ministries): success message shown', await toast(/تم استيراد 1 وزارة/));
  const mins = await api('GET', '/api/data'); check('Excel import (ministries): the row reached the database', (mins.data?.ministries ?? []).some((m) => m.name === mname));

  // ---- Excel import (citizens, legacy tab)
  await open('citizens'); await page.getByTestId('tab-legacy').click(); await settle(page);
  const nid = '2' + String(Math.floor(Math.random() * 1e13)).padStart(13, '0'); const cname = 'مواطن اختبار الأداء الرباعي';
  const f2 = mkXlsx([{ 'الاسم': cname, 'الرقم القومي': nid, 'الهاتف': '010' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0'), 'السن': 33, 'المحافظة': 'الجيزة', 'القسم': 'الهرم' }], path.join(tmp, 'citizens.xlsx'));
  await page.locator('input[type=file][accept*=xlsx]').first().setInputFiles(f2);
  check('Excel import (citizens): success message shown', await toast(/تم استيراد 1 مواطن/));
  const cits = await api('GET', '/api/data'); check('Excel import (citizens): the row reached the database', (cits.data?.citizens ?? []).some((c) => c.nationalId === nid));
  const exC = await download(() => page.getByRole('button', { name: 'تصدير Excel', exact: true }).click());
  check('Excel export (citizens): a workbook with the imported citizen', exC.name.endsWith('.xlsx') && (() => { const w = XLSX.read(exC.buf); return XLSX.utils.sheet_to_json(w.Sheets[w.SheetNames[0]]).some((r) => String(r['الرقم القومي']) === nid); })(), exC.name);

  // ---- Word export loads docx on click
  await page.evaluate(() => localStorage.setItem('poms_show_legacy_ui', '1')); // the old letters screen (with «تصدير DOCX») sits in the «الخطابات القديمة» tab while the legacy switch is on
  await open('letters'); await page.getByRole('tab', { name: 'الخطابات القديمة' }).click({ timeout: 15000 }); check('letters screen open: docx not loaded yet', !(await resources()).some((u) => /docx/.test(u)));
  const dx = await download(() => page.getByRole('button', { name: 'تصدير DOCX' }).click());
  check('Word export: a .docx file is downloaded (zip header, Word body part)', dx.name.endsWith('.docx') && dx.buf.subarray(0, 2).toString() === 'PK' && dx.buf.includes(Buffer.from('word/document.xml')), dx.name);
  check('Word export: success message', await toast(/تم تصدير ملف Word/));

  // ---- QR code (citizen card) through the lazy library
  const reg = (await api('GET', '/api/data')).data?.citizens?.[0]?.registrationNumber; await open(`c360/${encodeURIComponent(reg)}/card`); const qr = await page.waitForFunction(() => [...document.querySelectorAll('img')].some((i) => i.src.startsWith('data:image/png')), null, { timeout: 20000 }).then(() => true, () => false);
  check('QR code on the citizen card is drawn (data:image/png) after the lazy library loads', qr);
  await page.screenshot({ path: path.join(OUT, 'perf-qr-card.png') });

  // ---- lazy screens open
  for (const [hash, text] of [['requests', /الطلبات|الصادر/], ['archive', /المستكشف/], ['messenger', /الدردشة|محادثة/]]) { await open(hash); check(`lazy screen #${hash} opens`, text.test(await page.locator('#main-content').innerText()), hash); }

  check('no external requests', external.length === 0, external); check('no uncaught page errors', errors.length === 0, errors);
} catch (e) { fails++; console.log('FAIL exception ' + String(e).slice(0, 600)); }
fs.rmSync(tmp, { recursive: true, force: true });
await browser.close(); console.log(`${total - fails}/${total} passed`); process.exit(fails ? 1 : 0);
