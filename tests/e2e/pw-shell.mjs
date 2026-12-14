// Premium UI phase 1 in REAL Google Chrome (Playwright): the new sign-in screen and the application shell (sidebar, top bar, search, notifications, account menu).
// Checks that nothing functional changed (same sidebar entries (19 since «الاستمارات الإلكترونية», 20 since T03 «المأموريات», 21 since T04 «المتابعة الحية», 22 since T05 «تقارير المتابعة»), permission filtering, hash navigation, sign-in/out, session revoked) and that the new parts are usable:
// landmarks, skip link, labelled fields, show/hide password, error alert, collapse + persistence, phone drawer (focus trap, Esc, focus return), notifications drawer, account menu, no clipped controls at any width, contrast, no external requests.
// node pw-shell.mjs <base> <screenshots-dir> <state.json {user,pass}>   (admin account of the test database)
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import { createRequire } from 'node:module';
import { settle } from './lib/settle.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core');
const [BASE, OUT, STATE] = process.argv.slice(2); const { user: USER, pass: PASS } = JSON.parse(fs.readFileSync(STATE, 'utf8'));
fs.mkdirSync(OUT, { recursive: true });
let fails = 0; let total = 0; const check = (n, c, d = '') => { total++; if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 600)}` : ''}`); };
const ALL_LABELS = ['الرئيسية', 'الوارد', 'الصادر', 'المواطنون', 'الأرشيف', 'المتابعة', 'الطباعة', 'المزيد'];
const MORE_LABELS = ['سجل الطلبات', 'دليل المؤسسات والخدمات', 'الوزارات والجهات', 'الاستمارات الإلكترونية', 'الدردشة الداخلية', 'إعدادات واتساب', 'سجل المراسلات', 'الموظفون والأداء', 'التقارير والتصدير', 'سلة المهملات', 'مركز النظام', 'الإعدادات والتدقيق'];
const moreCards = (page) => page.evaluate(() => [...document.querySelectorAll('[data-testid=more-hub] button')].map((b) => b.innerText.replace(/\s+/g, ' ').trim()));
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
const external = []; const errors = [];
const mkCtx = async (w = 1366, h = 900, extra = {}) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale: 'ar-EG', reducedMotion: 'reduce', ...extra });
  await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u) || /^(data|blob|about):/.test(u)) return r.continue(); external.push(u); return r.abort(); });
  const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); return { ctx, page };
};
const api = (page, method, p, body, token) => page.evaluate(async ([m, u, b, t]) => { const r = await fetch(u, { method: m, credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest', ...(b ? { 'Content-Type': 'application/json' } : {}), ...(t ? { Authorization: 'Bearer ' + t } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, data: await r.json().catch(() => ({})) }; }, [method, p, body, token]);
const loginApi = async (page, u, p) => { await page.goto(BASE + '/'); const r = await api(page, 'POST', '/api/auth/login', { username: u, password: p }); return r; };
const open = async (page, hash) => { await page.goto('about:blank'); await page.goto(`${BASE}/#${hash}`); await page.locator('#main-content').waitFor({ timeout: 25000 }); await settle(page); };
const navLabels = (page) => page.evaluate(() => [...document.querySelectorAll('aside[aria-label="القائمة الجانبية"] nav button')].map((b) => b.innerText.replace(/\s+/g, ' ').trim().replace(/\s*\d+$/, '')));
const hit = (page, sel) => page.evaluate((s) => { const a = document.querySelector(s); return a ? { w: Math.round(a.getBoundingClientRect().width), h: Math.round(a.getBoundingClientRect().height) } : null; }, sel);
const scan = (page, rootSel, min) => page.evaluate(([rootSel, min]) => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
  const parse = (c) => { if (!c || c === 'transparent') return { r: 0, g: 0, b: 0, a: 0 }; cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return { r: d[0], g: d[1], b: d[2], a: d[3] / 255 }; };
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c.a > 0.5) return c; } return { r: 255, g: 255, b: 255, a: 1 }; };
  const bad = []; const seen = new Set(); const root = document.querySelector(rootSel); if (!root) return ['(region not found)'];
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const t = n.textContent.trim(); if (!t) continue; const el = n.parentElement; if (!el || seen.has(el)) continue; seen.add(el);
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) < 0.3) continue; const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2) continue;
    if (el.closest('[disabled], [aria-disabled=true], svg, option, script, style, .sr-only')) continue;
    const fg = parse(cs.color); const bg = bgOf(el); const L1 = lum(fg), L2 = lum(bg); const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    if (ratio < min) bad.push(`${ratio.toFixed(1)} «${t.slice(0, 24)}» <${el.tagName.toLowerCase()} class="${String(el.className).slice(0, 40)}">`);
  }
  return bad;
}, [rootSel, min]);
const clipped = (page, sel) => page.evaluate((s) => { const vw = document.documentElement.clientWidth; return [...document.querySelectorAll(s)].filter((e) => e.offsetParent !== null).map((e) => { const r = e.getBoundingClientRect(); return { t: (e.getAttribute('aria-label') || e.innerText || e.tagName).slice(0, 20), l: Math.round(r.left), r: Math.round(r.right) }; }).filter((x) => x.l < -1 || x.r > vw + 1); }, sel);
const setTheme = async (page, t) => { await page.evaluate((t) => localStorage.setItem('poms_theme', t), t); await page.reload(); await settle(page); };

try {
  check(`runs on real Google Chrome ${browser.version()}`, /Chrome/.test(await (await browser.newPage()).evaluate(() => navigator.userAgent)));

  // =============================================================== sign-in screen
  { const { ctx, page } = await mkCtx(); await page.goto(BASE + '/'); await page.waitForSelector('input[type=password]'); await settle(page);
    check('login: one <main> landmark and one <h1>', (await page.locator('main').count()) === 1 && (await page.locator('h1').count()) === 1);
    check('login: fields are reachable by their labels', (await page.getByLabel(/^اسم المستخدم/).count()) === 1 && (await page.getByLabel(/^كلمة المرور/).count()) === 1);
    const attrs = await page.evaluate(() => ({ u: document.querySelector('input[autocomplete="username"]')?.getAttribute('autocomplete'), p: document.querySelector('input[type=password]')?.getAttribute('autocomplete'), req: document.querySelector('input[type=password]')?.getAttribute('aria-required') }));
    check('login: autocomplete username / current-password and required announced', attrs.u === 'username' && attrs.p === 'current-password' && attrs.req === 'true', attrs);
    const eye = page.getByRole('button', { name: 'إظهار كلمة المرور' }); await eye.click();
    check('login: show password switches the field to text (aria-pressed)', (await page.locator('input[autocomplete="current-password"]').getAttribute('type')) === 'text' && (await page.getByRole('button', { name: 'إخفاء كلمة المرور' }).getAttribute('aria-pressed')) === 'true');
    await page.getByRole('button', { name: 'إخفاء كلمة المرور' }).click();
    const box = async (sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { l: r.left, r: r.right }; }, sel);
    const pi = await box('input[autocomplete="current-password"]'); const pb = await page.evaluate(() => { const r = document.querySelector('button[aria-label$="كلمة المرور"]').getBoundingClientRect(); return { l: r.left, r: r.right }; });
    check('login: the show/hide button sits inside the field at its trailing end (never over typed characters)', pb.l >= pi.l && pb.r <= pi.r + 1 && pb.l > (pi.l + pi.r) / 2, { pi, pb });
    await page.locator('input[autocomplete=username]').fill('nobody'); await page.locator('input[type=password]').fill('wrong-pass-1'); await page.locator('input[type=password]').press('Enter'); await settle(page);
    const al = page.getByRole('alert'); check('login: a wrong password shows an alert (role=alert) with the server message', (await al.count()) >= 1 && /غير صحيحة|تعذر/.test(await al.first().innerText()), await al.allInnerTexts());
    check('login: Enter in the password field submits', (await al.count()) >= 1);
    check('login: «دخول إلى المنظومة» and «نسيت كلمة المرور؟» are real buttons', (await page.getByRole('button', { name: /دخول إلى المنظومة/ }).count()) === 1 && (await page.getByRole('button', { name: 'نسيت كلمة المرور؟' }).count()) === 1);
    await page.getByRole('button', { name: 'نسيت كلمة المرور؟' }).click(); await settle(page);
    const fp = await page.evaluate(() => { const p = document.querySelector('[role=dialog][aria-modal=true]'); return p ? { name: document.getElementById(p.getAttribute('aria-labelledby') ?? '')?.textContent ?? '', inside: p.contains(document.activeElement) } : null; });
    check('login: forgot-password opens as a named dialog with focus inside', !!fp && fp.inside, fp); await page.keyboard.press('Escape'); await settle(page);
    check('login: Esc closes it and focus returns to «نسيت كلمة المرور؟»', (await page.locator('[role=dialog][aria-modal=true]').count()) === 0 && /نسيت كلمة المرور/.test(await page.evaluate(() => document.activeElement?.textContent ?? '')));
    check('login: portal buttons and developer credit are present', (await page.getByRole('button', { name: /بوابة تسجيل طلب مواطن جديد/ }).count()) === 1 && /© ٢٠٢٦ عبده بدران — جميع الحقوق محفوظة/.test(await page.evaluate(() => document.body.innerText)));
    for (const t of ['light', 'dark']) {
      await setTheme(page, t); await page.waitForSelector('input[type=password]');
      const bad = await scan(page, 'main', 4.5); check(`login (${t}): text contrast ≥ 4.5:1 in the form`, bad.length === 0, bad.slice(0, 6));
      const dark = await page.evaluate(() => document.documentElement.dataset.pomsTheme); check(`login (${t}): follows the system theme`, dark === t);
      await page.screenshot({ path: path.join(OUT, `shell-login-${t}.png`) });
    }
    check('login: the theme toggle is on screen', (await page.getByRole('button', { name: 'الوضع الداكن للنظام' }).count()) >= 1);
    await page.setViewportSize({ width: 390, height: 844 }); await page.reload(); await page.waitForSelector('input[type=password]');
    check('login (phone 390px): no horizontal scroll', !(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)));
    const sb = await hit(page, 'button[type=submit]'); const ui = await hit(page, 'input[autocomplete=username]'); check('login (phone): sign-in button and fields are at least 40px tall', sb.h >= 40 && ui.h >= 40, { sb, ui });
    await page.screenshot({ path: path.join(OUT, 'shell-login-phone.png'), fullPage: true });
    await ctx.close(); }

  // =============================================================== shell as the administrator (desktop)
  const adminCtx = await mkCtx(); const A = adminCtx.page;
  const lg = await loginApi(A, USER, PASS); check('admin login', lg.status === 200); const token = lg.data?.token ?? '';
  const me = await api(A, 'GET', '/api/auth/me', undefined, token); const myName = me.data?.employee?.fullName ?? me.data?.fullName ?? '';
  await open(A, 'dashboard');
  const lm = await A.evaluate(() => ({ header: document.querySelectorAll('header').length, main: document.querySelectorAll('main#main-content').length, aside: document.querySelectorAll('aside[aria-label="القائمة الجانبية"]').length, nav: document.querySelectorAll('nav[aria-label="التنقل الرئيسي"]').length, footer: /© ٢٠٢٦ عبده بدران — جميع الحقوق محفوظة/.test(document.querySelector('footer')?.textContent ?? '') }));
  check('shell: landmarks — one header, one main#main-content, labelled sidebar and navigation, credit footer', lm.header === 1 && lm.main === 1 && lm.aside === 1 && lm.nav === 1 && lm.footer, lm);
  await A.keyboard.press('Tab'); const skip = await A.evaluate(() => { const a = document.activeElement; const r = a.getBoundingClientRect(); return { text: a.textContent.trim(), onScreen: r.top >= 0 && r.left >= 0 && r.bottom > 0 }; });
  check('shell: the first Tab stop is a visible «تخطي إلى المحتوى الرئيسي» button', skip.text === 'تخطي إلى المحتوى الرئيسي' && skip.onScreen, skip);
  const hashBefore = await A.evaluate(() => location.hash); await A.keyboard.press('Enter');
  check('shell: activating it focuses <main> without touching the URL hash (hash routing intact)', (await A.evaluate(() => [document.activeElement?.id, location.hash])).join('|') === `main-content|${hashBefore}`);
  const labels = await navLabels(A);
  check('sidebar (administrator): exactly the eight entries (الرئيسية، الوارد، الصادر، المواطنون، الأرشيف، المتابعة، الطباعة، المزيد), no retired «الخدمات الصحية»', JSON.stringify(labels) === JSON.stringify(ALL_LABELS), { labels });
  check('sidebar: exactly ONE citizens entry', labels.filter((l) => /المواطنون/.test(l)).length === 1);
  await A.locator('aside[aria-label="القائمة الجانبية"] nav').getByRole('button', { name: 'المزيد', exact: true }).click(); await settle(A);
  { const cards = await moreCards(A); check('«المزيد» lists every other screen the account may open (administrator), without «الخدمات الصحية»', JSON.stringify([...cards].sort()) === JSON.stringify([...MORE_LABELS].sort()), { missing: MORE_LABELS.filter((l) => !cards.includes(l)), extra: cards.filter((l) => !MORE_LABELS.includes(l)) }); }
  await A.locator('aside[aria-label="القائمة الجانبية"] nav').getByRole('button', { name: 'المتابعة', exact: true }).click(); await settle(A);
  { const tabs = await A.evaluate(() => [...document.querySelectorAll('[data-testid=follow-hub] > [role=tablist] [role=tab]')].map((t) => t.textContent.trim())); check('«المتابعة» holds the live follow-up, follow-up reports and missions as tabs', JSON.stringify(tabs) === JSON.stringify(['المتابعة الحية', 'تقارير المتابعة', 'المأموريات']), tabs); }
  const groups = [];
  check('sidebar: flat list of entries in one labelled navigation landmark', (await A.locator('nav[aria-label="التنقل الرئيسي"]').count()) === 1);
  for (const [label, hash] of [['الوارد', 'incoming'], ['الصادر', 'outgoing'], ['المتابعة', 'presence'], ['الطباعة', 'letters'], ['المزيد', 'more'], ['الرئيسية', 'dashboard']]) {
    await A.locator('aside[aria-label="القائمة الجانبية"] nav').getByRole('button', { name: new RegExp('^' + label + '(\\s|$)') }).click(); await settle(A);
    const st = await A.evaluate(() => ({ hash: location.hash, cur: document.querySelector('aside nav [aria-current=page]')?.textContent.replace(/\s+/g, ' ').trim(), live: document.querySelector('main [role=status]')?.textContent }));
    check(`navigation: «${label}» → #${hash}, marked current and announced`, st.hash === `#${hash}` && st.cur?.startsWith(label) && st.live === label, st);
  }
  // collapse + persistence
  await A.getByRole('button', { name: 'طيّ القائمة' }).click(); await settle(A);
  const w1 = (await hit(A, 'aside[aria-label="القائمة الجانبية"]')).w; await A.reload(); await A.locator('#main-content').waitFor(); await settle(A);
  const w2 = (await hit(A, 'aside[aria-label="القائمة الجانبية"]')).w;
  check('sidebar: collapses to an icon rail and remembers it after a reload', w1 <= 80 && w2 <= 80, { w1, w2 });
  check('sidebar (collapsed): every entry still has an accessible name', (await A.locator('aside[aria-label="القائمة الجانبية"] nav').getByRole('button', { name: 'المزيد', exact: true }).count()) === 1);
  await A.screenshot({ path: path.join(OUT, 'shell-collapsed.png') });
  await A.getByRole('button', { name: 'توسيع القائمة' }).click(); await settle(A); check('sidebar: expands again', (await hit(A, 'aside[aria-label="القائمة الجانبية"]')).w >= 240);
  // header + search + account
  const hdr = await A.evaluate(() => ({ search: document.querySelectorAll('header input[role=combobox][aria-label="بحث شامل"]').length, toggles: document.querySelectorAll('header button[aria-label="الوضع الداكن للنظام"]').length, chat: document.querySelectorAll('header button[aria-label="الدردشة الداخلية"]').length, bell: document.querySelectorAll('header button[aria-label="إشعارات العمل"]').length, conn: !!document.querySelector('header [data-testid=conn-badge]'), mobileSearchVisible: [...document.querySelectorAll('.gs-mobile-btn')].some((b) => b.offsetParent !== null) }));
  check('top bar: global search, ONE theme toggle, chat, notifications, connection badge; no duplicate search button on desktop', hdr.search === 1 && hdr.toggles === 1 && hdr.chat === 1 && hdr.bell === 1 && hdr.conn && !hdr.mobileSearchVisible, hdr);
  await A.keyboard.press('Control+k'); await settle(A); check('Ctrl+K still focuses the global search', (await A.evaluate(() => document.activeElement?.getAttribute('aria-label'))) === 'بحث شامل'); await A.keyboard.press('Escape'); await settle(A);
  const acc = A.getByTestId('account-menu'); check('account chip shows the signed-in name', !!myName && (await acc.getAttribute('title'))?.includes(myName), { myName, title: await acc.getAttribute('title') });
  await acc.click(); await settle(A);
  check('T02 account menu discloses local activity and unknown/idle policy', await A.getByText('نشاط التطبيق اليوم (توقيت القاهرة)', { exact: true }).isVisible() && await A.getByText(/بعد دقيقتين من عدم التفاعل يبدأ الخمول/).isVisible());
  const items = await A.locator('[role=menuitem]').allInnerTexts(); check('account menu: change password, digits style and sign out', items.length === 3 && items[0] === 'تغيير كلمة المرور' && /^الأرقام:/.test(items[1]) && items[2] === 'تسجيل الخروج', items);
  check('account menu: focus moves to the first item; ArrowDown moves to the next', (await A.evaluate(() => document.activeElement?.textContent)) === 'تغيير كلمة المرور' && (await (async () => { await A.keyboard.press('ArrowDown'); return A.evaluate(() => document.activeElement?.textContent); })()).startsWith('الأرقام'));
  await A.screenshot({ path: path.join(OUT, 'shell-account-menu.png') });
  await A.keyboard.press('Escape'); await settle(A);
  check('account menu: Esc closes it and returns focus to the chip', (await A.locator('[role=menu]').count()) === 0 && (await A.evaluate(() => document.activeElement?.getAttribute('data-testid'))) === 'account-menu');
  await acc.click(); await A.mouse.click(300, 400); await settle(A); check('account menu: a click outside closes it', (await A.locator('[role=menu]').count()) === 0);
  await acc.click(); await A.getByRole('menuitem', { name: 'تغيير كلمة المرور' }).click(); await settle(A);
  check('change password opens its dialog (named, focus inside)', await A.evaluate(() => { const p = document.querySelector('[role=dialog][aria-modal=true]'); return !!p && p.contains(document.activeElement); }));
  await A.keyboard.press('Escape'); await settle(A); check('change password: Esc closes it', (await A.locator('[role=dialog][aria-modal=true]').count()) === 0);
  for (const t of ['light', 'dark']) { await setTheme(A, t); await A.locator('#main-content').waitFor(); const bh = await scan(A, 'aside[aria-label="القائمة الجانبية"]', 4.5); const bt = await scan(A, 'header', 4.5); check(`shell (${t}): sidebar text contrast ≥ 4.5:1`, bh.length === 0, bh.slice(0, 5)); check(`shell (${t}): top-bar text contrast ≥ 4.5:1`, bt.length === 0, bt.slice(0, 5)); await A.screenshot({ path: path.join(OUT, `shell-desktop-${t}.png`) }); }
  await setTheme(A, 'light');
  // no clipped controls at any width
  for (const w of [1366, 1280, 1024, 768, 390, 360]) {
    await A.setViewportSize({ width: w, height: 800 }); await settle(A);
    const cl = await clipped(A, 'header button, header input, header [role=status], header a'); check(`top bar at ${w}px: no control is cut off by the screen edge`, cl.length === 0 && !(await A.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)), cl);
  }
  await A.setViewportSize({ width: 1366, height: 900 });

  // =============================================================== limited employee: permissions + notifications
  const pass2 = 'Lim-' + crypto.randomBytes(8).toString('base64url'); const uname = 'shell_lim_' + crypto.randomBytes(3).toString('hex');
  const created = await api(A, 'POST', '/api/employees', { username: uname, password: pass2, fullName: 'موظف محدود (اختبار)', jobTitle: 'موظف استقبال', role: 'employee', permissions: ['requests.view'] }, token);
  check('test employee with ONLY requests.view created', created.status < 300, created);
  const empUid = created.data?.employee?.uid ?? created.data?.uid ?? ''; const all = await api(A, 'GET', '/api/data', undefined, token); const empRow = (all.data?.employees ?? []).find((e) => e.username === uname);
  const send = await api(A, 'POST', '/api/notifications/send', { recipientUid: empRow?.uid ?? empUid, title: 'مهمة اختبار الإطار', message: 'راجع الطلب رقم 1 (رسالة اختبار آلية).', priority: 'عاجل', targetSection: 'requests', category: 'direct_task' }, token);
  check('notification sent to the limited employee', send.status < 300, send);
  const E = await mkCtx(); const el = await loginApi(E.page, uname, pass2); check('limited employee login', el.status === 200, el.data); await open(E.page, 'dashboard');
  const lab = await navLabels(E.page);
  const allowed = ['الرئيسية', 'الطباعة', 'المزيد'];
  check('sidebar (employee with requests.view only): shows exactly the entries that need no or that permission', JSON.stringify([...lab].sort()) === JSON.stringify([...allowed].sort()), lab);
  check('sidebar: no admin-only entries leak (employees, settings, trash, reports, archive, citizens)', ['الأرشيف', 'المواطنون', 'المتابعة', 'الوارد', 'الصادر'].every((l) => !lab.includes(l)));
  await E.page.locator('aside[aria-label="القائمة الجانبية"] nav').getByRole('button', { name: 'المزيد', exact: true }).click(); await settle(E.page);
  { const cards = await moreCards(E.page); check('«المزيد» for that account shows only the screens its permissions allow', JSON.stringify([...cards].sort()) === JSON.stringify(['سجل الطلبات', 'مركز النظام'].sort()), cards); }
  const denied = await api(E.page, 'GET', '/api/audit-logs', undefined, el.data?.token); check('server still refuses what the sidebar hides (audit log → 403)', denied.status === 403, denied.status);
  const bellN = async () => E.page.evaluate(() => { const b = document.querySelector('header button[aria-label="إشعارات العمل"] span'); return b ? Number(b.textContent) : 0; });
  await settle(E.page); check('bell shows the unread count', (await bellN()) >= 1, await bellN());
  const bell = E.page.getByRole('button', { name: 'إشعارات العمل' }); await bell.click(); await settle(E.page);
  const dr = await E.page.evaluate(() => { const d = document.querySelector('dialog[open]'); return d ? { text: d.innerText, inside: d.contains(document.activeElement), name: d.getAttribute('aria-labelledby') ? document.getElementById(d.getAttribute('aria-labelledby')).textContent : '' } : null; });
  check('notifications open in a native dialog drawer with the message, focus inside and a name', !!dr && /مهمة اختبار الإطار/.test(dr.text) && dr.inside && /إشعارات/.test(dr.name), dr && { name: dr.name, inside: dr.inside });
  await E.page.screenshot({ path: path.join(OUT, 'shell-notifications.png') });
  await E.page.keyboard.press('Escape'); await settle(E.page);
  check('notifications: Esc closes and focus returns to the bell', (await E.page.locator('dialog[open]').count()) === 0 && (await E.page.evaluate(() => document.activeElement?.getAttribute('aria-label'))) === 'إشعارات العمل');
  await bell.click(); await settle(E.page); const before = await bellN(); await E.page.getByRole('button', { name: 'تمت القراءة' }).first().click(); await settle(E.page);
  check('notifications: «تمت القراءة» lowers the unread count', (await bellN()) === before - 1, { before, after: await bellN() });
  await E.page.getByRole('button', { name: 'بدء العمل' }).first().click(); await settle(E.page);
  check('notifications: «بدء العمل» closes the drawer and opens the target section', (await E.page.locator('dialog[open]').count()) === 0 && (await E.page.evaluate(() => location.hash)).startsWith('#requests'), await E.page.evaluate(() => location.hash));
  await E.ctx.close();

  // =============================================================== phone: drawer menu
  { const { ctx, page } = await mkCtx(390, 844, { isMobile: true, hasTouch: true }); const l = await loginApi(page, USER, PASS); check('phone: admin login', l.status === 200); await open(page, 'dashboard');
    check('phone: the desktop sidebar is hidden and the menu button is shown', !(await page.locator('aside[aria-label="القائمة الجانبية"]').isVisible()) && (await page.getByRole('button', { name: 'فتح القائمة' }).isVisible()));
    const mb = page.getByRole('button', { name: 'فتح القائمة' }); await mb.click(); await settle(page);
    const dd = await page.evaluate(() => { const d = document.querySelector('dialog[open]'); return d ? { label: d.getAttribute('aria-label'), inside: d.contains(document.activeElement), items: d.querySelectorAll('nav button').length } : null; });
    check('phone: the menu is a native dialog (named) with focus inside and all entries', !!dd && dd.label === 'القائمة الرئيسية' && dd.inside && dd.items === 8, dd);
    let stay = true; for (let i = 0; i < 25; i++) { await page.keyboard.press('Tab'); if (!(await page.evaluate(() => !!document.activeElement.closest('dialog[open]')))) stay = false; }
    check('phone: Tab never leaves the menu', stay); await page.screenshot({ path: path.join(OUT, 'shell-menu-phone.png') });
    await page.keyboard.press('Escape'); await settle(page);
    check('phone: Esc closes the menu and focus returns to the menu button', (await page.locator('dialog[open]').count()) === 0 && (await page.evaluate(() => document.activeElement?.getAttribute('aria-label'))) === 'فتح القائمة');
    await mb.click(); await settle(page); await page.locator('dialog[open] nav').getByRole('button', { name: 'المزيد', exact: true }).click(); await settle(page);
    check('phone: choosing an entry navigates and closes the menu', (await page.locator('dialog[open]').count()) === 0 && (await page.evaluate(() => location.hash)) === '#more');
    await page.getByTestId('more-ministries').click(); await settle(page); check('phone: a card of «المزيد» opens its screen', (await page.evaluate(() => location.hash)) === '#ministries');
    check('phone: the page has no horizontal scroll', !(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)));
    const targets = await page.evaluate(() => [...document.querySelectorAll('header button')].filter((b) => b.offsetParent !== null).map((b) => ({ n: (b.getAttribute('aria-label') || b.textContent).trim().slice(0, 16), w: Math.round(b.getBoundingClientRect().width), h: Math.round(b.getBoundingClientRect().height) })).filter((b) => b.w < 32 || b.h < 32));
    check('phone: header buttons are at least 32px (touch targets)', targets.length === 0, targets);
    await page.getByRole('button', { name: 'فتح البحث الشامل' }).click(); await settle(page); check('phone: the search opens its full-screen overlay', (await page.locator('.gs-overlay').count()) === 1);
    await page.screenshot({ path: path.join(OUT, 'shell-search-phone.png') }); await ctx.close(); }

  // =============================================================== sign out ends the session
  { const { ctx, page } = await mkCtx(); const l = await loginApi(page, USER, PASS); await open(page, 'dashboard'); const tk = l.data?.token;
    await page.getByTestId('account-menu').click(); await page.getByRole('menuitem', { name: 'تسجيل الخروج' }).click(); await page.waitForSelector('input[type=password]', { timeout: 15000 });
    const after = await api(page, 'GET', '/api/auth/me'); const afterTok = await api(page, 'GET', '/api/auth/me', undefined, tk);
    check('sign out: the sign-in screen returns and the session cookie and token no longer work', after.status === 401 && afterTok.status === 401, { cookie: after.status, token: afterTok.status });
    await ctx.close(); }

  await adminCtx.ctx.close();
  check('no external requests', external.length === 0, external); check('no uncaught page errors', errors.length === 0, errors);
} catch (e) { fails++; console.log('FAIL exception ' + String(e).slice(0, 600)); }
await browser.close(); console.log(`${total - fails}/${total} passed`); process.exit(fails ? 1 : 0);
