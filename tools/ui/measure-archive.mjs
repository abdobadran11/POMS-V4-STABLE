// Phase 4: the archive screens with thousands of index rows / documents (synthetic databases only). CPU throttled (default 4x ≈ an office PC).
// Smart explorer (open, open a folder, search), classic archive (open, page, sort, search) and ministry follow-ups; time, bytes over the wire, JS heap, typing latency.
// usage: node tools/ui/measure-archive.mjs <local-base-url> <out.json> [label] [cpu=4] [runs=3] [stepTimeoutSec=90]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright-core');
const [BASE, OUT, LABEL = 'archive', CPU = '4', RUNS = '3', TMO = '90'] = process.argv.slice(2);
if (!BASE || !OUT || !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) { console.error('usage: measure-archive.mjs <local-base-url> <out.json> [label] [cpu] [runs] [timeout]'); process.exit(2); }
const [user, pass] = fs.readFileSync(path.join(os.homedir(), 'POMS-Dev/ui-preview/credentials.txt'), 'utf8').split('\n')[0].split(' / ');
const T = Number(TMO) * 1000; const med = (a) => { const s = a.filter((x) => x != null).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
const p98 = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * 0.98))] : 0; };
const browser = await chromium.launch({ channel: 'chrome', headless: true });

async function once() {
  const lr = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: user, password: pass }) });
  const cookies = lr.headers.getSetCookie().map((c) => c.split(';')[0].split('=')).map(([name, ...v]) => ({ name, value: v.join('='), url: BASE }));
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 800 }, locale: 'ar-EG', serviceWorkers: 'block', reducedMotion: process.env.MEASURE_MOTION ?? 'reduce' }); await ctx.addCookies(cookies);
  const page = await ctx.newPage(); const cdp = await ctx.newCDPSession(page); await cdp.send('Performance.enable'); await cdp.send('Network.enable');
  let bytes = 0; cdp.on('Network.loadingFinished', (e) => { bytes += e.encodedDataLength; });
  const out = {}; const mark = () => bytes;
  try {
    await page.goto('about:blank'); await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(CPU) });
    // smart explorer
    let b0 = mark(); const t0 = Date.now(); await page.goto(BASE + '/#archive');
    await page.waitForSelector('[data-testid=dms-root], .dms-root', { timeout: T }); await page.waitForFunction(() => document.querySelectorAll('[data-testid=dms-item]').length > 3, null, { timeout: T });
    await page.waitForTimeout(600); out.explorerOpenMs = Date.now() - t0 - 600; out.explorerOpenKB = Math.round((mark() - b0) / 1024);
    out.explorerItems = await page.evaluate(() => document.querySelectorAll('[data-testid=dms-item]').length); out.explorerStatus = (await page.locator('[data-testid=dms-root], .dms-root').innerText()).match(/\d+ مجلد · \d+ ملف/)?.[0] ?? '';
    const folder = page.locator('[data-testid=dms-item]').first(); const fname = await folder.getAttribute('data-name'); b0 = mark(); const t1 = Date.now(); await folder.dblclick();
    await page.waitForFunction((n) => !!document.querySelector('[data-testid=dms-root], .dms-root') && /\d+ مجلد · \d+ ملف/.test(document.querySelector('[data-testid=dms-root], .dms-root').innerText) && [...document.querySelectorAll('[data-testid=dms-item]')].every((e) => e.getAttribute('data-name') !== n), fname, { timeout: T }); out.folderOpenMs = Date.now() - t1; out.folderItems = await page.evaluate(() => document.querySelectorAll('[data-testid=dms-item]').length); out.folderOpenKB = Math.round((mark() - b0) / 1024);
    // classic archive
    b0 = mark(); const t2 = Date.now(); await page.getByRole('tab', { name: 'الأرشيف التقليدي' }).click(); await page.waitForSelector('[data-testid=archive-docs-table] tbody tr', { timeout: T }); await page.waitForFunction(() => !document.querySelector('main [role=status][aria-label*="جارٍ"]'), null, { timeout: T });
    out.classicOpenMs = Date.now() - t2; out.classicOpenKB = Math.round((mark() - b0) / 1024); out.classicRows = await page.locator('[data-testid=archive-docs-table] tbody tr').count();
    const first = await page.locator('[data-testid=archive-docs-table] tbody tr').first().innerText();
    void first; const t3 = Date.now(); await page.locator('[data-testid=archive-docs-table] thead th button[aria-label^="ترتيب حسب"]').nth(1).click(); await page.waitForFunction(() => !!document.querySelector('[data-testid=archive-docs-table] th[aria-sort=ascending]') && !document.querySelector('[data-testid=archive-docs-table] table[aria-busy=true]'), null, { timeout: T }); out.classicSortMs = Date.now() - t3;
    await page.evaluate(() => { window.__ev = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__ev.push(e.duration); }).observe({ type: 'event', durationThreshold: 16 }); });
    const search = page.locator('main input[type=text][placeholder*="بحث"]').first(); await search.click(); await page.evaluate(() => { window.__ev.length = 0; });
    await page.keyboard.type('اصطناعي 2437.pdf', { delay: 120 }); const t4 = Date.now();
    await page.waitForFunction(() => { const rows = document.querySelectorAll('[data-testid=archive-docs-table] tbody tr'); return rows.length >= 1 && rows.length <= 5 && [...rows].some((r) => r.innerText.includes('2437')); }, null, { timeout: T }); out.classicSearchMs = Date.now() - t4;
    out.classicTypingInp = Math.round(p98(await page.evaluate(() => [...window.__ev]))); await search.fill(''); await page.waitForTimeout(500);
    // ministry follow-ups
    b0 = mark(); const t5 = Date.now(); await page.getByRole('button', { name: /طلبات الوزارات \(/ }).click(); await page.waitForFunction(() => /\d+ طلب/.test(document.querySelector('#main-content')?.innerText ?? ''), null, { timeout: T });
    out.followUpOpenMs = Date.now() - t5; out.followUpOpenKB = Math.round((mark() - b0) / 1024);
    const m = await cdp.send('Performance.getMetrics'); out.heapMB = Math.round(m.metrics.find((x) => x.name === 'JSHeapUsedSize').value / 1048576); out.totalMB = Math.round(bytes / 1048576 * 10) / 10;
  } catch (e) { out.error = String(e).slice(0, 160); out.totalMB = Math.round(bytes / 1048576 * 10) / 10; }
  await ctx.close(); return out;
}
const rows = []; for (let i = 0; i < Number(RUNS); i++) { const o = await once(); rows.push(o); console.log(LABEL, 'run', i + 1, JSON.stringify(o)); }
const agg = {}; for (const k of new Set(rows.flatMap((r) => Object.keys(r)))) { const v = rows.map((r) => r[k]); agg[k] = typeof v.find((x) => x != null) === 'string' ? v.find((x) => x != null) : med(v); }
console.log(LABEL, 'MEDIAN', JSON.stringify(agg)); fs.writeFileSync(OUT, JSON.stringify({ label: LABEL, base: BASE, at: new Date().toISOString(), cpu: Number(CPU), runs: rows, median: agg }, null, 1)); await browser.close();
