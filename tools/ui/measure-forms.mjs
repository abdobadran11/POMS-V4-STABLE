// Typing latency INSIDE the add/edit forms that sit on top of a big list (production build, CPU throttled, thousands of synthetic records): key press → next paint, like INP.
// This is the evidence for "do we need React Hook Form?": if typing in a plain controlled form is already fast, the library would buy nothing.
// usage: node tools/ui/measure-forms.mjs <local-base-url> <out.json> [label] [cpu=4] [runs=3]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright-core');
const [BASE, OUT, LABEL = 'forms', CPU = '4', RUNS = '3'] = process.argv.slice(2);
if (!BASE || !OUT || !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) { console.error('usage: measure-forms.mjs <local-base-url> <out.json> [label] [cpu] [runs]'); process.exit(2); }
const [user, pass] = fs.readFileSync(path.join(os.homedir(), 'POMS-Dev/ui-preview/credentials.txt'), 'utf8').split('\n')[0].split(' / ');
const lr = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: user, password: pass }) });
const cookies = lr.headers.getSetCookie().map((c) => c.split(';')[0].split('=')).map(([name, ...v]) => ({ name, value: v.join('='), url: BASE }));
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const FORMS = [
  ['request form (description)', '#requests', async (p) => { await p.getByRole('button', { name: /طلب جديد|تسجيل طلب|معاملة جديدة|إضافة طلب/ }).first().click(); await p.waitForSelector('div.fixed form textarea', { timeout: 240000 }); }, 'div.fixed form textarea'],
  ['citizen edit form (name)', '#citizens', async (p) => { await p.getByTestId('tab-legacy').click(); await p.waitForSelector('main table tbody tr', { timeout: 240000 }); await p.locator('main table tbody tr').first().locator('button[title="تعديل البيانات"]').click(); await p.waitForSelector('div.fixed form input[type=text]', { timeout: 240000 }); }, 'div.fixed form input[type=text]'],
];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
async function once([name, hash, open, sel]) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 800 }, locale: 'ar-EG', serviceWorkers: 'block', reducedMotion: 'reduce' }); await ctx.addCookies(cookies); const page = await ctx.newPage(); page.setDefaultTimeout(240000); const cdp = await ctx.newCDPSession(page);
  await page.goto('about:blank'); await page.goto(BASE + '/' + hash); await page.locator('#main-content').waitFor({ timeout: 40000 });
  await page.waitForFunction(() => performance.getEntriesByType('resource').some((e) => e.name.includes('/api/data') && e.responseEnd > 0), null, { timeout: 90000 }); await page.waitForTimeout(1500);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(CPU) }); const t0 = Date.now(); await open(page); const openMs = Date.now() - t0; await page.waitForTimeout(800);
  await page.evaluate(() => { window.__ev = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__ev.push(e.duration); }).observe({ type: 'event', durationThreshold: 16 }); });
  const f = page.locator(sel).first(); await f.click(); await page.evaluate(() => { window.__ev.length = 0; }); await page.keyboard.type('كتابة اختبار الأداء', { delay: 120 }); await page.waitForTimeout(600);
  const ev = await page.evaluate(() => [...window.__ev].sort((a, b) => a - b)); await ctx.close();
  return { openMs, typingInp: ev.length ? ev[Math.min(ev.length - 1, Math.floor(ev.length * 0.98))] : 0, typingMax: Math.max(0, ...ev), slowKeys: ev.filter((x) => x > 100).length };
}
const out = { label: LABEL, at: new Date().toISOString(), cpu: Number(CPU), forms: {} };
for (const f of FORMS) { const rows = []; for (let i = 0; i < Number(RUNS); i++) { try { rows.push(await once(f)); } catch (e) { console.log(f[0], 'run failed', String(e).slice(0, 100)); } } if (!rows.length) continue; const agg = {}; for (const k of Object.keys(rows[0])) agg[k] = Math.round(med(rows.map((r) => r[k])) * 10) / 10; out.forms[f[0]] = agg; console.log(f[0].padEnd(28), JSON.stringify(agg)); }
await browser.close(); fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
