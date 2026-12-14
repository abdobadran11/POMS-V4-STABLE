// Interface simplification (V4.3) in REAL Google Chrome: «ملف وارد جديد» / «ملف صادر جديد» from the new buttons (number, archive PDF, tab entry, no double save, Arabic errors, server-side permissions),
// the quick buttons on the home screen, the retired «الخدمات الصحية» link, the technical-words scan of every main screen (administrator), (ⓘ) notices, digits and dates, touch targets and table layout. Synthetic data only.
// node pw-simplify.mjs <base> <screenshots-dir> <state.json {user,pass}>
import crypto from 'node:crypto'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
import { settle } from './lib/settle.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core'); const { PDFDocument } = require('pdf-lib');
const [BASE, OUT, STATE] = process.argv.slice(2); const { user: USER, pass: PASS } = JSON.parse(fs.readFileSync(STATE, 'utf8')); fs.mkdirSync(OUT, { recursive: true });
let fails = 0; let total = 0; const check = (n, c, d = '') => { total++; if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 500)}` : ''}`); };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] }); const external = []; const errors = [];
const mkCtx = async (w = 1366, h = 900) => { const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale: 'ar-EG', reducedMotion: 'reduce' });
  await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u) || /^(data|blob|about|chrome|chrome-extension):/.test(u)) return r.continue(); external.push(u); return r.abort(); });
  ctx.setDefaultNavigationTimeout(120000); ctx.setDefaultTimeout(30000); const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); return { ctx, page }; };
let TOKEN = '';
const api = (page, method, p, body, token = TOKEN) => page.evaluate(async ([m, u, b, t]) => { const r = await fetch(u, { method: m, credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest', ...(b ? { 'Content-Type': 'application/json' } : {}), ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, data: await r.json().catch(() => ({})) }; }, [method, p, body, token]);
const login = async (page, u, p) => { await page.goto(BASE + '/'); const r = await api(page, 'POST', '/api/auth/login', { username: u, password: p }, ''); return r; };
const open = async (page, hash) => { await page.goto('about:blank'); await page.goto(`${BASE}/#${hash}`); await page.locator('#main-content').waitFor({ timeout: 25000 }); await settle(page); };
const pick = async (page, name, text) => { const c = page.getByRole('combobox', { name }); await c.click(); await c.fill(text); await page.locator('[role=option]:not([aria-disabled=true])').first().waitFor({ timeout: 8000 }); await page.locator('[role=option]:not([aria-disabled=true])').first().click(); };
const stamp = crypto.randomBytes(2).toString('hex');
const pdfBytes = async () => { const d = await PDFDocument.create(); d.addPage([300, 300]).drawText('POMS test', { x: 20, y: 150 }); return Buffer.from(await d.save()); };

try {
  const A = await mkCtx(); const page = A.page;
  const lg = await login(page, USER, PASS); check('admin login', lg.status === 200); TOKEN = lg.data?.token ?? '';
  const nid = `29601011${String(Math.floor(10000 + Math.random() * 89999))}`.slice(0, 14).padEnd(14, '3');
  const cz = (await api(page, 'POST', '/api/citizens', { fullName: `مواطن تبسيط ${stamp}`, nationalId: nid, phone: '01012345678', governorate: 'الجيزة', center: 'الحوامدية', village: 'ق', detailedAddress: 'ع', age: 33, reviewStatus: 'معتمد' })).data.citizen;
  check('synthetic citizen created', !!cz?.id);
  const ministries = (await api(page, 'GET', '/api/data')).data?.ministries ?? []; const org = ministries.find((m) => m.isActive); check('a ministry exists for the picker', !!org);
  const findRequests = async (title) => ((await api(page, 'GET', `/api/requests?search=${encodeURIComponent(title)}&limit=50`)).data?.items ?? []).filter((r) => r.title === title);

  // ---------------------------------------------------------------- the retired «الخدمات الصحية» link
  await open(page, 'health'); await page.waitForFunction(() => location.hash !== '#health', null, { timeout: 8000 }).catch(() => undefined);
  check('the old #health link lands on the institutions directory (nothing breaks)', (await page.evaluate(() => location.hash)) === '#directory' && (await page.getByRole('heading', { name: /دليل المؤسسات/ }).count()) >= 1, await page.evaluate(() => location.hash));

  // ---------------------------------------------------------------- INCOMING: from the button, validation, double click, number + PDF + tab
  await open(page, 'incoming');
  const bIn = page.getByTestId('new-file-button'); check('«ملف وارد جديد» is the one primary button of the incoming page', (await bIn.innerText()).includes('ملف وارد جديد'));
  check('the incoming page shows only incoming statistics (no outgoing / general tiles)', await page.getByTestId('corr-stats').evaluate((e) => !/صادر|أرشيف عام/.test(e.innerText) && /وارد/.test(e.innerText)));
  const bh = await bIn.boundingBox(); check('the primary button is at least 44px tall', bh.height >= 44, bh);
  await bIn.click(); const dlg = page.getByTestId('new-file-dialog'); await dlg.waitFor({ timeout: 8000 });
  const fieldLabels = await dlg.locator('label').allInnerTexts(); check('the dialog shows the four fields (الجهة / المواطن / الموضوع / نص الملف) and the attachments, extras folded', ['الجهة', 'المواطن', 'الموضوع', 'نص الملف'].every((l) => fieldLabels.some((t) => t.startsWith(l))) && (await page.getByTestId('new-file-more').evaluate((d) => !d.open)), fieldLabels);
  await dlg.getByTestId('new-file-save').click(); await settle(page);
  const alerts = await dlg.getByRole('alert').allInnerTexts(); check('saving an empty form shows clear Arabic messages and saves nothing', alerts.length >= 2 && alerts.some((t) => /المواطن/.test(t)) && alerts.some((t) => /موضوع/.test(t)), alerts);
  const title1 = `ملف وارد ${stamp}`;
  await pick(page, 'الجهة', org.name.slice(0, 6)); await pick(page, 'المواطن', cz.fullName);
  await dlg.getByLabel('الموضوع').fill(title1); await dlg.getByLabel('نص الملف').fill('نص تجريبي للملف الوارد');
  await page.screenshot({ path: path.join(OUT, 'simplify-new-incoming.png') });
  const save = dlg.getByTestId('new-file-save'); const sb = await save.boundingBox(); check('the save button is at least 44px tall', sb.height >= 44, sb);
  await save.dblclick(); await dlg.getByTestId('new-file-done').waitFor({ timeout: 20000 });
  const num1 = (await dlg.getByTestId('new-file-number').innerText()).trim(); check('the confirmation shows the file number (REQ-…)', /^REQ-\d{4}-\d{5}$/.test(num1), num1);
  const rows1 = await findRequests(title1); check('a double click on save created exactly ONE request, direction وارد', rows1.length === 1 && rows1[0].direction === 'وارد' && rows1[0].requestNumber === num1, rows1.map((r) => r.requestNumber));
  await page.screenshot({ path: path.join(OUT, 'simplify-saved-incoming.png') });
  check('an incoming file has no «تجهيز الخطاب» button', (await dlg.getByTestId('new-file-letter').count()) === 0 && (await dlg.getByTestId('new-file-open').count()) === 1);
  await dlg.getByTestId('new-file-open').click(); await settle(page);
  check('«فتح الملف» opens the request details (number and subject)', await page.getByText(title1).first().isVisible() && (await page.evaluate(() => document.body.innerText)).includes(num1));
  await page.keyboard.press('Escape').catch(() => undefined);
  await open(page, 'incoming'); const table = page.getByTestId('corr-table'); await table.waitFor({ timeout: 20000 });
  const row = table.locator('[data-testid=corr-request-row]', { hasText: num1 }); await row.first().waitFor({ timeout: 15000 });
  const rowText = await row.first().innerText();
  check('the file appears in the incoming tab right away, marked «طلب وارد», its number shown once (no repeated number in the subject)', /طلب وارد/.test(rowText) && rowText.split(num1).length === 2 && rowText.includes(title1), rowText);
  const corr = (await api(page, 'GET', `/api/corr/list?direction=incoming&q=${encodeURIComponent(num1)}`)).data?.items ?? [];
  check('the archive holds the PDF of that file (kind request, pdf)', corr.length === 1 && corr[0].ext === 'pdf' && corr[0].kind === 'request' && corr[0].request_ref === rows1[0].id, corr.map((c) => [c.ext, c.kind]));
  const heads = await table.locator('thead th').allInnerTexts(); check('the table has six short columns', JSON.stringify(heads) === JSON.stringify(['الرقم', 'الموضوع', 'الجهة', 'المواطن', 'الحالة', 'التاريخ']), heads);
  await page.setViewportSize({ width: 1024, height: 800 }); await settle(page);
  const thH = await table.locator('thead th').evaluateAll((els) => Math.max(...els.map((e) => e.getBoundingClientRect().height))); check('at 1024px no column title wraps letter by letter', thH < 60, thH);
  await page.setViewportSize({ width: 1366, height: 900 });

  // ---------------------------------------------------------------- OUTGOING with a PDF attachment, then «تجهيز الخطاب»
  await open(page, 'outgoing'); const bOut = page.getByTestId('new-file-button'); check('«ملف صادر جديد» is the one primary button of the outgoing page', (await bOut.innerText()).includes('ملف صادر جديد'));
  await bOut.click(); await dlg.waitFor({ timeout: 8000 });
  const title2 = `ملف صادر ${stamp}`; await dlg.getByLabel('الموضوع').fill(title2); await pick(page, 'المواطن', cz.fullName);
  await dlg.getByTestId('new-file-save').click(); await settle(page);
  check('an outgoing file needs its organisation (clear message, nothing saved)', (await dlg.getByRole('alert').allInnerTexts()).some((t) => /الجهة/.test(t)) && (await findRequests(title2)).length === 0);
  await pick(page, 'الجهة', org.name.slice(0, 6));
  await dlg.getByTestId('new-file-save').click(); await settle(page);
  check('text or an attachment is required (clear message)', (await dlg.getByRole('alert').allInnerTexts()).some((t) => /النص|أرفق/.test(t)) && (await findRequests(title2)).length === 0);
  const pdfPath = path.join(OUT, `simplify-${stamp}.pdf`); fs.writeFileSync(pdfPath, await pdfBytes());
  await dlg.locator('input[type=file]').first().setInputFiles(pdfPath); await settle(page, { timeout: 9000 });
  await dlg.getByTestId('new-file-more').locator('summary').click(); await dlg.getByLabel('الأولوية').selectOption('عاجل');
  await dlg.getByTestId('new-file-save').dblclick(); await dlg.getByTestId('new-file-done').waitFor({ timeout: 25000 });
  const num2 = (await dlg.getByTestId('new-file-number').innerText()).trim(); const rows2 = await findRequests(title2);
  check('outgoing file saved once (direction صادر, priority عاجل, one attached PDF)', rows2.length === 1 && rows2[0].direction === 'صادر' && rows2[0].priority === 'عاجل' && (rows2[0].handwrittenAttachments?.length ?? 0) === 1, rows2.map((r) => [r.direction, r.priority, r.handwrittenAttachments?.length]));
  check('an outgoing file offers «تجهيز الخطاب»', (await dlg.getByTestId('new-file-letter').count()) === 1);
  await page.screenshot({ path: path.join(OUT, 'simplify-saved-outgoing.png') });
  await dlg.getByTestId('new-file-letter').click(); await settle(page, { timeout: 9000 });
  await page.waitForFunction((id) => document.querySelector('#lb-request')?.value === id, rows2[0].id, { timeout: 15000 }).catch(() => undefined);
  check('«تجهيز الخطاب» opens the print screen already linked to that request («ربط بطلب حالي»)', (await page.evaluate(() => location.hash)) === '#letters' && (await page.locator('#lb-request').inputValue()) === rows2[0].id, await page.locator('#lb-request').inputValue().catch(() => ''));
  await open(page, 'outgoing'); await page.getByTestId('corr-table').waitFor({ timeout: 20000 });
  const row2 = page.getByTestId('corr-table').locator('[data-testid=corr-request-row]', { hasText: num2 }); await row2.first().waitFor({ timeout: 15000 });
  check('the outgoing file is in the outgoing tab marked «طلب صادر» and not in the incoming tab', /طلب صادر/.test(await row2.first().innerText()) && ((await api(page, 'GET', `/api/corr/list?direction=incoming&q=${encodeURIComponent(num2)}`)).data?.items ?? []).length === 0);
  await page.getByTestId('corr-stats').evaluate((e) => e.innerText).then((t) => check('the outgoing page shows only outgoing statistics', /صادر/.test(t) && !/أرشيف عام/.test(t), t));

  // ---------------------------------------------------------------- home screen quick buttons; request-log form is short
  await open(page, 'dashboard'); check('home: «ملف وارد جديد» and «ملف صادر جديد» shortcut buttons', (await page.getByTestId('dash-new-incoming').count()) === 1 && (await page.getByTestId('dash-new-outgoing').count()) === 1);
  await page.getByTestId('dash-new-outgoing').click(); await dlg.waitFor({ timeout: 8000 }); check('the home shortcut opens the outgoing dialog', /ملف صادر جديد/.test(await dlg.locator('h2').first().innerText())); await page.keyboard.press('Escape'); await settle(page);
  await open(page, 'requests'); await page.getByRole('button', { name: /تسجيل طلب \/ شكوى جديدة/ }).first().click(); const form = page.getByTestId('request-form'); await form.waitFor({ timeout: 10000 });
  check('request log form: short (direction, citizen, ministry, subject, details) with «خيارات إضافية» folded (type, priority, deadline, assignee, handwritten image)', (await page.getByTestId('request-more').evaluate((d) => !d.open && /نوع الطلب/.test(d.textContent) && /الأولوية/.test(d.textContent) && /الموعد/.test(d.textContent) && /الموظف المسؤول/.test(d.textContent) && /صورة الطلب اليدوي/.test(d.textContent))));
  await page.keyboard.press('Escape'); await page.goto(BASE + '/');

  // ---------------------------------------------------------------- limited accounts: no button, server refuses
  const lp = 'Lim-' + crypto.randomBytes(8).toString('base64url'); const lname = 'simp_lim_' + crypto.randomBytes(3).toString('hex');
  const created = await api(page, 'POST', '/api/employees', { username: lname, password: lp, fullName: 'موظف محدود (تبسيط)', jobTitle: 'موظف', role: 'employee', permissions: ['archive.view', 'requests.view'] }); check('limited account (archive + requests view, no create) created', created.status < 300, created);
  const L = await mkCtx(); const lr = await login(L.page, lname, lp); check('limited login', lr.status === 200);
  await open(L.page, 'incoming'); await L.page.getByTestId('corr-table').waitFor({ timeout: 20000 });
  check('limited account: the incoming tab opens but has NO «ملف وارد جديد» button', (await L.page.getByTestId('new-file-button').count()) === 0);
  await open(L.page, 'dashboard'); check('limited account: no shortcut buttons on the home screen', (await L.page.getByTestId('dash-new-incoming').count()) === 0);
  const refused = await api(L.page, 'POST', '/api/requests', { direction: 'وارد', title: 'x'.repeat(5), description: 'x', citizenId: cz.id, requestType: 'طلب' }, lr.data?.token); check('limited account: the server refuses to save a file (403)', refused.status === 403, refused.status);
  await L.ctx.close();

  // ---------------------------------------------------------------- the technical-words scan of every main screen (administrator)
  const BANNED = /RBAC|PWA|Tailscale|HTTPS|xlsx|DOCX|Citizen 360|\/register|rc\.\d|\bv\d+\.\d+\.\d+|\/home\/|\/tmp\/|[+-]0[23]:00|mm\/dd\/yyyy|الخدمات الصحية/i;
  const GONE = ['إدارة الموظفين والصلاحيات والأمانات', 'منظومة الخطابات الرسمية', 'التقارير الإحصائية وملفات', 'ابحث برقم الطلب أو اسم المواطن أو الرقم القومي، وأرسل', 'قاعدة بيانات الوزارات والجهات الحكومية', 'مجموعات الوزارات والجهات وقوالب الرسائل', 'مراجعة إدارية لمراسلات العمل داخل', 'الدردشة الداخلية مخصصة للعمل فقط'];
  const screens = ['dashboard', 'more', 'citizens360', 'requests', 'presence', 'activityReport', 'missions', 'outgoing', 'incoming', 'directory', 'ministries', 'eforms', 'archive', 'letters', 'messenger', 'whatsapp', 'chat_review', 'employees', 'monitor', 'reports', 'trash'];
  const bad = []; const hasGone = [];
  for (const s of screens) { await open(page, s); await page.waitForTimeout(500);
    const text = await page.evaluate(() => document.querySelector('#main-content').innerText + '\n' + document.querySelector('aside[aria-label="القائمة الجانبية"]').innerText);
    const m = text.match(BANNED); if (m) bad.push(`${s}: ${m[0]}`); for (const g of GONE) if (text.includes(g)) hasGone.push(`${s}: ${g}`);
    const vis = await page.evaluate(() => [...document.querySelectorAll('input[type=date], input[type=datetime-local]')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 4 && r.height > 4 && getComputedStyle(e).visibility !== 'hidden'; }).length);
    if (vis && s !== 'missions') bad.push(`${s}: ${vis} native date box(es) (mm/dd/yyyy)`); }
  check('no technical word (RBAC, PWA, Tailscale, HTTPS, xlsx, DOCX, Citizen 360, /register, version, file paths, +02:00, mm/dd/yyyy, «الخدمات الصحية») on any main screen or in the menu', bad.length === 0, bad);
  check('the explanatory lines under the screen titles are gone', hasGone.length === 0, hasGone);
  await open(page, 'system'); check('technical details stay available in «مركز النظام» (version shown there)', /v?\d+\.\d+\.\d+/.test(await page.locator('#main-content').innerText()));

  // ---------------------------------------------------------------- (ⓘ) notices
  await open(page, 'presence'); check('presence: the legal reminder is not under the title any more', !(await page.locator('#main-content').innerText()).includes('ليس سجل حضور رسميًا'));
  await page.getByTestId('info-hint').first().click(); const hint = page.getByTestId('info-hint-dialog'); await hint.waitFor({ timeout: 5000 });
  check('presence: the (ⓘ) dialog carries it («ليس سجل حضور رسميًا»)', /ليس سجل حضور رسميًا/.test(await hint.innerText())); await page.keyboard.press('Escape'); await settle(page);
  await open(page, 'activityReport'); const rep = page.getByTestId('report-footer'); await page.getByRole('button', { name: 'عرض' }).click(); await settle(page);
  check('reports: the legal footer stays in the document for print / PDF (hidden on screen, shown by print styles)', (await page.getByTestId('report-footer').count()) === 1 && /ليست سجل حضور رسميًا/.test(await page.getByTestId('report-footer').textContent()) && !(await page.getByTestId('report-footer').isVisible()));
  await page.emulateMedia({ media: 'print' }); check('reports: …and it is visible in print', await page.getByTestId('report-footer').isVisible()); await page.emulateMedia({ media: 'screen' });
  await open(page, 'messenger'); await page.getByTestId('info-hint').first().click(); await page.waitForFunction(() => /للمراجعة الإدارية/.test(document.querySelector('dialog[open][data-testid=info-hint-dialog]')?.textContent ?? ''), null, { timeout: 10000 }).catch(() => undefined); check('chat: the review notice sits behind (ⓘ)', /للمراجعة الإدارية/.test(await page.locator('dialog[open][data-testid=info-hint-dialog]').innerText())); await page.keyboard.press('Escape');

  // ---------------------------------------------------------------- digits: Latin by default, Arabic-Indic on request, everywhere
  await open(page, 'dashboard'); await page.waitForTimeout(800);
  const dashLatin = await page.evaluate(() => ({ tiles: document.querySelector('[data-testid=dash-widgets]').innerText, main: document.querySelector('#main-content').innerText }));
  check('digits: Latin by default (tiles and dates carry no Arabic-Indic digit; names stored with them are data and untouched)', !/[٠-٩]/.test(dashLatin.tiles) && /\d{2}\/\d{2}\/\d{4}/.test(dashLatin.main), dashLatin.tiles);
  await page.getByTestId('account-menu').click(); await page.getByTestId('numerals-toggle').click(); await page.locator('#main-content').waitFor(); await settle(page); await page.waitForTimeout(800);
  const dashArabic = await page.evaluate(() => ({ main: document.querySelector('#main-content').innerText, stat: [...document.querySelectorAll('[data-testid=dash-widgets] b')].map((b) => b.textContent) }));
  check('digits: after choosing Arabic digits the tiles and tables on the home screen use them', dashArabic.stat.length > 0 && dashArabic.stat.every((t) => !/[0-9]/.test(t ?? '')) && /[٠-٩]/.test(dashArabic.main), dashArabic.stat);
  await open(page, 'incoming'); const rowArabic = await page.getByTestId('corr-table').innerText(); check('digits: the incoming table dates follow the same choice', /[٠-٩]/.test(rowArabic.replace(/REQ-\d{4}-\d{5}/g, '')), rowArabic.slice(0, 200));
  await page.getByTestId('account-menu').click(); await page.getByTestId('numerals-toggle').click(); await page.locator('#main-content').waitFor(); await settle(page);
  check('digits: switching back restores Latin digits', !(await page.evaluate(() => /[٠-٩]/.test(document.querySelector('#main-content').innerText))));

  // ---------------------------------------------------------------- «new user» test: how many clicks do the basic tasks take from the home screen?
  const clerkPw = 'Clk-' + crypto.randomBytes(8).toString('base64url'); const clerkName = 'simp_clerk_' + crypto.randomBytes(3).toString('hex');
  const mk = await api(page, 'POST', '/api/employees', { username: clerkName, password: clerkPw, fullName: 'موظف جديد (تبسيط)', jobTitle: 'موظف استقبال', role: 'employee', permissions: ['requests.view', 'requests.create', 'requests.update', 'archive.view', 'c360.view', 'citizens.view', 'letters.design', 'reports.view', 'ministries.view', 'directory.view'] });
  check('new-user account (reception clerk) created', mk.status < 300, mk);
  const N = await mkCtx(); const np = N.page; const nl = await login(np, clerkName, clerkPw); check('new user signs in', nl.status === 200);
  const MAX_CLICKS = 3; const MAX_FIELDS = 4; let clicks = 0; const click = async (loc) => { clicks++; await loc.click(); await settle(np); }; const task = (name, ok, extra = '') => check(`new user · ${name}: ${clicks} click(s) (limit ${MAX_CLICKS})${extra}`, ok && clicks <= MAX_CLICKS, { clicks });
  await open(np, 'dashboard');
  check('new user: the home screen offers the short tour (card, not a pop-up) and it can be skipped', (await np.getByTestId('tour-banner').count()) === 1 && (await np.locator('dialog[open]').count()) === 0);
  await np.getByTestId('tour-start').click(); await np.getByTestId('tour-dialog').waitFor(); const steps = []; for (let i = 0; i < 4; i++) { steps.push(await np.getByTestId('tour-dialog').locator('h3').innerText()); await np.getByTestId('tour-next').click(); await settle(np); }
  check('the tour has four short steps and ends with «تم»', steps.length === 4 && (await np.locator('dialog[open]').count()) === 0, steps);
  await np.getByTestId('help-button').click(); await np.getByTestId('tour-dialog').waitFor(); check('«مساعدة» in the menu replays the tour', true); await np.keyboard.press('Escape'); await settle(np);
  const fieldCount = (dlg) => dlg.evaluate((d) => [...d.querySelectorAll('input, textarea, select')].filter((e) => { const det = e.closest('details'); return !(det && !det.open) && e.type !== 'file' && e.type !== 'hidden' && e.type !== 'date' && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 4; }).length);
  clicks = 0; await open(np, 'dashboard'); await click(np.getByTestId('dash-new-incoming')); const d1 = np.getByTestId('new-file-dialog'); await d1.waitFor();
  task('register an incoming file (open the form)', await d1.isVisible(), ''); check(`new user · the incoming form has at most ${MAX_FIELDS} fields`, (await fieldCount(d1)) <= MAX_FIELDS, await fieldCount(d1)); await np.keyboard.press('Escape'); await settle(np);
  clicks = 0; await open(np, 'dashboard'); await click(np.getByTestId('dash-new-outgoing')); const d2 = np.getByTestId('new-file-dialog'); await d2.waitFor();
  task('register an outgoing file (open the form)', await d2.isVisible()); check(`new user · the outgoing form has at most ${MAX_FIELDS} fields`, (await fieldCount(d2)) <= MAX_FIELDS, await fieldCount(d2)); await np.keyboard.press('Escape'); await settle(np);
  clicks = 0; await open(np, 'dashboard'); await click(np.locator('aside[aria-label="القائمة الجانبية"] nav').getByRole('button', { name: 'المواطنون', exact: true })); task('find a citizen (search box on screen)', await np.getByRole('searchbox', { name: 'بحث المواطنين' }).isVisible().catch(async () => (await np.locator('input[aria-label="بحث المواطنين"]').count()) === 1));
  clicks = 0; await open(np, 'dashboard'); await click(np.locator('aside[aria-label="القائمة الجانبية"] nav').getByRole('button', { name: 'الوارد', exact: true })); const rowBtn = np.getByTestId('corr-table').getByRole('button', { name: `فتح الطلب ${num1}` }); await rowBtn.waitFor({ timeout: 15000 }); await click(rowBtn);
  const statusForm = np.locator('form:has(button:has-text("حفظ التحديث"))'); await statusForm.waitFor({ timeout: 15000 });
  await statusForm.locator('select').first().selectOption('قيد المراجعة'); await statusForm.locator('input[required]').first().fill('تم استلام الملف ومراجعته'); await click(statusForm.getByRole('button', { name: 'حفظ التحديث' }));
  for (let i = 0; i < 20; i++) { const r = (await api(np, 'GET', `/api/requests?search=${encodeURIComponent(num1)}`, undefined, nl.data?.token)).data?.items?.[0]; if (r?.status === 'قيد المراجعة') break; await np.waitForTimeout(500); }
  const after = (await api(np, 'GET', `/api/requests?search=${encodeURIComponent(num1)}`, undefined, nl.data?.token)).data?.items?.[0]; task('open a file and change its status', after?.status === 'قيد المراجعة', ` (status now «${after?.status}»)`);
  await np.keyboard.press('Escape');
  clicks = 0; await open(np, 'dashboard'); await click(np.locator('aside[aria-label="القائمة الجانبية"] nav').getByRole('button', { name: 'الطباعة', exact: true })); task('open the print screen', (await np.evaluate(() => location.hash)) === '#letters');
  clicks = 0; await open(np, 'dashboard'); await click(np.locator('aside[aria-label="القائمة الجانبية"] nav').getByRole('button', { name: 'المزيد', exact: true })); await click(np.getByTestId('more-reports')); task('open reports (from «المزيد»)', (await np.evaluate(() => location.hash)) === '#reports');
  await N.ctx.close();

  // ---------------------------------------------------------------- «about», footer, legacy switch
  await open(page, 'dashboard'); await page.getByTestId('about-button').click(); const ab = page.locator('dialog[open][data-testid=about-dialog]'); await ab.waitFor();
  const abt = await ab.innerText(); check('«حول البرنامج» shows name, version, the rights line (verbatim), developer and phone', /POMS V4/.test(abt) && (await ab.getByTestId('about-version').count()) === 1 && abt.includes('© ٢٠٢٦ عبدالرحمن إبراهيم بدران (عبده بدران) — جميع حقوق الطبع والنشر محفوظة.') && abt.includes('تطوير وتنفيذ: عبدالرحمن إبراهيم بدران (عبده بدران)') && abt.includes('للتواصل: 01120151119'), abt);
  check('the phone number is a tap-to-call link', (await ab.getByTestId('about-phone').getAttribute('href')) === 'tel:01120151119');
  await ab.getByRole('button', { name: 'شروط الاستخدام' }).click(); check('«شروط الاستخدام» opens the terms text', /ملكية فكرية للمطوّر/.test(await ab.getByTestId('about-terms').innerText())); await page.keyboard.press('Escape');
  check('the page footer carries the short rights line (replaces the old credit)', (await page.locator('footer').last().innerText()).includes('© ٢٠٢٦ عبده بدران — جميع الحقوق محفوظة'));
  await open(page, 'settings'); await page.getByTestId('settings-about').click(); check('«الإعدادات» also has «حول البرنامج»', await page.locator('dialog[open][data-testid=about-dialog]').isVisible()); await page.keyboard.press('Escape');
  const flag0 = (await api(page, 'GET', '/api/ui-flags')).data; check('legacy switch: OFF by default', flag0.showLegacyUi === false, flag0);
  await open(page, 'archive'); check('legacy OFF: «الأرشيف التقليدي» tab is hidden; the explorer, dashboard, scanner, classification and admin tabs stay', (await page.getByRole('tab', { name: 'الأرشيف التقليدي' }).count()) === 0 && (await page.getByRole('tab', { name: 'المستكشف' }).count()) === 1);
  await open(page, 'citizens360'); check('legacy OFF: «السجل التقليدي» tab is hidden in the citizens screen', (await page.getByTestId('tab-legacy').count()) === 0 && (await page.getByTestId('tab-search').count()) === 1);
  await open(page, 'citizens'); check('legacy OFF: the old #citizens link opens the new citizens screen (nothing breaks)', (await page.getByTestId('tab-legacy').count()) === 0 && (await page.getByTestId('tab-search').count()) === 1);
  await open(page, 'settings'); await page.getByTestId('legacy-switch').click(); await page.waitForFunction(async () => (await (await fetch('/api/ui-flags', { credentials: 'same-origin' })).json()).showLegacyUi === true, null, { timeout: 10000 });
  await open(page, 'archive'); check('legacy ON: «الأرشيف التقليدي» tab is back', (await page.getByRole('tab', { name: 'الأرشيف التقليدي' }).count()) === 1);
  await open(page, 'citizens360'); check('legacy ON: «السجل التقليدي» tab is back', (await page.getByTestId('tab-legacy').count()) === 1);
  const lim2 = await mkCtx(); const l2 = await login(lim2.page, lname, lp); const deny = await api(lim2.page, 'PUT', '/api/ui-flags', { showLegacyUi: false }, l2.data?.token); check('only the system administrator can change the switch (employee gets 403)', deny.status === 403, deny.status); await lim2.ctx.close();
  await open(page, 'settings'); await page.getByTestId('legacy-switch').click(); await page.waitForFunction(async () => (await (await fetch('/api/ui-flags', { credentials: 'same-origin' })).json()).showLegacyUi === false, null, { timeout: 10000 }); check('legacy switch turned OFF again', true);

  // ---------------------------------------------------------------- menu on a phone + sidebar touch targets
  const nav = await page.evaluate(() => [...document.querySelectorAll('aside[aria-label="القائمة الجانبية"] nav button')].map((b) => Math.round(b.getBoundingClientRect().height))); check('sidebar entries are at least 44px tall', nav.length === 8 && nav.every((h) => h >= 44), nav);
  await A.ctx.close();
  check('no external requests', external.length === 0, external); check('no uncaught page errors', errors.length === 0, errors);
} catch (e) { fails++; console.log('FAIL exception ' + String(e).slice(0, 800)); }
await browser.close(); console.log(`${total - fails}/${total} passed`); process.exit(fails ? 1 : 0);
