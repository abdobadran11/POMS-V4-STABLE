// T03 missions in REAL Google Chrome: an employee requests, starts and closes a mission; a manager approves; RTL, mobile width (no sideways scroll, 44px touch targets),
// and an employee without the permission sees nothing. Synthetic data only.
//   node pw-missions.mjs <base> <screenshots-dir> <state.json>
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core');
const [BASE, OUT, STATE] = process.argv.slice(2); const admin = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 300)}` : ''}`); };
const hdr = (t) => ({ 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) });
const api = async (m, p, b, t) => { const r = await fetch(BASE + p, { method: m, headers: hdr(t), body: b ? JSON.stringify(b) : undefined }); return { status: r.status, data: await r.json().catch(() => ({})) }; };
const pw = () => crypto.randomBytes(8).toString('hex');
const wall = (ms) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; };
const boss = (await api('POST', '/api/auth/login', { username: admin.user, password: admin.pass })).data.token;
const mk = async (u, perms) => { const password = pw(); const r = await api('POST', '/api/employees', { username: u, password, fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role: 'employee', permissions: perms, status: 'active' }, boss); return { username: u, password, uid: (r.data.employee ?? r.data).uid }; };
const worker = await mk('pw_msn_worker', ['missions.use', 'chat.use']); const outsider = await mk('pw_msn_outsider', ['chat.use']);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
const errors = [];
async function open(user, viewport = { width: 1280, height: 900 }) {
  const ctx = await browser.newContext({ viewport, locale: 'ar-EG' }); const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  await page.goto(BASE + '/'); const ok = await page.evaluate(async ([u, p]) => (await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: u, password: p }) })).ok, [user.username, user.password]);
  if (!ok) throw new Error('login failed'); await page.goto(BASE + '/#missions'); await page.reload(); return { ctx, page };
}
try {
  console.log('--- employee: request, start, return');
  const w = await open(worker); const page = w.page;
  await page.getByRole('heading', { name: 'المأموريات', exact: true }).waitFor({ timeout: 30000 });
  check('the page is right-to-left and explains that no location is tracked', await page.locator('section[dir=rtl]').count() === 1 && (await (async () => { await page.getByTestId('info-hint').first().click(); const t = await page.locator('dialog[open][data-testid=info-hint-dialog]').innerText(); await page.keyboard.press('Escape'); return /لا يوجد تتبع للموقع/.test(t); })()));
  await page.getByLabel('الجهة').fill('وزارة الاختبار'); await page.getByLabel('الهدف').fill('متابعة طلب اختباري');
  const dt = page.locator('input[type=datetime-local]'); await dt.nth(0).fill(wall(Date.now() - 5 * 60000)); await dt.nth(1).fill(wall(Date.now() + 2 * 3600000));
  await page.getByRole('button', { name: 'تسجيل الطلب' }).click();
  await page.getByText('تم تسجيل المأمورية').waitFor({ timeout: 15000 }).then(() => check('the request is registered', true), () => check('the request is registered', false, 'no success message'));
  await page.getByRole('heading', { name: 'وزارة الاختبار', level: 3 }).waitFor({ timeout: 10000 }); // the success message also says «بانتظار الاعتماد»: wait for the card itself
  check('the employee can only cancel a pending request (no approve button)', await page.getByRole('button', { name: 'اعتماد', exact: true }).count() === 0 && await page.getByRole('button', { name: 'إلغاء' }).count() === 1);
  const mine = (await (await fetch(BASE + '/api/missions', { headers: hdr((await api('POST', '/api/auth/login', { username: worker.username, password: worker.password })).data.token) })).json()).missions;
  check('the server stored exactly one pending mission for the employee', mine.length === 1 && mine[0].status === 'pending' && mine[0].employee_uid === worker.uid, mine);
  console.log('--- manager approves in the browser');
  const m = await open({ username: admin.user, password: admin.pass }); await m.page.getByRole('heading', { name: 'المأموريات', exact: true }).waitFor({ timeout: 30000 });
  await m.page.getByText('مأموريات المكتب').waitFor({ timeout: 10000 });
  await m.page.locator('div').filter({ hasText: 'pw_msn_worker' }).filter({ has: m.page.getByRole('button', { name: 'اعتماد', exact: true }) }).last().getByRole('button', { name: 'اعتماد', exact: true }).click(); await m.page.getByRole('button', { name: 'تأكيد الإجراء' }).click();
  await m.page.getByText('معتمدة').first().waitFor({ timeout: 15000 }).then(() => check('the manager approves from the screen', true), () => check('the manager approves from the screen', false));
  await m.ctx.close();
  await page.reload(); await page.getByRole('button', { name: 'بدء المأمورية' }).click(); await page.getByRole('button', { name: 'تأكيد الإجراء' }).click();
  await page.getByText('جارية').first().waitFor({ timeout: 15000 }).then(() => check('the employee starts the approved mission: running', true), () => check('the employee starts the approved mission: running', false));
  await page.getByRole('button', { name: 'تسجيل العودة والنتيجة' }).click(); await page.getByLabel('نتيجة المأمورية').fill('تمت المتابعة'); await page.getByRole('button', { name: 'تأكيد الإجراء' }).click();
  await page.getByText('بانتظار مراجعة النتيجة').first().waitFor({ timeout: 15000 }).then(() => check('the employee returns with a result: waiting for review', true), () => check('the employee returns with a result: waiting for review', false));
  check('the recorded duration is labelled as not yet approved', await page.getByText('مسجل غير معتمد').count() >= 1);
  await page.screenshot({ path: path.join(OUT, 'missions-desktop.png') });
  await w.ctx.close();
  console.log('--- phone width');
  const ph = await open(worker, { width: 390, height: 844 }); await ph.page.getByRole('heading', { name: 'المأموريات', exact: true }).waitFor({ timeout: 30000 });
  check('no sideways scrolling at 390px', await ph.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  const small = await ph.page.evaluate(() => [...document.querySelectorAll('section button, section input, section select, section textarea')].filter((e) => e.offsetParent && !(e instanceof HTMLInputElement && e.type === 'hidden')).map((e) => ({ t: (e.textContent || e.getAttribute('aria-label') || e.type || '').slice(0, 20), h: Math.round(e.getBoundingClientRect().height) })).filter((x) => x.h < 44));
  check('every button and field in the mission page is at least 44px tall', small.length === 0, small);
  await ph.page.screenshot({ path: path.join(OUT, 'missions-phone.png'), fullPage: true }); await ph.ctx.close();
  console.log('--- employee without the permission');
  const o = await open(outsider); await o.page.waitForTimeout(1500);
  check('the page content is not shown and the menu has no missions entry', await o.page.getByRole('heading', { name: 'المأموريات', exact: true }).count() === 0 && await o.page.getByRole('link', { name: 'المأموريات' }).count() + await o.page.getByRole('button', { name: 'المأموريات' }).count() === 0);
  const direct = await api('GET', '/api/missions', undefined, (await api('POST', '/api/auth/login', { username: outsider.username, password: outsider.password })).data.token);
  check('and the server answers 403 to the same employee', direct.status === 403); await o.ctx.close();
  check('no page errors in the browser', errors.length === 0, errors);
} catch (e) { check('the browser flow completed', false, String(e)); }
await browser.close();
const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
