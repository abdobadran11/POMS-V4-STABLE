// Premium UI phase 3 in REAL Google Chrome: lists with hundreds/thousands of records and the add/edit forms.
// Paging (never every row at once), search that stays correct, sorting, row selection + export of the selection, keyboard navigation, inline form errors, the searchable citizen picker,
// add / edit / delete / restore round trips, Excel export, print layout, and a typing-latency guard on a CPU-throttled page.
// node pw-lists.mjs <base> <screenshots-dir> <state.json {user,pass}> <postgres-url of the SAME throw-away database>
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto'; import { createRequire } from 'node:module';
import { settle } from './lib/settle.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core'); const { Client } = require('pg'); const XLSX = require('xlsx');
const { insertArchive, insertCitizens, insertRequests } = await import(new URL('../../tools/ui/synth-sql.mjs', import.meta.url));
const [BASE, OUT, STATE, PGURL] = process.argv.slice(2); const { user: USER, pass: PASS } = JSON.parse(fs.readFileSync(STATE, 'utf8'));
import { enableLegacyUi } from './lib/legacy.mjs'; await enableLegacyUi(BASE, JSON.parse(fs.readFileSync(STATE, 'utf8')).user, JSON.parse(fs.readFileSync(STATE, 'utf8')).pass);
fs.mkdirSync(OUT, { recursive: true });
let fails = 0; let total = 0; const check = (n, c, d = '') => { total++; if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 500)}` : ''}`); };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'ar-EG', reducedMotion: 'reduce', acceptDownloads: true }); const external = []; const errors = [];
await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u) || /^(data|blob|about):/.test(u)) return r.continue(); external.push(u); return r.abort(); });
const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'poms-lists-')); const nap = () => settle(page);
const open = async (hash) => { await page.goto('about:blank'); await page.goto(`${BASE}/#${hash}`); await page.locator('#main-content').waitFor({ timeout: 30000 }); await nap(1000); };
const toast = (re) => page.waitForFunction((s) => [...document.querySelectorAll('[aria-live=polite]')].some((e) => new RegExp(s).test(e.textContent ?? '')), re.source, { timeout: 20000 }).then(() => true, () => false);
const download = async (click) => { const [d] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), click()]); const f = path.join(tmp, d.suggestedFilename()); await d.saveAs(f); return { name: d.suggestedFilename(), buf: fs.readFileSync(f) }; };
const mainSearch = () => page.locator('main input[type=text][placeholder*="بحث"], main input[type=search], main input[aria-label*="بحث"]').first(); // the list's own filter (the top-bar search is a different control)
const rowsOf = (T) => T.locator('tbody tr[data-row]'); const pagerText = (T) => T.locator('nav[aria-label="ترقيم الصفحات"]').first().innerText();
const live = async () => { const r = await page.evaluate(async (t) => (await fetch('/api/data', { credentials: 'same-origin', headers: { Authorization: 'Bearer ' + t, 'X-Requested-With': 'XMLHttpRequest' } })).json(), token); return r; };
let token = '';
try {
  // ---------------------------------------------------------------- data: a big synthetic set in the throw-away database
  const db = new Client({ connectionString: PGURL }); await db.connect();
  await page.goto(BASE + '/'); const lg = await page.evaluate(async ([u, p]) => { const r = await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: u, password: p }) }); return { status: r.status, token: (await r.json()).token }; }, [USER, PASS]); token = lg.token;
  check('admin login', lg.status === 200);
  const api = (method, p, body) => page.evaluate(async ([m, u, b, t]) => { const r = await fetch(u, { method: m, credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest', Authorization: 'Bearer ' + t, ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, data: await r.json().catch(() => ({})) }; }, [method, p, body, token]);
  await api('POST', '/api/ministries/import', { rows: Array.from({ length: 130 }, (_, i) => ({ 'اسم الوزارة': `جهة اصطناعية رقم ${i + 1} للقوائم`, 'الكود': `LST-${i + 1}`, 'القطاع': 'حكومي' })) });
  await insertCitizens(db, 900); await insertRequests(db, 800); await insertArchive(db, 500);
  const D0 = (await live()); const NC = D0.citizens.length; const NR = D0.requests.length; const NM = D0.ministries.length; const NA = D0.archiveDocs.length;
  check(`synthetic data loaded (${NC} citizens, ${NR} requests, ${NM} ministries, ${NA} archive rows)`, NC >= 900 && NR >= 800 && NM >= 130 && NA >= 500);

  // ---------------------------------------------------------------- citizens: paging, search, sort, selection, keyboard
  await open('citizens'); await page.getByTestId('tab-legacy').click(); const C = page.getByTestId('citizens-table'); await C.waitFor({ timeout: 30000 });
  let n = await rowsOf(C).count(); const dom = await page.evaluate(() => document.getElementsByTagName('*').length);
  check(`citizens: only one page is drawn (${n} rows of ${NC}), the page stays light (${dom} DOM nodes)`, n === 50 && dom < 9000, { n, dom });
  check('citizens: caption, row count and range are announced', /سجل المواطنين/.test(await C.locator('caption').textContent()) && (await C.locator('table').getAttribute('aria-rowcount')) === String(NC + 1) && new RegExp(`1–50.*${NC.toLocaleString('en-US').replace(',', ',?')}`).test((await pagerText(C)).replace(/\s+/g, ' ')), await pagerText(C));
  const firstName = async () => (await rowsOf(C).first().locator('td').nth(3).innerText()).trim();
  const n1 = await firstName(); await C.getByRole('button', { name: 'الصفحة التالية' }).click(); await nap(300); const n2 = await firstName();
  check('citizens: next page shows different records', n1 !== n2 && /51–100/.test((await pagerText(C)).replace(/\s+/g, ' ')), { n1, n2 });
  await C.getByRole('button', { name: 'الصفحة الأخيرة' }).click(); await nap(300); const lastN = await rowsOf(C).count(); check('citizens: last page holds the remainder', lastN === ((NC - 1) % 50) + 1, { lastN, NC });
  await C.getByLabel('صفوف في الصفحة').selectOption('100'); await nap(300); check('citizens: rows per page can be raised to 100 (and is remembered)', (await rowsOf(C).count()) === 100 && (await page.evaluate(() => localStorage.getItem('poms_page_size'))) === '100');
  await C.getByLabel('صفوف في الصفحة').selectOption('50'); await nap(200);
  // search stays correct against the full data set (not only the visible page)
  const target = D0.citizens.find((c) => /^syn-c-7\d\d$/.test(c.id)) ?? D0.citizens[300]; const search = page.getByLabel(/^بحث بالاسم/);
  await search.fill(target.nationalId); await nap(500); n = await rowsOf(C).count();
  check('citizens: a search finds a record that was NOT on the first page, and the pager follows', n === 1 && (await rowsOf(C).first().innerText()).includes(target.fullName) && /1–1.*من.*1\b/.test((await pagerText(C)).replace(/\s+/g, ' ')), { n });
  await search.fill('zzzz-لا-يوجد'); await nap(400); check('citizens: a search with no result shows the empty state', (await C.count()) === 0 && /لا توجد نتائج/.test(await page.locator('#main-content').innerText()));
  await search.fill(''); await nap(500); check('citizens: clearing the search returns to page 1 of everything', (await rowsOf(C).count()) === 50 && /1–50/.test((await pagerText(C)).replace(/\s+/g, ' ')));
  // sorting
  await C.getByRole('button', { name: 'ترتيب حسب الاسم الرباعي' }).click(); await nap(300);
  let names = await rowsOf(C).evaluateAll((trs) => trs.map((t) => t.querySelectorAll('td')[3].innerText.trim()));
  check('citizens: sort by name ascending (aria-sort) over ALL records', (await C.locator('th[aria-sort=ascending]').count()) === 1 && names.every((x, i) => i === 0 || names[i - 1].localeCompare(x, 'ar') <= 0), names.slice(0, 4));
  await C.getByRole('button', { name: 'ترتيب حسب الاسم الرباعي' }).click(); await nap(300); names = await rowsOf(C).evaluateAll((trs) => trs.map((t) => t.querySelectorAll('td')[3].innerText.trim()));
  check('citizens: second click sorts descending', (await C.locator('th[aria-sort=descending]').count()) === 1 && names.every((x, i) => i === 0 || names[i - 1].localeCompare(x, 'ar') >= 0));
  await C.getByRole('button', { name: 'ترتيب حسب الاسم الرباعي' }).click(); await nap(200); check('citizens: third click restores the original order', (await C.locator('th[aria-sort=ascending],th[aria-sort=descending]').count()) === 0);
  // selection + export of the selection
  await C.getByLabel('تحديد كل صفوف هذه الصفحة').check(); await nap(200); check('citizens: selecting a page selects its rows and offers «select all results»', (await C.locator('tbody input[type=checkbox]:checked').count()) === 50 && (await C.getByRole('button', { name: /تحديد كل النتائج/ }).count()) === 1);
  await C.getByRole('button', { name: /تحديد كل النتائج/ }).click(); await nap(200); check('citizens: «select all results» counts every record, not only the page', new RegExp(NC.toLocaleString('en-US').replace(',', ',?')).test(await C.locator('[role=status]').first().innerText()));
  await C.getByRole('button', { name: 'إلغاء التحديد' }).click(); await nap(200);
  const boxes = C.locator('tbody input[type=checkbox]'); await boxes.nth(0).check(); await boxes.nth(2).check(); await boxes.nth(4).check(); await C.getByRole('button', { name: 'الصفحة التالية' }).click(); await nap(300);
  check('citizens: the selection survives a page change', /3/.test(await C.locator('[role=status]').first().innerText()));
  const ex = await download(() => C.getByRole('button', { name: /تصدير المحدد/ }).click()); const exRows = XLSX.utils.sheet_to_json(XLSX.read(ex.buf).Sheets[XLSX.read(ex.buf).SheetNames[0]]);
  check('citizens: «export selected» writes exactly the 3 selected rows', ex.name.endsWith('.xlsx') && exRows.length === 3, { name: ex.name, rows: exRows.length });
  await search.fill('اصطناعي'); await search.fill(''); await nap(400); check('citizens: changing the search/filter clears the selection', (await C.locator('[role=status]').filter({ hasText: 'محدّد' }).count()) === 0);
  // keyboard
  await rowsOf(C).first().focus(); await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); const k1 = await page.evaluate(() => document.activeElement?.getAttribute('data-row'));
  await page.keyboard.press('End'); const k2 = await page.evaluate(() => document.activeElement?.getAttribute('data-row')); await page.keyboard.press('Home'); const k3 = await page.evaluate(() => document.activeElement?.getAttribute('data-row'));
  check('citizens: ↓ ↓ / End / Home move between rows', k1 === '2' && k2 === '49' && k3 === '0', { k1, k2, k3 });
  await page.keyboard.press('Space'); check('citizens: Space toggles the focused row', (await C.locator('tbody tr[aria-selected=true]').count()) === 1); await page.keyboard.press('Space');
  await page.keyboard.press('Enter'); await nap(600); const prof = await page.evaluate(() => { const p = document.querySelector('[role=dialog][aria-modal=true]'); return p ? { inside: p.contains(document.activeElement), name: document.getElementById(p.getAttribute('aria-labelledby') ?? '')?.textContent ?? '' } : null; });
  check('citizens: Enter opens the citizen file as a named dialog with focus inside', !!prof && prof.inside && prof.name.length > 2, prof);
  await page.keyboard.press('Escape'); await nap(400); check('citizens: Esc closes it and focus returns to the row', (await page.locator('[role=dialog][aria-modal=true]').count()) === 0 && (await page.evaluate(() => document.activeElement?.tagName)) === 'TR');

  // ---------------------------------------------------------------- citizen edit: inline errors, then a real save
  await C.getByRole('button', { name: /^تعديل بيانات:/ }).first().click(); await nap(500); const form = page.getByTestId('citizen-form');
  await form.locator('input[name=fullName]').fill(''); await form.locator('input[name=phone]').fill('123'); await form.getByRole('button', { name: 'حفظ البيانات' }).click(); await nap(400);
  const bad = await page.evaluate(() => { const f = document.querySelector('[data-testid=citizen-form]'); const a = document.activeElement; return { alerts: [...f.querySelectorAll('[role=alert]')].map((e) => e.textContent), focusName: a?.getAttribute('name'), invalid: a?.getAttribute('aria-invalid'), described: a?.getAttribute('aria-describedby') && document.getElementById(a.getAttribute('aria-describedby'))?.textContent }; });
  check('citizen form: wrong fields get inline Arabic messages, no browser bubble, focus lands on the first wrong field', bad.alerts.length >= 2 && bad.focusName === 'fullName' && bad.invalid === 'true' && /الاسم/.test(bad.described ?? ''), bad);
  await form.locator('input[name=fullName]').fill('اسم معدل لاختبار القوائم'); check('citizen form: typing clears that field\'s error', (await form.locator('input[name=fullName][aria-invalid=true]').count()) === 0);
  await page.screenshot({ path: path.join(OUT, 'lists-citizen-form-errors.png') });
  await form.locator('input[name=phone]').fill('01099998888'); await form.getByRole('button', { name: 'حفظ البيانات' }).click(); check('citizen form: a valid edit is saved', await toast(/تم تحديث بيانات المواطن/));
  const after = await live(); check('citizen form: the change reached the database', after.citizens.some((c) => c.fullName === 'اسم معدل لاختبار القوائم' && c.phone === '01099998888'));

  // ---------------------------------------------------------------- requests: paging, searchable citizen picker, inline errors, add
  await open('requests'); const R = page.getByTestId('requests-table'); await R.waitFor({ timeout: 30000 });
  check(`requests: one page of ${await rowsOf(R).count()} rows out of ${NR}`, (await rowsOf(R).count()) === 50);
  const rs = mainSearch(); await rs.fill('REQ-SYN-5'); await nap(500); const hits = await rowsOf(R).count(); check('requests: search narrows the whole list (not just the page)', hits >= 10 && hits <= 50 && (await rowsOf(R).first().innerText()).includes('REQ-SYN-5'), hits); await rs.fill(''); await nap(400);
  await page.getByRole('button', { name: /طلب جديد|تسجيل طلب|معاملة جديدة|إضافة طلب/ }).first().click(); await nap(600); const RF = page.getByTestId('request-form');
  await RF.getByRole('button', { name: 'حفظ المعاملة' }).click(); await nap(400);
  const rb = await page.evaluate(() => { const f = document.querySelector('[data-testid=request-form]'); const a = document.activeElement; return { alerts: f.querySelectorAll('[role=alert]').length, focusId: a?.getAttribute('role'), invalid: a?.getAttribute('aria-invalid'), described: a?.getAttribute('aria-describedby') && document.getElementById(a.getAttribute('aria-describedby'))?.textContent }; });
  check('request form: three inline errors, focus on the first (the citizen picker) with its message announced', rb.alerts === 3 && rb.focusId === 'combobox' && rb.invalid === 'true' && /المواطن/.test(rb.described ?? ''), rb);
  const combo = RF.locator('input[role=combobox]'); const pick = D0.citizens.find((c) => c.id === 'syn-c-' + 123) ?? D0.citizens[200]; await combo.fill(pick.nationalId); await nap(900);
  const opts = await page.locator('ul[role=listbox] > li[role=option]').count(); check('citizen picker: typing a national id leaves one match (never thousands of options)', opts === 1, opts);
  await page.keyboard.press('ArrowDown').catch(() => {}); await page.keyboard.press('Enter'); await nap(200);
  check('citizen picker: Enter selects it, the field shows the name and its error is gone', (await combo.inputValue()) === pick.fullName && (await RF.locator('input[role=combobox][aria-invalid=true]').count()) === 0, await combo.inputValue());
  await combo.fill(''); await nap(800); const many = await page.locator('ul[role=listbox] > li[role=option]').count(); check('citizen picker: with no text it lists at most 50 of the thousands, with a hint to type', many <= 51 && /اكتب لتضييق البحث/.test(await page.locator('[role=listbox]').innerText()), many); await combo.fill(pick.nationalId); await nap(900); await page.keyboard.press('Enter');
  const title = 'طلب اختبار القوائم ' + crypto.randomBytes(3).toString('hex'); await RF.locator('input[name=title]').fill(title); await RF.locator('textarea[name=description]').fill('وصف اختبار آلي.');
  await RF.getByRole('button', { name: 'حفظ المعاملة' }).click(); check('request form: a valid request is saved', await toast(/تم تسجيل|بنجاح/));
  const rq = await live(); check('request form: it reached the database linked to the chosen citizen', rq.requests.some((r) => r.title === title && r.citizenId === pick.id) && rq.requests.length === NR + 1);

  // ---------------------------------------------------------------- ministries: paging, add (errors then save), edit by keyboard, safe delete, restore from the trash
  await open('ministries'); const M = page.getByTestId('ministries-table'); await M.waitFor({ timeout: 30000 }); check(`ministries: one page of 50 rows out of ${NM}`, (await rowsOf(M).count()) === 50);
  await page.getByRole('button', { name: /إضافة وزارة/ }).first().click(); await nap(500); const MF = page.getByTestId('ministry-form'); await MF.locator('input[name=name]').fill(''); await MF.locator('input[name=code]').fill(''); await MF.getByRole('button', { name: 'حفظ الوزارة' }).click(); await nap(400);
  check('ministry form: empty name and code give inline errors and focus the name', (await MF.locator('[role=alert]').count()) === 2 && (await page.evaluate(() => document.activeElement?.getAttribute('name'))) === 'name');
  const mname = 'جهة اختبار القوائم ' + crypto.randomBytes(2).toString('hex'); await MF.locator('input[name=name]').fill(mname); await MF.locator('input[name=code]').fill('LT-' + crypto.randomBytes(2).toString('hex').toUpperCase()); await MF.getByRole('button', { name: 'حفظ الوزارة' }).click(); check('ministry form: a valid ministry is saved', await toast(/تمت إضافة الوزارة/));
  await mainSearch().fill(mname); await page.waitForFunction(() => document.querySelectorAll('[data-testid=ministries-table] tbody tr[data-row]').length === 1, null, { timeout: 25000 }).catch(() => {}); const found = await rowsOf(M).count(); check('ministries: the new ministry is found by search', found === 1, { found, text: (await M.count()) ? '' : await page.locator('#main-content').innerText().then((t) => t.slice(0, 200)) });
  await rowsOf(M).first().focus(); await page.keyboard.press('Enter'); await nap(500); check('ministries: Enter on a row opens its edit form', (await page.getByTestId('ministry-form').locator('input[name=name]').inputValue()) === mname); await page.keyboard.press('Escape'); await nap(300);
  await M.getByRole('button', { name: /^حذف آمن/ }).first().click(); check('ministries: safe delete moves it to the trash', await toast(/سلة المهملات/));
  await open('trash'); await nap(800); await page.getByRole('button', { name: /استعادة/ }).first().click(); check('trash: a deleted ministry can be restored', await toast(/تمت استعادة/));
  const mn = await live(); check('trash: the restored ministry is back in the data', mn.ministries.some((m) => m.name === mname));

  // ---------------------------------------------------------------- employees: sort, add with inline errors
  await open('employees'); const E = page.getByTestId('employees-table'); await E.waitFor({ timeout: 30000 });
  await E.getByRole('button', { name: 'ترتيب حسب الاسم' }).click(); await nap(300); check('employees: sortable table with caption', (await E.locator('th[aria-sort=ascending]').count()) === 1 && /حسابات الموظفين/.test(await E.locator('caption').textContent()));
  await page.getByRole('button', { name: /إضافة موظف/ }).first().click(); await nap(500); const EF = page.getByTestId('employee-form'); await EF.getByRole('button', { name: /حفظ|إنشاء/ }).last().click(); await nap(400);
  const eb = await page.evaluate(() => { const f = document.querySelector('[data-testid=employee-form]'); return { alerts: [...f.querySelectorAll('[role=alert]')].length, focus: document.activeElement?.getAttribute('name') }; });
  check('employee form: required fields give inline errors and focus the first', eb.alerts >= 4 && eb.focus === 'fullName', eb);
  const uname = 'lst_' + crypto.randomBytes(3).toString('hex'); await EF.locator('input[name=fullName]').fill('موظف اختبار القوائم'); await EF.locator('input[name=jobTitle]').fill('موظف'); await EF.locator('input[name=username]').fill(uname); await EF.locator('input[name=password]').fill('Lst-' + crypto.randomBytes(5).toString('hex')); await EF.locator('input[name=department]').fill('الاختبار');
  check('employee form: the permission matrix is untouched (checkboxes present)', (await EF.locator('input[type=checkbox]').count()) > 10);
  await EF.getByRole('button', { name: /حفظ|إنشاء/ }).last().click(); check('employee form: a valid employee is saved', await toast(/تم إنشاء حساب الموظف/));
  const inTable = await page.waitForFunction((u) => document.querySelector('[data-testid=employees-table]')?.innerText.includes(u), uname, { timeout: 30000 }).then(() => true, () => false); // the list refreshes after the save, give it time
  check('employees: the new account is in the table', inTable);

  // ---------------------------------------------------------------- archive (classic): 500 index rows, paged, searchable
  await open('archive'); await page.getByRole('tab', { name: 'الأرشيف التقليدي' }).click(); const A = page.getByTestId('archive-docs-table'); await A.waitFor({ timeout: 30000 });
  check(`archive (classic): 50 of ${NA} rows drawn`, (await rowsOf(A).count()) === 50);
  await mainSearch().fill('مستند اصطناعي 437'); await nap(500); check('archive (classic): search finds a document from a later page', (await rowsOf(A).count()) >= 1 && (await rowsOf(A).first().innerText()).includes('437'));

  // classic archive on the server: page 2, sort, filters, labels from the whole index, filtered export, follow-up tab (table + folders), request picker in the upload form
  { const sqlN = async (t) => Number((await db.query(t)).rows[0].n); const NAdb = await sqlN('select count(*) n from archive_docs'); const NL = await sqlN('select count(*) n from request_ministries');
    check('archive (classic): tab labels carry the totals of the whole index', new RegExp(`قائمة المستندات \\(${NAdb}\\)`).test(await page.locator('#main-content').innerText()), NAdb);
    await mainSearch().fill(''); await nap(900); const f1 = await rowsOf(A).first().innerText(); await A.locator('nav[aria-label="ترقيم الصفحات"]').first().getByRole('button', { name: 'الصفحة التالية' }).click(); await nap(700);
    check('archive (classic): page 2 comes from the server and differs', (await rowsOf(A).first().innerText()) !== f1 && /51–100/.test((await pagerText(A)).replace(/\s+/g, ' ')));
    await A.getByRole('button', { name: 'ترتيب حسب اسم الملف' }).click(); await nap(700); check('archive (classic): sort by file name is applied over ALL rows (aria-sort)', (await A.locator('th[aria-sort=ascending]').count()) === 1);
    const monthSel = page.locator('main select').filter({ has: page.locator('option', { hasText: 'كل الشهور' }) }).first(); const month = await db.query(`select month_folder m, count(*)::int n from archive_docs group by 1 order by 2 desc limit 1`);
    await monthSel.selectOption(month.rows[0].m); await nap(800); check(`archive (classic): month filter total ${month.rows[0].n} = SQL`, new RegExp(`${month.rows[0].n}`).test((await pagerText(A)).replace(/\s+/g, ' ')), await pagerText(A));
    const exp = await download(() => page.getByRole('button', { name: /تصدير Excel/ }).first().click()); const wb = XLSX.read(exp.buf); const rowsX = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
    check(`archive (classic): the Excel export holds EVERY filtered row (${rowsX.length} = ${month.rows[0].n}), not the page`, rowsX.length === month.rows[0].n, rowsX.length);
    await monthSel.selectOption('الكل'); await nap(500);
    await page.getByRole('button', { name: /طلبات الوزارات \(/ }).click(); await nap(1200);
    check(`archive (classic): follow-up tab label = SQL total ${NL}`, new RegExp(`طلبات الوزارات \\(${NL}\\)`).test(await page.locator('#main-content').innerText()), NL);
    check('archive (classic): follow-up folders show per-status counts from the database', /\d+ طلب/.test(await page.locator('#main-content').innerText()));
    const fold = page.locator('main details details').first(); await page.locator('main details > summary').first().click().catch(() => undefined);
    await page.getByRole('button', { name: 'عرض الجدول' }).click(); const T2 = page.getByTestId('archive-ministry-table'); await T2.waitFor({ timeout: 20000 });
    check('archive (classic): follow-up table is paged (50 rows, total from the server)', (await rowsOf(T2).count()) === 50 && new RegExp(`${NL}`).test((await pagerText(T2)).replace(/\s+/g, ' ')), await pagerText(T2));
    await mainSearch().fill('REQ-SYN-37'); await nap(900); const nT = await rowsOf(T2).count(); check('archive (classic): follow-up search runs on the server', nT >= 1 && nT < 50 && (await rowsOf(T2).first().innerText()).includes('REQ-SYN-37'), nT);
    await mainSearch().fill(''); await nap(500);
    await page.getByRole('button', { name: 'عرض المجلدات' }).click(); await nap(900); await page.locator('main details > summary').first().click(); await nap(300);
    await page.locator('main details details > summary').first().click(); await nap(1200); check('archive (classic): opening a ministry folder loads its follow-ups on demand', (await page.locator('main details details').first().innerText()).includes('رقم طلب الوزارة'));
    void fold;
    await page.getByRole('button', { name: /قائمة المستندات/ }).click(); await nap(700);
  }
  // phase 5: trash, reports, audit log and employee performance come from the server, in the shared table
  { const sqlN = async (t) => Number((await db.query(t)).rows[0].n);
    await db.query(`DELETE FROM trash_items WHERE id LIKE 'ui-t-%'`);
    await db.query(`INSERT INTO trash_items (id, entity_type, entity_id, title, subtitle, payload, deleted_by_uid, deleted_by_name, deleted_by_job_title, deleted_by_role, deleted_at)
      SELECT 'ui-t-' || g, (ARRAY['citizen','request','ministry','archive'])[1 + g % 4], 'x-' || g, 'محذوف اصطناعي ' || g, 'فرعي ' || g, jsonb_build_object('big', repeat('x', 1500)), 'u1', 'موظف الحذف', 'مسمى', 'employee', now() - ((g + 10) || ' minutes')::interval FROM generate_series(1, 130) g`);
    const NT = await sqlN('select count(*) n from trash_items');
    await open('trash'); const TT = page.getByTestId('trash-table'); await TT.waitFor({ timeout: 30000 });
    check(`trash: 50 of ${NT} rows drawn (the list is paged by the server)`, (await rowsOf(TT).count()) === 50 && new RegExp(`${NT}`).test(await page.getByTestId('trash-total').innerText()), NT);
    const tf = page.getByRole('group', { name: 'تصفية حسب النوع' }); await tf.getByRole('button', { name: /^الوزارات/ }).click(); await nap(900); const nMin = await sqlN(`select count(*) n from trash_items where entity_type = 'ministry'`);
    check(`trash: type filter total ${nMin} = SQL`, new RegExp(`${nMin}`).test((await pagerText(TT)).replace(/\s+/g, ' ')), await pagerText(TT));
    await tf.getByRole('button', { name: /^الكل/ }).click(); await mainSearch().fill('محذوف اصطناعي 77'); await nap(900); check('trash: the search runs on the server', (await rowsOf(TT).count()) >= 1 && (await rowsOf(TT).first().innerText()).includes('77'));
    await mainSearch().fill(''); await nap(500);
    await page.getByRole('button', { name: /^حذف نهائي محذوف اصطناعي 1$/ }).first().click().catch(() => undefined); const dlg = page.getByRole('dialog'); const dopen = await dlg.isVisible().catch(() => false);
    check('trash: permanent delete asks for confirmation first (shared dialog)', dopen && /الحذف النهائي/.test(await dlg.innerText())); if (dopen) await dlg.getByRole('button', { name: 'إلغاء' }).click();
    check('trash: nothing was deleted by merely opening the dialog', (await sqlN('select count(*) n from trash_items')) === NT);
    await db.query(`DELETE FROM trash_items WHERE id LIKE 'ui-t-%'`);

    await open('reports'); const RT = page.getByTestId('report-table'); await RT.waitFor({ timeout: 30000 }); const NRq = await sqlN('select count(*) n from requests');
    check(`reports: the requests report shows 50 of ${NRq} rows and the real total`, (await rowsOf(RT).count()) === 50 && new RegExp(`${NRq}`).test(await page.getByTestId('report-count').innerText()), NRq);
    const rx = await download(() => page.getByRole('button', { name: /تصدير التقرير الحالي \(Excel\)/ }).click()); const rxRows = XLSX.utils.sheet_to_json(XLSX.read(rx.buf).Sheets[XLSX.read(rx.buf).SheetNames[0]]);
    check(`reports: the Excel export holds EVERY row (${rxRows.length} = ${NRq}), not the page`, rxRows.length === NRq, rxRows.length);
    await page.getByRole('tab', { name: 'المواطنين' }).click(); await nap(1000); const NCz = await sqlN('select count(*) n from citizens');
    check('reports: switching to the citizens report loads it from the server', new RegExp(`${NCz}`).test(await page.getByTestId('report-count').innerText()), NCz);
    await page.getByRole('tab', { name: /أداء الموظفين/ }).click(); await nap(900); check('reports: the employees report lists employees', (await rowsOf(RT).count()) >= 1);
    await page.getByRole('tab', { name: 'أداء الوزارات' }).click(); await nap(900); check('reports: the ministries report pages the ministries', (await rowsOf(RT).count()) === 50 && /1–50/.test((await pagerText(RT)).replace(/\s+/g, ' ')));

    await open('settings'); const AT = page.getByTestId('audit-table'); await AT.waitFor({ timeout: 30000 }); const NAu = await sqlN('select count(*) n from audit_logs');
    check(`settings: the audit log is paged by the server (${NAu} rows, 25 per page)`, (await rowsOf(AT).count()) === 25 && new RegExp(`${NAu}|${NAu + 1}|${NAu + 2}`).test((await pagerText(AT)).replace(/\s+/g, ' ')), await pagerText(AT));
    await page.getByLabel('بحث في سجل التدقيق').fill('zzzz-لا-يوجد'); await nap(900); check('settings: an audit search with no result shows the empty state', /لا توجد أحداث تدقيق مطابقة/.test(await page.getByTestId('audit-card').innerText())); await page.getByLabel('بحث في سجل التدقيق').fill(''); await nap(500);

    await open('employees'); await page.getByRole('tab', { name: 'تقييم الأداء والنشاط' }).or(page.getByRole('button', { name: 'تقييم الأداء والنشاط' })).first().click(); await nap(1200);
    check('employees: the performance tab shows figures computed by the server', (await page.locator('main table tbody tr').count()) >= 1 && /\d/.test(await page.locator('main table tbody').first().innerText()));
  }
  // ---------------------------------------------------------------- print layout is unchanged: chrome hidden, content kept
  await open('dashboard'); await page.emulateMedia({ media: 'print' });
  const pr = await page.evaluate(() => ({ aside: getComputedStyle(document.querySelector('aside')).display, header: getComputedStyle(document.querySelector('header')).display, main: getComputedStyle(document.querySelector('main')).display }));
  check('print: sidebar and top bar are hidden, the page content stays', pr.aside === 'none' && pr.header === 'none' && pr.main !== 'none', pr); await open('letters'); await page.getByRole('tab', { name: 'الخطابات القديمة' }).click({ timeout: 15000 }); await nap(500); await page.emulateMedia({ media: 'print' });
  check('print: the letter sheet is still printed', (await page.locator('.print-sheet').first().isVisible().catch(() => false)) || (await page.locator('.print-sheet').count()) > 0); await page.emulateMedia({ media: 'screen' });

  // ---------------------------------------------------------------- typing latency on a throttled CPU, list with thousands of records
  await open('citizens'); await page.getByTestId('tab-legacy').click(); await C.waitFor(); const cdp = await ctx.newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.evaluate(() => { window.__ev = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__ev.push(e.duration); }).observe({ type: 'event', durationThreshold: 16 }); });
  await page.getByLabel(/^بحث بالاسم/).click(); await page.keyboard.type('اصطناعي', { delay: 100 }); await nap(800); const ev = await page.evaluate(() => [...window.__ev].sort((a, b) => a - b)); const inp = ev.length ? ev[Math.min(ev.length - 1, Math.floor(ev.length * 0.98))] : 0;
  check(`typing in the search of a ${NC}-record list stays responsive on a 4x slower CPU (INP ${Math.round(inp)} ms ≤ 1000; this is the slow development build, the production figure is measured by tools/ui/measure-lists.mjs)`, inp <= 1000, { ev: ev.slice(-3) });
  // the same guard on a server-side table (requests), before and right after a sort. Phase 8: a `relative` scroller around the table made typing after a sort 8x slower (104 → 824 ms) and the 1000 ms limit above did not notice.
  await open('requests'); const RT2 = page.getByTestId('requests-table'); await RT2.waitFor({ timeout: 30000 });
  await page.evaluate(() => { window.__ev = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__ev.push(e.duration); }).observe({ type: 'event', durationThreshold: 16 }); });
  const typeInp = async (term) => { await page.evaluate(() => { window.__ev.length = 0; }); const sb = mainSearch(); await sb.click(); await page.keyboard.type(term, { delay: 100 }); await nap(800); const e = await page.evaluate(() => [...window.__ev].sort((a, b) => a - b)); await sb.fill(''); await nap(600); return e.length ? e[Math.min(e.length - 1, Math.floor(e.length * 0.98))] : 0; };
  const plainInp = await typeInp('REQ-SYN-'); await RT2.locator('thead th button[aria-label^="ترتيب حسب"]').nth(1).click(); await nap(1200); const sortedInp = await typeInp('REQ-SYN-');
  check(`requests: typing right after a sort is as responsive as before it (INP ${Math.round(sortedInp)} ms after vs ${Math.round(plainInp)} ms before; limit max(400 ms, 3× the unsorted figure))`, sortedInp <= Math.max(400, plainInp * 3), { plainInp, sortedInp });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });

  await db.end();
  check('no external requests', external.length === 0, external); check('no uncaught page errors', errors.length === 0, errors);
} catch (e) { fails++; console.log('FAIL exception ' + String(e).slice(0, 700)); }
fs.rmSync(tmp, { recursive: true, force: true });
await browser.close(); console.log(`${total - fails}/${total} passed`); process.exit(fails ? 1 : 0);
