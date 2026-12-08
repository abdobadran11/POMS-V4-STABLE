// What an employee / administrator reads when the connection fails, in REAL Google Chrome: device offline, office server unreachable, server up but database down, and the Network screen's own
// health strip and error card (it used to stay blank). Failures are simulated in the browser (routes / offline mode); no service is stopped.
//   node pw-connectivity.mjs <base> <screenshots-dir> <state.json>
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core');
const [BASE, OUT, STATE] = process.argv.slice(2); const { user: USER, pass: PASS } = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 300)}` : ''}`); };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 1000 }, locale: 'ar-EG' }); const page = await ctx.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
const badge = () => page.getByTestId('conn-badge'); const reasonIs = (r) => page.waitForFunction((x) => document.querySelector('[data-testid=conn-badge]')?.getAttribute('data-reason') === x, r, { timeout: 25000 }).then(() => true, () => false);
const ping = () => page.evaluate(() => window.dispatchEvent(new Event('online')));   // the monitor re-checks at once on this event (it would otherwise wait for its 15 s timer)
const DB_DOWN = { status: 503, contentType: 'application/json', body: JSON.stringify({ status: 'error', version: '0', database: 'unavailable' }) };
try {
  await page.goto(BASE + '/'); await page.evaluate(async ([u, p]) => { await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: u, password: p }) }); }, [USER, PASS]);
  await page.goto(BASE + '/#settings'); await page.reload(); await page.getByTestId('net-settings').waitFor({ timeout: 20000 });

  console.log('--- healthy: the Network screen shows server + database state');
  await page.getByTestId('net-health').waitFor({ timeout: 15000 });
  check('health strip: server running and database connected', /الخادم يعمل/.test(await page.innerText('[data-testid=net-health-server]')) && /قاعدة البيانات متصلة/.test(await page.innerText('[data-testid=net-health-db]')) && (await page.getByTestId('net-health-db').getAttribute('data-ok')) === 'true');
  check('no error card while everything works', (await page.getByTestId('net-error').count()) === 0);
  // the badge turns «online» with the first successful answer; on a slow runner the page can still be settling when the health strip appears: wait for it (and print what it shows if it never does)
  await page.waitForFunction(() => document.querySelector('[data-testid=conn-badge]')?.getAttribute('data-state') === 'online', null, { timeout: 15000 }).catch(() => undefined);
  check('header badge: connected, no failure reason', (await badge().getAttribute('data-state')) === 'online' && (await badge().getAttribute('data-reason')) === 'none', [await badge().getAttribute('data-state'), await badge().getAttribute('data-reason')]);
  await page.getByTestId('net-settings').screenshot({ path: path.join(OUT, 'conn-healthy.png') });

  console.log('--- server up, database down (health answers 503 "unavailable")');
  await page.route('**/api/health', (r) => r.fulfill(DB_DOWN)); await ping();
  check('badge names the database, not a vague "reconnecting"', await reasonIs('database'), await badge().getAttribute('data-reason'));
  const dbTxt = await badge().innerText(); check('the visible text says the server works but the database does not respond', /قاعدة البيانات/.test(dbTxt) && /الخادم يعمل/.test(dbTxt), dbTxt);
  check('the tooltip tells the employee what to do (do not repeat saving, tell the administrator)', /أبلغ مسؤول النظام/.test((await badge().getAttribute('title')) ?? ''));
  await page.screenshot({ path: path.join(OUT, 'conn-db-down.png') });
  await page.unroute('**/api/health'); await ping(); check('recovers by itself when the database answers again', await reasonIs('none') && (await badge().getAttribute('data-state')) === 'online');

  console.log('--- office server unreachable (browser is online)');
  await page.route('**/api/health', (r) => r.abort('connectionrefused')); await ping();
  check('badge says the office server cannot be reached', await reasonIs('server') && /خادم المكتب/.test(await badge().innerText()), await badge().innerText());
  await page.unroute('**/api/health'); await ping(); await reasonIs('none');

  console.log('--- this device has no network');
  await ctx.setOffline(true); check('badge says this device is offline', await reasonIs('device') && /جهازك غير متصل/.test(await badge().innerText()), await badge().innerText());
  await ctx.setOffline(false); await ping(); check('and recovers when the network returns', await reasonIs('none'));

  console.log('--- Network screen when the server cannot be reached (used to render nothing)');
  await page.route('**/api/health', (r) => r.abort('connectionrefused')); await page.route('**/api/network/status', (r) => r.abort('connectionrefused'));
  await page.reload(); await page.getByTestId('net-error').waitFor({ timeout: 40000 });
  check('an explicit error card appears with the cause', /تعذّر الوصول إلى خادم المكتب/.test(await page.innerText('[data-testid=net-error-title]')), await page.innerText('[data-testid=net-error]'));
  check('the health strip shows the server as not answering', (await page.getByTestId('net-health-server').getAttribute('data-ok')) === 'false');
  await page.getByTestId('net-settings').screenshot({ path: path.join(OUT, 'conn-net-error.png') });
  await page.unroute('**/api/health'); await page.unroute('**/api/network/status');
  await page.getByRole('button', { name: 'إعادة المحاولة' }).first().click(); await page.getByTestId('net-mode').waitFor({ timeout: 20000 });
  check('"retry" brings the screen back without reloading the page', (await page.getByTestId('net-error').count()) === 0 && (await page.getByTestId('net-health-db').getAttribute('data-ok')) === 'true');

  console.log('--- Network screen when the database is down');
  await page.route('**/api/health', (r) => r.fulfill(DB_DOWN)); await page.route('**/api/network/status', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'حدث خطأ أثناء معالجة البيانات.' }) }));
  await page.reload(); await page.getByTestId('net-error').waitFor({ timeout: 40000 });
  check('the card says the server works but the database does not respond', /قاعدة البيانات لا تستجيب/.test(await page.innerText('[data-testid=net-error-title]')) && (await page.getByTestId('net-health-server').getAttribute('data-ok')) === 'true' && (await page.getByTestId('net-health-db').getAttribute('data-ok')) === 'false', await page.innerText('[data-testid=net-error]'));
  await page.unroute('**/api/health'); await page.unroute('**/api/network/status');

  console.log('--- server and database fine, but this screen fails');
  await page.route('**/api/network/status', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'خطأ داخلي' }) }));
  await page.reload(); await page.getByTestId('net-error').waitFor({ timeout: 40000 });
  check('a different, honest message (not blaming the server or database)', /تعذّر تحميل حالة الشبكة/.test(await page.innerText('[data-testid=net-error-title]')) && (await page.getByTestId('net-health-db').getAttribute('data-ok')) === 'true', await page.innerText('[data-testid=net-error]'));
  await page.unroute('**/api/network/status');
  check('no uncaught page errors during all of the above', errors.length === 0, errors);
} catch (e) { check('suite did not crash', false, String(e).slice(0, 300)); await page.screenshot({ path: path.join(OUT, 'conn-crash.png') }).catch(() => undefined); }
await browser.close();
const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
