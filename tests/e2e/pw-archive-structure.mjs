// The organised archive in REAL Google Chrome: browse «الأرشيف والمجلد المحلي» → المستكشف through the tree (citizen → requests → request file, ministry → sent / received, الصادر, الوارد, daily folders),
// open a document, and repeat as limited accounts (no owner-only folders for an archive administrator, nothing for an account without citizens / requests permission). Synthetic data only.
//   node pw-archive-structure.mjs <base> <screenshots-dir> <state.json> <pg-url>     (runs after test-archive-structure.mjs on the same server)
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
import { settle } from './lib/settle.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core'); const { Client } = require('pg');
const [BASE, OUT, STATE, PGURL] = process.argv.slice(2); const S = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 300)}` : ''}`); };
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
const external = []; const errors = [];
const newContext = async () => { const ctx = await browser.newContext({ viewport: { width: 1366, height: 950 }, locale: 'ar-EG', reducedMotion: 'reduce' });
  await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u) || /^(data|blob|about|chrome|chrome-extension):/.test(u)) return r.continue(); external.push(u); return r.abort(); });
  const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); return { ctx, page }; };
let TOKEN = '';
const login = async (page, u, p) => { await page.goto(BASE + '/'); return page.evaluate(async ([u, p]) => { const r = await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: u, password: p }) }); const d = await r.json().catch(() => ({})); return [r.status, d.token ?? '']; }, [u, p]).then(([st, tok]) => { TOKEN = tok; return st; }); };
const setLegacy = (page, on) => page.evaluate(async ([v, tok]) => { const h = { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', Authorization: `Bearer ${tok}` }; const r = await fetch('/api/ui-flags', { method: 'PUT', credentials: 'same-origin', headers: h, body: JSON.stringify({ showLegacyUi: v }) }); const g = await (await fetch('/api/ui-flags', { credentials: 'same-origin', headers: h })).json(); return [r.status, g.showLegacyUi]; }, [on, TOKEN]);
const shot = (page, n) => page.screenshot({ path: path.join(OUT, n) });
const items = (page) => page.$$eval('[data-testid=dms-item]', (els) => els.map((e) => e.getAttribute('data-name')));
const openArchive = async (page) => {   // the app loads the account and the interface switches before it draws the tabs: wait generously and, if the tab bar did not come, load the page once more
  const tab = page.getByRole('tab', { name: 'المستكشف', exact: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    await page.goto(BASE + '/#archive'); await page.reload();
    if (await tab.waitFor({ timeout: attempt ? 45000 : 25000 }).then(() => true, () => false)) break;
  }
  await tab.waitFor({ timeout: 5000 }); await tab.click(); await settle(page);
};
const into = async (page, name) => { await page.locator(`[data-testid=dms-item][data-name="${name}"]`).first().dblclick(); await page.waitForFunction((n) => !document.querySelector(`[data-testid=dms-item][data-name="${n}"]`), name, { timeout: 15000 }).catch(() => undefined); await page.waitForTimeout(300); await settle(page); };
const has = async (page, name) => (await items(page)).includes(name);
try {
  const { page } = await newContext();
  check(`runs on real Google Chrome ${browser.version()}`, /Chrome/.test(await page.evaluate(() => navigator.userAgent)));
  check('administrator login', (await login(page, S.user, S.pass)) === 200);
  const c = (await sql(`SELECT c.full_name, c.national_id, r.request_number, r.id AS rid, m.name AS mname FROM requests r JOIN citizens c ON c.id = r.citizen_id JOIN ministries m ON m.id = r.ministry_id WHERE r.id = 'as-r1'`))[0];
  await openArchive(page);
  const roots = await items(page);
  check('the explorer root shows the eight organised folders (and the existing «المستندات الآلية»)', ['المواطنون', 'الوزارات والجهات', 'الصادر', 'الوارد', 'الاستمارات الإلكترونية', 'التقارير اليومية', 'حركة الموظفين', 'السجل الأمني', 'المستندات الآلية'].every((n) => roots.includes(n)), roots);
  await shot(page, 'as-root.png');
  await into(page, 'المواطنون');
  check('«المواطنون» lists the citizens as «الاسم — الرقم القومي»', await has(page, `${c.full_name} — ${c.national_id}`), (await items(page)).slice(0, 4));
  await into(page, `${c.full_name} — ${c.national_id}`);
  check('the citizen folder: data card + «الطلبات (وارد وصادر)» + «الأوراق التي قدّمها»', await has(page, 'بطاقة البيانات.pdf') && await has(page, 'الطلبات (وارد وصادر)') && await has(page, 'الأوراق التي قدّمها'), await items(page));
  await shot(page, 'as-citizen.png');
  await into(page, 'الأوراق التي قدّمها'); check('the paper the citizen brought with the request shows in «الأوراق التي قدّمها»', (await items(page)).some((n) => n.includes('طلب_يدوي')), await items(page));
  await openArchive(page); await into(page, 'المواطنون'); await into(page, `${c.full_name} — ${c.national_id}`);
  await into(page, 'الطلبات (وارد وصادر)');
  const fileFolder = (await items(page)).find((n) => n.startsWith(c.request_number));
  check('«الطلبات (وارد وصادر)» shows the request file folder and the request PDF', !!fileFolder && await has(page, `${c.request_number}.pdf`), await items(page));
  await into(page, fileFolder);
  check('the request file: step log + closing documents + the ministry reply scan', await has(page, 'سجل الخطوات.pdf') && (await items(page)).some((n) => n.includes('رد_الوزارة')), await items(page));
  await shot(page, 'as-request-file.png');
  await page.locator('[data-testid=dms-item][data-name="سجل الخطوات.pdf"]').dblclick(); await page.locator('aside[aria-label="معاينة المستند"]').waitFor({ timeout: 15000 }); await settle(page);
  check('the step log opens in the viewer (PDF preview)', await page.locator('aside[aria-label="معاينة المستند"] iframe').count() > 0); await shot(page, 'as-log-preview.png');
  await page.getByRole('button', { name: 'إغلاق المعاينة' }).click();
  // ministry, outgoing, incoming
  await openArchive(page); await into(page, 'الوزارات والجهات'); await into(page, c.mname);
  check('the ministry folder: card + «الصادر إليها» + «الوارد منها والردود»', await has(page, 'بطاقة الجهة.pdf') && await has(page, 'الصادر إليها') && await has(page, 'الوارد منها والردود'), await items(page));
  await into(page, 'الوارد منها والردود'); check('the incoming request is shown in the ministry «الوارد منها والردود» (by link)', await has(page, `${c.request_number}.pdf`), await items(page)); await shot(page, 'as-ministry-in.png');
  await openArchive(page); await into(page, 'الوارد'); check('«الوارد» shows the same request PDF', await has(page, `${c.request_number}.pdf`), (await items(page)).slice(0, 5));
  await openArchive(page); await into(page, 'الصادر'); check('«الصادر» has a folder per ministry', await has(page, c.mname), (await items(page)).slice(0, 5));
  const R = (await sql(`SELECT to_char(now() AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD') d`))[0].d; const [Y, M] = R.split('-');
  await openArchive(page); await into(page, 'السجل الأمني'); await into(page, Y); await into(page, M);
  check('«السجل الأمني/السنة/الشهر» holds the daily document (the administrator is the system administrator)', await has(page, `${R}.pdf`), await items(page)); await shot(page, 'as-security.png');
  await openArchive(page); await into(page, 'الاستمارات الإلكترونية'); check('«الاستمارات الإلكترونية» shows the forms', (await items(page)).length >= 2, await items(page));
  const bodyText = await page.evaluate(() => document.body.innerText);
  // the interface switch «showLegacyUi» (ui-simplify) hides the classic archive tab by default; the data and the explorer folder «المستندات الآلية» stay, and the switch brings the tab back
  await openArchive(page);
  check('the existing «المستندات الآلية» folder stays in the explorer; the classic archive tab is hidden by default (legacy switch OFF) and comes back with the switch', (await items(page)).includes('المستندات الآلية') && (await page.getByRole('tab', { name: /الأرشيف التقليدي/ }).count()) === 0 && bodyText.length > 100);
  const onRes = await setLegacy(page, true);
  const flagOn = onRes[1];
  await openArchive(page); const tabs = await page.getByRole('tab').allInnerTexts();
  check('legacy switch ON: the classic archive tab is back next to the new structure', flagOn === true && tabs.some((t) => /الأرشيف التقليدي/.test(t)) && (await items(page)).includes('المواطنون'), { onRes, tabs });
  await setLegacy(page, false);
  // limited accounts
  for (const [label, cred, want, notWant] of [['an archive account without citizen / request permission', S.archonly, ['المستندات الآلية'].filter(() => false), ['المواطنون', 'الوارد', 'الصادر', 'السجل الأمني', 'حركة الموظفين']], ['an account that sees citizens but not requests', S.citonly, ['المواطنون'], ['الوارد', 'الصادر', 'السجل الأمني', 'حركة الموظفين']], ['the office owner', S.owner, ['السجل الأمني', 'حركة الموظفين'], []]]) {
    const { page: p2 } = await newContext(); await login(p2, cred[0], cred[1]); await openArchive(p2); const r = await items(p2);
    check(`${label}: the explorer shows exactly what the server allows`, want.every((n) => r.includes(n)) && notWant.every((n) => !r.includes(n)), r); await shot(p2, `as-${cred[0]}.png`);
  }
  {
    const { page: p3 } = await newContext(); await login(p3, S.citonly[0], S.citonly[1]); await openArchive(p3); await into(p3, 'المواطنون'); const ck = (await items(p3)).find((n) => n.includes(c.national_id));
    await into(p3, ck); await into(p3, 'الطلبات (وارد وصادر)'); const sub = await items(p3);
    check('the citizens-only account opens the citizen folder but its «الطلبات» folder shows no request file and no request PDF', sub.length === 0, sub);
  }
  check('no external network request was made', external.length === 0, external.slice(0, 3)); check('no uncaught page error', errors.length === 0, errors.slice(0, 3));
} finally { await browser.close(); await pg.end(); }
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`); process.exit(results.every(Boolean) ? 0 : 1);
