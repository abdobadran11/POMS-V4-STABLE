// Reference screenshots of every POMS screen (Chrome via Playwright) on the SYNTHETIC preview server.
// usage: node tools/ui/capture.mjs <base-url> <out-dir> [label]   -> <out-dir>/<screen>__<desktop|mobile>__<light|dark>.png + index.html + report.json
// CAPTURE_ONLY=<regex> limits the screens; CAPTURE_WAIT=<ms> waits longer after each load (huge lists); CAPTURE_EXTRA=1 adds the new phase-1 states (notifications drawer, account menu, collapsed sidebar, phone menu, sign-in error); they only exist in the new UI.
// Output stays outside Git (default ~/POMS-Dev/ui-preview/). Refuses non-local hosts.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright-core');

const BASE = process.argv[2]; const OUT = process.argv[3]; const LABEL = process.argv[4] ?? 'capture';
if (!BASE || !OUT || !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) { console.error('usage: capture.mjs <local-base-url> <out-dir> [label]'); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });
const creds = fs.readFileSync(path.join(os.homedir(), 'POMS-Dev', 'ui-preview', 'credentials.txt'), 'utf8').trim().split('\n').map((l) => l.split(' / '));
const [adminU, adminP] = creds[0]; const [empU, empP] = creds[1] ?? [];
const ALL_VPS = { desktop: { width: 1366, height: 768 }, tablet: { width: 768, height: 1024 }, mobile: { width: 390, height: 844 } };
// CAPTURE_VPS=desktop,tablet,mobile picks the sizes (default: desktop and mobile as in the earlier phases); CAPTURE_STATES=1 adds the basic states (loading, empty, keyboard focus, discard confirmation)
const VPS = Object.fromEntries(Object.entries(ALL_VPS).filter(([k]) => (process.env.CAPTURE_VPS ?? 'desktop,mobile').split(',').includes(k)));
const THEMES = ['light', 'dark'];
const nap = (ms) => new Promise((r) => setTimeout(r, ms));

// [name, hash/path, optional action]. Hash sections follow App.tsx VALID_SECTIONS.
const ONLY = process.env.CAPTURE_ONLY ? new RegExp(process.env.CAPTURE_ONLY) : null; const WAIT = Number(process.env.CAPTURE_WAIT ?? 2200);
const ALL_SCREENS = [
  ['dashboard-manager', '#dashboard'], ['citizens', '#citizens'], ['citizens-legacy', '#citizens', async (p) => { await p.getByTestId('tab-legacy').click().catch(() => {}); }], ['citizens360', '#citizens360'], ['requests', '#requests'],
  ['outgoing', '#outgoing'], ['incoming', '#incoming'], ['ministries', '#ministries'], ['directory', '#directory'], ['health', '#health'],
  ['archive-smart', '#archive'], ['archive-classic', '#archive', async (p) => { await p.getByRole('tab', { name: 'الأرشيف التقليدي' }).click().catch(() => {}); }],
  ['archive-dashboard', '#archive', async (p) => { await p.getByRole('tab', { name: 'لوحة الأرشيف' }).click().catch(() => {}); }], ['archive-scanner', '#archive', async (p) => { await p.getByRole('tab', { name: 'الاسكنر' }).click().catch(() => {}); }],
  ['archive-classify', '#archive', async (p) => { await p.getByRole('tab', { name: 'التصنيف الذكي' }).click().catch(() => {}); }], ['archive-admin', '#archive', async (p) => { await p.getByRole('tab', { name: 'الإدارة' }).click().catch(() => {}); }],
  ['archive-classic-upload', '#archive', async (p) => { await p.getByRole('tab', { name: 'الأرشيف التقليدي' }).click().catch(() => {}); await p.getByRole('button', { name: 'رفع وأرشفة مستند' }).click().catch(() => {}); }],
  ['archive-classic-legacy', '#archive', async (p) => { await p.getByRole('tab', { name: 'الأرشيف التقليدي' }).click().catch(() => {}); await p.getByRole('button', { name: 'رفع ملفات ومجلدات قديمة' }).click().catch(() => {}); }],
  ['archive-classic-followups', '#archive', async (p) => { await p.getByRole('tab', { name: 'الأرشيف التقليدي' }).click().catch(() => {}); await p.getByRole('button', { name: /طلبات الوزارات \(/ }).click().catch(() => {}); }],
  ['send-task', '#employees', async (p) => { await p.getByRole('button', { name: 'تكليف موظف', exact: true }).click().catch(() => {}); }],
  ['citizen360-profile', '#citizens360', async (p) => { await p.locator('[data-row], tr.click, tbody tr').first().click().catch(() => {}); }],
  ['letters', '#letters'], ['employees', '#employees'], ['reports', '#reports'], ['trash', '#trash'], ['messenger', '#messenger'], ['chat-review', '#chat_review'],
  ['whatsapp', '#whatsapp'], ['settings', '#settings'], ['system', '#system'],
  ['eforms-overview', '#eforms'], ['eforms-graduates', '#eforms', async (p) => { await p.locator('[data-testid=eforms-tab-graduates]').click().catch(() => {}); await nap(1200); }],
  ['eforms-detail', '#eforms', async (p) => { await p.locator('[data-testid=eforms-tab-graduates]').click().catch(() => {}); await nap(1200); await p.locator('[data-testid=eforms-row]').first().click().catch(() => {}); await nap(900); }],
  ['eforms-complaints', '#eforms', async (p) => { await p.locator('[data-testid=eforms-tab-complaints]').click().catch(() => {}); await nap(1200); }],
  ['eforms-manage', '#eforms', async (p) => { await p.locator('[data-testid=eforms-tab-manage]').click().catch(() => {}); await nap(1500); }],
  ['search', '#dashboard', async (p) => { const i = p.getByRole('combobox', { name: 'بحث شامل' }); await i.click().catch(() => {}); await i.fill('تجريبي').catch(() => {}); await nap(1500); }],
];
const SCREENS = ALL_SCREENS.filter(([n]) => !ONLY || ONLY.test(n));
const report = { label: LABEL, base: BASE, at: new Date().toISOString(), screens: [] };
const browser = await chromium.launch({ channel: 'chrome', headless: true });


const EXTRA = process.env.CAPTURE_EXTRA === '1';
async function extraStates(page, issues, vp, theme) {
  const one = async (name, fn) => { try { await fn(); await nap(500); const file = `${name}__${vp}__${theme}.png`; await page.screenshot({ path: path.join(OUT, file) }); report.screens.push({ name, vp, theme, file, extra: true }); console.log(file); } catch (e) { console.log('extra state skipped:', name, String(e).slice(0, 80)); } };
  await page.goto(BASE + '/'); await page.reload({ waitUntil: 'load' }); await nap(2500);
  await one('x-notifications', async () => { await page.getByRole('button', { name: 'إشعارات العمل' }).click(); await nap(400); });
  await page.keyboard.press('Escape'); await nap(300);
  await one('x-account-menu', async () => { await page.getByTestId('account-menu').click(); await nap(300); });
  await page.keyboard.press('Escape'); await nap(300);
  if (vp === 'desktop') { await one('x-sidebar-collapsed', async () => { await page.getByRole('button', { name: 'طيّ القائمة' }).click(); await nap(400); }); await page.getByRole('button', { name: 'توسيع القائمة' }).click().catch(() => {}); await nap(300); }
  else { await one('x-phone-menu', async () => { await page.getByRole('button', { name: 'فتح القائمة' }).click(); await nap(400); }); await page.keyboard.press('Escape'); }
}

const STATES = process.env.CAPTURE_STATES === '1';
async function basicStates(page, vp, theme) {
  const one = async (name, fn) => { try { await fn(); await nap(500); const file = `${name}__${vp}__${theme}.png`; await page.screenshot({ path: path.join(OUT, file) }); report.screens.push({ name, vp, theme, file, extra: true }); console.log(file); } catch (e) { console.log('skip', name, String(e).slice(0, 80)); } };
  // loading: the list request is held back so the skeleton is on screen
  await one('st-loading-requests', async () => { const hold = async (r) => { await nap(2500); await r.continue().catch(() => {}); }; await page.route('**/api/lists/requests*', hold); await page.goto(BASE + '/#requests'); await page.reload({ waitUntil: 'domcontentloaded' }); await nap(900); });
  await page.unrouteAll({ behavior: 'ignoreErrors' }); await nap(2800);
  // empty: a search with no result
  await one('st-empty-citizens', async () => { await page.goto(BASE + '/#citizens'); await page.reload(); await nap(2500); const q = page.locator('main input[type=text], main input[type=search]').first(); await q.fill('zzzz-لا-يوجد-9999'); await nap(1500); });
  // keyboard focus: the ring on the third Tab stop
  await one('st-keyboard-focus', async () => { await page.goto(BASE + '/#dashboard'); await page.reload(); await nap(2500); await page.evaluate(() => { document.body.setAttribute('tabindex', '-1'); document.body.focus(); document.body.removeAttribute('tabindex'); }); for (let i = 0; i < 6; i++) await page.keyboard.press('Tab'); });
  // discard confirmation (only exists from phase 7 polish on)
  await one('st-discard-confirm', async () => { await page.goto(BASE + '/#archive'); await page.reload(); await nap(2500); await page.getByRole('tab', { name: 'الأرشيف التقليدي' }).click(); await nap(1200); await page.getByRole('button', { name: 'رفع وأرشفة مستند' }).click(); await page.locator('input[placeholder="اسم الوزارة"]').fill('وزارة تجريبية'); await page.keyboard.press('Escape'); await page.getByRole('heading', { name: 'إغلاق دون حفظ؟' }).waitFor({ timeout: 3000 }); });
}
async function session(vpName, theme, who) {
  const ctx = await browser.newContext({ viewport: VPS[vpName], locale: 'ar-EG', deviceScaleFactor: 1, ...(vpName !== 'desktop' ? { isMobile: true, hasTouch: true } : {}) });
  await ctx.addInitScript((t) => { try { localStorage.setItem('poms_theme', t); } catch {} }, theme);
  const page = await ctx.newPage(); const issues = { console: [], external: [], failed: [] };
  page.on('console', (m) => { if (m.type() === 'error') issues.console.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => issues.console.push('pageerror: ' + String(e).slice(0, 200)));
  page.on('request', (r) => { const u = r.url(); if (!/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u) && !/^(data|blob|about):/.test(u)) issues.external.push(u); });
  page.on('response', (r) => { if (r.status() >= 400 && !/\/api\/auth\/(me|session)/.test(r.url())) issues.failed.push(`${r.status()} ${r.url().replace(BASE, '')}`); });
  if (who) {
    await page.goto(BASE + '/'); const [u, p] = who === 'admin' ? [adminU, adminP] : [empU, empP];
    const st = await page.evaluate(async ([u, p]) => (await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: u, password: p }) })).status, [u, p]);
    if (st !== 200) throw new Error('login failed ' + st);
  }
  return { ctx, page, issues };
}
async function shot(page, issues, name, vp, theme, hash, action) {
  issues.console.length = 0; issues.external.length = 0; issues.failed.length = 0;
  const t0 = Date.now();
  await page.goto(BASE + (hash.startsWith('#') ? '/' : '') + hash); await page.reload({ waitUntil: 'load' }); await page.waitForSelector('#root *', { timeout: 15000 }).catch(() => {});
  await nap(WAIT); if (action) await action(page); await nap(Math.max(500, WAIT / 3));
  const file = `${name}__${vp}__${theme}.png`;
  await page.screenshot({ path: path.join(OUT, file), fullPage: false });
  const m = await page.evaluate(() => ({ hScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1, title: (document.querySelector('h1,h2')?.textContent ?? '').slice(0, 60), dialogs: document.querySelectorAll('[role=dialog]').length }));
  report.screens.push({ name, vp, theme, file, ms: Date.now() - t0, ...m, consoleErrors: [...issues.console], external: [...issues.external], failed: [...issues.failed] });
  console.log(`${file}  hscroll=${m.hScroll} errs=${issues.console.length} ext=${issues.external.length} 4xx=${issues.failed.length}`);
}

for (const vp of Object.keys(VPS)) for (const theme of THEMES) {
  { const s = await session(vp, theme, 'admin'); for (const [n, h, a] of SCREENS) await shot(s.page, s.issues, n, vp, theme, h, a); if (EXTRA) await extraStates(s.page, s.issues, vp, theme); if (STATES) await basicStates(s.page, vp, theme); await s.ctx.close(); }
  if (empU && !ONLY) { const s = await session(vp, theme, 'employee'); await shot(s.page, s.issues, 'dashboard-employee', vp, theme, '#dashboard'); await s.ctx.close(); }
  if (!ONLY) { const s = await session(vp, theme, null); await shot(s.page, s.issues, 'login', vp, theme, '#'); if (EXTRA) { try { await s.page.locator('input[autocomplete=username]').fill('nobody'); await s.page.locator('input[type=password]').fill('wrong-pass-1'); await s.page.locator('input[type=password]').press('Enter'); await nap(1500); const f = `x-login-error__${vp}__${theme}.png`; await s.page.screenshot({ path: path.join(OUT, f) }); report.screens.push({ name: 'x-login-error', vp, theme, file: f, extra: true }); console.log(f); } catch (e) { console.log('extra login state skipped'); } } await s.page.goto(BASE + '/register'); await nap(2500); await shot(s.page, s.issues, 'register-portal', vp, theme, '/register'); await s.ctx.close(); }
}
await browser.close();
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 1));
const rows = report.screens.map((s) => `<figure><img loading="lazy" src="${s.file}"><figcaption>${s.name} · ${s.vp} · ${s.theme}${s.hScroll ? ' · ⚠ h-scroll' : ''}</figcaption></figure>`).join('');
fs.writeFileSync(path.join(OUT, 'index.html'), `<!doctype html><meta charset=utf-8><title>${LABEL}</title><style>body{font:14px system-ui;margin:16px;background:#111;color:#eee}figure{display:inline-block;margin:6px;vertical-align:top}img{max-width:420px;border:1px solid #444}</style><h1>${LABEL} — ${report.at}</h1>${rows}`);
console.log('screens:', report.screens.length, 'hscroll:', report.screens.filter((s) => s.hScroll).length);
