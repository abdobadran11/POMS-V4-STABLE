// "No white screen" in REAL Google Chrome: the page shows «loading» from the first byte, shows nothing of the guard after a normal start, and shows an explicit Arabic message with recovery buttons when the application's
// JavaScript fails to load or hangs; a missing lazily loaded part after an update (vite:preloadError) reloads ONCE. The failures are simulated in the browser (routes); no server is stopped.
//   node pw-bootguard.mjs <base> <screenshots-dir>
import path from 'node:path'; import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core');
const [BASE, OUT] = process.argv.slice(2);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 300)}` : ''}`); };
const MAIN = /\/src\/main\.tsx|\/assets\/index-[^/]*\.js/;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
const fresh = async () => { const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'ar-EG', serviceWorkers: 'block' }); const page = await ctx.newPage(); const csp = []; page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) csp.push(m.text().slice(0, 160)); }); page.on('pageerror', () => undefined); return { ctx, page, csp }; };
const mounted = (page) => page.waitForFunction(() => !document.querySelector('#boot') && document.querySelector('#root')?.children.length > 0, null, { timeout: 30000 }).then(() => true, () => false);
try {
  console.log('--- normal start');
  { const { ctx, page, csp } = await fresh(); await page.route(MAIN, async (r) => { await new Promise((x) => setTimeout(x, 2500)); await r.continue(); });
    await page.goto(BASE + '/', { waitUntil: 'commit' });
    const early = await page.waitForSelector('#boot', { timeout: 5000 }).then(async (h) => ({ text: (await h.innerText()).trim(), visible: await h.isVisible() }), () => null);
    check('while the application is still loading the page is NOT blank: it says «جارٍ تحميل POMS» from the first moment', early && early.visible && /جارٍ تحميل/.test(early.text), early);
    check('the application then starts and nothing of the guard remains in the page', await mounted(page) && (await page.locator('#boot').count()) === 0);
    check('the strict content-security-policy is not violated by the guard (no inline script, nothing blocked)', csp.length === 0, csp);
    await page.screenshot({ path: path.join(OUT, 'bootguard-normal.png') }); await ctx.close(); }
  console.log('--- the application bundle cannot be loaded');
  { const { ctx, page } = await fresh(); await page.route(MAIN, (r) => r.abort('failed')); await page.goto(BASE + '/');
    const msg = await page.waitForSelector('#boot[data-failed]', { timeout: 15000 }).then((h) => h.innerText(), () => '');
    check('an explicit Arabic message replaces the blank page (not silent)', /تعذّر تشغيل البرنامج/.test(msg), msg.slice(0, 120));
    check('with the likely causes and both recovery buttons', /الخادم ما زال يبدأ/.test(msg) && /إعادة المحاولة/.test(msg) && /مسح الذاكرة المؤقتة/.test(msg) && (await page.locator('#boot-retry').isVisible()) && (await page.locator('#boot-reset').isVisible()), msg.slice(0, 200));
    await page.screenshot({ path: path.join(OUT, 'bootguard-failed.png') });
    await page.unroute(MAIN); await page.locator('#boot-retry').click(); check('after the cause is gone «إعادة المحاولة» brings the application up', await mounted(page)); await ctx.close(); }
  { const { ctx, page } = await fresh(); await page.route(MAIN, (r) => r.abort('failed')); await page.goto(BASE + '/'); await page.waitForSelector('#boot[data-failed]', { timeout: 15000 });
    await page.unroute(MAIN); await page.locator('#boot-reset').click(); check('«مسح الذاكرة المؤقتة وإعادة التحميل» also recovers (stale service worker and caches cleared)', await mounted(page)); await ctx.close(); }
  console.log('--- the application bundle hangs (server busy / half-downloaded)');
  { const { ctx, page } = await fresh(); await page.route(MAIN, () => undefined); await page.goto(BASE + '/', { waitUntil: 'commit' }); const t0 = Date.now();
    const msg = await page.waitForSelector('#boot[data-failed]', { timeout: 25000 }).then((h) => h.innerText(), () => '');
    check('after about 15 s of silence the explanation appears (instead of an endless blank/loading page)', /تعذّر تشغيل البرنامج/.test(msg) && Date.now() - t0 > 12000 && Date.now() - t0 < 22000, [Date.now() - t0, msg.slice(0, 60)]); await ctx.close(); }
  console.log('--- a lazily loaded part missing after an update');
  { const { ctx, page } = await fresh(); await page.goto(BASE + '/'); await mounted(page); await page.evaluate(() => { window.__marker = 1; });
    const nav = page.waitForEvent('framenavigated', { timeout: 15000 }).then(() => true, () => false); await page.evaluate(() => window.dispatchEvent(new Event('vite:preloadError', { cancelable: true })));
    check('the first preload failure reloads the page once (stale copy cleared)', (await nav) && await page.evaluate(() => window.__marker === undefined), 'no reload'); await mounted(page);
    await page.evaluate(() => { window.__marker = 2; window.dispatchEvent(new Event('vite:preloadError', { cancelable: true })); }); await new Promise((x) => setTimeout(x, 2500));
    check('a second one within a minute does NOT loop-reload', await page.evaluate(() => window.__marker === 2)); await ctx.close(); }
} catch (e) { check('suite did not crash', false, String(e).slice(0, 300)); }
await browser.close();
const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
