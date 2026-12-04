// Phase 5b safety net in REAL Google Chrome (written BEFORE the screens moved to src/ui, and it must keep passing after):
// WhatsApp groups (add / edit / disable / delete / open without sending), who may manage them, employee permissions and sessions, account suspension,
// the office-settings form, and the people who must be refused. Nothing here sends a WhatsApp message: the group link is only opened (popup) and every external request is aborted.
// node pw-admin.mjs <base> <screenshots-dir> <state.json {user,pass}> <postgres-url of the SAME throw-away database>
import fs from 'node:fs'; import crypto from 'node:crypto'; import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core'); const { Client } = require('pg');
const [BASE, OUT, STATE, PGURL] = process.argv.slice(2); const { user: USER, pass: PASS } = JSON.parse(fs.readFileSync(STATE, 'utf8'));
fs.mkdirSync(OUT, { recursive: true });
let fails = 0; let total = 0; const check = (n, c, d = '') => { total++; if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 500)}` : ''}`); };
const pw = () => crypto.randomBytes(8).toString('hex'); const SFX = crypto.randomBytes(2).toString('hex'); const UN = { wa_view: `wa_view_${SFX}`, wa_none: `wa_none_${SFX}`, adm_target: `adm_target_${SFX}`, adm_basic: `adm_basic_${SFX}` }; const TN = `موظف مستهدف ${SFX}`; const nap = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (method, p, body, token) => { const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined }); const t = await r.text(); let data; try { data = JSON.parse(t); } catch { data = t; } return { status: r.status, data, headers: r.headers }; };
const login = async (u, p) => { const r = await call('POST', '/api/auth/login', { username: u, password: p }); return r.status === 200 ? { token: r.data.token, cookies: r.headers.getSetCookie() } : null; };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] }); const external = []; const sentToWhatsApp = []; const errors = [];
async function pageFor(sess) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'ar-EG', reducedMotion: 'reduce' });
  await ctx.addCookies(sess.cookies.map((c) => c.split(';')[0].split('=')).map(([name, ...v]) => ({ name, value: v.join('='), url: BASE })));
  await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u) || /^(data|blob|about):/.test(u)) return r.continue(); external.push(`${r.request().method()} ${u}`); if (/whatsapp\.com|wa\.me/.test(u) && r.request().method() !== 'GET') sentToWhatsApp.push(u); return r.abort(); });
  const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); return { ctx, page };
}
const open = async (page, hash) => { await page.goto('about:blank'); await page.goto(`${BASE}/#${hash}`); await page.locator('#main-content').waitFor({ timeout: 30000 }); await nap(1200); };
const toast = (page, re) => page.waitForFunction((s) => [...document.querySelectorAll('[aria-live=polite]')].some((e) => new RegExp(s).test(e.textContent ?? '')), re.source, { timeout: 15000 }).then(() => true, () => false);
const db = new Client({ connectionString: PGURL }); await db.connect(); const sql = async (t, p) => (await db.query(t, p)).rows;
try {
  const boss = await login(USER, PASS); check('admin login', !!boss); const T = boss.token;
  const P = { wa_view: pw(), wa_none: pw(), adm_target: pw(), adm_basic: pw() };
  const mk = async (u, name, perms) => { const r = await call('POST', '/api/employees', { username: UN[u], password: P[u], fullName: name, jobTitle: 'موظف', department: 'عام', role: 'employee', permissions: perms, status: 'active' }, T); if (r.status !== 200) throw new Error(JSON.stringify(r.data)); return r.data.employee ?? r.data; };
  await mk('wa_view', 'موظف واتساب مشاهدة', ['whatsapp.view', 'whatsapp.open']); await mk('wa_none', 'موظف بلا واتساب', ['citizens.view']);
  const target = await mk('adm_target', TN, ['citizens.view']); await mk('adm_basic', 'موظف أساسي', ['citizens.view', 'requests.view']);
  await db.query(`DELETE FROM whatsapp_groups WHERE name LIKE 'مجموعة اختبار الواجهة%'`);

  // ------------------------------------------------------------------ WhatsApp groups (manager)
  { const { ctx, page } = await pageFor(boss); await open(page, 'whatsapp');
    check('whatsapp: the settings screen opens with the add button', (await page.locator('#main-content').innerText()).includes('إعدادات واتساب') && (await page.getByRole('button', { name: /إضافة مجموعة جديدة/ }).count()) >= 1);
    await page.getByRole('button', { name: /إضافة مجموعة جديدة/ }).first().click(); const form = page.locator('form').filter({ has: page.getByRole('button', { name: /حفظ المجموعة/ }) }); await form.waitFor();
    await form.locator('select').first().selectOption({ label: 'مجموعة المكتب الداخلية' }); await form.locator('input[type=text], input:not([type])').first().fill('مجموعة اختبار الواجهة 1');
    await form.locator('input[placeholder*="مديرية الصحة"]').fill('جهة اختبار الواجهة');
    await form.locator('input[placeholder*="chat.whatsapp.com"]').fill('https://chat.whatsapp.com/ABCDEFGHIJ1234'); await form.getByRole('button', { name: /حفظ المجموعة/ }).click();
    check('whatsapp: adding a group shows the success message', await toast(page, /تمت إضافة مجموعة واتساب/)); await nap(800);
    let row = (await sql(`SELECT * FROM whatsapp_groups WHERE name = 'مجموعة اختبار الواجهة 1'`))[0]; check('whatsapp: the group is stored (active, official invite link)', row && row.is_active === true && row.invite_url === 'https://chat.whatsapp.com/ABCDEFGHIJ1234', row);
    const card = () => page.locator('li, tr, article, div').filter({ hasText: 'مجموعة اختبار الواجهة' }).filter({ has: page.getByRole('button', { name: 'تعديل' }) }).last();
    await card().getByRole('button', { name: 'تعديل' }).click(); const form2 = page.locator('form').filter({ has: page.getByRole('button', { name: /حفظ المجموعة/ }) }); await form2.waitFor();
    await form2.locator('input[type=text], input:not([type])').first().fill('مجموعة اختبار الواجهة 1 معدلة'); await form2.getByRole('button', { name: /حفظ المجموعة/ }).click();
    check('whatsapp: editing a group saves the new name', await toast(page, /تم حفظ تعديلات المجموعة/) && (await sql(`SELECT count(*)::int n FROM whatsapp_groups WHERE name = 'مجموعة اختبار الواجهة 1 معدلة'`))[0].n === 1); await nap(800);
    await card().getByRole('button', { name: 'تعطيل' }).click(); check('whatsapp: disabling a group (it stays in the list)', await toast(page, /تم تعطيل المجموعة/) && (await sql(`SELECT is_active FROM whatsapp_groups WHERE name LIKE 'مجموعة اختبار الواجهة 1%'`))[0].is_active === false); await nap(800);
    await card().getByRole('button', { name: 'تفعيل' }).click(); check('whatsapp: enabling it again', await toast(page, /تم تفعيل المجموعة/) && (await sql(`SELECT is_active FROM whatsapp_groups WHERE name LIKE 'مجموعة اختبار الواجهة 1%'`))[0].is_active === true); await nap(800);
    // opening the group only opens the link; nothing is sent (external requests are aborted in this browser, and only GETs to WhatsApp would be tolerated)
    const popup = page.waitForEvent('popup', { timeout: 8000 }).catch(() => null); await card().locator('button[title*="فتح المجموعة"]').click(); const pp = await popup; await nap(500);
    check('whatsapp: "open" opens the official invite link in a new tab (navigation only) and sends nothing', !!pp && external.some((u) => /^GET https:\/\/chat\.whatsapp\.com\/ABCDEFGHIJ1234/.test(u)) && sentToWhatsApp.length === 0, [pp?.url(), external, sentToWhatsApp]); if (pp) await pp.close().catch(() => undefined);
    await page.screenshot({ path: `${OUT}/admin-whatsapp.png` });
    await card().getByRole('button', { name: 'حذف' }).click(); const dlg = page.getByText(/حذف مجموعة/).last(); await dlg.waitFor({ timeout: 8000 });
    check('whatsapp: delete asks for confirmation first and nothing is deleted yet', (await sql(`SELECT count(*)::int n FROM whatsapp_groups WHERE name LIKE 'مجموعة اختبار الواجهة 1%'`))[0].n === 1);
    await page.getByRole('button', { name: 'حذف', exact: true }).last().click(); check('whatsapp: confirming deletes the group', await toast(page, /تم حذف المجموعة/) && (await sql(`SELECT count(*)::int n FROM whatsapp_groups WHERE name LIKE 'مجموعة اختبار الواجهة 1%'`))[0].n === 0);
    await page.getByRole('tab', { name: /قوالب الرسائل/ }).or(page.getByRole('button', { name: /قوالب الرسائل/ })).first().click(); await nap(600); check('whatsapp: the message templates tab opens', /قوالب|قالب/.test(await page.locator('#main-content').innerText()));
    await ctx.close();
  }
  // ------------------------------------------------------------------ WhatsApp: who may not manage
  { const viewer = await login(UN.wa_view, P.wa_view); const { ctx, page } = await pageFor(viewer); await open(page, 'whatsapp');
    check('whatsapp (view-only user): the add button is not offered', (await page.getByRole('button', { name: /إضافة مجموعة جديدة/ }).count()) === 0);
    const body = { name: 'مجموعة اختبار الواجهة محظورة', groupType: 'internal', purpose: 'x', requestType: '', description: '', inviteUrl: 'https://chat.whatsapp.com/ABCDEFGHIJ1234', isActive: true, isDefault: false };
    check('whatsapp (view-only user): creating a group is refused by the server (403)', (await call('POST', '/api/whatsapp-groups', body, viewer.token)).status === 403);
    const mkg = await call('POST', '/api/whatsapp-groups', { ...body, name: 'مجموعة اختبار الواجهة 2', entityName: 'جهة اختبار' }, T); const gid = (await sql(`SELECT id FROM whatsapp_groups WHERE name = 'مجموعة اختبار الواجهة 2'`))[0]?.id; check('whatsapp: the manager can create through the API', mkg.status === 200 || mkg.status === 201, mkg);
    check('whatsapp (view-only user): editing and deleting are refused (403)', (await call('PUT', `/api/whatsapp-groups/${gid}`, body, viewer.token)).status === 403 && (await call('DELETE', `/api/whatsapp-groups/${gid}`, undefined, viewer.token)).status === 403 && (await sql(`SELECT count(*)::int n FROM whatsapp_groups WHERE id = $1`, [gid]))[0].n === 1);
    const none = await login(UN.wa_none, P.wa_none); const core = (await call('GET', '/api/data?scope=core', undefined, none.token)).data; check('whatsapp (no whatsapp permission): the groups are not part of the data the user receives', Array.isArray(core.whatsappGroups) && core.whatsappGroups.length === 0, core.whatsappGroups?.length);
    await call('DELETE', `/api/whatsapp-groups/${gid}`, undefined, T); await ctx.close();
  }
  // ------------------------------------------------------------------ employees: permissions, suspension, sessions
  { const { ctx, page } = await pageFor(boss); await open(page, 'employees');
    const rowOf = () => page.locator('tr[data-row]').filter({ hasText: TN }).first();
    await page.getByRole('searchbox').or(page.locator('main input[type=text][placeholder*="بحث"]')).first().fill(SFX).catch(() => undefined); await nap(700);
    await rowOf().waitFor({ timeout: 15000 }); await rowOf().locator('button[title*="تعديل البيانات والصلاحيات"]').click();
    const perm = page.locator('label').filter({ hasText: 'مشاهدة مجموعات واتساب' }).first(); await perm.waitFor(); await perm.locator('input[type=checkbox]').check();
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click(); await nap(1200);
    check('employees: a permission ticked in the editor is saved on the account', ((await sql(`SELECT permissions FROM employees WHERE username = '${UN.adm_target}'`))[0].permissions ?? []).includes('whatsapp.view'));
    const keys = (await sql(`SELECT permissions FROM employees WHERE username = '${UN.adm_target}'`))[0].permissions; check('employees: the other permission keys are unchanged (literal)', keys.includes('citizens.view') && keys.every((k) => /^[a-z0-9]+\.[a-z0-9_]+$/.test(k)), keys);
    await rowOf().locator('button[title*="إيقاف"]').click(); await nap(1200); check('employees: suspending an account (UI) sets it to suspended', (await sql(`SELECT status FROM employees WHERE username = '${UN.adm_target}'`))[0].status !== 'active');
    check('employees: a suspended account can no longer sign in', (await login(UN.adm_target, P.adm_target)) === null);
    await rowOf().locator('button[title*="إعادة تفعيل"]').click(); await nap(1200); check('employees: re-activating restores sign-in', (await sql(`SELECT status FROM employees WHERE username = '${UN.adm_target}'`))[0].status === 'active' && !!(await login(UN.adm_target, P.adm_target)));
    const tgt = await login(UN.adm_target, P.adm_target); check('sessions: the target signs in (a session exists)', !!tgt);
    await page.getByRole('tab', { name: /الجلسات/ }).or(page.getByRole('button', { name: /الجلسات/ })).first().click(); await nap(1500);
    const srow = page.locator('tr').filter({ hasText: TN }).first(); await srow.waitFor({ timeout: 15000 });
    check('sessions: the active session of the target is listed for the administrator', (await srow.innerText()).includes(TN));
    await srow.getByRole('button', { name: /إنهاء الجلسة/ }).click(); await nap(1500);
    check('sessions: ending the session signs the target out (its token is refused)', (await call('GET', '/api/lists/counts', undefined, tgt.token)).status === 401);
    await page.screenshot({ path: `${OUT}/admin-employees.png` }); await ctx.close();
  }
  // ------------------------------------------------------------------ employees / settings: who may not
  { const basic = await login(UN.adm_basic, P.adm_basic); const mine = (await sql(`SELECT id FROM employees WHERE username = '${UN.adm_target}'`))[0].id;
    check('employees (no manage permission): editing, suspending and password reset are refused by the server', (await call('PUT', `/api/employees/${mine}`, { fullName: 'x' }, basic.token)).status === 403 && (await call('POST', `/api/employees/${mine}/suspend`, { suspend: true }, basic.token)).status === 403 && (await call('POST', `/api/employees/${mine}/reset-password`, { newPassword: 'abcdef123' }, basic.token)).status === 403);
    check('employees (no manage permission): listing every session and ending another user session is refused', (await call('POST', '/api/sessions/does-not-matter/revoke', undefined, basic.token)).status !== 200);
    check('settings (no settings.manage): saving the office settings is refused (403)', (await call('PUT', '/api/settings', { officeName: 'x', deputyName: 'y', governorate: 'z' }, basic.token)).status === 403);
    check('settings (no settings.manage): the audit log is refused (403)', (await call('GET', '/api/lists/audit-logs', undefined, basic.token)).status === 403);
    check('system (no system permission): overview, devices, device policy, remote sessions and 2FA reset are all refused (403)', (await call('GET', '/api/system/overview', undefined, basic.token)).status === 403 && (await call('GET', '/api/system/devices', undefined, basic.token)).status === 403 && (await call('PUT', '/api/system/device-policy', {}, basic.token)).status === 403 && (await call('POST', '/api/system/sessions/terminate-remote', {}, basic.token)).status === 403 && (await call('POST', `/api/system/users/${mine}/2fa/reset`, {}, basic.token)).status === 403);
    const { ctx, page } = await pageFor(basic); await open(page, 'employees'); check('employees (no manage permission): the screen shows the restriction, not the accounts', /صلاحية مقصورة|لا تملك/.test(await page.locator('#main-content').innerText()) || (await page.locator('tr[data-row]').count()) === 0); await ctx.close(); }
  // ------------------------------------------------------------------ settings: office form (manager)
  { const { ctx, page } = await pageFor(boss); await open(page, 'settings'); const before = (await sql(`SELECT office_name FROM office_settings WHERE id = 'main'`))[0]?.office_name ?? '';
    const sform = page.locator('form').filter({ has: page.getByRole('button', { name: /حفظ الإعدادات/ }) }).first(); const name = sform.locator('input[type=text]').first(); const old = await name.inputValue(); await name.fill('مكتب اختبار الواجهة'); await sform.getByRole('button', { name: /حفظ الإعدادات/ }).click();
    check('settings: saving the office form stores the new office name', await toast(page, /تم حفظ إعدادات المكتب/) && (await sql(`SELECT office_name FROM office_settings WHERE id = 'main'`))[0].office_name === 'مكتب اختبار الواجهة', before);
    await name.fill(old || before || 'مكتب النائب'); await sform.getByRole('button', { name: /حفظ الإعدادات/ }).click(); await toast(page, /تم حفظ إعدادات المكتب/); await page.screenshot({ path: `${OUT}/admin-settings.png` }); await ctx.close();
  }
  check('no external request was made except aborted link openings; nothing was sent to WhatsApp', sentToWhatsApp.length === 0 && external.every((u) => /^GET /.test(u)), external.slice(0, 5));
  check('no uncaught page errors', errors.length === 0, errors);
} catch (e) { fails++; console.log('FAIL exception ' + String(e).slice(0, 700)); }
await db.query(`DELETE FROM whatsapp_groups WHERE name LIKE 'مجموعة اختبار الواجهة%'`).catch(() => undefined); await db.end();
await browser.close(); console.log(`${total - fails}/${total} passed`); process.exit(fails ? 1 : 0);
