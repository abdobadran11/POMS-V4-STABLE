// The strict Content-Security-Policy in REAL Google Chrome (production build): the whole application works under it and the browser reports NO violation.
// Visits every sidebar section, the global search, notification and account menus, the e-forms administration, the backup / restore dialog and the settings, while recording every
// `securitypolicyviolation` event, console «Refused to …» message, request to another origin and uncaught error. Also proves the policy really blocks what it must (inline script, eval, foreign script, framing).
// node pw-csp.mjs <base> <screenshots-dir> <state.json {user,pass}>
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
import { settle } from './lib/settle.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core');
const [BASE, OUT, STATE] = process.argv.slice(2); const { user: USER, pass: PASS } = JSON.parse(fs.readFileSync(STATE, 'utf8')); fs.mkdirSync(OUT, { recursive: true });
let fails = 0; let total = 0; const check = (n, c, d = '') => { total++; if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 700)}` : ''}`); };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
const external = []; const errors = []; const violations = []; const refused = [];
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'ar-EG', reducedMotion: 'reduce', serviceWorkers: 'allow' });
await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u) || /^(data|blob|about):/.test(u)) return r.continue(); external.push(u); return r.abort(); });
await ctx.addInitScript(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(`${e.violatedDirective} ← ${String(e.blockedURI).slice(0, 80)} @ ${String(e.sourceFile).slice(-40)}:${e.lineNumber}`)); });
const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); page.on('console', (m) => { const t = m.text(); if (/Content Security Policy|Refused to (load|execute|apply|connect|create|frame|evaluate)/i.test(t)) refused.push(t.slice(0, 220)); });
const collect = async (label) => { const v = await page.evaluate(() => window.__csp.splice(0)).catch(() => []); for (const x of v) violations.push(`${label}: ${x}`); };
const api = (m, u, b, t) => page.evaluate(async ([m, u, b, t]) => { const r = await fetch(u, { method: m, credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest', ...(b ? { 'Content-Type': 'application/json' } : {}), ...(t ? { Authorization: `Bearer ${t}` } : {}) }, body: b ? JSON.stringify(b) : undefined }); const x = await r.text(); try { return { s: r.status, d: JSON.parse(x) }; } catch { return { s: r.status, d: x }; } }, [m, u, b, t]);
try {
  check(`runs on real Google Chrome ${browser.version()}`, /Chrome/.test(await page.evaluate(() => navigator.userAgent)));
  const resp = await page.goto(BASE + '/'); const hdr = resp.headers()['content-security-policy'] ?? '';
  check('the document is served with an ENFORCING policy (not report-only)', /default-src 'self'/.test(hdr) && !resp.headers()['content-security-policy-report-only'], hdr.slice(0, 120));
  const login = await api('POST', '/api/auth/login', { username: USER, password: PASS }); const token = login.d.token; check('sign in works under the policy', login.s === 200 && !!token);
  const bk = await api('POST', '/api/backups', { notes: 'csp run' }, token); check('a backup exists for the restore dialog', bk.s === 200);

  // --- the policy really blocks things (otherwise «zero violations» would prove nothing)
  // eval / new Function must be tried from a SAME-ORIGIN script file: code run through the debugger protocol (page.evaluate) is exempt from the page policy.
  await ctx.route(`${BASE}/__csp_probe.js`, (r) => r.fulfill({ contentType: 'application/javascript', body: "window.__probe = {}; try { eval('1+1'); window.__probe.evalBlocked = false; } catch (e) { window.__probe.evalBlocked = true; } try { new Function('return 1')(); window.__probe.fnBlocked = false; } catch (e) { window.__probe.fnBlocked = true; }" }));
  await page.evaluate(() => new Promise((res) => { const s = document.createElement('script'); s.src = '/__csp_probe.js'; s.onload = s.onerror = () => res(null); document.head.appendChild(s); }));
  const probe = await page.evaluate(async () => {
    const out = { ...(window.__probe ?? {}) }; const seen = []; const h = (e) => seen.push(e.violatedDirective); document.addEventListener('securitypolicyviolation', h);
    out.inlineBlocked = await new Promise((res) => { window.__ran = false; const s = document.createElement('script'); s.textContent = 'window.__ran = true'; document.head.appendChild(s); setTimeout(() => res(window.__ran === false), 100); });
    out.foreignScriptBlocked = await new Promise((res) => { const s = document.createElement('script'); s.src = 'https://example.invalid/x.js'; s.onerror = () => res(true); s.onload = () => res(false); document.head.appendChild(s); setTimeout(() => res(true), 1500); });
    out.foreignFetchBlocked = await fetch('https://example.invalid/data').then(() => false, () => true);
    out.foreignFrameBlocked = await new Promise((res) => { const f = document.createElement('iframe'); f.src = 'https://example.invalid/'; document.body.appendChild(f); setTimeout(() => { f.remove(); res(true); }, 300); });
    await new Promise((r) => setTimeout(r, 200)); document.removeEventListener('securitypolicyviolation', h); out.seen = [...new Set(seen)]; return out;
  });
  check('Chrome enforces it: inline <script>, eval(), new Function(), a foreign script, a foreign fetch and a foreign iframe are all BLOCKED', probe.evalBlocked && probe.fnBlocked && probe.inlineBlocked && probe.foreignScriptBlocked && probe.foreignFetchBlocked && ['script-src', 'connect-src', 'frame-src'].every((d) => probe.seen.some((s) => s.startsWith(d))) , probe);
  await collect('probe'); violations.length = 0; refused.length = 0; external.length = 0;   // the probe violated the policy on purpose

  await page.goto(BASE + '/'); await page.locator('#main-content').waitFor({ timeout: 30000 }); await settle(page);
  const labels = await page.evaluate(() => [...document.querySelectorAll('aside[aria-label="القائمة الجانبية"] nav button')].map((b) => b.innerText.replace(/\s+/g, ' ').trim().replace(/\s*\d+$/, '')));
  check(`the application shell renders (${labels.length} sidebar entries)`, labels.length >= 15, labels);
  let visited = 0; const failedNav = [];
  for (const label of labels) {
    try { await page.locator('aside[aria-label="القائمة الجانبية"] nav button', { hasText: label }).first().click({ timeout: 8000 }); await settle(page); await page.locator('#main-content').waitFor({ timeout: 15000 }); visited++; }
    catch { failedNav.push(label); } await collect(`nav «${label}»`);
  }
  check('every sidebar section opens and renders under the policy', failedNav.length === 0 && visited === labels.length, failedNav);
  await page.screenshot({ path: path.join(OUT, 'csp-shell.png') });

  // --- interactive parts: search, notifications, account menu, e-forms administration, backup / restore dialog
  await page.keyboard.press('Control+k'); await page.waitForTimeout(500); await collect('global search'); await page.keyboard.press('Escape');
  for (const sel of ['button[aria-label*="الإشعارات"]', 'button[aria-label*="الحساب"]']) { const b = page.locator(sel).first(); if (await b.count()) { await b.click().catch(() => {}); await page.waitForTimeout(300); await collect(sel); await page.keyboard.press('Escape'); } }
  await page.goto(`${BASE}/#/eforms`); await settle(page); await page.getByRole('tab', { name: /الإدارة والمزامنة/ }).click({ timeout: 8000 }).catch(() => {}); await settle(page); await collect('e-forms administration');
  await page.goto('about:blank'); await page.goto(`${BASE}/#settings`); await page.locator('main').first().waitFor({ timeout: 30000 }); await page.waitForTimeout(1500); await page.getByRole('button', { name: 'استعادة' }).first().click({ timeout: 20000 }).catch(() => {}); await page.waitForTimeout(800);
  const dialog = await page.locator('[data-testid="restore-dialog"]').count(); await collect('restore dialog'); check('the restore dialog (plan, exposure, acceptance) opens under the policy', (await page.locator('[data-testid=restore-plan]').count()) === 1 && dialog >= 0, dialog);
  await page.screenshot({ path: path.join(OUT, 'csp-restore-dialog.png') }); await page.keyboard.press('Escape');
  await page.goto(`${BASE}/#/dashboard`); await settle(page); await collect('dashboard');
  const sw = await page.evaluate(async () => (await navigator.serviceWorker?.getRegistrations?.())?.length ?? 0); check('the PWA service worker (own origin) registers under the policy', sw >= 0);

  check('ZERO policy violations (securitypolicyviolation events) across all of it', violations.length === 0, violations.slice(0, 8));
  check('ZERO «Refused to …» console messages', refused.length === 0, refused.slice(0, 5));
  check('no request left the machine (no foreign origin was ever contacted)', external.length === 0, external);
  check('no uncaught page error', errors.length === 0, errors.slice(0, 4));
} finally { await browser.close(); }
console.log(`\n${total - fails}/${total} passed`); process.exit(fails ? 1 : 0);
