// System-wide light/dark theme in REAL Google Chrome (Playwright): one toggle, persistence, migration of the old keys, contrast scan on every main screen,
// QR codes keep a light quiet zone, letter paper stays white, printing ignores the dark theme, images are never filtered.
// node pw-theme.mjs <base> <screenshots-dir> <state.json>   (runs after pw-register.mjs on the same database)
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
import { settle } from './lib/settle.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core');
const [BASE, OUT, STATE] = process.argv.slice(2); const { user: USER, pass: PASS } = JSON.parse(fs.readFileSync(STATE, 'utf8'));
import { enableLegacyUi } from './lib/legacy.mjs'; await enableLegacyUi(BASE, JSON.parse(fs.readFileSync(STATE, 'utf8')).user, JSON.parse(fs.readFileSync(STATE, 'utf8')).pass);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 600)}` : ''}`); };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 950 }, locale: 'ar-EG', reducedMotion: 'reduce' }); const external = []; const errors = [];
await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u) || /^(data|blob|about):/.test(u)) return r.continue(); external.push(u); return r.abort(); });
const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
const go = async (hash) => { await page.goto(`${BASE}/#${hash}`); await page.reload(); await settle(page); };
let TOKEN = '';
const call = (method, p, body) => page.evaluate(async ([m, u, b, t]) => { const r = await fetch(u, { method: m, credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest', ...(t ? { Authorization: `Bearer ${t}` } : {}), ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }); let j = null; try { j = await r.json(); } catch { /* empty */ } return { status: r.status, data: j }; }, [method, p, body ?? null, TOKEN]);
const theme = () => page.locator('html').getAttribute('data-poms-theme');
// Contrast scan: every visible text node against its first non-transparent ancestor background (WCAG ratio). Returns the offenders below `min`.
const scan = (min) => page.evaluate((min) => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
  // any CSS colour (rgb, oklch, color-mix…) → rgba through a 1×1 canvas, so Tailwind v4 colours are measured, not skipped
  const parse = (c) => { if (!c || c === 'transparent') return { r: 0, g: 0, b: 0, a: 0 }; cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; const a = d[3] / 255; return { r: d[0], g: d[1], b: d[2], a: /^(rgba|color\(|oklch|oklab)/.test(c) && /\/\s*0(\.\d+)?\)|rgba\(.*,\s*0\)/.test(c) ? 0 : (c.startsWith('color-mix') ? 1 : a) }; };
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a > 0.5) return c; } return { r: 255, g: 255, b: 255, a: 1 }; };
  const bad = []; const seen = new Set();
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const t = n.textContent.trim(); if (!t) continue; const el = n.parentElement; if (!el || seen.has(el)) continue; seen.add(el);
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.3) continue; const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2) continue;
    if (el.closest('[disabled], [aria-disabled=true], svg, option, script, style')) continue;
    const fg = parse(cs.color); if (!fg) continue; const bg = bgOf(el); const L1 = lum(fg), L2 = lum(bg); const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    if (ratio < min) bad.push(`${ratio.toFixed(1)} «${t.slice(0, 24)}» <${el.tagName.toLowerCase()} class="${String(el.className).slice(0, 40)}">`);
  }
  return bad;
}, min);
const SCREENS = [['dashboard', 'لوحة التحكم'], ['citizens360', 'Citizen 360'], ['citizens', 'السجل التقليدي'], ['requests', 'الطلبات'], ['ministries', 'الوزارات'], ['directory', 'الدليل'], ['health', 'الصحة'], ['outgoing', 'الصادر'], ['archive', 'الأرشيف'], ['letters', 'الخطابات'], ['messenger', 'الدردشة الداخلية'], ['chat_review', 'سجل المراسلات'], ['employees', 'الموظفون'], ['reports', 'التقارير'], ['settings', 'الإعدادات']];
try {
  check(`runs on real Google Chrome ${browser.version()}`, /Chrome/.test(await page.evaluate(() => navigator.userAgent)));
  await page.goto(BASE + '/'); const lg = await call('POST', '/api/auth/login', { username: USER, password: PASS }); TOKEN = lg.data?.token ?? ''; check('admin login', lg.status === 200);
  // legacy keys migrate: an old dark choice (poms_c3_dark / dms_dark) becomes the system theme once
  await page.evaluate(() => { localStorage.removeItem('poms_theme'); localStorage.setItem('dms_dark', '1'); }); await go('dashboard');
  check('old dark choice (dms_dark) is migrated to the system theme', (await theme()) === 'dark');
  await page.evaluate(() => { localStorage.setItem('poms_theme', 'light'); localStorage.removeItem('dms_dark'); localStorage.removeItem('poms_c3_dark'); }); await go('dashboard');
  check('light is the default after an explicit choice', (await theme()) === 'light');
  // exactly one visible system toggle in the top bar; no per-section repeats on the pages we control
  const toggles = page.getByRole('button', { name: 'الوضع الداكن للنظام' }); check('one system toggle in the top bar', (await toggles.count()) === 1 && (await page.locator('header').getByRole('button', { name: 'الوضع الداكن للنظام' }).count()) === 1);
  await toggles.click(); check('toggle switches to dark and sets aria-pressed', (await theme()) === 'dark' && (await toggles.getAttribute('aria-pressed')) === 'true');
  await go('citizens360'); check('dark choice persists across reload and reaches Citizen 360', (await theme()) === 'dark' && (await page.locator('.c3').first().getAttribute('data-theme')) === 'dark');
  check('Citizen 360 does not repeat the toggle', (await page.getByLabel('الوضع الليلي').count()) === 0);
  await go('archive'); check('archive keeps its own toolbar toggle bound to the SAME theme (no second state)', (await page.getByLabel('الوضع الليلي').count()) >= 1 && (await theme()) === 'dark');
  await page.getByLabel('الوضع الليلي').first().click(); check('toggling from the archive toolbar flips the system theme', (await theme()) === 'light'); await page.getByLabel('الوضع الليلي').first().click(); check('…and back', (await theme()) === 'dark');
  // ---- every main screen: light and dark contrast scan, screenshots
  const report = {}; const lightBad = {};
  for (const mode of ['light', 'dark']) {
    await page.evaluate((m) => localStorage.setItem('poms_theme', m), mode);
    for (const [hash, name] of SCREENS) {
      await go(hash); const t = await theme(); const bad = await scan(3); report[`${mode}:${hash}`] = bad.length; const key = (x) => x.replace(/^[\d.]+ /, ''); lightBad[hash] = mode === 'light' ? bad.map(key) : lightBad[hash];
      if (mode === 'light') { check(`${name} (light): theme applied`, t === 'light'); if (bad.length) console.log(`NOTE pre-existing light-mode low contrast on ${hash}: ${JSON.stringify(bad.slice(0, 3))}`); }
      else { const introduced = bad.filter((x) => !(lightBad[hash] ?? []).includes(key(x))); check(`${name} (dark): theme applied and dark mode introduces no text below 3:1 contrast`, t === 'dark' && introduced.length === 0, introduced.slice(0, 6)); }
      if (['dashboard', 'citizens360', 'letters'].includes(hash)) await page.screenshot({ path: path.join(OUT, `theme-${hash}-${mode}.png`) });
    }
  }
  // ---- surfaces that must stay light in dark mode
  await page.evaluate(() => localStorage.setItem('poms_theme', 'dark'));
  await go('letters'); await page.getByRole('tab', { name: 'الخطابات القديمة' }).click({ timeout: 15000 }); await settle(page); const sheet = page.locator('.print-sheet').first();
  if (await sheet.count()) { const st = await sheet.evaluate((e) => { const c = getComputedStyle(e); return { bg: c.backgroundColor, color: c.color }; }); check('letter paper stays white with dark ink in dark mode', st.bg === 'rgb(255, 255, 255)' && st.color !== 'rgb(255, 255, 255)', st); await sheet.screenshot({ path: path.join(OUT, 'theme-letter-dark.png') }).catch(() => undefined); }
  else check('letter preview paper present', false, 'no .print-sheet on the letters screen');
  // QR code: the citizen card QR sits on a light frame (quiet zone) in dark mode
  const s = (await call('POST', '/api/c360/search', { pageSize: 1 })).data; const regno = s.rows?.[0]?.regno ?? s.rows?.[0]?.registrationNumber;
  await go(`c360/${encodeURIComponent(regno)}`); await page.getByTestId('profile-basic').waitFor({ timeout: 20000 }); await page.getByTestId('tab-card').click(); await page.getByTestId('card-tab').locator('img').waitFor();
  const qr = await page.locator('img[alt*="QR"]').first().evaluate((e) => { const c = getComputedStyle(e); return { bg: c.backgroundColor, pad: parseFloat(c.paddingLeft), filter: c.filter, w: e.naturalWidth }; });
  check('card QR keeps a white quiet zone around it in dark mode', qr.bg === 'rgb(255, 255, 255)' && qr.pad >= 4 && qr.w > 0, qr); await page.getByTestId('card-tab').screenshot({ path: path.join(OUT, 'theme-card-dark.png') });
  check('no image on the page is recoloured by a CSS filter (QR / ID-card photos keep their pixels)', (await page.evaluate(() => [...document.images].filter((i) => getComputedStyle(i).filter !== 'none').length)) === 0);
  // printing ignores the dark theme
  await page.emulateMedia({ media: 'print' }); const pr = await page.evaluate(() => { const c = getComputedStyle(document.body); return { bg: c.backgroundColor, color: c.color }; });
  check('print media: page is not dark (white/transparent background, dark text)', /^(rgba\(0, 0, 0, 0\)|rgb\(255, 255, 255\))$/.test(pr.bg) && pr.color !== 'rgb(255, 255, 255)', pr); await page.emulateMedia({ media: 'screen' });
  // phone width
  await page.setViewportSize({ width: 390, height: 844 }); await go('dashboard'); check('phone width: the system toggle is reachable', await page.locator('header').getByRole('button', { name: 'الوضع الداكن للنظام' }).isVisible());
  check('phone width: no horizontal page scroll in dark mode', (await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 2);
  // login screen has its own toggle (no header yet)
  await page.evaluate(() => { localStorage.setItem('poms_theme', 'dark'); }); await page.context().clearCookies(); await page.evaluate(() => { try { sessionStorage.clear(); } catch { /* empty */ } }); await page.goto(BASE + '/'); await page.reload(); await settle(page);
  check('login screen follows the system theme and offers a toggle', (await theme()) === 'dark' && (await page.getByRole('button', { name: 'الوضع الداكن للنظام' }).count()) >= 1);
  console.log(`contrast offenders per screen: ${JSON.stringify(report)}`);
  check('no external (internet) requests were made', external.length === 0, external); check('no page errors', errors.length === 0, errors);
} catch (e) { check('browser suite finished without an exception', false, String(e).slice(0, 500)); await page.screenshot({ path: path.join(OUT, 'theme-fail.png'), fullPage: true }).catch(() => undefined); }
await browser.close(); const failed = results.filter((x) => !x).length; console.log(`\n${results.length - failed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
