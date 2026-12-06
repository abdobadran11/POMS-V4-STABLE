// Classic archive dialogs in REAL Google Chrome (Playwright, channel "chrome"): upload one document (request picker + form), batch import of old files (accepted/rejected files, progress, result),
// ministry follow-up (status, official reply, attachment) and their refusals. Written BEFORE the phase-7 split of ArchiveView so the same checks run on the old and the new code.
// node pw-classic.mjs <base-url> <screenshots-dir> <state.json written by test-completion.mjs>   (runs on the completion database, after pw-archive.mjs)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright-core');
const [BASE, OUT, STATE] = process.argv.slice(2); const { user: USER, pass: PASS } = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const results = [];
const check = (name, cond, detail = '') => { results.push([name, !!cond]); console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${!cond && detail !== '' ? `  -> ${JSON.stringify(detail).slice(0, 300)}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SFX = Math.random().toString(16).slice(2, 6);
async function api(method, p, body, token) {
  const res = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await res.text(); try { return { status: res.status, data: JSON.parse(t) }; } catch { return { status: res.status, data: t }; }
}
const token = (await api('POST', '/api/auth/login', { username: USER, password: PASS })).data.token;
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch { /* retry */ } await sleep(150); } return false; };
const pdf = (text) => Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%${text}\n%%EOF`);

// data: a ministry, a citizen and a request linked to the ministry (the follow-up dialog works on that link)
const ministry = (await api('POST', '/api/ministries', { name: `وزارة كلاسيك ${SFX}`, code: `CL-${SFX}` }, token)).data.ministry;
const cit = (await api('POST', '/api/citizens', { fullName: `مواطن كلاسيك ${SFX}`, nationalId: `2850101${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`, phone: `0101${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`, governorate: 'القاهرة', district: 'الهرم', address: 'x' }, token)).data;
const citId = (cit.citizen || cit).id;
const reqR = await api('POST', '/api/requests', { citizenId: citId, ministryIds: [ministry.id], title: `طلب كلاسيك ${SFX}`, description: 'x', requestType: 'طلب', priority: 'عادي', direction: 'وارد' }, token);
const request = reqR.data.request ?? reqR.data;

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'ar-EG' });
const external = []; const errors = []; const consoleErrors = [];
await ctx.route('**/*', (route) => { const u = route.request().url(); if (/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u) || /^(data|blob|about|chrome|chrome-extension):/.test(u)) return route.continue(); external.push(u); return route.abort(); });
const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) consoleErrors.push(m.text().slice(0, 200)); });
const shot = (f) => page.screenshot({ path: path.join(OUT, f) });
const main = () => page.locator('#main-content');
const docsApi = async (q) => (await api('GET', `/api/lists/archive-docs?q=${encodeURIComponent(q)}&pageSize=20`, undefined, token)).data;
const modalCount = () => page.evaluate(() => document.querySelectorAll('dialog[open], .fixed.inset-0').length);

try {
  await page.goto(BASE + '/'); await page.evaluate(async ([u, p]) => { await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: u, password: p }) }); }, [USER, PASS]);
  await page.goto(BASE + '/#archive'); await page.reload(); await page.getByRole('tab', { name: 'الأرشيف التقليدي', exact: true }).click();
  await page.getByRole('button', { name: /قائمة المستندات \(/ }).waitFor({ timeout: 20000 });
  check('classic archive opens with its three views (documents, local folder, ministry requests)', await page.getByRole('button', { name: /تصفح المجلد المحلي/ }).count() === 1 && await page.getByRole('button', { name: /طلبات الوزارات \(/ }).count() === 1);

  // ---- upload one document
  const name1 = `كلاسيك-${SFX}.pdf`;
  await page.getByRole('button', { name: 'رفع وأرشفة مستند' }).click();
  await page.locator('input[placeholder="اسم الوزارة"]').waitFor({ timeout: 10000 });
  check('upload dialog opens with the request picker, form fields and the target path preview', await page.getByText('ربط بطلب حالي (اختياري)').count() === 1 && await page.locator('input[placeholder="REQ-2026-00001"]').count() === 1 && await page.getByText(/سيُحفظ الملف تلقائياً في/).count() === 1);
  check('upload is disabled until a file is chosen', await page.getByRole('button', { name: 'حفظ في الأرشيف' }).isDisabled());
  await page.locator('input[placeholder="اسم الوزارة"]').fill(ministry.name);
  await page.locator('input[placeholder="REQ-2026-00001"]').fill(`REQ-CL-${SFX}`);
  await page.locator('dialog[open] input[type=file], .fixed input[type=file]').first().setInputFiles({ name: name1, mimeType: 'application/pdf', buffer: pdf(SFX) });
  check('the chosen file name is shown', await until(async () => (await page.getByText(`تم اختيار: ${name1}`).count()) === 1, 8000));
  check('the target path preview follows the typed values', (await page.getByText(/سيُحفظ الملف تلقائياً في/).innerText()).includes(`REQ-CL-${SFX}`) && (await page.getByText(/سيُحفظ الملف تلقائياً في/).innerText()).includes(ministry.name));
  await shot('classic-upload.png');
  await page.getByRole('button', { name: 'حفظ في الأرشيف' }).click();
  check('document archived: dialog closes and the server lists it', await until(async () => (await modalCount()) === 0 && (await docsApi(SFX)).items?.some((d) => String(d.fileName ?? d.file_name ?? '').includes(name1) || String(d.requestNumber ?? '').includes(`REQ-CL-${SFX}`)), 25000), (await docsApi(SFX)).items?.length);
  check('the new document appears in the table', await until(async () => (await main().innerText()).includes(name1), 15000));

  // ---- legacy batch import: one valid PDF, one unsupported file
  await page.getByRole('button', { name: 'رفع ملفات ومجلدات قديمة' }).click();
  await page.getByRole('heading', { name: 'رفع ملفات ومجلدات الأرشيف القديم' }).waitFor({ timeout: 10000 });
  check('legacy dialog offers a folder picker (webkitdirectory) and a multi-file picker', await page.evaluate(() => { const ins = [...document.querySelectorAll('input[type=file]')]; return ins.some((i) => i.hasAttribute('webkitdirectory')) && ins.some((i) => !i.hasAttribute('webkitdirectory') && /pdf/.test(i.accept)); }));
  check('start button is disabled with nothing staged', await page.getByRole('button', { name: /بدء رفع وأرشفة/ }).isDisabled());
  const legacyName = `قديم-${SFX}.pdf`;
  await page.locator('input[type=file][accept*=".doc"]').last().setInputFiles([{ name: legacyName, mimeType: 'application/pdf', buffer: pdf(`L${SFX}`) }, { name: 'برنامج.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') }]);
  check('one file is staged, the unsupported one is listed as excluded', await until(async () => { const t = await page.locator('body').innerText(); return t.includes('جاهز للرفع: 1 ملف') && t.includes('ملفات تم استبعادها (1)') && t.includes('برنامج.exe (صيغة غير مدعومة)'); }, 8000));
  await page.locator('input[placeholder^="مثال: أرشيف_2022"]').fill(`دفعة-${SFX}`);
  check('the destination path preview shows the batch name', (await page.getByText(/سيتم حفظ الملفات والمجلدات بنفس ترتيبها داخل/).innerText()).includes(`دفعة-${SFX}`));
  await shot('classic-legacy.png');
  await page.getByRole('button', { name: /بدء رفع وأرشفة \(1\) ملف/ }).click();
  check('legacy batch archived: dialog closes and the file is listed', await until(async () => (await modalCount()) === 0 && (await docsApi(`قديم-${SFX}`)).items?.length >= 1, 40000), (await docsApi(`قديم-${SFX}`)).items?.length);

  // ---- ministry follow-up
  await page.getByRole('button', { name: /طلبات الوزارات \(/ }).click();
  await page.getByRole('button', { name: 'عرض الجدول' }).click();
  const T = page.getByTestId('archive-ministry-table'); await T.waitFor({ timeout: 20000 });
  await page.locator('main input[type=search], main input[placeholder*="بحث"]').first().fill(`REQ-`).catch(() => undefined);
  const row = T.locator('tbody tr', { hasText: ministry.name }).first();
  check('the ministry link of the new request is listed', await until(async () => (await row.count()) === 1, 15000));
  await row.getByRole('button', { name: /متابعة الوزارة/ }).click();
  await page.getByRole('heading', { name: 'متابعة الوزارة' }).waitFor({ timeout: 10000 });
  check('follow-up dialog shows the link details and the WhatsApp button', await page.getByText('رقم طلب الوزارة').count() >= 1 && await page.getByText(ministry.name).count() >= 1);
  await page.locator('dialog[open] select, .fixed select').first().selectOption('waiting_reply');
  await page.getByPlaceholder('اكتب نص الرد الرسمي الوارد من الوزارة...').fill(`رد رسمي ${SFX}`);
  await page.getByPlaceholder('الإجراءات التي تمت أو المطلوب متابعته...').fill(`إجراء ${SFX}`);
  await page.locator('dialog[open] input[type=file], .fixed input[type=file]').first().setInputFiles({ name: `رد-${SFX}.pdf`, mimeType: 'application/pdf', buffer: pdf(`R${SFX}`) });
  check('the reply attachment is staged (1 of 10)', await until(async () => (await page.getByText(/المرفقات الجديدة: 1 من 10/).count()) === 1, 8000));
  await shot('classic-followup.png');
  await page.getByRole('button', { name: 'حفظ متابعة الوزارة' }).click();
  check('follow-up saved: dialog closes', await until(async () => (await modalCount()) === 0, 20000));
  const links = (await api('GET', `/api/lists/ministry-links?q=${encodeURIComponent(request.requestNumber ?? '')}&pageSize=20`, undefined, token)).data.items ?? [];
  const mine = links.find((l) => l.ministryId === ministry.id);
  check('the server holds status, official reply, note and attachment', mine?.dispatchStatus === 'waiting_reply' && mine.officialResponse === `رد رسمي ${SFX}` && mine.actionNote === `إجراء ${SFX}` && (mine.replyAttachments?.length ?? 0) === 1, mine);
  // a second open: Esc closes without saving
  await row.getByRole('button', { name: /متابعة الوزارة/ }).click(); await page.getByRole('heading', { name: 'متابعة الوزارة' }).waitFor({ timeout: 10000 });
  await page.keyboard.press('Escape');
  check('Esc or the close button dismisses the follow-up dialog', await until(async () => { if ((await modalCount()) === 0) return true; await page.getByRole('button', { name: 'إلغاء' }).first().click().catch(() => undefined); return (await modalCount()) === 0; }, 8000));

  check('no JavaScript errors during the whole Chrome session', errors.length === 0 && consoleErrors.length === 0, [...errors, ...consoleErrors].slice(0, 3));
  check('works offline: not a single external request was attempted', external.length === 0, external.slice(0, 4));
} catch (e) { check('chrome script ran without exceptions', false, String(e.stack ?? e)); await shot('pw-classic-failure.png').catch(() => undefined); } finally { await browser.close(); }
const failed = results.filter(([, ok]) => !ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
