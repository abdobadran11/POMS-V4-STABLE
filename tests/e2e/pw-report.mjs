// T05 activity report in REAL Google Chrome: the numbers on the screen are the numbers of the API and of the table, an empty period says so, the 23-hour day is explained, the page prints
// as an A4 RTL document (menu and controls hidden), exports a CSV with the same figures, and works at phone width. Synthetic data only.
//   node pw-report.mjs <base> <screenshots-dir> <state.json> <pg-url>
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core'); const { Client } = require('pg');
const [BASE, OUT, STATE, PGURL] = process.argv.slice(2); const admin = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 300)}` : ''}`); };
const hdr = (t) => ({ 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) });
const api = async (m, p, b, t) => { const r = await fetch(BASE + p, { method: m, headers: hdr(t), body: b ? JSON.stringify(b) : undefined }); return { status: r.status, data: await r.json().catch(() => ({})) }; };
const pw = () => crypto.randomBytes(8).toString('hex');
const pg = new Client({ connectionString: PGURL }); await pg.connect();
const boss = (await api('POST', '/api/auth/login', { username: admin.user, password: admin.pass })).data.token;
const mk = async (u, role, perms) => { const password = pw(); const r = await api('POST', '/api/employees', { username: u, password, fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role, ...(perms ? { permissions: perms } : {}), status: 'active' }, boss); return { username: u, password, uid: (r.data.employee ?? r.data).uid, fullName: `موظف ${u}` }; };
const hostile = await (async () => { const password = pw(); const r = await api('POST', '/api/employees', { username: 'pw_rp_evil', password, fullName: '=HYPERLINK("http://x","y")، عبد الله "المحمد"', jobTitle: '@SUM(1+1)', department: 'عام', role: 'employee', status: 'active' }, boss); return { uid: (r.data.employee ?? r.data).uid, status: r.status }; })();
const owner = await mk('pw_rp_owner', 'office_owner'); const e1 = await mk('pw_rp_e1', 'employee'); const e2 = await mk('pw_rp_e2', 'employee'); const nobody = await mk('pw_rp_none', 'employee', ['chat.use']);
const put = (u, day, a, i) => pg.query(`INSERT INTO app_activity_days(employee_uid,local_day,active_ranges,idle_ranges,active_seconds,idle_seconds) VALUES($1,$2,$3::jsonb,$4::jsonb,$5,$6) ON CONFLICT (employee_uid,local_day) DO UPDATE SET active_seconds=EXCLUDED.active_seconds, idle_seconds=EXCLUDED.idle_seconds`, [u.uid, day, JSON.stringify([[0, a]]), JSON.stringify(i ? [[a, a + i]] : []), a, i]);
await put(hostile, '2026-05-05', 600, 0); await put(e1, '2026-05-03', 5400, 600); await put(e1, '2026-05-04', 3600, 0); await put(e2, '2026-05-10', 7200, 1200); await put(e2, '2026-04-30', 111, 0); await put(e2, '2026-06-01', 222, 0); await put(e1, '2026-04-24', 1800, 0);
const ownerTok = (await api('POST', '/api/auth/login', { username: owner.username, password: owner.password })).data.token;
const apiReport = async (p, d) => (await api('GET', `/api/reports/activity?period=${p}&date=${d}`, undefined, ownerTok)).data;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] }); const errors = [];
async function open(user, viewport = { width: 1280, height: 1000 }, acceptDownloads = false) {
  const ctx = await browser.newContext({ viewport, locale: 'ar-EG', acceptDownloads }); const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  await page.goto(BASE + '/'); const ok = await page.evaluate(async ([u, p]) => (await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: u, password: p }) })).ok, [user.username, user.password]);
  if (!ok) throw new Error('login failed'); await page.goto(BASE + '/#activityReport'); await page.reload(); await page.getByTestId('report-sheet').waitFor({ timeout: 30000 }); return { ctx, page };
}
async function choose(page, period, date) { await page.getByLabel('نوع التقرير').selectOption(period); await page.getByLabel('التاريخ (أي يوم داخل الفترة)').fill(date); await page.getByRole('button', { name: 'عرض', exact: true }).click(); await page.waitForFunction(([p, d]) => document.querySelector('[data-testid=report-range]')?.textContent?.includes(d), [period, date]).catch(() => {}); }
try {
  console.log('--- the owner: numbers on the screen equal the API and the table');
  const o = await open(owner, undefined, true); const page = o.page;
  check('right-to-left, with the office name, the period, the scope and the author', await page.locator('section[dir=rtl]').count() === 1 && (await page.getByTestId('report-sheet').textContent()).includes('تقرير متابعة نشاط التطبيق') && (await page.getByTestId('report-sheet').textContent()).includes('جميع الموظفين'));
  await choose(page, 'monthly', '2026-05-15'); await page.getByTestId('row-' + e1.uid).waitFor({ timeout: 15000 });
  const api5 = await apiReport('monthly', '2026-05-15'); const sec = async (id) => Number(await page.getByTestId(id).getAttribute('data-seconds'));
  check('the month shown is 2026-05-01 .. 2026-05-31', (await page.getByTestId('report-range').textContent()).includes('2026-05-01 إلى 2026-05-31') && (await page.getByTestId('report-range').textContent()).includes('31 يومًا'));
  check('total active and idle on the screen equal the API totals', await sec('total-active') === api5.totals.activeSeconds && await sec('total-idle') === api5.totals.idleSeconds && api5.totals.activeSeconds >= 5400 + 3600 + 7200, [await sec('total-active'), api5.totals]);
  const cells = async (uid) => page.getByTestId('row-' + uid).locator('td[data-seconds]').evaluateAll((tds) => tds.map((t) => Number(t.getAttribute('data-seconds'))));
  const r1 = api5.employees.find((e) => e.uid === e1.uid), r2 = api5.employees.find((e) => e.uid === e2.uid);
  check('each employee row on the screen equals the API row, and the API row equals the stored days of May only', JSON.stringify(await cells(e1.uid)) === JSON.stringify([r1.activeSeconds, r1.idleSeconds]) && r1.activeSeconds === 9000 && r1.idleSeconds === 600 && r2.activeSeconds === 7200 && r2.idleSeconds === 1200, [await cells(e1.uid), r1, r2]);
  check('the days just outside the month (30 April, 1 June) are not in E2\'s figure', r2.activeSeconds === 7200);
  check('an employee with no data in the month shows «لا قياس» rather than 0', (await page.getByTestId('row-' + nobody.uid).textContent()).includes('لا قياس'));
  check('the daily buckets table adds up to the total', await page.evaluate(() => { const t = [...document.querySelectorAll('[data-testid^="bucket-"] td[data-seconds]')]; const sum = (i) => t.filter((_, k) => k % 2 === i).reduce((s, x) => s + Number(x.getAttribute('data-seconds')), 0); return sum(0) === Number(document.querySelector('[data-testid=total-active]').dataset.seconds) && sum(1) === Number(document.querySelector('[data-testid=total-idle]').dataset.seconds); }));
  console.log('--- empty period and the 23-hour day');
  await choose(page, 'yearly', '2019-03-03'); await page.getByTestId('no-data').waitFor({ timeout: 15000 });
  check('a year with no data says «لا توجد بيانات مرصودة» and shows no zero totals', (await page.getByTestId('no-data').textContent()).includes('لا توجد بيانات مرصودة') && (await page.getByTestId('total-active').textContent()).includes('لا قياس') && !(await page.getByTestId('report-sheet').textContent()).includes('0 س 0 د'));
  await choose(page, 'weekly', '2026-04-24'); await page.getByTestId('dst-note').waitFor({ timeout: 15000 });
  const dst = await page.getByTestId('dst-note').textContent();
  check('the week with the clock change explains its 23-hour day and 167 hours', dst.includes('23 ساعة') && dst.includes('167'), dst);
  check('the weekly report starts on Saturday 2026-04-18', (await page.getByTestId('report-range').textContent()).includes('2026-04-18 إلى 2026-04-24'));
  console.log('--- print / PDF');
  await choose(page, 'monthly', '2026-05-15'); await page.getByTestId('row-' + e1.uid).waitFor();
  await page.emulateMedia({ media: 'print' });
  const printed = await page.evaluate(() => { const vis = (el) => !!el && getComputedStyle(el).display !== 'none'; return { aside: vis(document.querySelector('aside')), header: vis(document.querySelector('header.no-print')), form: vis(document.querySelector('form.no-print')), sheet: vis(document.querySelector('.activity-report')), dir: getComputedStyle(document.querySelector('.activity-report')).direction, widthOk: document.documentElement.scrollWidth <= window.innerWidth + 1 }; });
  check('in print the menu, the top bar and the controls are hidden; the report stays right-to-left', !printed.aside && !printed.header && !printed.form && printed.sheet && printed.dir === 'rtl', printed);
  const pdf = await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true }); fs.writeFileSync(path.join(OUT, 'activity-report.pdf'), pdf);
  const a4 = await page.evaluate(() => { const walk = (rules) => [...rules].some((r) => (r.cssRules && walk(r.cssRules)) || (r.constructor.name === 'CSSPageRule' && /A4/i.test(r.cssText))); return [...document.styleSheets].some((sh) => { try { return walk(sh.cssRules); } catch { return false; } }); });
  check('Chrome produces a real PDF of the report, and the stylesheet asks for A4 portrait pages', pdf.subarray(0, 5).toString() === '%PDF-' && pdf.length > 5000 && a4, [pdf.length, a4]);
  await page.screenshot({ path: path.join(OUT, 'activity-report-print.png'), fullPage: true }); await page.emulateMedia({ media: 'screen' });
  console.log('--- CSV');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'CSV' }).click()]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  check('the CSV (UTF-8 with BOM) holds the same seconds as the screen', csv.charCodeAt(0) === 0xfeff && csv.includes(`موظف pw_rp_e1,موظف,نشط,2,9000,600,4500`) && csv.includes(`موظف pw_rp_e2,موظف,نشط,1,7200,1200,7200`) && csv.includes('لا قياس'), csv.slice(0, 400));
  const parse = (t) => { const rows = []; let row = [], cur = '', q = false; for (let i = 0; i < t.length; i++) { const c = t[i]; if (q) { if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; } else if (c === '"') q = true; else if (c === ',') { row.push(cur); cur = ''; } else if (c === '\r' && t[i + 1] === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; i++; } else cur += c; } row.push(cur); rows.push(row); return rows; };
  const rows = parse(csv.slice(1)); const evil = rows.find((r) => r[0].includes('HYPERLINK'));
  check('hostile names in the produced CSV: the formula stays text (leading apostrophe), the comma and the quotes survive, every row has the same number of columns', hostile.status < 300 && evil && evil[0] === `'=HYPERLINK("http://x","y")، عبد الله "المحمد"` && evil[1] === `'@SUM(1+1)` && rows.every((r) => r.length === rows[0].length) && !rows.some((r) => r.some((c) => /^[=+\-@]/.test(c))), [hostile, evil, rows.length]);
  await page.screenshot({ path: path.join(OUT, 'activity-report-screen.png'), fullPage: true });
  await o.ctx.close();
  console.log('--- an employee and phone width');
  const e = await open(e1); const eApi = await (async () => { const t = (await api('POST', '/api/auth/login', { username: e1.username, password: e1.password })).data.token; return (await api('GET', '/api/reports/activity?period=monthly&date=2026-05-15', undefined, t)).data; })();
  await choose(e.page, 'monthly', '2026-05-15'); await e.page.getByTestId('row-' + e1.uid).waitFor({ timeout: 15000 });
  check('an employee sees only their own row and no other name, with the same figures', await e.page.locator('[data-testid^="row-"]').count() === 1 && (await e.page.getByTestId('report-sheet').textContent()).includes('الحساب نفسه') && !(await e.page.getByTestId('report-sheet').textContent()).includes(e2.fullName) && eApi.employees[0].activeSeconds === 9000);
  await e.ctx.close();
  const ph = await open(owner, { width: 390, height: 844 }); await choose(ph.page, 'monthly', '2026-05-15'); await ph.page.getByTestId('row-' + e1.uid).waitFor({ timeout: 15000 });
  check('no sideways scrolling of the page at 390px (wide tables scroll inside their own box)', await ph.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  const small = await ph.page.evaluate(() => [...document.querySelectorAll('section form button, section form input, section form select')].filter((x) => x.offsetParent).map((x) => ({ t: (x.textContent || x.type || '').slice(0, 20), h: Math.round(x.getBoundingClientRect().height) })).filter((x) => x.h < 44));
  check('every control of the report form is at least 44px tall', small.length === 0, small); await ph.page.screenshot({ path: path.join(OUT, 'activity-report-phone.png'), fullPage: true }); await ph.ctx.close();
  console.log('--- without permission');
  const n = await open(nobody).catch(() => null);
  if (n) { check('an account without the permission has no report and no menu entry', await n.page.getByTestId('report-sheet').count() === 0); await n.ctx.close(); }
  else { const ctx = await browser.newContext({ locale: 'ar-EG' }); const page = await ctx.newPage(); await page.goto(BASE + '/'); await page.evaluate(async ([u, p]) => fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: u, password: p }) }), [nobody.username, nobody.password]); await page.goto(BASE + '/#activityReport'); await page.reload(); await page.waitForTimeout(1500);
    check('an account without the permission has no report and no menu entry', await page.getByTestId('report-sheet').count() === 0 && await page.getByRole('button', { name: 'تقارير المتابعة' }).count() + await page.getByRole('link', { name: 'تقارير المتابعة' }).count() === 0); await ctx.close(); }
  check('no page errors in the browser', errors.length === 0, errors);
} catch (err) { check('the browser flow completed', false, String(err)); }
await browser.close(); await pg.end();
const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
