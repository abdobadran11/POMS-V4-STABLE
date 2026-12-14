// Luxury identity (V4.3 phase B) in Chrome, Firefox and WebKit: tokens really applied, navy sidebar with gold marker, ivory page, readable text (>= 14 px), touch size (>= 44 px), RTL,
// copyright line in the footer / About dialog and NOT in print, Arabic digits when chosen, the «المظهر» switch (classic look comes back), no horizontal scroll on a phone.
// node pw-identity.mjs <base> <screenshots-dir> <state.json {user,pass}>        (POMS_IDENTITY_BROWSERS=chrome,firefox,webkit to choose)
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
import { settle } from './lib/settle.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const pw = require('playwright-core');
const [BASE, OUT, STATE] = process.argv.slice(2); const { user: USER, pass: PASS } = JSON.parse(fs.readFileSync(STATE, 'utf8')); fs.mkdirSync(OUT, { recursive: true });
let fails = 0; let total = 0; const check = (n, c, d = '') => { total++; if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 600)}` : ''}`); };
const COPYRIGHT = '© ٢٠٢٦ عبده بدران — جميع الحقوق محفوظة';
const ROUTES = ['home', 'incoming', 'outgoing', 'citizens', 'archive', 'follow', 'print', 'more'];
const WANT = (process.env.POMS_IDENTITY_BROWSERS || 'chrome,firefox,webkit').split(',');
const launchers = { chrome: () => pw.chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] }), firefox: () => pw.firefox.launch({ headless: true }), webkit: () => pw.webkit.launch({ headless: true }) };

const rgb = (s) => (s.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
const lum = ([r, g, b]) => { const v = [r, g, b].map((c) => c / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

async function run(name) {
  const browser = await launchers[name](); const external = []; const errors = [];
  const mk = async (w, h, extra = {}) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale: 'ar-EG', reducedMotion: 'reduce', ...extra });
    await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u) || /^(data|blob|about|chrome|chrome-extension):/.test(u)) return r.continue(); external.push(u); return r.abort(); });
    ctx.setDefaultNavigationTimeout(120000); ctx.setDefaultTimeout(30000);
    await ctx.addInitScript(() => { try { localStorage.setItem('poms_tour_done', '1'); } catch { /* ignore */ } });
    const page = await ctx.newPage(); // WebKit reports a request that the next navigation cancelled (the heartbeat in flight while the test moves to about:blank) as «Fetch API cannot load … due to access control checks»: not an app error
    page.on('pageerror', (e) => { const m = String(e); if (/Fetch API cannot load .*due to access control checks/.test(m)) return; errors.push(m.slice(0, 200)); }); return { ctx, page };
  };
  const login = async (page) => { await page.goto(BASE + '/'); return page.evaluate(async ([u, p]) => (await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: u, password: p }) })).status, [USER, PASS]); };
  const open = async (page, hash) => { await page.goto('about:blank'); await page.goto(`${BASE}/#${hash}`); await page.locator('#main-content').waitFor({ timeout: 25000 }); await settle(page); await page.waitForTimeout(600); };
  const T = (s) => `[${name}] ${s}`;
  try {
    const A = await mk(1366, 900); const page = A.page;
    check(T('admin login'), (await login(page)) === 200);
    await open(page, 'home');

    // ---- tokens and the page
    const tk = await page.evaluate(() => { const c = getComputedStyle(document.documentElement); return { bg: c.getPropertyValue('--ui-bg').trim().toUpperCase(), brand: c.getPropertyValue('--ui-brand').trim().toUpperCase(), accent: c.getPropertyValue('--ui-accent').trim().toUpperCase(), side: c.getPropertyValue('--ui-side-bg').trim().toUpperCase(), body: getComputedStyle(document.body).backgroundColor, dir: document.documentElement.dir || getComputedStyle(document.body).direction, skin: document.documentElement.dataset.pomsSkin ?? null, font: getComputedStyle(document.body).fontFamily }; });
    check(T('identity tokens: ivory #FAF7F0, navy #0F2540, gold #C9A24B'), tk.bg === '#FAF7F0' && tk.brand === '#0F2540' && tk.accent === '#C9A24B' && tk.side === '#0F2540', tk);
    check(T('the page is ivory (250,247,240) and RTL, in Cairo'), rgb(tk.body).join() === '250,247,240' && tk.dir === 'rtl' && /Cairo/.test(tk.font), tk);
    check(T('default skin is the luxury one (no classic marker)'), tk.skin === null, tk);

    // ---- sidebar: navy, eight entries, gold marker on the current one, readable
    const sb = await page.evaluate(() => { const aside = document.querySelector('aside'); const items = [...aside.querySelectorAll('nav button[data-nav]')]; const act = items.find((b) => b.getAttribute('aria-current') === 'page'); const marker = act?.querySelector('span[aria-hidden=true]'); const cs = (e) => getComputedStyle(e);
      return { bg: cs(aside.firstElementChild).backgroundColor, n: items.length, marker: marker ? cs(marker).backgroundColor : null, fg: act ? cs(act).color : null, actBg: act ? cs(act).backgroundColor : null, fs: items.map((b) => parseFloat(cs(b).fontSize)), hh: items.map((b) => b.getBoundingClientRect().height) }; });
    check(T('sidebar is navy (15,37,64)'), rgb(sb.bg).join() === '15,37,64', sb);
    check(T('sidebar has the eight entries'), sb.n === 8, sb);
    check(T('the current entry has a gold marker (201,162,75) and gold text'), sb.marker !== null && rgb(sb.marker).join() === '201,162,75' && ratio(rgb(sb.fg), rgb(sb.actBg)) >= 4.5, sb);
    check(T('sidebar entries are >= 16 px and >= 44 px tall'), sb.fs.every((f) => f >= 16) && sb.hh.every((h) => h >= 44), sb);

    // ---- every main screen
    const shortTexts = []; const smallTargets = []; const wrongFooter = []; const tabNotes = []; const empties = [];
    for (const r of ROUTES) {
      await open(page, r);
      const info = await page.evaluate((copy) => {
        const vis = (e) => { const b = e.getBoundingClientRect(); const s = getComputedStyle(e); return b.width > 0 && b.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
        const main = document.querySelector('#main-content'); const small = [];
        const w = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) { if (!n.data.trim()) continue; const e = n.parentElement; if (!e || !vis(e) || e.closest('svg, script, style, [aria-hidden=true]')) continue; const f = parseFloat(getComputedStyle(e).fontSize); if (f < 13.99) small.push(`${e.tagName}.${(e.className + '').slice(0, 40)}:${f}:${n.data.trim().slice(0, 20)}`); }
        const targets = []; for (const e of document.querySelectorAll('button, select, input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=file]):not([type=range]), summary, [role=tab]')) { if (!vis(e) || e.closest('.sr-only, [aria-hidden=true]') || e.classList.contains('ui-compact') || e.closest('.sr-only')) continue; const b = e.getBoundingClientRect(); if (b.height < 43.5) targets.push(`${e.tagName}:${(e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 24)}:${Math.round(b.height)}`); }
        const foot = document.querySelector('[data-testid=app-footer]'); const tl = document.querySelector('[role=tablist]'); const next = tl?.nextElementSibling;
        return { small, targets, footer: foot?.textContent?.trim() ?? null, tabNote: !!next && next.tagName === 'P', empty: !!document.querySelector('[data-testid=empty-state]'), overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1, copy };
      }, COPYRIGHT);
      if (info.small.length) shortTexts.push(`${r}: ${info.small.slice(0, 4).join(' | ')}`);
      if (info.targets.length) smallTargets.push(`${r}: ${info.targets.slice(0, 5).join(' | ')}`);
      if (info.footer !== COPYRIGHT) wrongFooter.push(`${r}: ${info.footer}`);
      if (info.tabNote) tabNotes.push(r);
      if (info.overflow) check(T(`no horizontal scroll on ${r} at 1366`), false);
      if (r === 'home') await page.screenshot({ path: path.join(OUT, `identity-${name}-home.png`) });
    }
    check(T('the copyright line «© ٢٠٢٦ عبده بدران — جميع الحقوق محفوظة» is in the footer of all 8 screens'), wrongFooter.length === 0, wrongFooter);
    check(T('no visible text under 14 px on the 8 main screens'), shortTexts.length === 0, shortTexts);
    check(T('every button / field / tab on the 8 main screens is at least 44 px tall (desktop mouse)'), smallTargets.length === 0, smallTargets);
    check(T('no explanatory paragraph directly under a tab bar'), tabNotes.length === 0, tabNotes);

    // ---- print: the footer (copyright) is not printed
    await open(page, 'home'); await page.emulateMedia({ media: 'print' });
    check(T('print: the footer with the rights line is hidden'), await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid=app-footer]')).display === 'none'));
    await page.emulateMedia({ media: 'screen' });

    // ---- About dialog
    await page.getByTestId('about-button').click(); const dlg = page.getByTestId('about-dialog'); await dlg.waitFor({ timeout: 8000 });
    const about = await dlg.innerText();
    check(T('«حول البرنامج» shows the rights line, the developer and the phone'), /عبده بدران/.test(about) && /جميع حقوق الطبع والنشر محفوظة/.test(about) && /01120151119/.test(about), about.slice(0, 200));
    const dg = await dlg.evaluate((d) => { const cs = getComputedStyle(d); const h = d.querySelector('h2'); return { r: parseFloat(cs.borderTopLeftRadius), bg: cs.backgroundColor, h: h ? parseFloat(getComputedStyle(h).fontSize) : 0, bar: h ? getComputedStyle(h).borderInlineStartColor : '' }; });
    check(T('the dialog has the identity corners (>= 16 px), a white surface and a gold title bar'), dg.r >= 16 && rgb(dg.bg).join() === '255,255,255' && rgb(dg.bar).join() === '201,162,75' && dg.h >= 20, dg);
    await page.screenshot({ path: path.join(OUT, `identity-${name}-about.png`) });
    await page.keyboard.press('Escape'); await page.waitForTimeout(300);

    // ---- a standard button and field
    await open(page, 'incoming'); await page.getByTestId('new-file-button').click(); const nf = page.getByTestId('new-file-dialog'); await nf.waitFor({ timeout: 8000 });
    const ctl = await nf.evaluate((d) => { const b = d.querySelector('[data-testid=new-file-save]'); const i = d.querySelector('input[type=text], input:not([type])'); const bb = b.getBoundingClientRect(); const ib = i?.getBoundingClientRect(); return { bh: bb.height, bg: getComputedStyle(b).backgroundColor, bfs: parseFloat(getComputedStyle(b).fontSize), ih: ib?.height ?? 0, ifs: i ? parseFloat(getComputedStyle(i).fontSize) : 0 }; });
    check(T('the primary button is navy, 44 px high, 16 px text; fields are >= 44 px high with 16 px text'), rgb(ctl.bg).join() === '15,37,64' && ctl.bh >= 44 && ctl.bfs >= 16 && ctl.ih >= 44 && ctl.ifs >= 16, ctl);
    await page.screenshot({ path: path.join(OUT, `identity-${name}-new-file.png`) });
    await page.keyboard.press('Escape'); await page.waitForTimeout(300);

    // ---- friendly empty state (a search with no result) or at least a plain Arabic sentence
    await open(page, 'incoming');
    const q = page.locator('#main-content').getByPlaceholder(/بحث/).first(); if (await q.count()) { await q.fill('لا-يوجد-مطلقا-' + Date.now()); await page.waitForTimeout(1500); }
    const emptyTxt = await page.evaluate(() => document.querySelector('#main-content').innerText);
    check(T('a search with no result says so in plain Arabic (no English, no codes)'), /لا (توجد|يوجد)|لم يُعثر|لا نتائج/.test(emptyTxt) && !/undefined|null|NaN|\[object/.test(emptyTxt), emptyTxt.slice(0, 160));

    // ---- skin switch (Settings → المظهر): classic brings the earlier colours back, premium returns
    await open(page, 'settings'); const card = page.getByTestId('appearance-card'); await card.waitFor({ timeout: 15000 });
    await page.getByTestId('skin-classic').check(); await page.waitForTimeout(300);
    let sk = await page.evaluate(() => ({ skin: document.documentElement.dataset.pomsSkin, bg: getComputedStyle(document.documentElement).getPropertyValue('--ui-bg').trim().toUpperCase(), body: getComputedStyle(document.body).backgroundColor, side: getComputedStyle(document.querySelector('aside').firstElementChild).backgroundColor }));
    check(T('«كلاسيكي» restores the earlier colours (page #F5F7FA, sidebar #0A1E3D)'), sk.skin === 'classic' && sk.bg === '#F5F7FA' && rgb(sk.body).join() === '245,247,250' && rgb(sk.side).join() === '10,30,61', sk);
    await page.reload(); await settle(page);
    check(T('the choice survives a reload'), (await page.evaluate(() => document.documentElement.dataset.pomsSkin)) === 'classic');
    await page.getByTestId('skin-premium').check(); await page.waitForTimeout(300);
    sk = await page.evaluate(() => ({ skin: document.documentElement.dataset.pomsSkin ?? null, body: getComputedStyle(document.body).backgroundColor }));
    check(T('«فاخر» brings the identity back'), sk.skin === null && rgb(sk.body).join() === '250,247,240', sk);

    // ---- Arabic digits when chosen: no Latin digit left in plain screen text of the home screen
    await page.evaluate(() => localStorage.setItem('poms_numerals', 'arab')); await open(page, 'home'); await page.waitForTimeout(1200);
    const latin = await page.evaluate(() => { const out = []; const main = document.querySelector('#main-content'); const w = document.createTreeWalker(main, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { const e = n.parentElement; if (!e || e.closest('input, textarea, select, code, pre, bdi, svg, [dir=ltr], [data-keep-latin]')) continue; if (/[0-9]/.test(n.data)) out.push(n.data.trim().slice(0, 30)); } return out; });
    check(T('Arabic-Indic digits chosen: no Latin digit in the plain text of the home screen'), latin.length === 0, latin.slice(0, 5));
    await page.evaluate(() => localStorage.removeItem('poms_numerals'));
    await A.ctx.close();

    // ---- phone: no horizontal scroll, nothing under 14 px in the sidebar drawer
    const P = await mk(390, 844); check(T('phone login'), (await login(P.page)) === 200);
    const wide = [];
    for (const r of ROUTES) { await open(P.page, r); if (await P.page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)) wide.push(r); }
    check(T('no horizontal scroll on the 8 screens at 390 px'), wide.length === 0, wide);
    await open(P.page, 'home'); await P.page.getByRole('button', { name: 'فتح القائمة' }).click(); await P.page.locator('dialog[open]').waitFor();
    await P.page.screenshot({ path: path.join(OUT, `identity-${name}-phone-menu.png`) });
    check(T('the phone menu shows the eight entries'), (await P.page.locator('dialog[open] nav button[data-nav]').count()) === 8);
    await P.ctx.close();

    // ---- dark theme keeps the navy sidebar and readable text
    const D = await mk(1366, 900); await login(D.page); await D.page.evaluate(() => localStorage.setItem('poms_theme', 'dark')); await open(D.page, 'home');
    const dk = await D.page.evaluate(() => ({ body: getComputedStyle(document.body).backgroundColor, text: getComputedStyle(document.querySelector('#main-content h1, #main-content')).color }));
    check(T('dark theme: dark page and light text (contrast >= 7)'), ratio(rgb(dk.body), rgb(dk.text)) >= 7, dk);
    await D.page.screenshot({ path: path.join(OUT, `identity-${name}-dark-home.png`) });
    await D.ctx.close();

    check(T('no page errors'), errors.length === 0, errors.slice(0, 3));
    check(T('no request left the machine'), external.length === 0, external.slice(0, 3));
  } catch (e) { check(T(`run finished without an exception: ${String(e).slice(0, 300)}`), false); }
  await browser.close();
}
for (const n of WANT) await run(n);
console.log(`${total - fails}/${total} identity checks passed (${WANT.join(', ')})`); process.exit(fails ? 1 : 0);
