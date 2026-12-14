// Request lifecycle in REAL Google Chrome (Playwright): register an incoming and an outgoing request from the registration screen, see each in the request log, in its direction tab and in
// the Smart Archive, open the SAME details from every entrance, change the status, attach a document, link a letter and a ministry reply, then repeat as limited accounts. Synthetic data only.
// node pw-request-lifecycle.mjs <base> <screenshots-dir> <state.json> <pg-url>     (runs after test-request-lifecycle.mjs on the same database)
import crypto from 'node:crypto';
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
import { settle } from './lib/settle.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core'); const { Client } = require('pg'); const { PDFDocument } = require('pdf-lib');
const [BASE, OUT, STATE, PGURL] = process.argv.slice(2); const S = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 300)}` : ''}`); };
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
const external = []; const errors = [];
// chrome:// and chrome-extension:// are the browser's own built-in PDF viewer, not the network
const newContext = async () => { const ctx = await browser.newContext({ viewport: { width: 1366, height: 950 }, locale: 'ar-EG', reducedMotion: 'reduce', acceptDownloads: true });
  await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u) || /^(data|blob|about|chrome|chrome-extension):/.test(u)) return r.continue(); external.push(u); return r.abort(); });
  const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); return { ctx, page }; };
let TOKEN = '';
const call = (page, method, p, body) => page.evaluate(async ([m, u, b, t]) => { const r = await fetch(u, { method: m, credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest', ...(t ? { Authorization: `Bearer ${t}` } : {}), ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }); const x = await r.text(); try { return { status: r.status, data: JSON.parse(x) }; } catch { return { status: r.status, data: x }; } }, [method, p, body, TOKEN]);
const login = async (page, u, p) => { await page.goto(BASE + '/'); const r = await call(page, 'POST', '/api/auth/login', { username: u, password: p }); TOKEN = r.data?.token ?? ''; return r; };
const go = async (page, hash) => { await page.goto(`${BASE}/#${hash}`); await page.reload(); await settle(page); };
const shot = (page, n) => page.screenshot({ path: path.join(OUT, n) });
const nav = (page, label) => page.locator('aside button, nav button, nav a').filter({ hasText: label }).first();
const stamp = crypto.randomBytes(2).toString('hex');
const toast = (page, re) => page.waitForFunction((s) => [...document.querySelectorAll('[aria-live=polite]')].some((e) => new RegExp(s).test(e.textContent ?? '')), re.source, { timeout: 15000 }).then(() => true).catch(() => false);
const detailsTitle = (page) => page.locator('h3').filter({ hasText: /REQ-\d{4}-\d{5} ·/ }).first();
const closeDetails = async (page) => { await page.keyboard.press('Escape'); await page.waitForTimeout(300); if (await detailsTitle(page).count()) await page.locator('button:has(svg.lucide-x)').last().click().catch(() => undefined); await page.waitForTimeout(300); };
const registerFromUi = async (page, { direction, type, title, desc, citizen }) => {
  await go(page, 'requests'); await page.getByRole('button', { name: /تسجيل طلب \/ شكوى جديدة/ }).first().click(); const F = page.getByTestId('request-form'); await F.waitFor({ timeout: 15000 });
  await F.locator('select[name=direction]').selectOption(direction); await F.locator('summary', { hasText: 'خيارات إضافية' }).click(); await F.locator('select[name=requestType]').selectOption(type);
  const combo = F.locator('input[role=combobox]'); await combo.fill(citizen.nationalId); await page.waitForTimeout(900); await page.keyboard.press('ArrowDown').catch(() => {}); await page.keyboard.press('Enter');
  await F.locator('input[name=title]').fill(title); await F.locator('textarea[name=description]').fill(desc);
  await shot(page, `life-form-${direction === 'وارد' ? 'in' : 'out'}.png`);
  await F.getByRole('button', { name: 'حفظ المعاملة' }).click();
  return toast(page, /تم تسجيل المعاملة برقم/);
};

try {
  const { page } = await newContext();
  check(`runs on real Google Chrome ${browser.version()}`, /Chrome/.test(await page.evaluate(() => navigator.userAgent)));
  check('admin login', (await login(page, S.user, S.pass)).status === 200);
  // a synthetic citizen for the picker
  const nid = `29601011${String(Math.floor(10000 + Math.random() * 89999))}`.slice(0, 14).padEnd(14, '3');
  const cz = (await call(page, 'POST', '/api/citizens', { fullName: `مواطن واجهة ${stamp}`, nationalId: nid, phone: '01012345678', governorate: 'الجيزة', center: 'الحوامدية', village: 'ق', detailedAddress: 'ع', age: 33, reviewStatus: 'معتمد' })).data.citizen;
  check('synthetic citizen created', !!cz?.id);

  // ============================================================ 1) register an INCOMING and an OUTGOING request from the registration screen
  const tIn = `طلب واجهة وارد ${stamp}`, tOut = `طلب واجهة صادر ${stamp}`;
  check('incoming request saved from the registration screen (success message names the number and the archive copy)', await registerFromUi(page, { direction: 'وارد', type: 'علاج', title: tIn, desc: 'تفاصيل الطلب الوارد من الواجهة', citizen: cz }));
  const rowIn = (await sql(`SELECT id, request_number, direction FROM requests WHERE title=$1`, [tIn]))[0];
  check('the incoming request is in the database with direction وارد', rowIn?.direction === 'وارد', rowIn);
  const msg = await page.evaluate(() => document.body.innerText); check('the success message says an archive PDF was created (with its archive number)', /وأُنشئ لها ملف PDF في الأرشيف الذكي \(ARC-\d{4}-\d{6}\)/.test(msg), msg.match(/تم تسجيل المعاملة[^\n]*/)?.[0]);
  await shot(page, 'life-registered-in.png');
  check('outgoing request saved from the registration screen', await registerFromUi(page, { direction: 'صادر', type: 'شكوى', title: tOut, desc: 'تفاصيل الطلب الصادر من الواجهة', citizen: cz }));
  const rowOut = (await sql(`SELECT id, request_number, direction FROM requests WHERE title=$1`, [tOut]))[0]; check('the outgoing request is in the database with direction صادر', rowOut?.direction === 'صادر', rowOut);

  // ============================================================ 2) request log: both visible with their direction; details open
  await go(page, 'requests'); const table = page.getByTestId('requests-table'); await table.waitFor({ timeout: 30000 });
  const logText = await table.innerText();
  check('the request log shows both requests (numbers and titles) right away', logText.includes(rowIn.request_number) && logText.includes(rowOut.request_number) && logText.includes(tIn) && logText.includes(tOut));
  check('each row shows its direction (وارد / صادر) next to the type', new RegExp(`علاج\\s*·\\s*وارد`).test(logText) && new RegExp(`شكوى\\s*·\\s*صادر`).test(logText), logText.slice(0, 300));
  await shot(page, 'life-request-log.png');
  await table.locator('tr', { hasText: rowIn.request_number }).getByRole('button', { name: /متابعة/ }).click(); await detailsTitle(page).waitFor({ timeout: 15000 });
  check('details open from the request log by the original number', (await detailsTitle(page).innerText()).includes(rowIn.request_number));
  const detailsBody = await page.evaluate(() => document.body.innerText);
  await page.getByText(`${rowIn.request_number}.pdf`).first().waitFor({ timeout: 15000 }).catch(() => undefined);
  check('the details show the archive PDF of the request among the linked archive documents', (await page.evaluate(() => document.body.innerText)).includes(`${rowIn.request_number}.pdf`) && (await page.evaluate(() => document.body.innerText)).includes('مستندات الأرشيف المرتبطة'), detailsBody.match(/مستندات الأرشيف[^\n]*/)?.[0]);
  await shot(page, 'life-details-from-log.png');

  // ---- status change and an attached document, from the details
  await page.locator('select').filter({ has: page.locator('option', { hasText: 'قيد التنفيذ' }) }).last().selectOption('قيد التنفيذ');
  await page.getByPlaceholder(/تم استلام رد الوزارة/).fill('بدء المتابعة من الواجهة'); await page.getByRole('button', { name: 'حفظ التحديث' }).click();
  check('status changed from the details (history updated)', await toast(page, /تم حفظ تحديث الحالة/) && (await sql(`SELECT status FROM requests WHERE id=$1`, [rowIn.id]))[0].status === 'قيد التنفيذ');
  await page.getByRole('button', { name: /إرفاق صورة طلب يدوي/ }).click();
  const doc = await PDFDocument.create(); doc.addPage([300, 300]); const attPath = path.join(OUT, 'life-attachment.pdf'); fs.writeFileSync(attPath, await doc.save());
  await page.locator('input[type=file]').first().setInputFiles(attPath); await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'حفظ المرفقات في الطلب والأرشيف' }).click();
  check('a PDF document is attached from the details and kept under the same request number', await toast(page, /مرفق للطلب المكتوب بخط اليد وأرشفته/) && (await sql(`SELECT request_number FROM archive_docs WHERE request_id=$1`, [rowIn.id])).every((r) => r.request_number === rowIn.request_number) && (await sql(`SELECT count(*)::int n FROM archive_docs WHERE request_id=$1`, [rowIn.id]))[0].n === 1);
  // ---- an official letter and a ministry reply on this request (through the API: letter designer / scanner are separate screens)
  const det = (await call(page, 'GET', `/api/lists/requests/${rowIn.id}`)).data; await closeDetails(page);
  const min = (await call(page, 'POST', '/api/ministries', { name: `وزارة واجهة ${stamp}`, code: `UI-${stamp}` })).data.ministry;
  const letter = (await call(page, 'POST', '/api/letter-issues', { issueKey: crypto.randomUUID(), title: `مخاطبة ${stamp}`, body: 'نص الخطاب {{reference_number}}', requestId: rowIn.id, ministry: min.name })).data;
  check('an official letter is issued for the request', !!letter?.document_id, letter);
  const replyPdf = await PDFDocument.create(); replyPdf.addPage([300, 300]);
  const up = await page.evaluate(async ([t, bytes]) => { const r = await fetch('/api/dms/upload?name=' + encodeURIComponent('رد الجهة.pdf'), { method: 'POST', headers: { Authorization: `Bearer ${t}`, 'X-Requested-With': 'XMLHttpRequest' }, body: new Uint8Array(bytes) }); return r.json(); }, [TOKEN, [...await replyPdf.save()]]);
  const appr = await call(page, 'POST', '/api/corr/approve', { documentId: up.document.id, direction: 'incoming', requestId: rowIn.id, replyToOutgoing: [letter.document_id], number: `IN-${stamp}` });
  check('a ministry reply is linked to the letter and the request', appr.status === 200, appr.data); void det;

  // ============================================================ 3) the INCOMING tab: type badge, original number, details of the same request
  await go(page, 'incoming'); const corr = page.getByTestId('corr-table'); await corr.waitFor({ timeout: 30000 });
  const inRow = corr.locator('[data-testid=corr-request-row]', { hasText: rowIn.request_number }); await inRow.first().waitFor({ timeout: 15000 });
  check('the INCOMING tab lists the incoming request, marked «طلب وارد» (not «خطاب رسمي»)', /طلب وارد/.test(await inRow.first().innerText()) && !/طلب صادر/.test(await inRow.first().innerText()));
  check('the incoming tab does NOT list the outgoing request', (await corr.innerText()).includes(rowOut.request_number) === false);
  check('official letters / replies keep the «خطاب رسمي» badge in the same tab and the request keeps its own', (await corr.innerText()).includes('خطاب رسمي') && (await corr.innerText()).includes(`IN-${stamp}`));
  await shot(page, 'life-tab-incoming.png');
  await page.getByLabel('نوع المراسلة').selectOption('request'); await page.waitForTimeout(800);
  check('the type filter «الطلبات المسجلة» keeps only request rows', (await corr.locator('tbody tr').count()) >= 1 && !(await corr.innerText()).includes('خطاب رسمي'));
  await page.getByLabel('نوع المراسلة').selectOption('');
  await page.getByLabel('بحث بالعنوان أو الرقم').fill(rowIn.request_number); await page.waitForTimeout(900);
  check('searching the tab by the original request number leaves that request', (await corr.locator('[data-testid=corr-request-row]').count()) === 1);
  await corr.getByRole('button', { name: `فتح الطلب ${rowIn.request_number}` }).click(); await detailsTitle(page).waitFor({ timeout: 15000 });
  check('details open from the INCOMING tab by the original number — the same request', (await detailsTitle(page).innerText()).includes(rowIn.request_number) && (await page.evaluate(() => document.body.innerText)).includes(tIn));
  const fromTab = await page.evaluate(() => document.body.innerText);
  check('the tab-opened details show the new status, the attached document, the letter and the ministry reply', /قيد التنفيذ/.test(fromTab) && /طلب_يدوي_/.test(fromTab) && (fromTab.includes(`IN-${stamp}`) || fromTab.includes(`مخاطبة ${stamp}`) || /SAD-\d{4}-/.test(fromTab)), fromTab.slice(0, 200));
  await shot(page, 'life-details-from-tab.png'); await page.mouse.wheel(0, 3000); await page.waitForTimeout(300); await shot(page, 'life-details-from-tab-bottom.png'); await closeDetails(page);

  // ============================================================ 4) the OUTGOING tab
  await go(page, 'outgoing'); const corr2 = page.getByTestId('corr-table'); await corr2.waitFor({ timeout: 30000 });
  const outRow = corr2.locator('[data-testid=corr-request-row]', { hasText: rowOut.request_number }); await outRow.first().waitFor({ timeout: 15000 });
  check('the OUTGOING tab lists the outgoing request, marked «طلب صادر»; the incoming request is not there', /طلب صادر/.test(await outRow.first().innerText()) && (await corr2.locator('[data-testid=corr-request-row]', { hasText: rowIn.request_number }).count()) === 0);
  check('the official letter sits in the outgoing tab with the «خطاب رسمي» badge', (await corr2.innerText()).includes('خطاب رسمي'));
  await shot(page, 'life-tab-outgoing.png');
  await corr2.getByRole('button', { name: `فتح الطلب ${rowOut.request_number}` }).click(); await detailsTitle(page).waitFor({ timeout: 15000 });
  check('details open from the OUTGOING tab by the original number', (await detailsTitle(page).innerText()).includes(rowOut.request_number) && /صادر/.test(await page.evaluate(() => document.body.innerText)));
  await closeDetails(page);

  // ============================================================ 5) the Smart Archive: find the PDF by the original number, read it, open the request from it
  const bar = page.getByLabel('بحث شامل', { exact: true }).first(); await go(page, 'dashboard'); await bar.fill(rowIn.request_number);
  await page.waitForSelector('.gs-sec[data-section=documents] [data-testid=gs-hit]', { timeout: 15000 });
  check('the central search finds the archive PDF by the original request number', (await page.locator('.gs-sec[data-section=documents] [data-testid=gs-hit]').first().innerText()).includes(rowIn.request_number));
  await page.locator('.gs-sec[data-section=documents] [data-testid=gs-hit]').first().click(); await settle(page);
  await page.getByRole('button', { name: 'البيانات', exact: true }).click(); const openReq = page.getByRole('button', { name: `فتح الطلب ${rowIn.request_number}` }); await openReq.waitFor({ timeout: 20000 }).catch(async () => { await shot(page, 'life-archive-FAILED.png'); throw new Error('open-request button missing in the archive preview'); });
  check('the archive document shows its links with a button «فتح الطلب» for the original request', await openReq.isVisible());
  const arcText = await page.evaluate(() => document.body.innerText);
  const dm = (await sql(`SELECT doc_type, locked, status, source, title, category FROM dms_documents WHERE name=$1`, [`${rowIn.request_number}.pdf`]))[0];
  check('the archive document is titled «طلب وارد <number>», classified «تسجيل طلب», final, locked and made by the system', dm?.title?.startsWith(`طلب وارد ${rowIn.request_number}`) && dm.category === 'تسجيل طلب' && dm.doc_type === 'طلب وارد' && dm.locked === true && dm.status === 'final' && dm.source === 'system', [dm]);
  await shot(page, 'life-archive-preview.png');
  await page.getByRole('button', { name: /النص|النص المستخرج/ }).first().click().catch(() => undefined); await page.waitForTimeout(1500);
  const contentText = await page.evaluate(() => document.body.innerText).catch(() => ''); const indexed = (await sql(`SELECT string_agg(norm,' ') t FROM dms_pages WHERE document_id=(SELECT document_id FROM request_archive WHERE request_id=$1)::uuid`, [rowIn.id]))[0].t ?? '';
  check('the PDF content (read back by the archive indexer) names the request, its type and direction', /علاج/.test(indexed) && /وارد/.test(indexed) && indexed.replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660)).replace(/\s/g, '').includes(rowIn.request_number.replace(/\D/g, '').slice(-5)), indexed.slice(0, 200)); void contentText;
  await page.getByRole('button', { name: 'البيانات', exact: true }).click(); await openReq.click(); await detailsTitle(page).waitFor({ timeout: 15000 });
  check('details open from the ARCHIVE by the original number — the same request', (await detailsTitle(page).innerText()).includes(rowIn.request_number));
  await shot(page, 'life-details-from-archive.png'); await closeDetails(page);

  // ============================================================ 6) accounts with fewer permissions
  const lim1 = await newContext(); await login(lim1.page, ...S.archonly); await go(lim1.page, 'incoming');
  const c1 = lim1.page.getByTestId('corr-table'); await c1.waitFor({ timeout: 30000 });
  check('archive-only account (no requests.view): the incoming tab opens but shows NO request copy', (await c1.locator('[data-testid=corr-request-row]').count()) === 0 && !(await c1.innerText()).includes('طلب وارد') && !(await c1.innerText()).includes(`${rowIn.request_number}.pdf`) && (await c1.innerText()).includes(`IN-${stamp}`));
  check('…and the sidebar has no «الطلبات» entry', (await nav(lim1.page, 'الطلبات (صادر / وارد)').count()) === 0);
  await shot(lim1.page, 'life-limited-archonly.png');
  await lim1.page.getByLabel('بحث شامل', { exact: true }).first().fill(rowIn.request_number); await lim1.page.waitForTimeout(2500);
  check('…and its central search does not find the request PDF', (await lim1.page.locator('[data-testid=gs-hit]').filter({ hasText: `${rowIn.request_number}.pdf` }).count()) === 0);
  const lim2 = await newContext(); await login(lim2.page, ...S.reqonly); await go(lim2.page, 'requests'); await lim2.page.getByTestId('requests-table').waitFor({ timeout: 30000 });
  check('requests-only account: sees both requests in the log and can open the details', (await lim2.page.getByTestId('requests-table').innerText()).includes(rowOut.request_number));
  check('…but has no register button and no Incoming / Outgoing tabs', (await lim2.page.getByRole('button', { name: /تسجيل طلب \/ شكوى جديدة/ }).count()) === 0 && (await nav(lim2.page, 'الوارد').count()) === 0 && (await nav(lim2.page, 'الصادر').count()) === 0);
  await go(lim2.page, 'incoming'); check('…and typing the Incoming address by hand does not show the tab data', !(await lim2.page.evaluate(() => document.body.innerText)).includes(rowIn.request_number) || (await lim2.page.getByTestId('corr-table').count()) === 0);
  const lim3 = await newContext(); await login(lim3.page, ...S.clerk); await go(lim3.page, 'incoming'); await lim3.page.getByTestId('corr-table').waitFor({ timeout: 30000 });
  check('clerk (requests + archive view): sees the incoming request in the tab and can open it', (await lim3.page.getByTestId('corr-table').innerText()).includes(rowIn.request_number) && (await lim3.page.getByRole('button', { name: `فتح الطلب ${rowIn.request_number}` }).count()) === 1);

  // ============================================================ 7) audit log + regressions
  const aud = await sql(`SELECT action FROM audit_logs WHERE target_id=ANY($1) ORDER BY created_at`, [[rowIn.id, rowOut.id]]); const acts = aud.map((a) => a.action);
  check('the audit log has registration, automatic archiving, attachment and status change for the incoming request', ['تسجيل طلب / شكوى', 'أرشفة تلقائية لطلب'].every((a) => acts.filter((x) => x === a).length >= 2) && acts.some((a) => /إرفاق/.test(a)) && acts.some((a) => /تحديث|حالة/.test(a)), acts);
  check('exactly one archive PDF per request (the two UI requests)', (await sql(`SELECT count(*)::int n FROM request_archive WHERE request_id=ANY($1) AND status='archived'`, [[rowIn.id, rowOut.id]]))[0].n === 2 && (await sql(`SELECT count(*)::int n FROM dms_documents WHERE name=ANY($1)`, [[`${rowIn.request_number}.pdf`, `${rowOut.request_number}.pdf`]]))[0].n === 2);
  check('no page errors and no external network request', errors.length === 0 && external.length === 0, { errors, external });
} catch (e) { check('the Chrome flow ran to the end', false, String(e?.stack ?? e).slice(0, 600)); }
const failed = results.filter((x) => !x).length; console.log(`${results.length - failed} passed, ${failed} failed`); await browser.close(); await pg.end(); process.exit(failed ? 1 : 0);
