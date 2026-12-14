// Premium UI phase 0 in REAL Google Chrome (Playwright): design tokens in both themes, the new Modal/Drawer/Confirm/Tabs/Field behaviour (focus trap, Esc, focus return, RTL arrows, ARIA),
// the accessibility retrofit of the EXISTING hand-built modals (role/aria-modal/name, focus in, Tab trap, Esc through their own close button, focus back), no horizontal scroll on phones, no external requests.
// node pw-ui.mjs <base> <screenshots-dir> <state.json {user,pass}>   (the design-system page #ui-kit exists on development servers only)
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
import { settle } from './lib/settle.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core');
const [BASE, OUT, STATE] = process.argv.slice(2); const { user: USER, pass: PASS } = JSON.parse(fs.readFileSync(STATE, 'utf8'));
fs.mkdirSync(OUT, { recursive: true });
let fails = 0; let total = 0; const check = (n, c, d = '') => { total++; if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 500)}` : ''}`); };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'ar-EG', reducedMotion: 'reduce' }); const external = []; const errors = [];
await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u) || /^(data|blob|about):/.test(u)) return r.continue(); external.push(u); return r.abort(); });
const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
const nap = () => settle(page); let a;
const go = async (hash) => { await page.goto(`${BASE}/#${hash}`); await page.reload(); await nap(1500); };
const active = () => page.evaluate(() => { const a = document.activeElement; return { tag: a?.tagName, text: (a?.textContent ?? '').trim().slice(0, 40), inDialog: !!a?.closest('dialog,[role=dialog]'), ph: a?.getAttribute?.('placeholder') ?? '', auto: a?.hasAttribute?.('data-autofocus') ?? false }; });
const setTheme = async (t) => { await page.evaluate((t) => localStorage.setItem('poms_theme', t), t); await page.reload(); await page.locator('[data-testid=ui-kit]').waitFor({ timeout: 20000 }).catch(() => {}); await nap(500); };
try {
  check(`runs on real Google Chrome ${browser.version()}`, /Chrome/.test(await page.evaluate(() => navigator.userAgent)));
  await page.goto(BASE + '/'); const lg = await page.evaluate(async ([u, p]) => (await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: u, password: p }) })).status, [USER, PASS]);
  check('admin login', lg === 200);

  // ---- tokens + the dev-only design-system page
  await go('ui-kit'); await page.locator('[data-testid=ui-kit]').waitFor({ timeout: 20000 }).catch(() => {}); const kit = await page.locator('[data-testid=ui-kit]').count();
  check('design-system page (#ui-kit) opens on a development server', kit === 1);
  if (kit) {
    const tok = () => page.evaluate(() => { const c = getComputedStyle(document.documentElement); return { theme: document.documentElement.dataset.pomsTheme, brand: c.getPropertyValue('--ui-brand').trim(), surface: c.getPropertyValue('--ui-surface').trim(), focus: c.getPropertyValue('--ui-focus').trim(), dir: getComputedStyle(document.body).direction, bg: getComputedStyle(document.querySelector('[data-testid=ui-kit]')).backgroundColor }; });
    await setTheme('light'); const L = await tok();
    check('light tokens: brand #0F2540 (identity navy), surface #FFFFFF, direction rtl', L.brand.toUpperCase() === '#0F2540' && L.surface.toUpperCase() === '#FFFFFF' && L.dir === 'rtl', L);
    await page.screenshot({ path: path.join(OUT, 'ui-kit-desktop-light.png'), fullPage: true });
    await setTheme('dark'); const D = await tok();
    check('dark tokens differ (surface #131E31) and the page background follows them', D.theme === 'dark' && D.surface.toUpperCase() === '#131E31' && D.bg !== L.bg, { L, D });
    await page.screenshot({ path: path.join(OUT, 'ui-kit-desktop-dark.png'), fullPage: true });
    await setTheme('light');

    // ---- Modal (native dialog)
    const opener = page.getByRole('button', { name: 'نافذة حوار' }); await opener.click(); await nap(250);
    check('Modal opens as a native modal <dialog>', (await page.locator('dialog[open]').count()) === 1);
    a = await active(); check('Modal: focus goes to the data-autofocus field', a.inDialog && a.auto, a);
    const name = await page.evaluate(() => { const d = document.querySelector('dialog[open]'); return document.getElementById(d.getAttribute('aria-labelledby'))?.textContent; });
    check('Modal has an accessible name from its title', name === 'بيانات المواطن', name);
    let stayed = true; for (let i = 0; i < 9; i++) { await page.keyboard.press('Tab'); if (!(await active()).inDialog) stayed = false; } for (let i = 0; i < 5; i++) { await page.keyboard.press('Shift+Tab'); if (!(await active()).inDialog) stayed = false; }
    check('Modal: Tab / Shift+Tab never leave the dialog', stayed);
    await page.keyboard.press('Escape'); await nap(250);
    check('Modal: Esc closes it', (await page.locator('dialog[open]').count()) === 0);
    a = await active(); check('Modal: focus returns to the button that opened it', a.text === 'نافذة حوار', a);
    await opener.click(); await nap(200); await page.mouse.click(6, 6); await nap(250);
    check('Modal: a click on the dim backdrop closes it', (await page.locator('dialog[open]').count()) === 0);

    // ---- Confirm dialog: focus on the safe choice
    await page.getByRole('button', { name: 'تأكيد حذف' }).click(); await nap(250);
    a = await active(); check('Confirm: focus starts on «إلغاء» (never on the destructive button)', a.text === 'إلغاء', a);
    await page.keyboard.press('Escape'); await nap(200);

    // ---- Drawer opens from the end side (left in RTL)
    await page.getByRole('button', { name: 'درج جانبي' }).click(); await nap(300);
    const box = await page.locator('dialog.ui-drawer[open]').boundingBox();
    check('Drawer: opens on the inline-end side (left edge in RTL) and fills the height', !!box && box.x < 4 && box.width <= 28 * 16 + 2 && box.height >= 890, box);
    await page.keyboard.press('Escape'); await nap(200);

    // ---- Tabs: arrows follow the reading direction
    const tabState = () => page.evaluate(() => [...document.querySelectorAll('[role=tab]')].map((t) => `${t.textContent.trim().slice(0, 6)}:${t.getAttribute('aria-selected')}:${t.tabIndex}`).join('|'));
    await page.locator('[role=tab]').first().focus(); await page.keyboard.press('ArrowLeft'); let ts = await tabState();
    check('Tabs: in RTL, ArrowLeft moves to the NEXT tab', /الثاني[^|]*:true:0/.test(ts) && /الأول:false:-1/.test(ts), ts);
    await page.keyboard.press('End'); ts = await tabState(); check('Tabs: End selects the last tab; only the selected tab is in the Tab order', /الثالث:true:0/.test(ts) && /الأول:false:-1/.test(ts), ts);
    await page.keyboard.press('Home'); ts = await tabState(); check('Tabs: Home selects the first tab', /الأول:true:0/.test(ts), ts);
    const linked = await page.evaluate(() => { const t = document.querySelector('[role=tab][aria-selected=true]'); const p = document.getElementById(t.getAttribute('aria-controls')); return p?.getAttribute('aria-labelledby') === t.id && !p.hidden; });
    check('Tabs: tab and panel reference each other (aria-controls / aria-labelledby)', linked);

    // ---- Field: label, error and description are wired
    const input = page.getByLabel('الاسم الكامل'); await input.fill('اب'); await nap(100);
    const f = await page.evaluate(() => { const i = document.querySelector('input[aria-invalid=true]'); const d = i && document.getElementById(i.getAttribute('aria-describedby')); return { invalid: !!i, msg: d?.textContent ?? '', role: d?.getAttribute('role') }; });
    check('Field: error text is linked with aria-describedby, role=alert, input aria-invalid', f.invalid && /3 أحرف/.test(f.msg) && f.role === 'alert', f);

    // ---- retrofit on a hand-built modal (kit sample written the OLD way)
    const lo = page.getByTestId('open-legacy'); await lo.click(); await nap(250);
    const lp = await page.evaluate(() => { const p = document.querySelector('[data-testid=legacy-panel]'); return { role: p.getAttribute('role'), modal: p.getAttribute('aria-modal'), name: document.getElementById(p.getAttribute('aria-labelledby') ?? '')?.textContent, focusIn: p.contains(document.activeElement) }; });
    check('Old modal gets role=dialog, aria-modal=true and a name from its heading', lp.role === 'dialog' && lp.modal === 'true' && lp.name === 'نافذة بالطريقة القديمة', lp);
    check('Old modal: focus moves into it when it opens', lp.focusIn, lp);
    let trapped = true; for (let i = 0; i < 8; i++) { await page.keyboard.press('Tab'); if (!(await page.evaluate(() => !!document.activeElement.closest('[data-testid=legacy-panel]')))) trapped = false; } await page.keyboard.press('Shift+Tab');
    if (!(await page.evaluate(() => !!document.activeElement.closest('[data-testid=legacy-panel]')))) trapped = false;
    check('Old modal: Tab / Shift+Tab stay inside', trapped);
    await page.keyboard.press('Escape'); await nap(250);
    check('Old modal: Esc presses its own close button', (await page.getByTestId('legacy-overlay').count()) === 0);
    a = await active(); check('Old modal: focus returns to the opener', /نافذة قديمة/.test(a.text), a);

    // ---- phones: no horizontal scroll, both themes
    await page.setViewportSize({ width: 390, height: 844 });
    for (const t of ['light', 'dark']) { await setTheme(t); const h = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1); check(`phone 390px (${t}): no horizontal scroll on the design-system page`, !h); await page.screenshot({ path: path.join(OUT, `ui-kit-mobile-${t}.png`), fullPage: true }); }
    await page.setViewportSize({ width: 1366, height: 900 }); await setTheme('light');
  }

  // ---- retrofit on a REAL screen: add-employee modal
  await go('employees'); const add = page.getByRole('button', { name: /إضافة موظف/ }); await add.first().click(); await nap(500);
  const rp = await page.evaluate(() => { const p = document.querySelector('[role=dialog][aria-modal=true], dialog[open][aria-labelledby]'); if (!p) return null; /* a native <dialog> opened with showModal() is a modal dialog */ return { name: document.getElementById(p.getAttribute('aria-labelledby') ?? '')?.textContent ?? '', focusIn: p.contains(document.activeElement) }; });
  check('Employees → add employee: the real modal is exposed as a named dialog with focus inside', !!rp && /إضافة موظف/.test(rp.name) && rp.focusIn, rp);
  await page.keyboard.press('Escape'); await nap(400);
  check('Employees → add employee: Esc closes it (own close button)', (await page.locator('[role=dialog][aria-modal=true]').count()) === 0);
  a = await active(); check('Employees → add employee: focus returns to the «إضافة موظف» button', /إضافة موظف/.test(a.text), a);

  check('no external requests', external.length === 0, external); check('no uncaught page errors', errors.length === 0, errors);
} catch (e) { fails++; console.log('FAIL exception ' + String(e).slice(0, 400)); }
await browser.close(); console.log(`${total - fails}/${total} passed`); process.exit(fails ? 1 : 0);
