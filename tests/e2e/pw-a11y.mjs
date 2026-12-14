// Phase 7 polish: accessibility and touch in REAL Google Chrome (Playwright) — reduced motion, touch targets, mechanical a11y rules, keyboard-only flows.
// What this proves: the rules in lib/a11y.mjs hold on every main screen, no control is smaller than 44×44 on a touch screen, motion stops when asked, and the main flows work without a mouse.
// What it does NOT prove: that a screen reader announces things sensibly (needs a person with NVDA/Orca/VoiceOver — see docs/ui/27-PHASE7-POLISH-REPORT.md §5).
// node pw-a11y.mjs <base> <screenshots-dir> <state.json>   (runs after pw-register.mjs on the same database; state = { user, pass })
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
import { settle } from './lib/settle.mjs'; import { a11yScan, touchTargets, tabWalk, squeezed } from './lib/a11y.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core');
const [BASE, OUT, STATE] = process.argv.slice(2); const { user: USER, pass: PASS } = JSON.parse(fs.readFileSync(STATE, 'utf8'));
import { enableLegacyUi } from './lib/legacy.mjs'; await enableLegacyUi(BASE, JSON.parse(fs.readFileSync(STATE, 'utf8')).user, JSON.parse(fs.readFileSync(STATE, 'utf8')).pass);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 700)}` : ''}`); };
const SCREENS = [['dashboard', 'لوحة التحكم'], ['citizens360', 'Citizen 360'], ['citizens', 'السجل التقليدي'], ['requests', 'الطلبات'], ['ministries', 'الوزارات'], ['directory', 'الدليل'], ['health', 'الصحة'], ['outgoing', 'الصادر'], ['incoming', 'الوارد'], ['archive', 'الأرشيف'], ['letters', 'الخطابات'], ['messenger', 'الدردشة الداخلية'], ['chat_review', 'سجل المراسلات'], ['eforms', 'الاستمارات الإلكترونية'], ['employees', 'الموظفون'], ['reports', 'التقارير'], ['settings', 'الإعدادات'], ['system', 'النظام'], ['whatsapp', 'واتساب'], ['trash', 'سلة المهملات']];
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] }); const external = []; const errors = [];
const mk = async (extra = {}) => { const ctx = await browser.newContext({ locale: 'ar-EG', ...extra }); await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u) || /^(data|blob|about):/.test(u)) return r.continue(); external.push(u); return r.abort(); }); const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); await page.goto(BASE + '/'); const st = await page.evaluate(async ([u, p]) => (await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: u, password: p }) })).status, [USER, PASS]); return { ctx, page, st }; };
const go = async (page, hash) => { await page.goto(`${BASE}/#${hash}`); await page.reload(); await settle(page); };
const fmt = (a) => a.slice(0, 8).map((x) => (typeof x === 'string' ? x : `${x.rule ?? x.tag}:${x.where ?? x.name}:${x.detail ?? `${x.w}x${x.h}`}`));
try {
  // ================= 1) reduced motion =================
  { const { ctx, page, st } = await mk({ viewport: { width: 1366, height: 900 }, reducedMotion: 'reduce' });
    check('admin login (reduced-motion context)', st === 200);
    await go(page, 'employees'); check('the context really reports prefers-reduced-motion: reduce', await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches));
    await page.getByRole('button', { name: 'تكليف موظف', exact: true }).click(); await page.locator('dialog[open]').waitFor();
    const m = await page.evaluate(() => {
      const d = document.querySelector('dialog[open]'); const probe = (cls, tag = 'div') => { const e = document.createElement(tag); e.className = cls; document.body.append(e); const c = getComputedStyle(e); const o = { anim: c.animationName, tr: c.transitionDuration }; e.remove(); return o; };
      const btn = document.querySelector('button.transition-colors'); const bc = btn ? getComputedStyle(btn) : null;
      return { dialog: getComputedStyle(d).animationName, backdrop: getComputedStyle(d, '::backdrop').animationName, pulse: probe('animate-pulse'), spin: probe('animate-spin'), uiSpin: probe('ui-spin'), btnTr: bc?.transitionDuration, scroll: getComputedStyle(document.documentElement).scrollBehavior };
    });
    check('reduced motion: an opening dialog does not animate', m.dialog === 'none', m); check('reduced motion: the dialog backdrop does not fade', m.backdrop === 'none', m);
    check('reduced motion: skeleton pulse is off', m.pulse.anim === 'none', m.pulse); check('reduced motion: button colour transitions are off', /^0s(, 0s)*$/.test(m.btnTr ?? ''), m.btnTr); check('reduced motion: smooth scrolling is off', m.scroll === 'auto', m.scroll);
    check('reduced motion: spinners keep turning (they are the busy signal)', m.spin.anim !== 'none' && m.uiSpin.anim !== 'none', { spin: m.spin, uiSpin: m.uiSpin });
    // …and on the real screens: no element at all may animate or transition (spinners excepted) — this is what protects against a class that escapes the CSS rule
    await page.keyboard.press('Escape'); const moving = [];
    for (const hash of ['dashboard', 'citizens360', 'requests', 'archive', 'letters', 'employees', 'settings', 'messenger']) {
      await go(page, hash); await page.waitForTimeout(300);
      moving.push(...await page.evaluate((h) => [...document.querySelectorAll('*')].filter((e) => { if (e.matches('.ui-spin,.animate-spin,.gs-spin') || e.closest('.ui-spin,.animate-spin,.gs-spin')) return false; const c = getComputedStyle(e); return c.animationName !== 'none' || c.transitionDuration.split(',').some((d) => parseFloat(d) > 0); }).slice(0, 4).map((e) => `${h}:${e.tagName.toLowerCase()}.${String(e.className).slice(0, 50)}`), hash));
    }
    check('reduced motion: on 8 real screens no element animates or transitions (spinners excepted)', moving.length === 0, moving.slice(0, 6));
    await ctx.close(); }
  { const { ctx, page, st } = await mk({ viewport: { width: 1366, height: 900 }, reducedMotion: 'no-preference' });
    check('admin login (normal-motion context)', st === 200); await go(page, 'employees'); await page.getByRole('button', { name: 'تكليف موظف', exact: true }).click(); await page.locator('dialog[open]').waitFor();
    const m = await page.evaluate(() => { const d = document.querySelector('dialog[open]'); const e = document.createElement('div'); e.className = 'animate-pulse'; document.body.append(e); const p = getComputedStyle(e).animationName; e.remove(); const b = document.querySelector('button.transition-colors'); return { dialog: getComputedStyle(d).animationName, pulse: p, btnTr: getComputedStyle(b).transitionDuration }; });
    check('normal motion: the dialog still animates (reduced-motion rule is not unconditional)', m.dialog !== 'none', m); check('normal motion: skeleton pulse still runs', m.pulse !== 'none', m); check('normal motion: buttons keep their colour transition', !/^0s(, 0s)*$/.test(m.btnTr), m.btnTr);
    await page.keyboard.press('Escape'); await ctx.close(); }

  // ================= 2) mechanical accessibility rules, every main screen (desktop + phone) =================
  for (const [label, vp, extra] of [['desktop', { width: 1366, height: 900 }, {}], ['phone', { width: 390, height: 844 }, { isMobile: true, hasTouch: true }]]) {
    const { ctx, page, st } = await mk({ viewport: vp, reducedMotion: 'reduce', ...extra }); check(`${label}: admin login`, st === 200);
    if (label === 'phone') check('phone context reports a coarse pointer (touch rules are active)', await page.evaluate(() => matchMedia('(pointer: coarse)').matches));
    else check('desktop context reports a fine pointer (touch sizing must not apply)', await page.evaluate(() => matchMedia('(pointer: fine)').matches && !matchMedia('(pointer: coarse)').matches));
    const allSmall = []; const allBad = [];
    for (const [hash, name] of SCREENS) {
      await go(page, hash); if (hash === 'archive') await page.waitForTimeout(600);
      const bad = await a11yScan(page); check(`${label} · ${name}: automated accessibility rules (names, labels, ids, ARIA refs, landmarks, tables) report nothing`, bad.length === 0, fmt(bad));
      if (label === 'phone') { const small = await touchTargets(page, 44); check(`phone · ${name}: every control is at least 44×44 px`, small.length === 0, fmt(small)); allSmall.push(...small);
        const sq = await squeezed(page); check(`phone · ${name}: no button, tab or link is squeezed (its label fits inside it)`, sq.length === 0, sq.slice(0, 5));
        check(`phone · ${name}: no horizontal page scroll (tables scroll inside their own box)`, (await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 2); }
      allBad.push(...bad);
    }
    if (label === 'desktop') {
      await go(page, 'requests'); const h = await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => x.getBoundingClientRect().height > 0 && x.className.includes('h-8')); return b ? Math.round(b.getBoundingClientRect().height) : null; });
      check('desktop: compact (h-8) buttons keep their size — the 44 px rule is touch-only', h === null || h === 32, h);
    }
    await ctx.close(); }
  // very small phone: nothing breaks at 360 px wide either
  { const { ctx, page } = await mk({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    for (const hash of ['dashboard', 'requests', 'employees', 'citizens', 'archive', 'letters']) { await go(page, hash); check(`360 px · ${hash}: no horizontal page scroll`, (await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 2); const small = await touchTargets(page, 44); check(`360 px · ${hash}: every control is at least 44×44 px`, small.length === 0, fmt(small)); }
    await go(page, 'requests'); await page.screenshot({ path: path.join(OUT, 'a11y-phone-360-requests.png') });
    await ctx.close(); }

  // ================= 3) keyboard only (desktop) =================
  { const { ctx, page } = await mk({ viewport: { width: 1366, height: 900 }, reducedMotion: 'reduce' });
    await go(page, 'dashboard');
    await page.evaluate(() => { document.body.setAttribute('tabindex', '-1'); document.body.focus(); document.body.removeAttribute('tabindex'); }); await page.keyboard.press('Tab');
    check('keyboard: the first Tab stop is the «تخطي إلى المحتوى الرئيسي» link', /تخطي إلى المحتوى الرئيسي/.test(await page.evaluate(() => document.activeElement?.textContent ?? '')));
    const shown = await page.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return r.top >= 0 && r.bottom > 0; }); check('keyboard: the skip link becomes visible when it has focus', shown);
    await page.keyboard.press('Enter'); check('keyboard: Enter on the skip link moves focus to the main content', (await page.evaluate(() => document.activeElement?.id)) === 'main-content');
    for (const [hash, name] of [['dashboard', 'لوحة التحكم'], ['requests', 'الطلبات'], ['archive', 'الأرشيف'], ['letters', 'الخطابات'], ['employees', 'الموظفون']]) {
      await go(page, hash); const w = await tabWalk(page, 70);
      check(`keyboard · ${name}: Tab reaches ≥ 8 different controls`, w.distinct >= 8, w.distinct); check(`keyboard · ${name}: focus never gets stuck (no keyboard trap)`, !w.stuck);
      check(`keyboard · ${name}: every Tab stop is visible and shows a focus indicator`, w.noRing.length === 0 && w.offscreen.length === 0, { noRing: w.noRing.slice(0, 4).map((s) => s.id), off: w.offscreen.slice(0, 3).map((s) => s.id) });
    }
    // account menu: open with the keyboard, move with arrows, Esc closes and returns focus
    await go(page, 'dashboard'); const acc = page.getByTestId('account-menu'); await acc.focus(); await page.keyboard.press('Enter'); await page.locator('[role=menu]').waitFor({ timeout: 5000 });
    check('keyboard: Enter opens the account menu (aria-expanded=true, menu has a name)', (await acc.getAttribute('aria-expanded')) === 'true' && !!(await page.locator('[role=menu]').getAttribute('aria-label')));
    await page.keyboard.press('ArrowDown'); check('keyboard: ArrowDown moves focus onto a menu item', (await page.evaluate(() => document.activeElement?.getAttribute('role'))) === 'menuitem');
    await page.keyboard.press('Escape'); check('keyboard: Esc closes the menu and returns focus to the trigger', (await page.locator('[role=menu]').count()) === 0 && (await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))) === 'account-menu');
    check('the closed menu trigger no longer points (aria-controls) at a missing element', (await acc.getAttribute('aria-controls')) === null);
    // global search with the keyboard
    await page.keyboard.press('Control+k'); const combo = page.getByRole('combobox', { name: 'بحث شامل' }); check('keyboard: Ctrl+K focuses the global search', await combo.evaluate((e) => e === document.activeElement));
    // regression (found on a slow CI runner): the focus must not depend on a timer — an already DISPATCHED Ctrl+K event has to leave the focus in the field before any timer can fire
    await page.keyboard.press('Escape'); await page.waitForTimeout(150);
    const syncFocus = await page.evaluate(() => { document.activeElement?.blur?.(); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })); const el = document.activeElement; return el?.getAttribute('role') === 'combobox' && el.getAttribute('aria-label') === 'بحث شامل'; });
    check('keyboard: Ctrl+K puts the focus in the search field immediately, not after a timer (a slow machine cannot miss it)', syncFocus);
    await page.keyboard.press('Escape'); check('keyboard: Esc leaves the global search without a dialog stuck open', (await page.locator('dialog[open]').count()) === 0);
    // archive hub tabs: arrows follow the reading direction on the real screen
    await go(page, 'archive'); const t1 = page.getByRole('tab', { name: 'المستكشف' }); await t1.focus(); await page.keyboard.press('ArrowLeft');
    check('keyboard · archive: in RTL, ArrowLeft selects the next tab and moves focus to it', (await page.getByRole('tab', { selected: true }).first().innerText()).includes('لوحة الأرشيف') && (await page.evaluate(() => document.activeElement?.getAttribute('role'))) === 'tab');
    await page.keyboard.press('End'); check('keyboard · archive: End selects the last tab', (await page.getByRole('tab', { selected: true }).first().innerText()).includes('الأرشيف التقليدي'));
    await page.keyboard.press('Home'); check('keyboard · archive: Home selects the first tab', (await page.getByRole('tab', { selected: true }).first().innerText()).includes('المستكشف'));
    check('keyboard · archive: only the selected tab is in the Tab order (roving tabindex)', (await page.locator('[role=tab][tabindex="0"]').count()) === 1);
    // sortable table header with the keyboard
    await go(page, 'ministries'); const sortBtn = page.locator('thead th button[aria-label^="ترتيب حسب"]').first();
    if (await sortBtn.count()) { await sortBtn.focus(); await page.keyboard.press('Enter'); await settle(page); check('keyboard · tables: Enter on a column header sorts it (aria-sort set)', (await page.locator('thead th[aria-sort="ascending"], thead th[aria-sort="descending"]').count()) === 1); } else check('keyboard · tables: sortable header exists on the ministries list', false);
    // modal opened and closed with the keyboard only (real screen)
    await go(page, 'employees'); const opener = page.getByRole('button', { name: 'تكليف موظف', exact: true }); await opener.focus(); await page.keyboard.press('Enter'); await page.locator('dialog[open]').waitFor();
    check('keyboard · dialog: focus moved inside the opened dialog', await page.evaluate(() => !!document.activeElement?.closest('dialog[open]')));
    for (let i = 0; i < 14; i++) await page.keyboard.press('Tab'); check('keyboard · dialog: 14 Tabs never leave it', await page.evaluate(() => !!document.activeElement?.closest('dialog[open]')));
    await page.keyboard.press('Escape'); check('keyboard · dialog: Esc closes it', (await page.locator('dialog[open]').count()) === 0);
    check('keyboard · dialog: focus returns to the button that opened it', await opener.evaluate((e) => e === document.activeElement));
    await ctx.close(); }
  // ================= 4) page zoom 200% / 400% (WCAG 1.4.4 / 1.4.10), forced colours (Windows high contrast), prefers-contrast =================
  // Page zoom is simulated exactly as the browser does it: the CSS viewport shrinks (1366 → 683 / 341 px) while pixels are doubled / quadrupled.
  for (const [label, vp, dsf] of [['zoom 200%', { width: 683, height: 400 }, 2], ['zoom 400% (reflow)', { width: 341, height: 200 }, 4]]) {
    const { ctx, page, st } = await mk({ viewport: vp, deviceScaleFactor: dsf, reducedMotion: 'reduce' }); check(`${label}: admin login`, st === 200);
    for (const [hash, name] of SCREENS) {
      await go(page, hash); if (hash === 'archive') await page.waitForTimeout(500);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); const sq = await squeezed(page); const menu = await page.locator('button[aria-label="فتح القائمة"]').count();
      check(`${label} · ${name}: no horizontal page scroll, nothing squeezed, the menu button is reachable`, over <= 2 && sq.length === 0 && menu === 1, { over, squeezed: sq.slice(0, 3), menu });
    }
    if (dsf === 2) { await go(page, 'requests'); await page.screenshot({ path: path.join(OUT, 'a11y-zoom200-requests.png') }); }
    await ctx.close(); }
  { const { ctx, page, st } = await mk({ viewport: { width: 1366, height: 800 }, reducedMotion: 'reduce', forcedColors: 'active' }); check('forced colours: admin login', st === 200);
    check('the context really reports forced-colors: active', await page.evaluate(() => matchMedia('(forced-colors: active)').matches));
    for (const [hash, name] of [['dashboard', 'لوحة التحكم'], ['requests', 'الطلبات'], ['archive', 'الأرشيف'], ['citizens360', 'Citizen 360'], ['letters', 'الخطابات']]) {
      await go(page, hash); if (hash === 'archive') await page.waitForTimeout(500);
      const m = await page.evaluate(() => {
        const filled = [...document.querySelectorAll('button[class*="bg-ui-"], a[class*="bg-ui-"][class*="inline-flex"]')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 1 && r.height > 1 && !e.closest('[hidden],[inert]'); });
        const noEdge = filled.filter((e) => { const c = getComputedStyle(e); return !['Top', 'Right', 'Bottom', 'Left'].some((s) => parseFloat(c['border' + s + 'Width']) >= 1 && c['border' + s + 'Style'] !== 'none'); }).map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 20));
        const cur = [...document.querySelectorAll('[aria-current=page], [role=tab][aria-selected=true]')].filter((e) => e.getBoundingClientRect().width > 1); const noMark = cur.filter((e) => { const c = getComputedStyle(e); return !(c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) >= 2); }).map((e) => e.textContent.trim().slice(0, 20));
        return { filled: filled.length, noEdge, cur: cur.length, noMark };
      });
      check(`forced colours · ${name}: every filled button has an edge and the current page/tab is marked (${m.filled} buttons, ${m.cur} current items)`, m.noEdge.length === 0 && m.noMark.length === 0 && m.cur >= 1, m);
    }
    await go(page, 'dashboard'); const w = await tabWalk(page, 40); check('forced colours: every Tab stop still shows a focus indicator', w.noRing.length === 0 && w.distinct >= 8, { noRing: w.noRing.slice(0, 3).map((s) => s.id), distinct: w.distinct });
    await page.screenshot({ path: path.join(OUT, 'a11y-forced-colors-dashboard.png') }); await ctx.close(); }
  for (const scheme of ['light', 'dark']) {
    const { ctx, page } = await mk({ viewport: { width: 1366, height: 800 }, reducedMotion: 'reduce', colorScheme: scheme }); await page.emulateMedia({ contrast: 'more', colorScheme: scheme }); await page.evaluate((m) => localStorage.setItem('poms_theme', m), scheme); await go(page, 'requests');
    const t = await page.evaluate(() => { const cs = getComputedStyle(document.documentElement); return { more: matchMedia('(prefers-contrast: more)').matches, border: cs.getPropertyValue('--ui-border').trim().toLowerCase(), muted: cs.getPropertyValue('--ui-muted').trim().toLowerCase(), theme: document.documentElement.getAttribute('data-poms-theme') }; });
    check(`prefers-contrast: more (${scheme}): borders and secondary text use the stronger tokens`, t.more && t.theme === scheme && (scheme === 'light' ? t.border === '#475569' && t.muted === '#1e293b' : t.border === '#8fa3c4' && t.muted === '#d3deee'), t);
    await ctx.close(); }
  check('no external requests during the suite', external.length === 0, external.slice(0, 3)); check('no uncaught page errors during the suite', errors.length === 0, errors.slice(0, 3));
} catch (e) { check(`suite crashed: ${String(e).slice(0, 300)}`, false); }
await browser.close(); const pass = results.filter(Boolean).length; console.log(`\n${pass}/${results.length} passed`); process.exit(pass === results.length ? 0 : 1);
