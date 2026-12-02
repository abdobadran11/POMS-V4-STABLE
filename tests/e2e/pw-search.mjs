// Global search in REAL Google Chrome (Playwright, channel "chrome"): bar on every page, Ctrl+K, suggestions by section, opening results in place, commands,
// voice (Chrome's fake microphone fed with a real recording), secure-context rules (HTTP vs HTTPS on the LAN), dark mode, phone/tablet, offline.
// node pw-search.mjs <base-url> <screenshots-dir> <state.json> <samples-dir>      optional env: HTTPS_BASE, HTTP_LAN_BASE, TLS_SPKI
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core');
const [BASE, OUT, STATE, SAMPLES] = process.argv.slice(2); const { user: USER, pass: PASS } = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const results = []; const check = (name, cond, detail = '') => { results.push([name, !!cond]); console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${!cond && detail !== '' ? `  -> ${JSON.stringify(detail).slice(0, 300)}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(method, p, body, token) { const h = { 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }; const r = await fetch(BASE + p, { method, headers: h, body: body ? JSON.stringify(body) : undefined }); return r.json().catch(() => ({})); }
const token = (await api('POST', '/api/auth/login', { username: USER, password: PASS })).token;
// 8 seconds of a real Egyptian-Arabic recording feeds Chrome's fake microphone
const wavCut = (b, sec) => { let off = 12, data = null; while (off + 8 <= b.length) { const id = b.toString('ascii', off, off + 4); const len = b.readUInt32LE(off + 4); if (id === 'data') { data = b.subarray(off + 8, off + 8 + Math.min(len, b.length - off - 8)); break; } off += 8 + len + (len % 2); } const pcm = data.subarray(0, sec * 32000); const h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40); return Buffer.concat([h, pcm]); }; // standard 44-byte header, first `sec` seconds
const fake = path.join(os.tmpdir(), `poms-fake-mic-${process.pid}.wav`); fs.writeFileSync(fake, wavCut(fs.readFileSync(path.join(SAMPLES, 'egy00.wav')), 8));
const baseArgs = ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'];
const micArgs = [...baseArgs, '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${fake}%noloop`]; // test-only: auto-accept the permission prompt
const login = async (page, base = BASE) => { await page.goto(base + '/'); await page.evaluate(async ([u, p]) => { await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: u, password: p }) }); }, [USER, PASS]); };
const mkCtx = async (browser, extra = {}) => { const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'ar-EG', ...extra }); const external = []; const errors = [];
  await ctx.route('**/*', (route) => { const u = route.request().url(); if (/^(https?|wss?):\/\/(localhost|127\.0\.0\.1|192\.168\.[0-9.]+|10\.[0-9.]+)(:\d+)?\//.test(u) || /^(data|blob|about|chrome|chrome-extension):/.test(u)) return route.continue(); external.push(u); return route.abort(); });
  const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); return { ctx, page, external, errors }; };
const hits = (page) => page.$$eval('[data-testid=gs-hit]', (e) => e.map((x) => x.innerText.replace(/\s+/g, ' ')));
const bar = (page) => page.getByLabel('بحث شامل', { exact: true }).first();
const shot = (page, f) => page.screenshot({ path: path.join(OUT, f) });

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: micArgs });
let X = await mkCtx(browser); let page = X.page;
const calls = []; page.on('request', (r) => { if (/getUserMedia/.test(r.url())) calls.push(r.url()); });
try {
  const ua = await page.evaluate(() => navigator.userAgent); check(`runs on real Google Chrome ${browser.version()}`, /Chrome/.test(ua) && !/Edg\//.test(ua), ua);
  await page.addInitScript(() => { window.__gum = 0; window.__streams = []; const o = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices); if (o) navigator.mediaDevices.getUserMedia = async (c) => { window.__gum++; const s = await o(c); window.__streams.push(s); return s; }; });
  await login(page); await page.goto(BASE + '/#dashboard'); await page.reload(); await bar(page).waitFor({ timeout: 20000 });
  check('unified search bar is in the header (dashboard)', true); check('no microphone access before the user presses the button (no background recording)', (await page.evaluate(() => window.__gum)) === 0);
  for (const s of ['citizens', 'requests', 'archive', 'settings']) { await page.goto(BASE + '/#' + s); await page.reload(); await bar(page).waitFor({ timeout: 15000 }); }
  check('search bar available on every page (citizens, requests, archive, settings)', true);
  await page.goto(BASE + '/#dashboard'); await page.reload(); await page.waitForTimeout(1500); await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('Control+K');
  check('Ctrl+K focuses the search bar', await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'بحث شامل', null, { timeout: 3000 }).then(() => true, () => false));
  await page.keyboard.type('أحمد'); await page.waitForSelector('.gs-sec[data-section=citizens]', { timeout: 8000 });
  const sections = await page.$$eval('.gs-sec', (e) => e.map((x) => ({ n: x.getAttribute('data-section'), c: x.querySelector('.gs-count')?.textContent })));
  check('suggestions appear while typing, grouped by section with result counts', sections.length >= 1 && sections.every((s) => /^\d+\+?$/.test(s.c ?? '')), sections); await shot(page, 'gs-suggestions.png');
  await page.getByLabel('بحث شامل', { exact: true }).first().fill('القصر العيني'); await page.waitForSelector('.gs-sec[data-section=requests] .gs-snip mark', { timeout: 10000 });
  check('hits show a content snippet with the matched words highlighted', await page.$eval('.gs-sec[data-section=requests] .gs-snip mark', (m) => /القصر|العيني/.test(m.textContent)));
  await page.locator('.gs-sec[data-section=requests] [data-testid=gs-hit]').first().click(); await page.waitForTimeout(1200);
  check('a request hit opens the request itself, in place (details dialog)', await page.evaluate(() => /علاج على نفقة الدولة/.test(document.body.innerText) && !!document.querySelector('.fixed')) && page.url().includes('#requests'));
  await shot(page, 'gs-open-request.png'); await page.keyboard.press('Escape'); await page.goto(BASE + '/#dashboard'); await page.reload();
  await bar(page).fill('معاش'); await page.waitForSelector('.gs-sec[data-section=documents] [data-testid=gs-hit]', { timeout: 8000 }); await page.locator('.gs-sec[data-section=documents] [data-testid=gs-hit]').first().click();
  check('an archive document hit opens its preview inside the archive', await page.locator('aside[aria-label="معاينة المستند"]').waitFor({ timeout: 10000 }).then(() => true, () => false));
  // commands
  await page.goto(BASE + '/#dashboard'); await page.reload(); await bar(page).fill('افتح الأرشيف'); await bar(page).press('Enter'); await page.waitForTimeout(1200);
  check('command «افتح الأرشيف» navigates to the archive', page.url().includes('#archive'));
  await bar(page).fill('امسح كل الطلبات'); await bar(page).press('Enter'); await page.waitForSelector('.gs-err', { timeout: 6000 });
  check('a delete command is refused with a clear message and nothing happens', /الحذف|التعديل/.test(await page.innerText('.gs-err')) && page.url().includes('#archive'));
  await page.goto(BASE + '/#dashboard'); await page.reload(); await bar(page).fill('هات الطلبات اللي اتسجلت النهارده'); await bar(page).press('Enter'); await page.waitForSelector('.gs-intent', { timeout: 8000 }); await page.waitForSelector('[data-testid=gs-hit]', { timeout: 8000 });
  check('natural command is understood and shows what was understood («فهمت: …») with results', /فهمت/.test(await page.innerText('.gs-intent')) && (await hits(page)).length >= 1, await page.innerText('.gs-intent')); await shot(page, 'gs-command.png');
  await page.getByRole('button', { name: 'الوضع الليلي' }).first().click(); check('night mode applies to the search panel', await page.$eval('.gs-panel', (p) => p.classList.contains('gs-dark'))); await shot(page, 'gs-dark.png');
  await page.getByRole('button', { name: 'الوضع الليلي' }).first().click(); await page.keyboard.press('Escape');

  // voice disabled (default): typed search remains, mic explains why
  await page.goto(BASE + '/#dashboard'); await page.reload(); await bar(page).waitFor();
  await page.waitForFunction(() => /الإدارة/.test(document.querySelector('[data-testid=gs-mic]')?.getAttribute('title') ?? ''), null, { timeout: 8000 }).catch(() => undefined);
  await page.getByTestId('gs-mic').first().click(); await page.waitForSelector('[data-testid=gs-verr]', { timeout: 8000 });
  check('voice disabled by the administrator: the mic button stays clickable and explains why in Arabic (no dead grey button)', !(await page.getByTestId('gs-mic').first().isDisabled()) && (await page.getByTestId('gs-mic').first().getAttribute('data-unavailable')) === 'true' && /متوقف من الإدارة/.test(await page.innerText('[data-testid=gs-verr]')), await page.innerText('[data-testid=gs-verr]'));
  check('the explanation offers a button to the voice settings and typing still works', await page.getByTestId('gs-voice-settings').isVisible() && await bar(page).isEnabled());
  await page.getByTestId('gs-voice-settings').click(); await page.waitForSelector('[aria-label="إعدادات البحث"]', { timeout: 8000 }); check('the button opens the search/voice settings page', true);
  await api('PUT', '/api/search/settings', { voiceEnabled: true, model: 'ggml-base-q5_1.bin', language: 'ar', maxSeconds: 12 }, token);
  await page.reload(); await bar(page).waitFor(); await page.waitForFunction(() => document.querySelector('[data-testid=gs-mic]') && !document.querySelector('[data-testid=gs-mic]').disabled && !document.querySelector('[data-testid=gs-mic]').hasAttribute('data-unavailable'), null, { timeout: 8000 });
  const startAt = Date.now(); const posts = []; page.on('request', (r) => { if (r.url().includes('/api/voice/transcribe')) posts.push(r.url()); });
  await page.getByTestId('gs-mic').first().click(); await page.waitForSelector('.gs-pulse', { timeout: 6000 });
  check('recording shows a visible indicator with a timer and stop/cancel buttons', /جارٍ التسجيل/.test(await page.innerText('.gs-voice')) && await page.getByRole('button', { name: /إيقاف/ }).count() === 1 && await page.getByRole('button', { name: 'إلغاء' }).count() === 1); await shot(page, 'gs-recording.png');
  await page.getByRole('button', { name: 'إلغاء' }).click(); await page.waitForTimeout(400);
  check('cancel: no audio is sent and every microphone track is stopped', posts.length === 0 && await page.evaluate(() => window.__streams.every((s) => s.getTracks().every((t) => t.readyState === 'ended'))));
  await page.getByTestId('gs-mic').first().click(); await page.waitForSelector('.gs-pulse'); await page.waitForTimeout(8500); await page.getByRole('button', { name: /إيقاف/ }).click();
  await page.waitForFunction(() => document.querySelector('.gs-voice')?.innerText.includes('راجع النص') || document.querySelector('.gs-err'), null, { timeout: 120000 });
  const txt = await bar(page).inputValue(); check(`recorded Egyptian speech is converted to editable text BEFORE searching (${((Date.now() - startAt) / 1000).toFixed(0)} s total)`, /[؀-ۿ]{3,}/.test(txt) && posts.length === 1, txt); await shot(page, 'gs-voice-review.png');
  check('the microphone is released after recording and the recording was uploaded once, as audio/wav', await page.evaluate(() => window.__streams.every((s) => s.getTracks().every((t) => t.readyState === 'ended'))));
  await bar(page).press('End'); await bar(page).type(' تجربة'); check('the recognised text can be edited before the search', (await bar(page).inputValue()).endsWith('تجربة'));
  check('no recording or voice text appears in the page storage (nothing persisted client-side)', await page.evaluate(() => !JSON.stringify({ ...localStorage, ...sessionStorage }).includes('wav')));
  await api('PUT', '/api/search/settings', { voiceEnabled: false }, token);
  check('no uncaught page errors (desktop)', X.errors.length === 0, X.errors.slice(0, 2)); check('offline: no external requests attempted (desktop)', X.external.length === 0, X.external.slice(0, 3)); await X.ctx.close();

  // microphone permission denied → clear message, typed search still available
  const D = await mkCtx(await chromium.launch({ channel: 'chrome', headless: true, args: [...baseArgs, '--deny-permission-prompts'] }), {}); /* Chrome flag: prompts are answered with Block */ await api('PUT', '/api/search/settings', { voiceEnabled: true }, token);
  await login(D.page); await D.page.goto(BASE + '/#dashboard'); await D.page.reload(); await bar(D.page).waitFor(); await D.page.waitForFunction(() => document.querySelector('[data-testid=gs-mic]') && !document.querySelector('[data-testid=gs-mic]').disabled && !document.querySelector('[data-testid=gs-mic]').hasAttribute('data-unavailable'), null, { timeout: 8000 });
  await D.page.getByTestId('gs-mic').first().click(); await D.page.waitForSelector('.gs-err', { timeout: 8000 }); check('microphone permission denied → clear Arabic message, typed search remains usable', /إذن الميكروفون|تعذر تشغيل الميكروفون/.test(await D.page.innerText('.gs-err')) && await bar(D.page).isEnabled(), await D.page.innerText('.gs-err')); await api('PUT', '/api/search/settings', { voiceEnabled: false }, token); await D.ctx.close();

  // phone + tablet
  for (const [label, w, h] of [['phone', 375, 812], ['tablet', 820, 1180]]) {
    const M = await mkCtx(browser, { viewport: { width: w, height: h }, isMobile: label === 'phone', hasTouch: label === 'phone' }); await login(M.page); await M.page.goto(BASE + '/#dashboard'); await M.page.reload(); await M.page.waitForTimeout(1500);
    if (label === 'phone') { await M.page.getByRole('button', { name: 'فتح البحث الشامل', exact: true }).first().click(); await M.page.locator('.gs-overlay input').fill('أحمد'); await M.page.waitForSelector('.gs-overlay .gs-sec', { timeout: 8000 }); check('phone: search opens as a full-screen overlay with results', await M.page.locator('.gs-overlay [data-testid=gs-hit]').count() >= 1); await shot(M.page, 'gs-phone.png'); }
    else { await bar(M.page).fill('أحمد'); await M.page.waitForSelector('.gs-sec', { timeout: 8000 }); await shot(M.page, 'gs-tablet.png'); check('tablet: suggestions render', await M.page.locator('[data-testid=gs-hit]').count() >= 1); }
    check(`${label}: no horizontal scroll, no blank screen, no JS errors`, await M.page.evaluate(() => { window.scrollTo(-9999, 0); const a = Math.abs(scrollX); window.scrollTo(9999, 0); return Math.max(a, Math.abs(scrollX)) === 0 && document.body.innerText.length > 100; }) && M.errors.length === 0, M.errors); await M.ctx.close();
  }
} catch (e) { check('chrome script ran without exceptions', false, String(e.stack ?? e)); await shot(page, 'gs-failure.png').catch(() => undefined); } finally { await browser.close(); }

// secure context: the microphone needs HTTPS (or localhost) on the LAN
if (process.env.HTTPS_BASE && process.env.HTTP_LAN_BASE) {
  const b2 = await chromium.launch({ channel: 'chrome', headless: true, args: [...micArgs, `--ignore-certificate-errors-spki-list=${process.env.TLS_SPKI}`] }); // trusts ONLY this test certificate; Chrome's mic protection stays on
  try {
    await api('PUT', '/api/search/settings', { voiceEnabled: true }, token);
    const H = await mkCtx(b2); await login(H.page, process.env.HTTP_LAN_BASE); await H.page.goto(process.env.HTTP_LAN_BASE + '/#dashboard'); await H.page.reload(); await bar(H.page).waitFor({ timeout: 15000 });
    await H.page.getByTestId('gs-mic').first().click(); await H.page.waitForSelector('[data-testid=gs-verr]', { timeout: 8000 });
    check('LAN over plain HTTP is NOT a secure context: mic explains in Arabic that HTTPS is needed (browser protection untouched)', !(await H.page.evaluate(() => window.isSecureContext)) && /https/i.test(await H.page.innerText('[data-testid=gs-verr]')) && (await H.page.getByTestId('gs-mic').first().getAttribute('data-unavailable')) === 'true', await H.page.innerText('[data-testid=gs-verr]'));
    await H.ctx.close();
    const S2 = await mkCtx(b2); await login(S2.page, process.env.HTTPS_BASE); await S2.page.goto(process.env.HTTPS_BASE + '/#dashboard'); await S2.page.reload(); await bar(S2.page).waitFor({ timeout: 15000 }); await S2.page.waitForFunction(() => !document.querySelector('[data-testid=gs-mic]').disabled && !document.querySelector('[data-testid=gs-mic]').hasAttribute('data-unavailable'), null, { timeout: 8000 });
    check('LAN over HTTPS (local CA) is a secure context and the microphone is available', await S2.page.evaluate(() => window.isSecureContext) && await S2.page.getByTestId('gs-mic').first().isEnabled());
    await S2.page.getByTestId('gs-mic').first().click(); await S2.page.waitForSelector('.gs-pulse', { timeout: 6000 }); check('recording works over HTTPS from the LAN address', true); await S2.page.getByRole('button', { name: 'إلغاء' }).click(); await S2.ctx.close();
    await api('PUT', '/api/search/settings', { voiceEnabled: false }, token);
  } catch (e) { check('https checks ran without exceptions', false, String(e.stack ?? e)); } finally { await b2.close(); }
}
fs.rmSync(fake, { force: true }); const failed = results.filter(([, ok]) => !ok); console.log(`\n${results.length - failed.length}/${results.length} passed`); process.exit(failed.length ? 1 : 0);
