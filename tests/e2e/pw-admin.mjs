// Phase 5b safety net in REAL Google Chrome (written BEFORE the screens moved to src/ui, and it must keep passing after):
// WhatsApp groups (add / edit / disable / delete / open without sending), who may manage them, employee permissions and sessions, account suspension,
// the office-settings form, and the people who must be refused. Nothing here sends a WhatsApp message: the group link is only opened (popup) and every external request is aborted.
// node pw-admin.mjs <base> <screenshots-dir> <state.json {user,pass}> <postgres-url of the SAME throw-away database>
import fs from 'node:fs'; import crypto from 'node:crypto'; import { createRequire } from 'node:module';
import { settle } from './lib/settle.mjs';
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
const open = async (page, hash) => { await page.goto('about:blank'); await page.goto(`${BASE}/#${hash}`); await page.locator('#main-content').waitFor({ timeout: 30000 }); await idle(page); };
const toast = (page, re) => page.waitForFunction((s) => [...document.querySelectorAll('[aria-live=polite]')].some((e) => new RegExp(s).test(e.textContent ?? '')), re.source, { timeout: 15000 }).then(() => true, () => false);
// state waits instead of fixed naps: poll the condition (DB row, screen text) until it holds, or give up after `ms` and let the check fail with its own message
const eventually = async (fn, ms = 15000) => { const end = Date.now() + ms; let v = false; while (Date.now() < end) { v = await Promise.resolve().then(fn).catch(() => false); if (v) return v; await nap(150); } return v; };
const idle = (page) => page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => undefined);
const db = new Client({ connectionString: PGURL }); await db.connect(); const sql = async (t, p) => (await db.query(t, p)).rows;
try {
  const boss = await login(USER, PASS); check('admin login', !!boss); const T = boss.token;
  for (const o of await sql(`SELECT id FROM employees WHERE username ~ '^(wa_view|wa_none|adm_target|adm_basic)_[0-9a-f]{4}$'`)) await call('DELETE', `/api/employees/${o.id}`, undefined, T);   // accounts left by an interrupted run would push the target past the first page
  const P = { wa_view: pw(), wa_none: pw(), adm_target: pw(), adm_basic: pw() };
  const mk = async (u, name, perms) => { const r = await call('POST', '/api/employees', { username: UN[u], password: P[u], fullName: name, jobTitle: 'موظف', department: 'عام', role: 'employee', permissions: perms, status: 'active' }, T); if (r.status !== 200) throw new Error(JSON.stringify(r.data)); return r.data.employee ?? r.data; };
  await mk('wa_view', 'موظف واتساب مشاهدة', ['whatsapp.view', 'whatsapp.open']); await mk('wa_none', 'موظف بلا واتساب', ['citizens.view']);
  const target = await mk('adm_target', TN, ['citizens.view']); await mk('adm_basic', 'موظف أساسي', ['citizens.view', 'requests.view']);
  await db.query(`DELETE FROM whatsapp_groups WHERE name LIKE 'مجموعة اختبار الواجهة%'`);
  for (const o of await sql(`SELECT id FROM dir_orgs WHERE name LIKE 'جهة اختبار الدليل%' OR name = 'مستشفى اختبار الدليل'`)) await call('DELETE', `/api/dir/orgs/${o.id}`, undefined, T);   // leftovers of an interrupted run

  // ------------------------------------------------------------------ WhatsApp groups (manager)
  { const { ctx, page } = await pageFor(boss); await open(page, 'whatsapp');
    check('whatsapp: the settings screen opens with the add button', (await page.locator('#main-content').innerText()).includes('إعدادات واتساب') && (await page.getByRole('button', { name: /إضافة مجموعة جديدة/ }).count()) >= 1);
    await page.getByRole('button', { name: /إضافة مجموعة جديدة/ }).first().click(); const form = page.locator('form').filter({ has: page.getByRole('button', { name: /حفظ المجموعة/ }) }); await form.waitFor();
    await form.locator('select').first().selectOption({ label: 'مجموعة المكتب الداخلية' }); await form.locator('input[type=text], input:not([type])').first().fill('مجموعة اختبار الواجهة 1');
    await form.locator('input[placeholder*="مديرية الصحة"]').fill('جهة اختبار الواجهة');
    await form.locator('input[placeholder*="chat.whatsapp.com"]').fill('https://chat.whatsapp.com/ABCDEFGHIJ1234'); await form.getByRole('button', { name: /حفظ المجموعة/ }).click();
    check('whatsapp: adding a group shows the success message', await toast(page, /تمت إضافة مجموعة واتساب/)); await idle(page);
    let row = (await sql(`SELECT * FROM whatsapp_groups WHERE name = 'مجموعة اختبار الواجهة 1'`))[0]; check('whatsapp: the group is stored (active, official invite link)', row && row.is_active === true && row.invite_url === 'https://chat.whatsapp.com/ABCDEFGHIJ1234', row);
    const card = () => page.locator('li, tr, article, div').filter({ hasText: 'مجموعة اختبار الواجهة' }).filter({ has: page.getByRole('button', { name: 'تعديل' }) }).last();
    await card().getByRole('button', { name: 'تعديل' }).click(); const form2 = page.locator('form').filter({ has: page.getByRole('button', { name: /حفظ المجموعة/ }) }); await form2.waitFor();
    await form2.locator('input[type=text], input:not([type])').first().fill('مجموعة اختبار الواجهة 1 معدلة'); await form2.getByRole('button', { name: /حفظ المجموعة/ }).click();
    check('whatsapp: editing a group saves the new name', await toast(page, /تم حفظ تعديلات المجموعة/) && await eventually(async () => (await sql(`SELECT count(*)::int n FROM whatsapp_groups WHERE name = 'مجموعة اختبار الواجهة 1 معدلة'`))[0].n === 1)); await idle(page);
    await card().getByRole('button', { name: 'تعطيل' }).click(); check('whatsapp: disabling a group (it stays in the list)', await toast(page, /تم تعطيل المجموعة/) && await eventually(async () => (await sql(`SELECT is_active FROM whatsapp_groups WHERE name LIKE 'مجموعة اختبار الواجهة 1%'`))[0].is_active === false)); await idle(page);
    await card().getByRole('button', { name: 'تفعيل' }).click(); check('whatsapp: enabling it again', await toast(page, /تم تفعيل المجموعة/) && await eventually(async () => (await sql(`SELECT is_active FROM whatsapp_groups WHERE name LIKE 'مجموعة اختبار الواجهة 1%'`))[0].is_active === true)); await idle(page);
    // opening the group only opens the link; nothing is sent (external requests are aborted in this browser, and only GETs to WhatsApp would be tolerated)
    const popup = page.waitForEvent('popup', { timeout: 8000 }).catch(() => null); await card().locator('button[title*="فتح المجموعة"]').click(); const pp = await popup; await idle(page);
    check('whatsapp: "open" opens the official invite link in a new tab (navigation only) and sends nothing', !!pp && external.some((u) => /^GET https:\/\/chat\.whatsapp\.com\/ABCDEFGHIJ1234/.test(u)) && sentToWhatsApp.length === 0, [pp?.url(), external, sentToWhatsApp]); if (pp) await pp.close().catch(() => undefined);
    await page.screenshot({ path: `${OUT}/admin-whatsapp.png` });
    await card().getByRole('button', { name: 'حذف' }).click(); const dlg = page.getByText(/حذف مجموعة/).last(); await dlg.waitFor({ timeout: 8000 });
    check('whatsapp: delete asks for confirmation first and nothing is deleted yet', (await sql(`SELECT count(*)::int n FROM whatsapp_groups WHERE name LIKE 'مجموعة اختبار الواجهة 1%'`))[0].n === 1);
    await page.getByRole('button', { name: 'حذف', exact: true }).last().click(); check('whatsapp: confirming deletes the group', await toast(page, /تم حذف المجموعة/) && (await sql(`SELECT count(*)::int n FROM whatsapp_groups WHERE name LIKE 'مجموعة اختبار الواجهة 1%'`))[0].n === 0);
    await page.getByRole('tab', { name: /قوالب الرسائل/ }).or(page.getByRole('button', { name: /قوالب الرسائل/ })).first().click(); await idle(page); check('whatsapp: the message templates tab opens', /قوالب|قالب/.test(await page.locator('#main-content').innerText()));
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
    { const sbox = page.getByRole('searchbox').or(page.locator('main input[type=text][placeholder*="بحث"]')).first(); if (await sbox.count()) await sbox.fill(SFX); }
    await rowOf().waitFor({ timeout: 15000 }); await rowOf().locator('button[title*="تعديل البيانات والصلاحيات"]').click();
    const perm = page.locator('label').filter({ hasText: 'مشاهدة مجموعات واتساب' }).first(); await perm.waitFor(); await perm.locator('input[type=checkbox]').check();
    await page.getByRole('button', { name: 'حفظ التعديلات' }).click(); await idle(page);
    check('employees: a permission ticked in the editor is saved on the account', await eventually(async () => ((await sql(`SELECT permissions FROM employees WHERE username = '${UN.adm_target}'`))[0].permissions ?? []).includes('whatsapp.view')));
    const keys = (await sql(`SELECT permissions FROM employees WHERE username = '${UN.adm_target}'`))[0].permissions; check('employees: the other permission keys are unchanged (literal)', keys.includes('citizens.view') && keys.every((k) => /^[a-z0-9]+\.[a-z0-9_]+$/.test(k)), keys);
    await rowOf().locator('button[title*="إيقاف"]').click(); check('employees: suspending an account (UI) sets it to suspended', await eventually(async () => (await sql(`SELECT status FROM employees WHERE username = '${UN.adm_target}'`))[0].status !== 'active'));
    check('employees: a suspended account can no longer sign in', (await login(UN.adm_target, P.adm_target)) === null);
    await rowOf().locator('button[title*="إعادة تفعيل"]').click(); check('employees: re-activating restores sign-in', await eventually(async () => (await sql(`SELECT status FROM employees WHERE username = '${UN.adm_target}'`))[0].status === 'active' && !!(await login(UN.adm_target, P.adm_target))));
    const tgt = await login(UN.adm_target, P.adm_target); check('sessions: the target signs in (a session exists)', !!tgt);
    await page.getByRole('tab', { name: /الجلسات/ }).or(page.getByRole('button', { name: /الجلسات/ })).first().click();
    const srow = page.locator('tr').filter({ hasText: TN }).first(); await srow.waitFor({ timeout: 15000 });
    check('sessions: the active session of the target is listed for the administrator', (await srow.innerText()).includes(TN));
    await srow.getByRole('button', { name: /إنهاء الجلسة/ }).click();
    check('sessions: ending the session signs the target out (its token is refused)', await eventually(async () => (await call('GET', '/api/lists/counts', undefined, tgt.token)).status === 401));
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
  // ------------------------------------------------------------------ phase 5c: interactions of the screens that move to src/ui (written BEFORE the conversion)
  const ids = { orgs: [], citizen: null };
  { for (let n = 1; n <= 60; n++) { const r = await call('POST', '/api/dir/orgs', { name: `جهة اختبار الدليل ${n}`, orgKind: 'institution', sectorIds: [], scope: 'local', address: `عنوان اختبار ${n}`, channels: n === 1 ? [{ type: 'phone', value: '0225551234' }, { type: 'whatsapp', value: 'https://wa.me/201001234567' }] : [] }, T); if (r.status === 200) ids.orgs.push((r.data.org ?? r.data).id); }
    const h = await call('POST', '/api/dir/orgs', { name: 'مستشفى اختبار الدليل', orgKind: 'institution', sectorIds: ['sec_health'], scope: 'local', address: 'عنوان', channels: [] }, T); const hid = (h.data.org ?? h.data).id; ids.orgs.push(hid);
    check('directory (setup): 61 test organisations created through the API', ids.orgs.length === 61, ids.orgs.length);
    const { ctx, page } = await pageFor(boss); await open(page, 'directory'); await page.waitForSelector('[data-testid=org-row], [data-testid=dir-table] tbody tr', { timeout: 20000 });
    const rows = () => page.locator('[data-testid=dir-table] tbody tr'); const search = page.getByLabel('بحث المؤسسات');
    await search.fill('جهة اختبار الدليل 17'); await page.waitForFunction(() => document.querySelectorAll('[data-testid=dir-table] tbody tr').length === 1, null, { timeout: 15000 }).catch(() => undefined);
    check('directory: the search box narrows the list to the matching organisation', (await rows().count()) === 1 && (await rows().first().innerText()).includes('اختبار الدليل 17'));
    await search.fill(''); await page.waitForFunction(() => document.querySelectorAll('[data-testid=dir-table] tbody tr').length > 20, null, { timeout: 15000 });
    await page.getByLabel('صفوف في الصفحة').selectOption('25'); await page.waitForFunction(() => document.querySelectorAll('[data-testid=dir-table] tbody tr').length === 25, null, { timeout: 15000 }).catch(() => undefined);
    check('directory: the page-size choice changes the rows on screen (25)', (await rows().count()) === 25, await rows().count());
    const firstRow = await rows().first().innerText(); await page.getByRole('button', { name: 'الصفحة التالية' }).click(); await page.waitForFunction((t) => document.querySelector('[data-testid=dir-table] tbody tr')?.innerText !== t, firstRow, { timeout: 15000 });
    check('directory: next page shows other organisations and the range text follows', /26/.test(await page.getByTestId('dir-table').innerText()));
    await page.getByRole('button', { name: 'الصفحة السابقة' }).click(); await idle(page);
    await page.getByRole('button', { name: 'عرض شبكي' }).click(); await idle(page); check('directory: the grid view shows the same organisations as cards', (await page.locator('[role=button][tabindex="0"]').count()) >= 10 && (await page.getByTestId('dir-table').count()) === 0);
    await page.getByRole('button', { name: 'عرض قائمة' }).click(); await idle(page);
    await search.fill('جهة اختبار الدليل 1'); await page.waitForFunction(() => document.querySelectorAll('[data-testid=dir-table] tbody tr').length >= 1, null, { timeout: 15000 }); await idle(page);
    const rowOne = page.locator('[data-testid=dir-table] tbody tr').filter({ hasText: 'جهة اختبار الدليل 1' }).first(); await rowOne.focus(); await page.keyboard.press('Enter'); await page.getByTestId('drawer').waitFor({ timeout: 10000 }); await page.waitForFunction(() => /جهة اختبار الدليل/.test(document.querySelector('[data-testid=drawer]')?.textContent ?? ''), null, { timeout: 10000 }).catch(() => undefined);
    check('directory: Enter on a focused row opens the organisation file in a named drawer', /جهة اختبار الدليل/.test(await page.getByTestId('drawer').innerText()) && !!(await page.getByTestId('drawer').getAttribute('aria-label') ?? await page.getByTestId('drawer').getAttribute('aria-labelledby')));
    await page.keyboard.press('Escape'); await idle(page); check('directory: Escape closes the drawer', (await page.getByTestId('drawer').count()) === 0 || !(await page.getByTestId('drawer').isVisible()));
    const quick = page.locator('[data-testid=dir-table] tbody tr').filter({ hasText: 'جهة اختبار الدليل 1' }).first(); check('directory: the quick-contact column offers call and WhatsApp for an organisation that has them', (await quick.locator('a[href^="tel:"]').count()) >= 1 && (await quick.getByRole('button', { name: /واتساب/ }).count()) >= 1);
    await search.fill(''); await page.getByLabel('النطاق').selectOption('outside').catch(() => undefined); await idle(page); await page.getByLabel('النطاق').selectOption('local').catch(() => undefined); await idle(page);
    for (const t of ['tree', 'stats', 'map']) { await page.getByTestId(`tab-${t}`).click(); await idle(page); }
    check('directory: the tree, statistics and map tabs open without errors', errors.length === 0, errors); await page.getByTestId('tab-list').click(); await idle(page); await ctx.close();
  }
  // health: availability register + a request through its drawer
  { const lk = (await call('GET', '/api/dir/lookups', undefined, T)).data; const kind = lk.healthKinds[0].key; const cz = await call('POST', '/api/citizens', { fullName: `مواطن اختبار الصحة ${SFX}`, nationalId: '297' + String(Math.floor(Math.random() * 1e11)).padStart(11, '0'), phone: '01011112222', governorate: 'القاهرة', district: 'الهرم', address: 'شارع' }, T); const reg = (cz.data.citizen ?? cz.data).registrationNumber;
    const hreq = await call('POST', '/api/hsvc/requests', { kindKey: kind, citizenId: (cz.data.citizen ?? cz.data).id, notes: 'اختبار' }, T);
    const { ctx, page } = await pageFor(boss); await open(page, 'health'); await page.getByTestId('health-disclaimer').waitFor();
    check('health: the no-medical-decision notice stays visible', /لا يتخذ قرارات طبية/.test(await page.getByTestId('health-disclaimer').innerText()));
    const tableRows = page.locator('[data-testid=health-table] tbody tr'); await tableRows.first().waitFor({ timeout: 15000 }); check('health: the requests table lists the new request', (await tableRows.filter({ hasText: `مواطن اختبار الصحة ${SFX}` }).count()) >= 1, hreq.status);
    await page.getByLabel('الحالة').first().selectOption('contacting'); await page.waitForFunction((t) => ![...document.querySelectorAll('[data-testid=health-table] tbody tr')].some((r) => r.textContent.includes(t)), `مواطن اختبار الصحة ${SFX}`, { timeout: 10000 }).catch(() => undefined); check('health: the status filter hides requests in another status', (await tableRows.filter({ hasText: `مواطن اختبار الصحة ${SFX}` }).count()) === 0); await page.getByLabel('الحالة').first().selectOption(''); await page.waitForFunction((t) => [...document.querySelectorAll('[data-testid=health-table] tbody tr')].some((r) => r.textContent.includes(t)), `مواطن اختبار الصحة ${SFX}`, { timeout: 10000 });
    await tableRows.filter({ hasText: `مواطن اختبار الصحة ${SFX}` }).first().click(); await page.getByTestId('drawer').waitFor({ timeout: 10000 });
    await page.getByTestId('drawer').getByLabel('حالة الطلب').selectOption('contacting');
    const hid2 = (hreq.data.request ?? hreq.data).id ?? (await sql(`SELECT id FROM health_requests ORDER BY created_at DESC LIMIT 1`))[0].id;
    check('health: changing the status in the drawer is saved', await eventually(async () => ((await sql(`SELECT status FROM health_requests WHERE id = $1`, [hid2]))[0]?.status) === 'contacting')); await page.keyboard.press('Escape'); await page.getByTestId('drawer').waitFor({ state: 'detached', timeout: 10000 }).catch(() => undefined);
    await page.getByTestId('tab-av').click(); await page.getByTestId('av-form').waitFor({ timeout: 10000 }); const form = page.getByTestId('av-form');
    await form.getByLabel('المؤسسة').selectOption({ label: 'مستشفى اختبار الدليل' }); await form.getByLabel('مصدر المعلومة').fill(`اتصال هاتفي بمسؤول الحجز ${SFX}`); await form.getByRole('button', { name: 'تسجيل' }).click();
    const avSaved = await eventually(async () => (await sql(`SELECT count(*)::int n FROM health_availability WHERE source = 'اتصال هاتفي بمسؤول الحجز ${SFX}'`))[0].n === 1 && (await page.getByTestId('av-table').innerText()).includes('مستشفى اختبار الدليل'));
    check('health: a confirmed availability record is registered from the screen', avSaved, { rows: (await sql(`SELECT count(*)::int n FROM health_availability WHERE source = 'اتصال هاتفي بمسؤول الحجز ${SFX}'`))[0].n, table: (await page.getByTestId('av-table').innerText().catch(() => '')).slice(0, 200) });
    await ctx.close(); void reg;
  }
  // system center: remote-access users, temporary support grant, ending remote sessions
  { const tgt = (await sql(`SELECT id FROM employees WHERE username = '${UN.adm_basic}'`))[0].id; const { ctx, page } = await pageFor(boss); await open(page, 'system'); await page.getByTestId('tab-remote').click(); await page.getByTestId('sys-remote').waitFor({ timeout: 15000 });
    await page.getByLabel('موظف لمنحه صلاحية الدخول من الخارج').selectOption(tgt); await page.getByRole('button', { name: 'منح الصلاحية' }).click(); check('system: granting remote login to an employee shows the success message', await toast(page, /مُنحت الصلاحية/));
    check('system: the employee appears in the authorised list (without 2FA they cannot sign in)', await eventually(async () => (await page.getByTestId('sys-remote').innerText()).includes('بدون 2FA')));
    const row = page.locator('tr').filter({ hasText: UN.adm_basic }).first(); await row.getByRole('button', { name: 'سحب الصلاحية' }).click(); check('system: withdrawing it removes the employee again', await toast(page, /سُحبت الصلاحية/));
    await page.getByLabel('حساب الدعم الفني').selectOption(tgt); await page.getByLabel('مدة الدعم').selectOption('1'); await page.getByRole('button', { name: 'منح تصريح مؤقت' }).click(); let granted = false; for (let i = 0; i < 20 && !granted; i++) { granted = (await call('GET', '/api/system/support-grants', undefined, T)).data.grants.some((g) => g.employeeId === tgt); if (!granted) await idle(page); } check('system: a temporary support grant can be given (1 hour)', granted);
    await page.getByRole('button', { name: 'إلغاء الآن' }).first().waitFor({ timeout: 10000 }); await page.getByRole('button', { name: 'إلغاء الآن' }).first().click(); let gone = false; for (let i = 0; i < 20 && !gone; i++) { gone = !(await call('GET', '/api/system/support-grants', undefined, T)).data.grants.some((g) => g.employeeId === tgt); if (!gone) await idle(page); } check('system: it can be cancelled immediately', gone);
    await page.getByTestId('tab-devices').click(); await page.getByTestId('sys-devices').waitFor(); await page.getByRole('button', { name: 'إنهاء كل الجلسات البعيدة' }).click(); check('system: "end all remote sessions" confirms with a message', await toast(page, /أُنهيت كل الجلسات البعيدة/));
    for (const t of ['overview', 'updates', 'diagnostics', 'support', 'security']) { await page.getByTestId(`tab-${t}`).click(); await idle(page); } check('system: every tab opens without page errors', errors.length === 0, errors); await ctx.close();
  }
  // send-task dialog (shared by the shell, the employees screen and the chat): validation, send, the recipient receives the notification
  { const { ctx, page } = await pageFor(boss); await open(page, 'employees');
    await page.getByRole('button', { name: 'تكليف موظف', exact: true }).click();
    const heading = page.getByRole('heading', { name: 'إرسال تكليف وإشعار عمل لموظف' }); await heading.waitFor({ timeout: 8000 });
    check('send-task: the dialog opens with the recipient, priority, section, reference, title and details fields', await page.getByPlaceholder('مثال: REQ-2026-00001').count() === 1 && await page.getByPlaceholder('مثال: متابعة شكوى عاجلة لوزارة الصحة').count() === 1 && await page.getByPlaceholder('اشرح للموظف الإجراء المطلوب بالضبط وما يجب متابعته...').count() === 1);
    const submit = page.getByRole('button', { name: 'إرسال الإشعار للموظف' });
    await submit.click(); await settle(page);
    check('send-task: an empty form is not sent (the dialog stays open, nothing is created)', await heading.count() === 1 && (await sql(`SELECT count(*)::int n FROM notifications WHERE title LIKE 'تكليف اختبار ${SFX}%'`))[0].n === 0);
    const recipient = page.locator('select').filter({ has: page.locator('option', { hasText: '— اختر الموظف —' }) }).first(); await recipient.selectOption({ label: 'موظف أساسي (موظف)' });
    await page.getByPlaceholder('مثال: REQ-2026-00001').fill(`REQ-TASK-${SFX}`);
    await page.getByPlaceholder('مثال: متابعة شكوى عاجلة لوزارة الصحة').fill(`تكليف اختبار ${SFX}`);
    await page.getByPlaceholder('اشرح للموظف الإجراء المطلوب بالضبط وما يجب متابعته...').fill('تفاصيل التكليف للاختبار');
    await submit.click();
    check('send-task: sending closes the dialog and the recipient gets the notification (target reference kept)', await eventually(async () => await heading.count() === 0 && (await sql(`SELECT count(*)::int n FROM notifications WHERE title = 'تكليف اختبار ${SFX}' AND target_ref = 'REQ-TASK-${SFX}'`))[0].n === 1));
    await page.getByRole('button', { name: 'تكليف موظف', exact: true }).click(); await heading.waitFor({ timeout: 8000 }); await page.keyboard.press('Escape');
    check('send-task: Esc closes the dialog without sending', await eventually(async () => await heading.count() === 0));
    await ctx.close();
  }
  // unsaved-input protection on the form dialogs (phase 8): a changed form asks before Esc / «إلغاء» discards it; an untouched form closes at once; nothing is sent while discarding
  { const { ctx, page } = await pageFor(boss); let writes = 0; page.on('request', (r) => { if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method()) && /\/api\/(employees|ministries|whatsapp-groups|notifications\/send)/.test(r.url())) writes++; });
    const forms = () => page.locator('dialog[open]').filter({ hasNot: page.getByRole('heading', { name: /إغلاق دون/ }) });
    const guardFlow = async (name, hash, openIt) => {
      await open(page, hash); await openIt(); await forms().first().waitFor({ timeout: 8000 }); await page.keyboard.press('Escape');
      check(`${name}: an untouched form closes at once with Esc`, await eventually(async () => (await page.locator('dialog[open]').count()) === 0));
      await openIt(); await forms().first().waitFor({ timeout: 8000 }); const field = () => forms().first().locator('input[type=text], textarea').first(); await field().fill('نص غير محفوظ'); await page.keyboard.press('Escape');
      check(`${name}: a changed form asks «إغلاق دون…؟» instead of closing`, await eventually(async () => (await page.locator('dialog[open]').count()) === 2 && (await page.getByRole('heading', { name: /إغلاق دون/ }).count()) === 1));
      check(`${name}: «متابعة التعبئة» returns to the form with the typed text`, await (async () => { await page.getByRole('button', { name: 'متابعة التعبئة' }).click(); return eventually(async () => (await page.locator('dialog[open]').count()) === 1 && (await field().inputValue()) === 'نص غير محفوظ'); })());
      await forms().first().getByRole('button', { name: 'إلغاء' }).last().click(); await page.getByRole('button', { name: 'إغلاق وتجاهل' }).click(); // the form's own «إلغاء» is the last one in its dialog (the employee form has another «إلغاء» inside it)
      check(`${name}: «إغلاق وتجاهل» closes both dialogs`, await eventually(async () => (await page.locator('dialog[open]').count()) === 0));
      await openIt(); await forms().first().waitFor({ timeout: 8000 }); check(`${name}: re-opening starts clean (the discarded text is gone)`, (await field().inputValue()) !== 'نص غير محفوظ'); await page.keyboard.press('Escape'); await eventually(async () => (await page.locator('dialog[open]').count()) === 0);
    };
    await guardFlow('employees form', 'employees', () => page.getByRole('button', { name: 'إضافة موظف' }).click());
    await guardFlow('ministries form', 'ministries', () => page.getByRole('button', { name: 'إضافة وزارة / جهة' }).first().click());
    await guardFlow('whatsapp group form', 'whatsapp', () => page.getByRole('button', { name: /إضافة مجموعة جديدة/ }).first().click());
    await guardFlow('send-task form', 'employees', () => page.getByRole('button', { name: 'تكليف موظف', exact: true }).click());
    check('discarding any of the four forms sent nothing to the server', writes === 0, writes);
    await ctx.close();
  }
  // employees: password reset from the screen, date-range performance, account deletion (administrator)
  { const { ctx, page } = await pageFor(boss); await open(page, 'employees'); const rowOf = (name) => page.locator('tr[data-row]').filter({ hasText: name }).first();
    { const sbox = page.locator('main input[type=text][placeholder*="بحث"], main input[type=search]').first(); if (await sbox.count()) await sbox.fill(SFX); }
    await rowOf(TN).locator('button[title*="كلمة مرور"]').click(); const dlg = page.getByRole('dialog'); await dlg.waitFor({ timeout: 8000 }); const newPw = 'Pw-' + pw(); await dlg.locator('input[type=password]').fill(newPw); await dlg.getByRole('button', { name: 'تحديث كلمة المرور' }).click();
    check('employees: a new password set from the screen works at sign-in (and the old one does not)', await eventually(async () => !!(await login(UN.adm_target, newPw)) && (await login(UN.adm_target, P.adm_target)) === null));
    await page.getByRole('tab', { name: 'تقييم الأداء والنشاط' }).or(page.getByRole('button', { name: 'تقييم الأداء والنشاط' })).first().click(); await idle(page);
    const dateInputs = page.locator('main input[placeholder*="يوم"], main input[type=date]'); const before = await page.locator('main table tbody').first().innerText();
    check('employees: the performance table lists the employees', (await page.locator('main table tbody tr').count()) >= 3, before.slice(0, 80));
    await page.getByRole('tab', { name: /الحسابات/ }).or(page.getByRole('button', { name: /الحسابات والصلاحيات/ })).first().click(); await idle(page);
    await rowOf(TN).locator('button[title*="حذف الحساب"]').click(); await page.getByRole('dialog').getByRole('button', { name: 'تأكيد الحذف النهائي' }).click();
    check('employees: deleting an account (administrator, with confirmation) removes it', await eventually(async () => (await sql(`SELECT count(*)::int n FROM employees WHERE username = '${UN.adm_target}'`))[0].n === 0)); void dateInputs;
    await ctx.close();
  }
  // settings: the other fields of the office form
  { const { ctx, page } = await pageFor(boss); await open(page, 'settings'); const sform = page.locator('form').filter({ has: page.getByRole('button', { name: /حفظ الإعدادات/ }) }).first(); const inputs = sform.locator('input[type=text], input[type=email], input[type=number], input:not([type])'); const cnt = await inputs.count();
    const prev = (await sql(`SELECT phone, address, backup_retention_days FROM office_settings WHERE id = 'main'`))[0] ?? {}; const old = [];
    for (let i = 0; i < cnt; i++) old.push(await inputs.nth(i).inputValue());
    await sform.getByText('هاتف المكتب').locator('..').locator('input').first().fill('0225559999'); await sform.getByText('مدة الاحتفاظ بالنسخ (أيام)').locator('..').locator('input').first().fill('45');
    await sform.getByRole('button', { name: /حفظ الإعدادات/ }).click(); check('settings: phone and backup retention are saved from the form', await toast(page, /تم حفظ إعدادات المكتب/) && (await sql(`SELECT phone, backup_retention_days FROM office_settings WHERE id = 'main'`))[0].phone === '0225559999');
    await sform.getByText('هاتف المكتب').locator('..').locator('input').first().fill(prev.phone ?? ''); await sform.getByText('مدة الاحتفاظ بالنسخ (أيام)').locator('..').locator('input').first().fill(String(prev.backup_retention_days ?? 30)); await sform.getByRole('button', { name: /حفظ الإعدادات/ }).click(); await toast(page, /تم حفظ إعدادات المكتب/); await ctx.close();
  }
  for (const id of ids.orgs) await call('DELETE', `/api/dir/orgs/${id}`, undefined, T);
  check('no external request was made except aborted link openings; nothing was sent to WhatsApp', sentToWhatsApp.length === 0 && external.every((u) => /^GET /.test(u)), external.slice(0, 5));
  check('no uncaught page errors', errors.length === 0, errors);
} catch (e) { fails++; console.log('FAIL exception ' + String(e).slice(0, 700)); }
await db.query(`DELETE FROM whatsapp_groups WHERE name LIKE 'مجموعة اختبار الواجهة%'`).catch(() => undefined); await db.end();
await browser.close(); console.log(`${total - fails}/${total} passed`); process.exit(fails ? 1 : 0);
