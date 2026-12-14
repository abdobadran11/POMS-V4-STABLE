// T04 live presence in REAL Google Chrome: the owner sees everyone and who looked, an employee sees only themselves, RTL, phone width (no sideways scroll, 44px targets). Synthetic data only.
//   node pw-presence.mjs <base> <screenshots-dir> <state.json>
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core');
const [BASE, OUT, STATE] = process.argv.slice(2); const admin = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 300)}` : ''}`); };
const hdr = (t) => ({ 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) });
const api = async (m, p, b, t) => { const r = await fetch(BASE + p, { method: m, headers: hdr(t), body: b ? JSON.stringify(b) : undefined }); return { status: r.status, data: await r.json().catch(() => ({})) }; };
const pw = () => crypto.randomBytes(8).toString('hex'); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const boss = (await api('POST', '/api/auth/login', { username: admin.user, password: admin.pass })).data.token;
const mk = async (u, role, perms) => { const password = pw(); const r = await api('POST', '/api/employees', { username: u, password, fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role, ...(perms ? { permissions: perms } : {}), status: 'active' }, boss); return { username: u, password, uid: (r.data.employee ?? r.data).uid, fullName: `موظف ${u}` }; };
const owner = await mk('pw_pr_owner', 'office_owner'); const emp = await mk('pw_pr_emp', 'employee'); const other = await mk('pw_pr_other', 'employee'); const nobody = await mk('pw_pr_none', 'employee', ['chat.use']);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] }); const errors = [];
async function open(user, viewport = { width: 1280, height: 900 }) {
  const ctx = await browser.newContext({ viewport, locale: 'ar-EG' }); const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
  await page.goto(BASE + '/'); const ok = await page.evaluate(async ([u, p]) => (await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: u, password: p }) })).ok, [user.username, user.password]);
  if (!ok) throw new Error('login failed'); await page.goto(BASE + '/#presence'); await page.reload(); return { ctx, page };
}
try {
  const empTok = (await api('POST', '/api/auth/login', { username: emp.username, password: emp.password })).data.token; const tab = 'pwpresence_tab_00000001';
  const hb = (seq, c) => api('POST', '/api/auth/heartbeat', { tab, seq, visible: true, interacted: true, continuous: c }, empTok);
  await hb(1, false); await sleep(2300); await hb(2, true);
  console.log('--- the owner');
  const o = await open(owner); const page = o.page; await page.getByRole('heading', { name: 'المتابعة الحية' }).waitFor({ timeout: 30000 });
  check('right-to-left page that says what the figure is and is not (estimate, no other applications, not an attendance record)', await page.locator('section[dir=rtl]').count() === 1 && (await (async () => { await page.getByTestId('info-hint').first().click(); const t = await page.locator('dialog[open][data-testid=info-hint-dialog]').innerText(); await page.keyboard.press('Escape'); return /لا يراقب أي برنامج آخر/.test(t) && /ليس سجل حضور رسميًا/.test(t); })()));
  const card = page.getByTestId('person-' + emp.uid); await card.waitFor({ timeout: 15000 });
  check('the scope shown is «جميع الموظفين»', await page.getByText('النطاق: جميع الموظفين').count() === 1);
  check('the employee who just interacted is «يعمل الآن» with the time they came', (await card.textContent()).includes('يعمل الآن') && (await card.textContent()).includes('حضر اليوم'), await card.textContent());
  const other_ = page.getByTestId('person-' + other.uid); check('an employee not seen today is «لم يُرصد اليوم»', (await other_.textContent()).includes('لم يُرصد اليوم'));
  check('the counters add up to the list', await page.evaluate(() => { const n = (s) => Number(document.querySelector(`[data-testid="count-${s}"]`).textContent); return ['working', 'idle', 'unconfirmed', 'left', 'absent'].reduce((a, s) => a + n(s), 0) === document.querySelectorAll('[data-testid^="person-"]').length; }));
  check('status is written in words, not only a colour (every card has a status label)', await page.evaluate(() => [...document.querySelectorAll('[data-testid^="person-"]')].every((c) => /يعمل الآن|خامل|قيد التأكيد|غادر|لم يُرصد/.test(c.textContent))));
  await page.screenshot({ path: path.join(OUT, 'presence-owner.png') });
  await page.getByRole('tab', { name: 'من اطّلع على المتابعة' }).click();
  await page.getByText('النطاق: جميع الموظفين؛ عدد الموظفين المعروضين').first().waitFor({ timeout: 15000 }).then(() => check('the access log shows who looked and the scope (the owner\'s own visit)', true), () => check('the access log shows who looked and the scope (the owner\'s own visit)', false));
  await o.ctx.close();
  console.log('--- an employee');
  const e = await open(emp); await e.page.getByRole('heading', { name: 'المتابعة الحية' }).waitFor({ timeout: 30000 });
  await e.page.getByTestId('person-' + emp.uid).waitFor({ timeout: 15000 });
  check('the employee sees only their own card and no other name', await e.page.locator('[data-testid^="person-"]').count() === 1 && await e.page.getByText(other.fullName).count() === 0 && await e.page.getByText('النطاق: الحساب نفسه').count() === 1);
  check('the employee has no access-log tab', await e.page.locator('section[aria-label="المتابعة الحية"] [role=tab]').count() === 0);
  await e.ctx.close();
  console.log('--- phone width');
  const ph = await open(owner, { width: 390, height: 844 }); await ph.page.getByTestId('person-' + emp.uid).waitFor({ timeout: 30000 });
  check('no sideways scrolling at 390px', await ph.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  const small = await ph.page.evaluate(() => [...document.querySelectorAll('section button, section input, section select')].filter((x) => x.offsetParent).map((x) => ({ t: (x.textContent || '').slice(0, 20), h: Math.round(x.getBoundingClientRect().height) })).filter((x) => x.h < 44));
  check('every button in the page is at least 44px tall', small.length === 0, small);
  await ph.page.screenshot({ path: path.join(OUT, 'presence-phone.png'), fullPage: true }); await ph.ctx.close();
  console.log('--- without permission');
  const n = await open(nobody); await n.page.waitForTimeout(1500);
  check('no presence page and no menu entry for an account without the permission', await n.page.getByRole('heading', { name: 'المتابعة الحية' }).count() === 0 && await n.page.getByRole('button', { name: 'المتابعة الحية' }).count() + await n.page.getByRole('link', { name: 'المتابعة الحية' }).count() === 0);
  await n.ctx.close(); check('no page errors in the browser', errors.length === 0, errors);
} catch (err) { check('the browser flow completed', false, String(err)); }
await browser.close();
const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
