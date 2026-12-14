// T06 owner's Monitor panel in REAL Google Chrome, synthetic data only: owner-only visibility, in-person enrolment (session → request → fingerprint comparison → approval → code), the local-only/live-disabled notice, switches,
// revoking the last device with its explicit confirmation, the halt + reconcile screen, RTL, 375 px width (no sideways scroll, 44 px touch targets), no page errors.
//   node pw-monitor.mjs <base> <screenshots-dir> <state.json> <pg-url> <monitor-out-dir> <key-dir>
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { createRequire } from 'node:module';
import { C, newPhone, acceptBundle, arm, step } from './lib/monitor-consumer.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core'); const { Client } = require('pg');
const [BASE, OUT, STATE, PGURL, MONOUT, KEYDIR] = process.argv.slice(2); const admin = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 300)}` : ''}`); };
const hdr = (t) => ({ 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) });
const api = async (m, p, b, t) => { const r = await fetch(BASE + p, { method: m, headers: hdr(t), body: b ? JSON.stringify(b) : undefined }); return { status: r.status, data: await r.json().catch(() => ({})) }; };
const pw = () => crypto.randomBytes(8).toString('hex'); const pg = new Client({ connectionString: PGURL }); await pg.connect();
const boss = (await api('POST', '/api/auth/login', { username: admin.user, password: admin.pass })).data.token;
const mk = async (u, role) => { const password = pw(); await api('POST', '/api/employees', { username: u, password, fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role, status: 'active' }, boss); return { u, password }; };
const sfx = crypto.randomBytes(3).toString('hex'); const owner = await mk('pw_mon_owner_' + sfx, 'office_owner'); const worker = await mk('pw_mon_worker_' + sfx, 'employee');
// a clean slate for the panel: an earlier suite on this server left its state, and its anchor next to the signing key must go with it (a leftover anchor would rightly halt a brand-new state)
for (let i = 0; ; i++) {   // the server's publisher tick (every second here) can hold row locks on these tables while TRUNCATE wants the exclusive lock: PostgreSQL then aborts one side with 40P01 (deadlock). Only the test truncates, so retrying is the right answer.
    try { await pg.query('TRUNCATE monitor_enroll_sessions, monitor_devices, monitor_publisher_state, monitor_events RESTART IDENTITY CASCADE'); break; } catch (e) { if (e.code !== '40P01' || i >= 8) throw e; await new Promise((r) => setTimeout(r, 400 + 300 * i)); }
  } fs.rmSync(path.join(KEYDIR, 'monitor', 'monitor-anchor.json'), { force: true }); fs.rmSync(path.join(MONOUT, 'snapshot.json'), { force: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] }); const errors = [];
async function open(user, viewport = { width: 1280, height: 900 }, hash = 'monitor') {
  const ctx = await browser.newContext({ viewport, locale: 'ar-EG', acceptDownloads: true }); const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 200)); });
  await page.goto(BASE + '/'); const ok = await page.evaluate(async ([u, p]) => (await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: u, password: p }) })).ok, [user.u ?? user.user, user.password ?? user.pass]);
  if (!ok) throw new Error('login failed'); await page.goto(BASE + '/#' + hash); await page.reload(); return { ctx, page };
}
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: true });
try {
  console.log('--- who sees it');
  const w = await open(worker); await w.page.waitForTimeout(2500);
  check('an employee has no Monitor entry in the sidebar and the panel refuses if opened by address', await w.page.getByRole('link', { name: /مراقب المكتب/ }).count() === 0 && await w.page.getByRole('button', { name: /مراقب المكتب/ }).count() === 0 && await w.page.getByText('هذه اللوحة لمالك المكتب وحده').count() === 1);
  await w.ctx.close();
  const b = await open({ u: admin.user, password: admin.pass }); await b.page.waitForTimeout(2500);
  check('the system administrator does not see it either (the owner approves devices, not the administrator)', await b.page.getByText('هذه اللوحة لمالك المكتب وحده').count() === 1 && await b.page.locator('nav >> text=مراقب المكتب').count() === 0);
  await b.ctx.close();

  console.log('--- the owner: start, enrol in person');
  const o = await open(owner); const page = o.page;
  await page.getByRole('heading', { name: 'مراقب المكتب (المونيتور)' }).waitFor({ timeout: 30000 });
  check('RTL page; the notice says live availability is disabled and nothing is uploaded', await page.locator('section[dir=rtl]').count() === 1 && (await page.getByTestId('live-state').innerText()) === 'معطّلة' && await page.getByText('لا ترفع شيئًا إلى الإنترنت').count() === 1);
  await page.locator('aside nav').getByRole('button', { name: 'المزيد', exact: true }).click(); check('a «المزيد» card exists for the owner', await page.getByTestId('more-monitor').count() === 1); await page.getByTestId('more-monitor').click(); await page.getByRole('heading', { name: 'مراقب المكتب (المونيتور)' }).waitFor({ timeout: 30000 });
  await shot(page, 'monitor-1-start');
  await page.getByRole('button', { name: 'تهيئة المونيتور' }).click(); await page.getByText('جاهز: لا أجهزة بعد').waitFor({ timeout: 15000 });
  check('after initialisation: state "جاهز", the local switch is off', await page.getByText('جاهز: لا أجهزة بعد').count() === 1 && await page.getByText('النشر المحلي متوقف').count() === 1);
  await page.getByLabel(/اسم تعريفي للجهاز/).fill('هاتف المالك التجريبي'); await page.getByRole('button', { name: 'بدء جلسة تسجيل' }).click(); await page.getByText('بدأت الجلسة').waitFor({ timeout: 15000 });
  const left = await page.getByTestId('session-left').innerText(); check('the session shows its remaining time (about 15 minutes)', /^1[45]:\d\d$/.test(left), left);
  const phone = await newPhone(); await page.getByLabel('طلب التسجيل من الهاتف').fill(phone.requestText); await page.getByRole('button', { name: 'إرسال الطلب' }).click(); await page.getByTestId('device-fp').waitFor({ timeout: 15000 });
  const expectedFp = C.device.groupFp(phone.dkid.slice(0, 16)); check('the panel shows the SAME device fingerprint the phone shows (to compare by eye)', (await page.getByTestId('device-fp').innerText()) === expectedFp, await page.getByTestId('device-fp').innerText());
  const approveBtn = page.getByRole('button', { name: 'موافقة وإصدار ملف التسجيل' }); check('approval is disabled until the owner ticks that the fingerprints match', await approveBtn.isDisabled());
  await shot(page, 'monitor-2-fingerprint'); await page.getByLabel('البصمة على الهاتف تطابق ما أراه هنا').check(); await approveBtn.click(); await page.getByTestId('bundle-fp').waitFor({ timeout: 15000 });
  const bundleText = await page.getByLabel('ملف التسجيل').inputValue(); const acc = await acceptBundle(phone, bundleText, { now: Date.now() }); await arm(phone);
  check('the bundle fingerprint on screen equals the one the phone computes; the file is public-only', (await page.getByTestId('bundle-fp').innerText()) === acc.fingerprint && !/secret|seed|private|pkcs8/i.test(bundleText.replace(/"challenge":\{[^}]*\}/, '')));
  const dl = page.waitForEvent('download'); await page.getByRole('button', { name: 'تنزيل الملف' }).click(); const file = await dl; check('the bundle can be downloaded as a file', file.suggestedFilename() === 'poms-monitor-enroll.json');
  const codeBox = page.getByLabel(/رمز التأكيد/); await codeBox.fill(acc.code === '00000000' ? '00000001' : '00000000'); await page.getByRole('button', { name: 'تأكيد وتفعيل' }).click();
  await page.getByText('المحاولات المتبقية: 2').first().waitFor({ timeout: 15000 }).then(() => check('a wrong code shows the attempts left (2)', true), () => check('a wrong code shows the attempts left (2)', false, 'message not shown'));
  await codeBox.fill(acc.code); await page.getByRole('button', { name: 'تأكيد وتفعيل' }).click(); await page.getByText('تم تفعيل الجهاز').waitFor({ timeout: 20000 });
  await page.getByText('هاتف المالك التجريبي').first().waitFor({ timeout: 15000 }).catch(() => {});   // message first, device list refresh right after
  await page.getByText('فعّال', { exact: true }).first().waitFor({ timeout: 15000 }).catch(() => {});   // …and the «active» chip of that row (the check below asserts exactly the same things; it only waits for the refresh instead of racing it)
  check('the right code activates the device: it appears as active with its fingerprint, and the first snapshot exists', await page.getByText('هاتف المالك التجريبي').count() >= 1 && await page.getByText('فعّال', { exact: true }).count() >= 1 && fs.existsSync(path.join(MONOUT, 'snapshot.json')));
  const first = await step(phone, new Uint8Array(fs.readFileSync(path.join(MONOUT, 'snapshot.json'))), Date.now() + 1000); check('the real consumer opens the snapshot the panel produced', first.action === 'ok', first);
  await shot(page, 'monitor-3-active');

  console.log('--- switches');
  await page.getByRole('button', { name: 'تشغيل النشر المحلي' }).click(); await page.getByText('تم تشغيل النشر المحلي').waitFor({ timeout: 15000 });
  check('the local publication switch turns on', await page.getByText('النشر المحلي مفعّل').count() === 1 && await page.getByText('يعمل: لقطة كل 15 دقيقة').count() === 1);
  const seq0 = Number(await page.getByTestId('seq').innerText()); await page.getByRole('button', { name: 'انشر لقطة الآن' }).click(); await page.waitForFunction((n) => Number(document.querySelector('[data-testid=seq]')?.textContent) > n, seq0, { timeout: 15000 }).then(() => check('"publish now" advances the snapshot number', true), () => check('"publish now" advances the snapshot number', false, seq0));
  const e = page.locator('li', { hasText: 'تفعيل جهاز' }); check('the recent events list names what happened in plain Arabic', await e.count() >= 1);

  console.log('--- revoke the last device');
  await page.getByRole('button', { name: 'إبطال', exact: true }).click(); const confirmBtn = page.getByRole('button', { name: 'تأكيد الإبطال' });
  check('the last device cannot be revoked until the owner ticks the explicit understanding', await confirmBtn.isDisabled() && await page.getByText(/آخر جهاز فعّال/).count() >= 1);
  await shot(page, 'monitor-4-revoke'); await page.getByLabel(/أفهم أن العرض سيتوقف/).check(); await confirmBtn.click(); await page.getByText('تم إبطال الجهاز').waitFor({ timeout: 20000 });
  await page.getByText(/أُصدر 1 من 29/).first().waitFor({ timeout: 15000 }).catch(() => {});   // same ordering: message first, status refresh right after
  check('the panel shows the terminal series (1 of 29) and the phone is ended', await page.getByText(/أُصدر 1 من 29/).count() === 1 && (await step(phone, new Uint8Array(fs.readFileSync(path.join(MONOUT, 'snapshot.json'))), Date.now() + 2000)).action === 'ended');
  await shot(page, 'monitor-5-terminal');

  console.log('--- halted: the owner decides');
  await pg.query(`UPDATE monitor_publisher_state SET status = 'HALTED', halt_reason = 'STATE_ROLLED_BACK'`); await page.getByText('توقف النشر حمايةً من تعارض في الحالة').waitFor({ timeout: 15000 });
  check('a halt is shown as an alert with a plain explanation and a deliberate action', await page.getByRole('alert').filter({ hasText: 'استُعيدت من نسخة قديمة' }).count() >= 1 && await page.getByRole('button', { name: 'تشغيل النشر المحلي' }).isDisabled().catch(() => true));
  await shot(page, 'monitor-6-halted'); await page.getByRole('button', { name: 'مصالحة بجيل جديد…' }).click(); const go = page.getByRole('button', { name: 'تنفيذ المصالحة' }); check('reconciliation needs the exact word typed', await go.isDisabled());
  await page.getByLabel(/اكتب NEW-EPOCH/).fill('NEW-EPOCH'); await go.click(); await page.getByText('تمت المصالحة بجيل جديد').waitFor({ timeout: 20000 });
  await page.getByText('جاهز: لا أجهزة بعد').first().waitFor({ timeout: 15000 }).catch(() => {});   // the success message shows before the panel's own status refresh lands (run() awaits refresh afterwards): wait for the status, then assert
  check('after the reconciliation the publisher is ready again with no devices and no old output', await page.getByText('جاهز: لا أجهزة بعد').count() === 1 && !fs.existsSync(path.join(MONOUT, 'snapshot.json')));
  await o.ctx.close();

  console.log('--- phone width');
  const m = await open(owner, { width: 375, height: 812 }); await m.page.getByRole('heading', { name: 'مراقب المكتب (المونيتور)' }).waitFor({ timeout: 30000 }); await m.page.waitForTimeout(800);
  const geo = await m.page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, small: [...document.querySelectorAll('main button, section button')].filter((x) => x.offsetParent && x.getBoundingClientRect().height < 43.5).map((x) => x.textContent?.trim()) }));
  check('at 375 px there is no sideways scroll', geo.sw <= geo.cw + 1, geo); check('every action button in the panel is at least 44 px tall', geo.small.length === 0, geo.small); await shot(m.page, 'monitor-7-phone'); await m.ctx.close();
  check('no page error and no console error', errors.length === 0, errors);
} finally { await browser.close(); await pg.end(); }
const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
