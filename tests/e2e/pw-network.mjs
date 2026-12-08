// Network settings in REAL Google Chrome: default isolated, enabling LAN from the settings screen, QR + addresses, HTTPS, fingerprint, setup page, devices list, shut-off.
// node pw-network.mjs <base> <screenshots-dir> <lan-ip> <tls-dir> <state.json>
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core');
const [BASE, OUT, LAN_IP, TLS, STATE] = process.argv.slice(2); const { user: USER, pass: PASS } = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 300)}` : ''}`); };
const spkiOf = (f) => crypto.createHash('sha256').update(new crypto.X509Certificate(fs.readFileSync(`${TLS}/${f}`)).publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 1000 }, locale: 'ar-EG' }); const page = await ctx.newPage(); const errors = []; page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
try {
  check(`runs on real Google Chrome ${browser.version()}`, /Chrome/.test(await page.evaluate(() => navigator.userAgent)));
  await page.goto(BASE + '/'); await page.evaluate(async ([u, p]) => { await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: u, password: p }) }); }, [USER, PASS]);
  await page.goto(BASE + '/#settings'); await page.reload(); await page.getByTestId('net-settings').waitFor({ timeout: 20000 });
  check('network settings screen is available to the administrator', true);
  check('default: isolated mode is shown and the LAN switch is off', /معزول/.test(await page.innerText('[data-testid=net-mode]')) && !(await page.getByTestId('net-lan-toggle').isChecked()));
  await page.waitForSelector('[data-testid=net-iface]', { timeout: 15000 }); check('the detected Wi-Fi/Ethernet address is listed (closed while isolated)', /مغلق/.test(await page.innerText('[data-testid=net-iface]')));
  await page.getByTestId('net-lan-toggle').click(); await page.waitForFunction(() => /مفعّل/.test(document.querySelector('[data-testid=net-mode]')?.textContent ?? ''), null, { timeout: 15000 });
  await page.waitForFunction((u) => document.querySelector('[data-testid=net-open-url]')?.textContent === u, `https://${LAN_IP}:3578`, { timeout: 30000 });
  check('LAN on: the open address is HTTPS on the LAN IP (discovered, not hard-coded)', true); // the QR is generated asynchronously after the address appears (a slow runner showed the address first): wait for the image itself, then check it exactly as before
  await page.waitForFunction(() => { const i = document.querySelector('[data-testid=net-iface] img'); return !!i && i.complete && i.naturalWidth > 0; }, null, { timeout: 20000 }).catch(() => undefined);
  check('a QR code image is shown for the open address', await page.$eval('[data-testid=net-iface] img', (i) => i.naturalWidth > 50 && i.src.startsWith('data:image/png')));
  const fp = (await page.innerText('[data-testid=net-fp]')).trim(); const want = new crypto.X509Certificate(fs.readFileSync(`${TLS}/ca.crt`)).fingerprint256;
  check('the CA fingerprint shown equals the real CA fingerprint', fp === want, [fp, want]); check('phone steps (Android / iPhone) are shown', /أندرويد/.test(await page.innerText('[data-testid=net-steps]')) && /آيفون/.test(await page.innerText('[data-testid=net-steps]')));
  const devs = await page.innerText('[data-testid=net-devices]'); check('the device list shows the signed-in administrator session', /المدير العام/.test(devs), devs);
  await page.screenshot({ path: path.join(OUT, 'net-settings.png'), fullPage: true });
  await page.getByTestId('net-https-toggle').click(); await page.waitForFunction((u) => document.querySelector('[data-testid=net-open-url]')?.textContent === u, `http://${LAN_IP}:3235`, { timeout: 30000 }); check('HTTPS off: the QR/open address falls back to HTTP', true);
  await page.getByTestId('net-https-toggle').click(); await page.waitForFunction((u) => document.querySelector('[data-testid=net-open-url]')?.textContent === u, `https://${LAN_IP}:3578`, { timeout: 30000 });
  // a second Chrome (test-only flag that trusts ONLY this server certificate's key; a real phone installs the CA instead) opens the LAN HTTPS address and the setup page
  const b2 = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox', `--ignore-certificate-errors-spki-list=${spkiOf('server.crt')}`] }); const c2 = await b2.newContext({ locale: 'ar-EG' }); const p2 = await c2.newPage();
  await p2.goto(`http://${LAN_IP}:3235/dashboard`); check('Chrome on plain-HTTP LAN is redirected to HTTPS', p2.url().startsWith(`https://${LAN_IP}:3578`), p2.url());
  check('the app login page loads over LAN HTTPS (secure context)', await p2.waitForSelector('text=دخول إلى المنظومة', { timeout: 15000 }).then(() => true, () => false) && await p2.evaluate(() => window.isSecureContext));
  await p2.goto(`http://${LAN_IP}:3235/lan-setup`); const setupText = await p2.innerText('body'); check('setup page is reachable over HTTP with CA download link and fingerprint', setupText.includes(want) && (await p2.$('a[href="/poms-ca.crt"]')) !== null, setupText.slice(0, 200)); await p2.screenshot({ path: path.join(OUT, 'lan-setup.png') });
  const ext = []; p2.on('request', (r) => { if (!/^(https?:\/\/(192\.168|10\.|127\.|localhost))|^data:/.test(r.url())) ext.push(r.url()); }); await p2.goto(`https://${LAN_IP}:3578/`); await p2.waitForTimeout(1500); check('no external (internet) requests from the app over LAN', ext.length === 0, ext); await b2.close();
  await page.getByTestId('net-lan-toggle').click(); await page.waitForFunction(() => /معزول/.test(document.querySelector('[data-testid=net-mode]')?.textContent ?? ''), null, { timeout: 15000 }); check('LAN off from the screen: back to isolated', true);
  check('the QR address is no longer open after switching off', await page.waitForFunction(() => !document.querySelector('[data-testid=net-open-url]'), null, { timeout: 15000 }).then(() => true, () => false));
  check('no page errors', errors.length === 0, errors);
} catch (e) { check('browser suite finished without an exception', false, String(e).slice(0, 300)); await page.screenshot({ path: path.join(OUT, 'net-fail.png'), fullPage: true }).catch(() => undefined); }
await browser.close(); const failed = results.filter((x) => !x).length; console.log(`\n${results.length - failed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
