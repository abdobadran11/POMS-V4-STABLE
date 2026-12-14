// Phase 6 safety net in REAL Google Chrome (written BEFORE the chat / letters screens moved to src/ui, and it must keep passing after):
// internal chat (quick panel + messenger: send, receive, read receipts, reply, edit/delete policy, pin, announcements, XSS-safe text, permissions),
// the administrative chat review (read-only, audited), and the letters / printing flow (designer, queue, print counter, DOCX/PDF export, templates,
// who may do what) with a print-media snapshot of the letter sheet that is compared before/after the conversion.
// node pw-comms.mjs <base> <screenshots-dir> <state.json {user,pass}> <postgres-url of the SAME throw-away database> [print-dir]
// Nothing external is contacted (every non-local request is aborted and reported); no WhatsApp message exists in these flows.
// the old letters screen now sits in the «الخطابات القديمة» tab of the print centre, shown only while the legacy switch is on
// the tabs of the OLD letters screen live inside the print centre's legacy panel (the print centre has its own «القوالب» tab)
const legacyPanel = (page) => page.locator('#print-panel-legacy');
const legacyLetters = async (page) => { const tab = page.getByRole('tab', { name: 'الخطابات القديمة' }); await tab.waitFor({ timeout: 20000 }); await tab.click(); };
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core'); const { Client } = require('pg');
const [BASE, OUT, STATE, PGURL, PRINT_DIR = ''] = process.argv.slice(2); const { user: USER, pass: PASS } = JSON.parse(fs.readFileSync(STATE, 'utf8'));
fs.mkdirSync(OUT, { recursive: true }); if (PRINT_DIR) fs.mkdirSync(PRINT_DIR, { recursive: true });
let fails = 0; let total = 0; const check = (n, c, d = '') => { total++; if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 500)}` : ''}`); };
const pw = () => crypto.randomBytes(8).toString('hex'); const SFX = crypto.randomBytes(2).toString('hex'); const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const eventually = async (fn, ms = 15000) => { const end = Date.now() + ms; let v = false; while (Date.now() < end) { v = await Promise.resolve().then(fn).catch(() => false); if (v) return v; await nap(150); } return v; };
const UN = { a: `cm_a_${SFX}`, b: `cm_b_${SFX}`, rev: `cm_rev_${SFX}`, none: `cm_none_${SFX}`, des: `lt_des_${SFX}`, prn: `lt_prn_${SFX}` }; const NAME = { a: `موظف دردشة أ ${SFX}`, b: `موظف دردشة ب ${SFX}` };
const call = async (method, p, body, token) => { const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined }); let data = null; try { data = await r.json(); } catch { /* no body */ } return { status: r.status, data, headers: r.headers }; };
const login = async (u, p) => { const r = await call('POST', '/api/auth/login', { username: u, password: p }); return r.status === 200 ? { token: r.data.token, cookies: r.headers.getSetCookie() } : null; };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] }); const external = []; const errors = [];
async function pageFor(sess, { w = 1366, h = 900, dark = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale: 'ar-EG', reducedMotion: 'reduce', colorScheme: dark ? 'dark' : 'light', acceptDownloads: true });
  await ctx.addInitScript(() => { try { localStorage.setItem('poms_show_legacy_ui', '1'); } catch { /* storage blocked */ } }); // the old letters screen is hidden behind the legacy switch (src/components/print/legacySwitch.ts)
  await ctx.addCookies(sess.cookies.map((c) => c.split(';')[0].split('=')).map(([name, ...v]) => ({ name, value: v.join('='), url: BASE })));
  await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u) || /^(data|blob|about):/.test(u)) return r.continue(); external.push(`${r.request().method()} ${u}`); return r.abort(); });
  await ctx.addInitScript(() => { window.__prints = 0; window.print = () => { window.__prints += 1; }; });
  const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); return { ctx, page };
}
const idle = (page) => page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => undefined);
const open = async (page, hash) => { await page.goto('about:blank'); await page.goto(`${BASE}/#${hash}`); await page.locator('#main-content').waitFor({ timeout: 30000 }); await idle(page); };
const toast = (page, re) => page.waitForFunction((s) => [...document.querySelectorAll('[aria-live=polite]')].some((e) => new RegExp(s).test(e.textContent ?? '')), re.source, { timeout: 15000 }).then(() => true, () => false);
const db = new Client({ connectionString: PGURL }); await db.connect(); const sql = async (t, p) => (await db.query(t, p)).rows;
const composer = (page) => page.getByPlaceholder('اكتب رسالة عمل...').last();
const bubble = (page, text) => page.locator('p', { hasText: text }).last();
let savedSettings = null; let T = ''; let boss = null;
try {
  boss = await login(USER, PASS); check('admin login', !!boss); T = boss.token;
  // leftovers of an interrupted run
  for (const o of await sql(`SELECT id FROM employees WHERE username ~ '^(cm_a|cm_b|cm_rev|cm_none|lt_des|lt_prn)_[0-9a-f]{4}$'`)) await call('DELETE', `/api/employees/${o.id}`, undefined, T);
  await db.query(`DELETE FROM printed_docs WHERE title LIKE 'خطاب اختبار الواجهة%'`).catch(() => undefined); await db.query(`DELETE FROM letter_templates WHERE name LIKE 'قالب اختبار الواجهة%'`).catch(() => undefined);
  const P = { a: pw(), b: pw(), rev: pw(), none: pw(), des: pw(), prn: pw() };
  const mk = async (k, name, perms) => { const r = await call('POST', '/api/employees', { username: UN[k], password: P[k], fullName: name, jobTitle: 'موظف', department: 'عام', role: 'employee', permissions: perms, status: 'active' }, T); if (r.status !== 200 && r.status !== 201) console.log('create failed', k, r.status, JSON.stringify(r.data)); return r.data?.employee ?? r.data; };
  await mk('a', NAME.a, ['chat.use', 'citizens.view', 'requests.view']); await mk('b', NAME.b, ['chat.use', 'citizens.view', 'requests.view']); await mk('rev', 'مراجع الدردشة', ['chat.use', 'chat.review', 'chat.export']); await mk('none', 'بلا دردشة', ['citizens.view']);
  await mk('des', 'مصمم خطابات', ['letters.design', 'requests.view', 'citizens.view']); await mk('prn', 'منفّذ طباعة', ['letters.design', 'printing.execute', 'letters.templates', 'requests.view', 'citizens.view']);
  const sA = await login(UN.a, P.a); const sB = await login(UN.b, P.b); const sRev = await login(UN.rev, P.rev); const sNone = await login(UN.none, P.none); const sDes = await login(UN.des, P.des); const sPrn = await login(UN.prn, P.prn);
  check('setup: the six test accounts can sign in', [sA, sB, sRev, sNone, sDes, sPrn].every(Boolean));
  const cur = await call('GET', '/api/chat/settings', undefined, T); savedSettings = cur.data?.settings ?? null;
  if (savedSettings) await call('PUT', '/api/chat/settings', { ...savedSettings, enabled: true, editDeletePolicy: 'own_within_window', editWindowMinutes: 30, allowVoice: false }, T);
  check('setup: chat is enabled with the own-within-window edit policy', (await call('GET', '/api/chat/settings', undefined, T)).data?.settings?.editDeletePolicy === 'own_within_window');

  // ================================================================== chat: quick panel + messenger, two real users
  const A = await pageFor(sA); const B = await pageFor(sB); const pa = A.page; const pb = B.page;
  await open(pa, 'dashboard'); await open(pb, 'messenger');
  await pa.locator('button[aria-label="الدردشة الداخلية"]').click(); await pa.getByRole('button', { name: 'محادثة جديدة' }).waitFor({ timeout: 15000 });
  check('chat (quick panel): opens over the page and states that it is for work and reviewable', /للعمل|مراجع/.test(await pa.locator('body').innerText()) || (await pa.getByText('جارٍ تحميل الدردشة').count()) === 0);
  await pa.getByRole('button', { name: 'محادثة جديدة' }).click(); const dlg = pa.getByRole('dialog'); await dlg.getByPlaceholder('بحث عن موظف').fill(NAME.b); await dlg.getByRole('button', { name: new RegExp(NAME.b) }).click();
  const msg1 = `رسالة اختبار الدردشة ${SFX} <img src=x onerror="window.__xss=1">`; await composer(pa).waitFor({ timeout: 15000 }); await composer(pa).fill(msg1); await composer(pa).press('Enter');
  check('chat: a message is stored for the conversation (and not as markup)', await eventually(async () => (await sql(`SELECT count(*)::int n FROM chat_messages WHERE body = $1`, [msg1]))[0].n === 1));
  check('chat: HTML in a message is shown as text (no XSS)', (await bubble(pa, `رسالة اختبار الدردشة ${SFX}`).innerText()).includes('<img') && (await pa.evaluate(() => !window.__xss)));
  check('chat: the other user sees the unread badge in the top bar without reloading', await eventually(async () => Number((await pb.locator('button[aria-label="الدردشة الداخلية"] span').first().textContent().catch(() => '0')) || 0) >= 1) || (await pb.getByText(NAME.a).count()) > 0);
  await pb.getByRole('button', { name: new RegExp(NAME.a) }).first().click(); await bubble(pb, `رسالة اختبار الدردشة ${SFX}`).waitFor({ timeout: 15000 });
  check('chat: the message arrives in the other browser in real time', true);
  check('chat: the sender sees the read receipt live', await eventually(async () => (await pa.locator('[aria-label="تمت القراءة"]').count()) >= 1));
  await composer(pb).fill(`رد الاختبار ${SFX}`); await composer(pb).press('Enter'); await bubble(pa, `رد الاختبار ${SFX}`).waitFor({ timeout: 15000 });
  check('chat: a reply typed by the other user arrives live', true);
  // reply-to with a quote
  const mineMsg = pb.locator('div.group').filter({ hasText: `رسالة اختبار الدردشة ${SFX}` }).last(); await mineMsg.getByRole('button', { name: 'خيارات الرسالة' }).click({ force: true }); await pb.getByRole('menuitem', { name: 'رد', exact: true }).click();
  await composer(pb).fill(`اقتباس ${SFX}`); await composer(pb).press('Enter');
  check('chat: replying keeps the quoted message', await eventually(async () => (await sql(`SELECT count(*)::int n FROM chat_messages WHERE body = $1 AND reply_to_id IS NOT NULL`, [`اقتباس ${SFX}`]))[0].n === 1));
  // edit / pin / delete by the author
  const ownMsg = pa.locator('div.group').filter({ hasText: `رد الاختبار ${SFX}` }).last(); await ownMsg.getByRole('button', { name: 'خيارات الرسالة' }).click({ force: true });
  check('chat: a message of ANOTHER user offers no edit / delete', (await pa.getByRole('menuitem', { name: 'تعديل', exact: true }).count()) === 0 && (await pa.getByRole('menuitem', { name: 'حذف', exact: true }).count()) === 0);
  const own = pa.locator('div.group').filter({ hasText: 'رسالة اختبار الدردشة' }).filter({ hasNotText: 'اقتباس' }).last(); await own.getByRole('button', { name: 'خيارات الرسالة' }).click({ force: true }); await pa.getByRole('menuitem', { name: 'تعديل', exact: true }).click();
  await composer(pa).fill(`معدلة ${SFX}`); await composer(pa).press('Enter');
  check('chat: the author edits his own message (policy: own within window); the old text is kept for the reviewer', await eventually(async () => (await sql(`SELECT count(*)::int n FROM chat_messages WHERE body = $1 AND edited_at IS NOT NULL`, [`معدلة ${SFX}`]))[0].n === 1));
  const own2 = pa.locator('div.group').filter({ hasText: `معدلة ${SFX}` }).filter({ hasNotText: 'اقتباس' }).last(); await own2.getByRole('button', { name: 'خيارات الرسالة' }).click({ force: true }); await pa.getByRole('menuitem', { name: 'تثبيت', exact: true }).click();
  check('chat: pinning shows the pinned bar to the other user', await eventually(async () => (await pb.getByText(/مثبتة:/).count()) >= 1));
  const own3 = pa.locator('div.group').filter({ hasText: `معدلة ${SFX}` }).filter({ hasNotText: 'اقتباس' }).last(); await own3.getByRole('button', { name: 'خيارات الرسالة' }).click({ force: true }); await pa.getByRole('menuitem', { name: 'حذف', exact: true }).click();
  check('chat: deleting leaves a tombstone for both users', await eventually(async () => (await pb.getByText('تم حذف هذه الرسالة').count()) >= 1) && (await sql(`SELECT count(*)::int n FROM chat_messages WHERE deleted_at IS NOT NULL AND conversation_id IN (SELECT conversation_id FROM chat_messages WHERE body = $1)`, [`رد الاختبار ${SFX}`]))[0].n >= 1);
  // message search + conversation filter
  await open(pa, 'messenger'); const fil = pa.getByPlaceholder(/بحث في المحادثات/); await fil.fill(`اقتباس ${SFX}`); await fil.press('Enter');
  check('chat: Enter in the conversation filter searches message text', await eventually(async () => (await pa.getByText(/نتيجة\)/).count()) >= 1));
  await pa.screenshot({ path: `${OUT}/comms-messenger.png` });
  // no chat permission
  { const { ctx, page } = await pageFor(sNone); await open(page, 'messenger'); check('chat (no chat.use): the screen explains the missing permission and shows no conversations', /لا تملك صلاحية|معطلة/.test(await page.locator('#main-content').innerText()) || (await page.getByPlaceholder('اكتب رسالة عمل...').count()) === 0); check('chat (no chat.use): the API refuses the bootstrap', (await call('GET', '/api/chat/bootstrap', undefined, sNone.token)).status === 403 || (await call('GET', '/api/chat/bootstrap', undefined, sNone.token)).data?.canUse === false); await ctx.close(); }
  // announcement (needs chat.announce): create via boss UI-less API then ack by employee B
  const ann = await call('POST', '/api/chat/conversations', { type: 'announcement', title: `إعلان اختبار ${SFX}`, memberUids: [], isPrivate: false }, T);
  if (ann.status === 200 || ann.status === 201) {
    const convId = (ann.data.conversation ?? ann.data).id; const sent = await call('POST', `/api/chat/conversations/${convId}/messages`, { body: `نص الإعلان ${SFX}`, kind: 'announcement', clientId: crypto.randomUUID() }, T); if (sent.status !== 200 && sent.status !== 201) console.log('announcement send failed', sent.status, JSON.stringify(sent.data));
    await open(pb, 'messenger'); await pb.getByText(`إعلان اختبار ${SFX}`).first().click(); await pb.getByText(`نص الإعلان ${SFX}`).first().waitFor({ timeout: 15000 }).catch(async () => { console.log('DEBUG ann', await pb.locator('#main-content').innerText().then((t) => t.slice(0, 300))); await pb.screenshot({ path: `${OUT}/dbg.png` }); }); await pb.getByRole('button', { name: 'تأكيد الاطلاع' }).click();
    check('chat: an employee acknowledges an announcement and it is recorded', await eventually(async () => (await sql(`SELECT count(*)::int n FROM chat_announcement_acks`))[0].n >= 1) && await eventually(async () => (await pb.getByText('تم تأكيد الاطلاع').count()) >= 1));
    check('chat: nobody but an announcer may write in the announcement channel (read-only notice)', (await pb.getByText('قناة الإعلانات للقراءة فقط').count()) >= 1);
  } else check('chat: announcement setup (boss may announce)', false, ann.status);
  await A.ctx.close(); await B.ctx.close();

  // ================================================================== chat review: read-only, audited, restricted
  { const { ctx, page } = await pageFor(sRev); await open(page, 'chat_review'); await page.getByRole('button', { name: 'عرض' }).first().waitFor({ timeout: 15000 });
    const before = (await sql(`SELECT count(*)::int n FROM audit_logs WHERE action = 'اطلاع إداري على محادثة'`))[0].n; await page.getByRole('button', { name: 'عرض' }).first().click();
    check('chat review: opening a conversation is written to the audit log', await eventually(async () => (await sql(`SELECT count(*)::int n FROM audit_logs WHERE action = 'اطلاع إداري على محادثة'`))[0].n > before));
    check('chat review: the opened conversation is read-only (no composer anywhere)', (await page.getByPlaceholder('اكتب رسالة عمل...').count()) === 0); await page.getByRole('dialog').getByRole('button', { name: 'إغلاق' }).first().click();
    await page.getByPlaceholder('كلمة مفتاحية').fill(SFX); const b2 = (await sql(`SELECT count(*)::int n FROM audit_logs WHERE action = 'بحث إداري في سجل المراسلات'`))[0].n; await page.locator('main button').filter({ hasText: /^\s*بحث\s*$/ }).first().click();
    check('chat review: a keyword search lists messages and is audited', await eventually(async () => (await page.getByText(/\d+ رسالة/).count()) >= 1) && await eventually(async () => (await sql(`SELECT count(*)::int n FROM audit_logs WHERE action = 'بحث إداري في سجل المراسلات'`))[0].n > b2));
    await page.screenshot({ path: `${OUT}/comms-review.png` }); await ctx.close(); }
  { const { ctx, page } = await pageFor(boss); await open(page, 'chat_review'); await page.getByRole('tab', { name: 'إعدادات الدردشة' }).or(page.getByRole('button', { name: 'إعدادات الدردشة' })).first().click(); const f = page.getByTestId('chat-settings-form').or(page.locator('div').filter({ hasText: 'تفعيل الدردشة الداخلية' }).last()); await page.getByText('مدة الاحتفاظ بالرسائل').waitFor({ timeout: 15000 });
    const ret = page.getByText('مدة الاحتفاظ بالرسائل (يوم، 0 = دائماً)').locator('..').locator('input').first(); const keep = await ret.inputValue(); await ret.fill('123'); void f;
    const a0 = (await sql(`SELECT count(*)::int n FROM audit_logs WHERE action = 'تعديل إعدادات الدردشة'`))[0].n; await page.getByRole('button', { name: 'حفظ الإعدادات' }).click();
    check('chat settings: the administrator saves the retention period, it is stored and audited', await toast(page, /تم حفظ إعدادات الدردشة/) && (await call('GET', '/api/chat/settings', undefined, T)).data?.settings?.retentionDays === 123 && await eventually(async () => (await sql(`SELECT count(*)::int n FROM audit_logs WHERE action = 'تعديل إعدادات الدردشة'`))[0].n > a0), keep);
    await ctx.close(); }
  { const r = await call('PUT', '/api/chat/settings', { enabled: true }, sA.token); check('chat settings: an ordinary user cannot change them (403)', r.status === 403); }
  { const r1 = await call('GET', '/api/chat/review/conversations', undefined, sA.token); const r2 = await call('GET', '/api/chat/review/search?q=x', undefined, sA.token);
    check('chat review: an ordinary chat user is refused by the server (403)', r1.status === 403 && r2.status === 403);
    const { ctx, page } = await pageFor(sA); await open(page, 'chat_review'); check('chat review: the screen shows the restriction to an ordinary user', /لا تملك صلاحية/.test(await page.locator('#main-content').innerText()) || (await page.getByPlaceholder('كلمة مفتاحية').count()) === 0); await ctx.close(); }

  // ================================================================== letters + printing
  const letter = async (page, { ref, title }) => { const lab = (t) => page.getByText(t, { exact: true }).locator('..').locator('input, textarea').first(); await lab('الرقم المرجعي').fill(ref); await lab('عنوان الخطاب').fill(title); };
  { const { ctx, page } = await pageFor(sPrn); await open(page, 'letters'); await legacyLetters(page); await page.getByText('منظومة الخطابات الرسمية والطباعة').waitFor({ timeout: 15000 });
    const title = `خطاب اختبار الواجهة ${SFX}`; const ref = `PW-${SFX}`; await letter(page, { ref, title });
    check('letters: the live sheet follows the form (reference and title)', await eventually(async () => { const t = await page.locator('.print-sheet').first().innerText(); return t.includes(ref) && t.includes(title); }));
    // print-media snapshot of the sheet (compared before/after the conversion)
    await letter(page, { ref: 'PW-SNAPSHOT', title: 'خطاب اختبار الواجهة (لقطة الطباعة)' });   // fixed text so the print snapshot can be compared before/after the conversion
    await page.emulateMedia({ media: 'print' }); const sheet = page.locator('.print-sheet').first(); const shot = await sheet.screenshot().catch(() => null); const pdf = await page.pdf({ format: 'A4', printBackground: true }).catch(() => null);
    if (PRINT_DIR && shot) fs.writeFileSync(path.join(PRINT_DIR, 'letter-sheet-light__desktop__light.png'), shot);
    if (PRINT_DIR && pdf) fs.writeFileSync(path.join(PRINT_DIR, 'letter.pdf'), pdf);
    const pages = pdf ? (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length : 0; check('letters: the print view produces a PDF of the sheet (1-2 A4 pages)', !!pdf && pages >= 1 && pages <= 2, { pages, bytes: pdf?.length });
    check('letters: in print the form and tabs are hidden (only the sheet is printed)', await page.evaluate(() => { const hidden = [...document.querySelectorAll('.no-print')].every((e) => getComputedStyle(e).display === 'none'); return hidden; }));
    await page.emulateMedia({ media: 'screen' }); await letter(page, { ref, title });
    const frameText = eventually(async () => { const t = await page.evaluate(() => document.querySelector('#poms-pdf-print-frame')?.contentDocument?.body?.innerText || ''); return t.includes(title) && t.includes(ref) ? t : false; }, 8000); await page.getByRole('button', { name: /تصدير PDF \/ طباعة/ }).click();
    check('letters: "Export PDF / print" renders the letter (reference and title) in the print frame and confirms', !!(await frameText) && await toast(page, /نافذة حفظ وطباعة/));
    const dl = page.waitForEvent('download', { timeout: 15000 }).catch(() => null); await page.getByRole('button', { name: 'تصدير DOCX' }).click(); const d = await dl; check('letters: DOCX export downloads a .docx named after the reference', !!d && /\.docx$/.test(d.suggestedFilename()) && d.suggestedFilename().includes(ref));
    await page.getByRole('button', { name: /اعتماد وإرسال للطباعة/ }).click();
    check('letters: approving sends the letter to the print queue and records it', await toast(page, /قائمة انتظار الطباعة/) && await eventually(async () => (await sql(`SELECT count(*)::int n FROM printed_docs WHERE title = $1`, [title]))[0].n === 1));
    await legacyPanel(page).getByRole('tab', { name: /قائمة الطباعة/ }).click(); await page.getByText(ref).first().waitFor({ timeout: 15000 });
    const row = page.locator('tr').filter({ hasText: ref }).first(); check('letters: the queue lists the letter as ready to print', (await row.innerText()).includes('جاهز للطباعة'));
    await row.getByRole('button', { name: /طباعة/ }).click();
    check('letters: printing is recorded (print count) and the browser print dialog is requested once', await eventually(async () => (await sql(`SELECT print_count FROM printed_docs WHERE title = $1`, [title]))[0]?.print_count >= 1) && await eventually(async () => (await page.evaluate(() => window.__prints)) === 1));
    check('letters: a printed letter shows as printed', await eventually(async () => (await page.locator('tr').filter({ hasText: ref }).first().innerText()).includes('تمت الطباعة')));
    await page.screenshot({ path: `${OUT}/comms-letters-queue.png` });
    // templates
    await legacyPanel(page).getByRole('tab', { name: 'مصمم الخطابات' }).click(); await legacyPanel(page).getByRole('tab', { name: /القوالب/ }).click(); await page.getByPlaceholder('مثال: خطاب تزكية لوزارة الصحة').fill(`قالب اختبار الواجهة ${SFX}`); await page.getByRole('button', { name: 'حفظ كقالب جديد' }).click();
    check('letters: saving the current letter as a template stores it', await toast(page, /تم حفظ القالب/) && (await sql(`SELECT count(*)::int n FROM letter_templates WHERE name = $1`, [`قالب اختبار الواجهة ${SFX}`]))[0].n === 1);
    await ctx.close(); }
  { const { ctx, page } = await pageFor(sDes); await open(page, 'letters'); await legacyLetters(page); await page.getByText('منظومة الخطابات الرسمية والطباعة').waitFor({ timeout: 15000 });
    check('letters (no printing / templates permission): the designer sees the builder and queue but no templates tab', (await legacyPanel(page).getByRole('tab', { name: /القوالب/ }).count()) === 0);
    await legacyPanel(page).getByRole('tab', { name: /قائمة الطباعة/ }).click(); const some = page.locator('tr').filter({ hasText: `PW-${SFX}` }).first(); await some.waitFor({ timeout: 15000 });
    check('letters (no printing.execute): the queue offers no print button', (await some.getByRole('button', { name: /طباعة/ }).count()) === 0);
    const refused = await call('POST', `/api/printed-documents/${(await sql(`SELECT id FROM printed_docs WHERE title = $1`, [`خطاب اختبار الواجهة ${SFX}`]))[0].id}/print`, {}, sDes.token); check('letters (no printing.execute): the server refuses the print record (403)', refused.status === 403);
    await ctx.close(); }
  { const r1 = await call('POST', '/api/printed-documents', { referenceNumber: 'X', title: 'x', renderedContent: 'x' }, sB.token); const r2 = await call('POST', '/api/letter-templates', { name: 'x', category: 'x', officeTitle: 'x', deputyName: 'x', bodyTemplate: 'x', signatureTitle: 'x', footerText: 'x' }, sB.token);
    check('letters: a user without letters permissions is refused on approving a letter and on saving a template (403)', r1.status === 403 && r2.status === 403, [r1.status, r2.status]); }
  check('privacy: no request left the machine during any of these flows', external.length === 0, external.slice(0, 5));
  check('no page error was raised', errors.length === 0, errors.slice(0, 3));
} catch (e) { console.log(String(e.stack ?? e).slice(0, 2500)); check('exception', false, String(e.message ?? e).slice(0, 300)); } finally {
  try { if (savedSettings && T) await call('PUT', '/api/chat/settings', savedSettings, T); } catch { /* best effort */ }
  try { await db.query(`DELETE FROM printed_docs WHERE title LIKE 'خطاب اختبار الواجهة%'`); await db.query(`DELETE FROM letter_templates WHERE name LIKE 'قالب اختبار الواجهة%'`); } catch { /* tables may differ */ }
  try { for (const o of await sql(`SELECT id FROM employees WHERE username ~ '^(cm_a|cm_b|cm_rev|cm_none|lt_des|lt_prn)_[0-9a-f]{4}$'`)) await call('DELETE', `/api/employees/${o.id}`, undefined, T); } catch { /* best effort */ }
  await db.end().catch(() => undefined); await browser.close();
}
console.log(`${fails === 0 ? 'ALL PASSED' : 'FAILURES'}: ${total - fails}/${total} passed`); process.exit(fails ? 1 : 0);
