// Phase 5/5c: the admin screens that used to load whole tables (trash, reports, settings/audit log, employee performance) + directory, health and system center on synthetic databases.
// Time until the screen shows data, bytes over the wire, JS heap, typing latency in the screen's search (CPU throttled, default 4x ≈ an office PC).
// usage: node tools/ui/measure-admin.mjs <local-base-url> <out.json> [label] [cpu=4] [runs=3] [stepTimeoutSec=90]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright-core');
const [BASE, OUT, LABEL = 'admin', CPU = '4', RUNS = '3', TMO = '90'] = process.argv.slice(2);
if (!BASE || !OUT || !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) { console.error('usage: measure-admin.mjs <local-base-url> <out.json> [label] [cpu] [runs] [timeout]'); process.exit(2); }
const [user, pass] = fs.readFileSync(path.join(os.homedir(), 'POMS-Dev/ui-preview/credentials.txt'), 'utf8').split('\n')[0].split(' / ');
const T = Number(TMO) * 1000; const med = (a) => { const s = a.filter((x) => x != null).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
const browser = await chromium.launch({ channel: 'chrome', headless: true });

const SCREENS = [
  { name: 'trash', hash: '#trash', ready: () => document.querySelectorAll('main table tbody tr').length >= 5, search: 'محذوف اصطناعي 4321' },
  { name: 'reports', hash: '#reports', ready: () => document.querySelectorAll('main table tbody tr').length >= 5, search: null },
  { name: 'settings', hash: '#settings', ready: () => document.querySelectorAll('[data-testid=audit-card] tbody tr, main .divide-y > div').length >= 5, search: null },
  { name: 'directory', hash: '#directory', ready: () => document.querySelectorAll('main table tbody tr').length >= 5, search: null },
  { name: 'health', hash: '#health', ready: () => !!document.querySelector('[data-testid=health-disclaimer]') && !document.querySelector('[role=status][aria-label]'), search: null },
  { name: 'system', hash: '#system', ready: () => document.querySelectorAll('[data-testid^=tile-]').length >= 3, search: null },
  { name: 'messenger', hash: '#messenger', ready: () => !!document.querySelector('input[placeholder*="بحث في المحادثات"]'), search: null },
  { name: 'chat_review', hash: '#chat_review', ready: () => !!document.querySelector('input[placeholder="كلمة مفتاحية"]') && (document.querySelectorAll('main table tbody tr').length >= 1 || /لا توجد محادثات/.test(document.body.innerText)), search: null },
  { name: 'letters', hash: '#letters', ready: () => !!document.querySelector('.print-sheet') && !!document.querySelector('textarea'), search: null },
  { name: 'employees', hash: '#employees', prep: async (p) => { await p.getByRole('tab', { name: 'تقييم الأداء والنشاط' }).or(p.getByRole('button', { name: 'تقييم الأداء والنشاط' })).first().click(); }, ready: () => document.querySelectorAll('main table tbody tr').length >= 2 && /\d/.test(document.querySelector('main table tbody')?.innerText ?? ''), search: null },
];

async function once(s) {
  const lr = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: user, password: pass }) });
  const cookies = lr.headers.getSetCookie().map((c) => c.split(';')[0].split('=')).map(([name, ...v]) => ({ name, value: v.join('='), url: BASE }));
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 800 }, locale: 'ar-EG', serviceWorkers: 'block', reducedMotion: process.env.MEASURE_MOTION ?? 'reduce' }); await ctx.addCookies(cookies);
  const page = await ctx.newPage(); const cdp = await ctx.newCDPSession(page); await cdp.send('Performance.enable'); await cdp.send('Network.enable');
  let bytes = 0; cdp.on('Network.loadingFinished', (e) => { bytes += e.encodedDataLength; });
  const out = {};
  try {
    await page.goto('about:blank'); await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(CPU) });
    const t0 = Date.now(); await page.goto(BASE + '/' + s.hash); await page.locator('#main-content').waitFor({ timeout: T });
    if (s.prep) { await page.waitForTimeout(800); await s.prep(page); }
    await page.waitForFunction(s.ready, null, { timeout: T }); out.openMs = Date.now() - t0; out.openKB = Math.round(bytes / 1024);
    out.rows = await page.evaluate(() => document.querySelectorAll('main table tbody tr').length);
    if (s.search) {
      await page.evaluate(() => { window.__ev = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__ev.push(e.duration); }).observe({ type: 'event', durationThreshold: 16 }); });
      const inp = page.locator('main input[type=search], main input[type=text][placeholder*="بحث"]').first(); await inp.click(); await page.evaluate(() => { window.__ev.length = 0; });
      await page.keyboard.type(s.search, { delay: 120 }); const t1 = Date.now();
      await page.waitForFunction((t) => { const r = document.querySelectorAll('main table tbody tr'); return r.length >= 1 && r.length <= 3 && [...r].some((x) => x.innerText.includes(t.split(' ').pop())); }, s.search, { timeout: T }); out.searchMs = Date.now() - t1;
      const ev = (await page.evaluate(() => [...window.__ev])).sort((a, b) => a - b); out.typingInp = Math.round(ev.length ? ev[Math.min(ev.length - 1, Math.floor(ev.length * 0.98))] : 0);
    }
    const m = await cdp.send('Performance.getMetrics'); out.heapMB = Math.round(m.metrics.find((x) => x.name === 'JSHeapUsedSize').value / 1048576);
  } catch (e) { out.error = String(e).slice(0, 140); }
  await ctx.close(); return out;
}
const result = { label: LABEL, base: BASE, at: new Date().toISOString(), cpu: Number(CPU), screens: {} };
const ONLY = process.env.MEASURE_ONLY ? new RegExp(process.env.MEASURE_ONLY) : null;   // e.g. MEASURE_ONLY='^(messenger|letters)$'
for (const s of SCREENS.filter((x) => !ONLY || ONLY.test(x.name))) {
  const rows = []; for (let i = 0; i < Number(RUNS); i++) rows.push(await once(s));
  const agg = {}; for (const k of new Set(rows.flatMap((r) => Object.keys(r)))) { const v = rows.map((r) => r[k]); agg[k] = typeof v.find((x) => x != null) === 'string' ? v.find((x) => x != null) : med(v); }
  result.screens[s.name] = agg; console.log(LABEL, s.name.padEnd(10), JSON.stringify(agg));
}
fs.writeFileSync(OUT, JSON.stringify(result, null, 1)); await browser.close();
