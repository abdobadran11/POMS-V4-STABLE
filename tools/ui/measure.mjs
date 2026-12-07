// Load-speed / bundle measurement on the SYNTHETIC preview (production build served by tools/ui/preview-run.sh <port> production).
// Chrome via Playwright, cache disabled, service worker blocked, CPU throttled (default 4x ~ an old office PC). Median of N cold loads.
// Optional network emulation: MEASURE_NET=wifi (10 Mbit/s, 40 ms) | slow (4 Mbit/s, 80 ms) | none (default).
// usage: node tools/ui/measure.mjs <local-base-url> <out.json> [label] [runs=5] [cpu=4]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright-core');
const [BASE, OUT, LABEL = 'measure', RUNS = '5', CPU = '4'] = process.argv.slice(2);
if (!BASE || !OUT || !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) { console.error('usage: measure.mjs <local-base-url> <out.json> [label] [runs] [cpu]'); process.exit(2); }
const [adminU, adminP] = fs.readFileSync(path.join(os.homedir(), 'POMS-Dev', 'ui-preview', 'credentials.txt'), 'utf8').trim().split('\n')[0].split(' / ');
// one login for the whole run (repeated logins trip the server's brute-force protection); the session cookies are reused for every cold load
const lr = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: adminU, password: adminP }) });
if (lr.status !== 200) { console.error('login failed', lr.status); process.exit(1); }
const cookies = lr.headers.getSetCookie().map((c) => c.split(';')[0].split('=')).map(([name, ...v]) => ({ name, value: v.join('='), url: BASE }));
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const browser = await chromium.launch({ channel: 'chrome', headless: true });

async function once(route, authed) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, serviceWorkers: 'block', locale: 'ar-EG' });
  const page = await ctx.newPage(); const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable'); await cdp.send('Performance.enable'); await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  const NET = { wifi: [10e6 / 8, 40], slow: [4e6 / 8, 80] }[process.env.MEASURE_NET ?? ''];
  if (NET) await cdp.send('Network.emulateNetworkConditions', { offline: false, downloadThroughput: NET[0], uploadThroughput: NET[0], latency: NET[1] }); await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(CPU) });
  if (authed) await ctx.addCookies(cookies);
  await page.addInitScript(() => { window.__m = { lcp: 0, long: 0 }; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__m.lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true }); new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__m.long += Math.max(0, e.duration - 50); }).observe({ type: 'longtask', buffered: true }); });
  await page.goto(BASE + route, { waitUntil: 'load' });
  // "ready" = the app shell rendered real content (sidebar with nav for authed, login form otherwise)
  const sel = authed ? 'text=لوحة التحكم' : 'input[type=password]';
  await page.waitForSelector(sel, { timeout: 30000 });
  // authenticated screens also wait until the data request (/api/data) has finished: with thousands of records that is what the user actually waits for
  if (authed) await page.waitForFunction(() => performance.getEntriesByType('resource').some((e) => e.name.includes('/api/data') && e.responseEnd > 0), null, { timeout: 90000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const r = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0]; const res = performance.getEntriesByType('resource');
    const js = res.filter((e) => /\.js(\?|$)/.test(e.name)); const early = (e) => e.responseEnd <= nav.loadEventEnd + 30; const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0;
    return { dcl: nav.domContentLoadedEventEnd, load: nav.loadEventEnd, fcp, lcp: window.__m.lcp, tbt: window.__m.long, dataMs: (res.find((e) => e.name.includes('/api/data'))?.responseEnd ?? 0), dataKB: (res.find((e) => e.name.includes('/api/data'))?.encodedBodySize ?? 0) / 1024, dataRawKB: (res.find((e) => e.name.includes('/api/data'))?.decodedBodySize ?? 0) / 1024, requests: res.length + 1, jsInitialKB: js.filter(early).reduce((a, e) => a + e.encodedBodySize, 0) / 1024, jsInitialCount: js.filter(early).length, jsCount: js.length, jsInitialRawKB: js.filter(early).reduce((a, e) => a + e.decodedBodySize, 0) / 1024, jsKB: js.reduce((a, e) => a + e.encodedBodySize, 0) / 1024, jsRawKB: js.reduce((a, e) => a + e.decodedBodySize, 0) / 1024, allKB: res.reduce((a, e) => a + e.encodedBodySize, 0) / 1024 };
  });
  const m = await cdp.send('Performance.getMetrics').catch(() => null); r.heapMB = (m?.metrics.find((x) => x.name === 'JSHeapUsedSize')?.value ?? 0) / 1048576;
  await ctx.close(); return r;
}
const out = { label: LABEL, at: new Date().toISOString(), network: process.env.MEASURE_NET ?? 'none', cpuThrottle: Number(CPU), runs: Number(RUNS), results: {} };
for (const [name, route, authed] of [['login (cold, logged out)', '/', false], ['dashboard (cold, logged in)', '/#dashboard', true], ['citizens (cold, logged in)', '/#citizens', true], ['archive (cold, logged in)', '/#archive', true]]) {
  const rows = []; for (let i = 0; i < Number(RUNS); i++) rows.push(await once(route, authed));
  const agg = {}; for (const k of Object.keys(rows[0])) agg[k] = Math.round(med(rows.map((r) => r[k])) * 10) / 10; out.results[name] = agg;
  console.log(name, JSON.stringify(agg));
}
await browser.close(); fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
