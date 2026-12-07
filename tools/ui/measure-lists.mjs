// How the list screens behave with thousands of rows (synthetic data): time to show the list, DOM size, JS heap, typing latency in the search box (INP-style: key press → next paint),
// typing latency inside the add/edit form that sits on top of the list, and scroll smoothness (frame gaps while scrolling). CPU throttled (default 4x ≈ an office PC).
// usage: node tools/ui/measure-lists.mjs <local-base-url> <out.json> [label] [cpu=4] [runs=3]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright-core');
const [BASE, OUT, LABEL = 'lists', CPU = '4', RUNS = '3'] = process.argv.slice(2);
if (!BASE || !OUT || !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) { console.error('usage: measure-lists.mjs <local-base-url> <out.json> [label] [cpu] [runs]'); process.exit(2); }
const [user, pass] = fs.readFileSync(path.join(os.homedir(), 'POMS-Dev/ui-preview/credentials.txt'), 'utf8').split('\n')[0].split(' / ');
const lr = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: user, password: pass }) });
const cookies = lr.headers.getSetCookie().map((c) => c.split(';')[0].split('=')).map(([name, ...v]) => ({ name, value: v.join('='), url: BASE }));
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const SCREENS = [
  ['citizens (legacy list)', '#citizens', async (p) => { await p.getByTestId('tab-legacy').click(); }, 'بحث بالاسم'],
  ['requests', '#requests', null, 'بحث'],
  ['ministries', '#ministries', null, 'بحث'],
  ['employees', '#employees', null, 'بحث'],
  ['archive (classic)', '#archive', async (p) => { await p.getByRole('tab', { name: 'الأرشيف التقليدي' }).click(); }, 'بحث'],
];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const inpOf = (arr) => { const s = [...arr].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * 0.98))] : 0; };

async function once([name, hash, prep, searchHint]) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 800 }, locale: 'ar-EG', serviceWorkers: 'block', reducedMotion: process.env.MEASURE_MOTION ?? 'reduce' }); await ctx.addCookies(cookies);
  const page = await ctx.newPage(); const cdp = await ctx.newCDPSession(page); await cdp.send('Performance.enable');
  await page.goto('about:blank'); await page.goto(BASE + '/' + hash); await page.locator('#main-content').waitFor({ timeout: 40000 });
  await page.waitForFunction(() => document.querySelector('#main-content')?.innerText.length > 50, null, { timeout: 40000 });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(CPU) });
  const t0 = Date.now(); if (prep) await prep(page);
  await page.waitForSelector('main table tbody tr', { timeout: 60000 }); await page.waitForTimeout(400); const listMs = Date.now() - t0;
  const stat = await page.evaluate(() => ({ rows: document.querySelectorAll('main table tbody tr').length, dom: document.getElementsByTagName('*').length, dt: !!document.querySelector('[data-testid=data-table], main nav[aria-label="ترقيم الصفحات"]') }));
  const m = await cdp.send('Performance.getMetrics'); const heap = m.metrics.find((x) => x.name === 'JSHeapUsedSize').value / 1048576;
  await page.evaluate(() => { window.__ev = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__ev.push(e.duration); }).observe({ type: 'event', durationThreshold: 16, buffered: false }); });
  // typing in the search box
  const search = page.locator(`main input[type=text][placeholder*="${searchHint}"], main input[type=search], main input[aria-label*="${searchHint}"]`).first();
  await search.click(); await page.evaluate(() => { window.__ev.length = 0; }); await page.keyboard.type('اصطناعي رقم 12', { delay: 120 }); await page.waitForTimeout(500);
  const typing = await page.evaluate(() => [...window.__ev]); const rowsAfter = await page.evaluate(() => document.querySelectorAll('main table tbody tr').length);
  await search.fill(''); await page.waitForTimeout(500);
  // scrolling
  await page.evaluate(() => { window.__fr = []; let last = performance.now(); const f = (t) => { window.__fr.push(t - last); last = t; window.__raf = requestAnimationFrame(f); }; window.__raf = requestAnimationFrame(f); });
  for (let i = 0; i < 24; i++) { await page.mouse.move(600, 500); await page.mouse.wheel(0, i < 12 ? 500 : -500); await page.waitForTimeout(80); }
  const fr = await page.evaluate(() => { cancelAnimationFrame(window.__raf); return [...window.__fr]; }); const long = fr.filter((x) => x > 50).length; const worst = Math.max(...fr);
  await ctx.close();
  return { listMs, ...stat, heapMB: heap, typingInp: inpOf(typing), typingMax: Math.max(0, ...typing), rowsAfter, frames: fr.length, longFrames: long, worstFrame: worst };
}
const out = { label: LABEL, at: new Date().toISOString(), cpu: Number(CPU), runs: Number(RUNS), screens: {} };
for (const s of SCREENS) { const rows = []; for (let i = 0; i < Number(RUNS); i++) { try { rows.push(await once(s)); } catch (e) { console.log(s[0], 'run failed:', String(e).slice(0, 120)); } } if (!rows.length) continue; const agg = {}; for (const k of Object.keys(rows[0])) agg[k] = Math.round(med(rows.map((r) => r[k])) * 10) / 10; out.screens[s[0]] = agg; console.log(s[0].padEnd(24), JSON.stringify(agg)); }
await browser.close(); fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
