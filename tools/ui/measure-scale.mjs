// Phase 3.5: how the app behaves at 3k / 10k / 50k records (synthetic databases poms_ui_3k|10k|50k).
// One server, one database, one build per run: login, dashboard, opening citizens/requests, searching, sorting, typing latency (INP-style), JS heap and bytes
// over the wire. CPU throttled (default 4x ≈ an office PC). Works on the old build (commit 96d4847, everything loaded at sign-in) and the new one alike.
// usage: node tools/ui/measure-scale.mjs <local-base-url> <out.json> [label] [cpu=4] [runs=3] [stepTimeoutSec=90] [records=3000]
// (the search term is the record in the middle of the data: citizen national id 29000000<nnnnnn>, request REQ-SYN-<n>)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright-core');
const [BASE, OUT, LABEL = 'scale', CPU = '4', RUNS = '3', TMO = '90', N = '3000'] = process.argv.slice(2);
if (!BASE || !OUT || !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) { console.error('usage: measure-scale.mjs <local-base-url> <out.json> [label] [cpu] [runs] [timeout]'); process.exit(2); }
const [user, pass] = fs.readFileSync(path.join(os.homedir(), 'POMS-Dev/ui-preview/credentials.txt'), 'utf8').split('\n')[0].split(' / ');
const T = Number(TMO) * 1000;
const med = (a) => { const s = a.filter((x) => x != null).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
const p98 = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * 0.98))] : 0; };
const login = async () => { const t = Date.now(); const r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: user, password: pass }) }); return { ms: Date.now() - t, r }; };
const browser = await chromium.launch({ channel: 'chrome', headless: true });

const SCREENS = [
  { name: 'citizens', hash: '#citizens', prep: async (p) => { await p.getByTestId('tab-legacy').click(); }, term: '29000000' + String(Math.floor(Number(N) / 2) + 1).padStart(6, '0') },
  { name: 'requests', hash: '#requests', prep: null, term: 'REQ-SYN-' + (Math.floor(Number(N) / 2) + 1) },
];

async function once() {
  const { ms: loginApiMs, r } = await login();
  const cookies = r.headers.getSetCookie().map((c) => c.split(';')[0].split('=')).map(([name, ...v]) => ({ name, value: v.join('='), url: BASE }));
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 800 }, locale: 'ar-EG', serviceWorkers: 'block', reducedMotion: process.env.MEASURE_MOTION ?? 'reduce' }); await ctx.addCookies(cookies);
  const page = await ctx.newPage(); const cdp = await ctx.newCDPSession(page);
  await cdp.send('Performance.enable'); await cdp.send('Network.enable');
  let bytes = 0, reqs = 0, biggest = 0, biggestUrl = ''; const sizes = new Map();
  cdp.on('Network.requestWillBeSent', (e) => { sizes.set(e.requestId, e.request.url); });
  cdp.on('Network.loadingFinished', (e) => { bytes += e.encodedDataLength; reqs++; if (e.encodedDataLength > biggest) { biggest = e.encodedDataLength; biggestUrl = (sizes.get(e.requestId) || '').replace(BASE, '').slice(0, 60); } });
  let inflight = 0, lastNet = Date.now(); cdp.on('Network.requestWillBeSent', () => { inflight++; lastNet = Date.now(); }); cdp.on('Network.loadingFinished', () => { inflight--; lastNet = Date.now(); }); cdp.on('Network.loadingFailed', () => { inflight--; lastNet = Date.now(); });
  const idle = () => page.waitForFunction(() => true).then(async () => { while (inflight > 0 || Date.now() - lastNet < 500) await new Promise((r) => setTimeout(r, 50)); });
  const out = { loginApiMs };
  try {
    await page.goto('about:blank'); await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(CPU) });
    const t0 = Date.now(); await page.goto(BASE + '/#dashboard');
    await page.locator('#main-content').waitFor({ timeout: T });
    await page.waitForFunction(() => { const m = document.querySelector('#main-content'); return m && m.innerText.length > 120 && !m.querySelector('[role=status][aria-label*="جارٍ"]'); }, null, { timeout: T });
    out.dashboardMs = Date.now() - t0; await Promise.race([idle(), page.waitForTimeout(T).then(() => { throw new Error('network never idle'); })]);
    out.dashboardIdleMs = Date.now() - t0 - 500; out.dashboardKB = Math.round(bytes / 1024); out.dashboardReqs = reqs; out.dashboardBiggest = `${biggestUrl} ${Math.round(biggest / 1024)}KB`;
    await page.evaluate(() => { window.__ev = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__ev.push(e.duration); }).observe({ type: 'event', durationThreshold: 16 }); });
    for (const s of SCREENS) {
      const b0 = bytes; const t1 = Date.now();
      await page.evaluate((h) => { location.hash = h; }, s.hash); if (s.prep) { await page.locator('[data-testid=tab-legacy]').waitFor({ timeout: T }); await s.prep(page); }
      await page.waitForSelector('main table tbody tr', { timeout: T }); await page.waitForFunction(() => !document.querySelector('main [role=status][aria-label*="جارٍ"]'), null, { timeout: T });
      out[s.name + 'OpenMs'] = Date.now() - t1; out[s.name + 'OpenKB'] = Math.round((bytes - b0) / 1024);
      const first = await page.locator('main table tbody tr').first().innerText();
      // sort: second sortable column
      const t2 = Date.now(); await page.locator('main thead th button[aria-label^="ترتيب حسب"]').nth(1).click();
      await page.waitForFunction((f) => document.querySelector('main table tbody tr')?.innerText !== f, first, { timeout: T }); out[s.name + 'SortMs'] = Date.now() - t2;
      // search for ONE record somewhere in the middle of the data
      const search = page.locator('main input[type=text][placeholder*="بحث"], main input[type=search], main input[aria-label*="بحث"]').first();
      await search.click(); await page.evaluate(() => { window.__ev.length = 0; }); await page.keyboard.type(s.term, { delay: 120 });
      const t3 = Date.now();
      await page.waitForFunction((t) => { const rows = document.querySelectorAll('main table tbody tr'); return rows.length >= 1 && rows.length <= 3 && [...rows].some((r) => r.innerText.includes(t)); }, s.term, { timeout: T });
      out[s.name + 'SearchMs'] = Date.now() - t3;
      const ev = await page.evaluate(() => [...window.__ev]); out[s.name + 'TypingInp'] = Math.round(p98(ev));
      await search.fill(''); await page.waitForTimeout(600);
    }
    const m = await cdp.send('Performance.getMetrics'); out.heapMB = Math.round(m.metrics.find((x) => x.name === 'JSHeapUsedSize').value / 1048576);
    out.totalMB = Math.round(bytes / 1048576 * 10) / 10;
  } catch (e) { out.error = String(e).slice(0, 140); out.heapMB = null; out.totalMB = Math.round(bytes / 1048576 * 10) / 10; }
  await ctx.close(); return out;
}
const rows = []; for (let i = 0; i < Number(RUNS); i++) { const o = await once(); rows.push(o); console.log(LABEL, 'run', i + 1, JSON.stringify(o)); }
const agg = {}; for (const k of new Set(rows.flatMap((r) => Object.keys(r)))) { const v = rows.map((r) => r[k]); agg[k] = typeof v.find((x) => x != null) === 'string' ? v.find((x) => x != null) : med(v); }
const errors = rows.filter((r) => r.error).length;
console.log(LABEL, 'MEDIAN', JSON.stringify(agg), errors ? `(${errors}/${rows.length} runs failed)` : '');
fs.writeFileSync(OUT, JSON.stringify({ label: LABEL, base: BASE, at: new Date().toISOString(), cpu: Number(CPU), runs: rows, median: agg, failedRuns: errors }, null, 1));
await browser.close();
