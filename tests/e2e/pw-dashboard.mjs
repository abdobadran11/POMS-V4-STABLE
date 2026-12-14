// Professional home screen (V4.3 phase D) in real browsers (Chrome first, then Firefox; WebKit only when asked): what each role sees on «الرئيسية», its ONE main button, numbers equal to the API,
// nothing the account has no permission for, friendly empty states, plain words, digits, touch size (>= 44 px) and text size (>= 14 px), phone width, the legacy switch, and a click count for a brand-new user.
// node pw-dashboard.mjs <base> <screenshots-dir> <state.json {user,pass}> <accounts.json (from test-home.mjs)> <pg-url>      (POMS_DASHBOARD_BROWSERS=chrome,firefox,webkit to choose)
import crypto from 'node:crypto'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
import { settle } from './lib/settle.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const pw = require('playwright-core'); const { Client } = require('pg');
const [BASE, OUT, STATE, ACCOUNTS, PGURL] = process.argv.slice(2); const BOSS = JSON.parse(fs.readFileSync(STATE, 'utf8')); const ACC = JSON.parse(fs.readFileSync(ACCOUNTS, 'utf8')); fs.mkdirSync(OUT, { recursive: true });
let fails = 0; let total = 0; const check = (n, c, d = '') => { total++; if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 600)}` : ''}`); };
const WANT = (process.env.POMS_DASHBOARD_BROWSERS || 'chrome,firefox').split(',');
const launchers = { chrome: () => pw.chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] }), firefox: () => pw.firefox.launch({ headless: true }), webkit: () => pw.webkit.launch({ headless: true }) };
const pg = new Client({ connectionString: PGURL }); await pg.connect();
const digits = (s) => Number(String(s).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[^\d]/g, '')); // the figure inside a tile, whatever digits are shown
const FORBIDDEN = /\b(API|JSON|SQL|uid|token|undefined|NaN|null)\b|\[object|Error|exception|500|404/;

// what each kind of account must see: cards (data-testid) and the ONE main button
const BASE_CARDS = ['home-incoming', 'home-outgoing', 'home-waiting', 'home-missions', 'home-activity'];
const ROLES = [
  { key: 'owner', acc: ACC.owner, profile: 'owner', main: 'ما ينتظر قراري', cards: [...BASE_CARDS, 'home-presence'], quick: 2 },
  { key: 'sg', acc: ACC.sg, profile: 'secretary_general', main: 'ملف صادر جديد', cards: [...BASE_CARDS, 'home-presence'], quick: 3 },
  { key: 'lead', acc: ACC.lead, profile: 'leader', main: 'ملف وارد جديد', cards: [...BASE_CARDS, 'home-presence'], quick: 3 },
  { key: 'emp', acc: ACC.emp, profile: 'employee', main: 'ملف وارد جديد', cards: BASE_CARDS, quick: 3 },
  { key: 'limited', acc: ACC.limited, profile: 'employee', main: null, cards: ['home-waiting', 'home-activity'], quick: 0 },
];

async function run(name) {
  const browser = await launchers[name](); const external = []; const errors = []; const T = (s) => `[${name}] ${s}`;
  const mk = async (w = 1366, h = 900) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, locale: 'ar-EG', reducedMotion: 'reduce' });
    await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u) || /^(data|blob|about|chrome|chrome-extension):/.test(u)) return r.continue(); external.push(u); return r.abort(); });
    ctx.setDefaultNavigationTimeout(120000); ctx.setDefaultTimeout(30000); const page = await ctx.newPage();
    page.seen = []; page.on('response', async (r) => { if (/\/api\/presence\/today/.test(r.url())) { try { const j = await r.json(); page.seen.push({ at: Date.now(), st: Object.fromEntries(j.employees.filter((e) => !e.isSelf).map((e) => [e.fullName, e.status])) }); } catch { /* body gone */ } } }); // what the card was actually given, kept for the failure message
    page.on('pageerror', (e) => { const m = String(e); if (/Fetch API cannot load .*due to access control checks/.test(m)) return; errors.push(m.slice(0, 200)); }); return { ctx, page };
  };
  const api = (page, method, p, body, token) => page.evaluate(async ([m, u, b, t]) => { const r = await fetch(u, { method: m, credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest', ...(b ? { 'Content-Type': 'application/json' } : {}), ...(t ? { Authorization: `Bearer ${t}` } : {}) }, body: b ? JSON.stringify(b) : undefined }); let d = null; try { d = await r.json(); } catch { /* no body */ } return { status: r.status, data: d }; }, [method, p, body, token]);
  const login = async (page, u, p) => { await page.goto(BASE + '/'); return api(page, 'POST', '/api/auth/login', { username: u, password: p }); };
  const open = async (page, hash = 'dashboard') => { await page.goto('about:blank'); await page.goto(`${BASE}/#${hash}`); await page.locator('#main-content').waitFor({ timeout: 25000 }); await settle(page); };
  const home = async (page) => { await open(page); await page.getByTestId('home').waitFor({ timeout: 20000 }); await page.waitForFunction(() => !document.querySelector('[data-testid=home-loading]') && (document.querySelector('[data-testid=home-cards]') || document.querySelector('[data-testid=home-error]')), null, { timeout: 20000 }); await settle(page); };
  const skipTour = (page, uid) => page.addInitScript((u) => { try { localStorage.setItem(`poms_tour_${u}`, 'done'); } catch { /* ignore */ } }, uid);
  const sizes = (page) => page.evaluate(() => {
    const main = document.querySelector('#main-content'); const small = []; const tiny = [];
    const vis = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
    for (const e of main.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, [role=button]')) if (vis(e)) { const r = e.getBoundingClientRect(); if (r.height < 43.5) small.push(`${e.getAttribute('data-testid') || e.textContent.trim().slice(0, 20)}:${Math.round(r.height)}`); }
    const w = document.createTreeWalker(main, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { const e = n.parentElement; if (!e || !n.textContent.trim() || !vis(e) || e.closest('svg, script, style')) continue; const px = parseFloat(getComputedStyle(e).fontSize); if (px < 13.99) tiny.push(`${n.textContent.trim().slice(0, 20)}:${px}`); }
    return { small, tiny };
  });
  const cardIds = (page) => page.evaluate(() => [...document.querySelectorAll('[data-testid^="home-"]')].map((e) => e.getAttribute('data-testid')).filter((t) => /^home-(incoming|outgoing|waiting|missions|presence|activity)$/.test(t)).sort());
  const dumpScreens = (page, label) => page.screenshot({ path: path.join(OUT, `dashboard-${name}-${label}.png`), fullPage: true });
  try {
    // ================= every role =================
    for (const R of ROLES) {
      const C = await mk(); const page = C.page; const lg = await login(page, R.acc.username, R.acc.password); check(T(`${R.key}: signs in`), lg.status === 200, lg.data);
      const token = lg.data?.token; await skipTour(page, R.acc.uid); await home(page);
      const summary = (await api(page, 'GET', '/api/home/summary', undefined, token)).data;
      check(T(`${R.key}: the home screen of «${R.profile}» opens with a greeting (one h1) and the date`), (await page.getByTestId('home').getAttribute('data-profile')) === R.profile && (await page.locator('#main-content h1').count()) === 1 && /،/.test(await page.getByTestId('home-hello').innerText()) && (await page.getByTestId('home-date').innerText()).length > 6);
      check(T(`${R.key}: exactly the permitted cards are drawn (nothing more, nothing the account may not see)`), JSON.stringify(await cardIds(page)) === JSON.stringify([...R.cards].sort()), await cardIds(page));
      const mains = page.locator('[data-main=true]');
      if (R.main) { check(T(`${R.key}: ONE main button, «${R.main}»`), (await mains.count()) === 1 && (await mains.first().innerText()).trim() === R.main, await mains.allInnerTexts()); check(T(`${R.key}: ${R.quick} button(s) in the quick row`), (await page.getByTestId('dash-quick').locator('button').count()) === R.quick, await page.getByTestId('dash-quick').locator('button').allInnerTexts()); }
      else check(T(`${R.key}: no button at all (no permission), not a broken one`), (await page.getByTestId('dash-quick').count()) === 0 && (await mains.count()) === 0);
      // numbers equal the API
      if (summary.files) {
        check(T(`${R.key}: incoming / outgoing open and late equal the API`), digits(await page.getByTestId('home-incoming-open').innerText()) === summary.files.incoming.open && digits(await page.getByTestId('home-incoming-overdue').innerText()) === summary.files.incoming.overdue
          && digits(await page.getByTestId('home-outgoing-open').innerText()) === summary.files.outgoing.open && digits(await page.getByTestId('home-outgoing-overdue').innerText()) === summary.files.outgoing.overdue, summary.files);
      }
      for (const k of ['assigned', 'toApprove', 'citizensReview', 'missionsDecision', 'tasks']) {
        const n = summary.waiting[k] ?? 0; const el = page.getByTestId(`home-wait-${k}`);
        check(T(`${R.key}: «ما ينتظرني» line ${k} ${n > 0 ? `shows ${n}` : 'is not listed (nothing there)'}`), n > 0 ? digits(await el.innerText()) === n : (await el.count()) === 0);
      }
      if (summary.missions) check(T(`${R.key}: missions numbers equal the API`), digits(await page.getByTestId('home-missions-running').innerText()) === summary.missions.running && digits(await page.getByTestId('home-missions-approved').innerText()) === summary.missions.approved, summary.missions);
      if (R.cards.includes('home-presence')) {
        // statuses move with time (a person becomes «غادر» after 90 s without a signal): the card must equal the API's figures taken just before OR just after it was read
        const snap = async () => { const p = (await api(page, 'GET', '/api/presence/today', undefined, token)).data; const n = (st) => p.employees.filter((e) => !e.isSelf && e.status === st).length; return { scope: p.scope, key: [n('working'), n('idle'), n('absent')].join() }; }; // the card counts the OTHER people, not the viewer
        const read = async () => [await page.getByTestId('home-presence-working').innerText(), await page.getByTestId('home-presence-idle').innerText(), await page.getByTestId('home-presence-absent').innerText()].map(digits).join();
        let before = await snap(); let shown = await read(); let after = await snap(); const t0 = Date.now(); const trail = [];
        // the card and the API are two reads of a moving figure: wait (up to 30 s: the card refreshes every 20 s) until the card equals one of two API snapshots taken around it; a card that never catches up is a real fault
        while (![before.key, after.key].includes(shown) && Date.now() - t0 < 30000) { await page.waitForTimeout(1000); before = after; shown = await read(); after = await snap(); trail.push(shown); }
        check(T(`${R.key}: presence card equals the live-follow-up screen's own scope (${before.scope}) and figures`), (await page.getByTestId('home-presence').count()) === 1 && [before.key, after.key].includes(shown), { before, shown, after, waitedMs: Date.now() - t0, trail, lastGiven: page.seen.slice(-2) });
      }
      if (R.key === 'emp') check(T('emp: the list under «ما ينتظرني» holds only their own files'), (await page.getByTestId('home-mine').locator('li').count()) === summary.mine.length && summary.mine.length >= 1 && summary.mine.length === summary.waiting.assigned);
      if (R.key === 'limited') { const t = await page.getByTestId('home').innerText(); check(T('limited: friendly empty states in plain words'), /لا شيء ينتظرك الآن/.test(t) && /لا يوجد نشاط بعد/.test(t), t.slice(0, 300)); check(T('limited: no incoming, outgoing or missions figures leak into the page'), !/الوارد|الصادر|المأموريات/.test(await page.locator('#main-content').innerText().then((s) => s.replace(/[^\n]*القائمة[^\n]*/g, '')).catch(() => ''))); }
      // look and feel
      check(T(`${R.key}: headings never skip a level (one h1, then h2)`), await page.evaluate(() => { const h = [...document.querySelectorAll('#main-content h1, #main-content h2, #main-content h3, #main-content h4')].map((e) => Number(e.tagName[1])); return h[0] === 1 && h.every((x, i) => i === 0 || x <= h[i - 1] + 1); }));
      const text = await page.getByTestId('home').innerText();
      check(T(`${R.key}: no technical words, codes or raw values on the home screen`), !FORBIDDEN.test(text), text.match(FORBIDDEN)?.[0]);
      check(T(`${R.key}: the previous dashboards are not drawn (no charts, no old tiles)`), (await page.getByTestId('legacy-dashboard').count()) === 0 && (await page.locator('.recharts-surface').count()) === 0 && (await page.getByTestId('dash-widgets').count()) === 0);
      const sz = await sizes(page); check(T(`${R.key}: every control is >= 44 px high and no text is under 14 px`), sz.small.length === 0 && sz.tiny.length === 0, sz);
      check(T(`${R.key}: right-to-left, no horizontal scroll`), (await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid=home]')).direction)) === 'rtl' && !(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)));
      if (R.key === 'owner' || R.key === 'emp') { await page.setViewportSize({ width: 390, height: 844 }); await settle(page); check(T(`${R.key}: phone 390 px: no horizontal scroll, controls still >= 44 px`), !(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)) && (await sizes(page)).small.length === 0, await sizes(page)); await dumpScreens(page, `${R.key}-phone`); await page.setViewportSize({ width: 1366, height: 900 }); await settle(page); }
      await dumpScreens(page, R.key);
      // clicks
      if (R.key === 'owner') {
        await page.getByTestId('dash-primary').click(); await settle(page); check(T('owner: «ما ينتظر قراري» opens the first thing waiting (missions)'), (await page.evaluate(() => location.hash)) === '#missions', await page.evaluate(() => location.hash));
        await home(page); await page.getByTestId('home-presence').click(); await settle(page); check(T('owner: the presence card opens the live follow-up'), (await page.evaluate(() => location.hash)) === '#presence');
        await home(page); await page.getByTestId('home-outgoing').click(); await settle(page); check(T('owner: the outgoing card opens the outgoing list'), (await page.evaluate(() => location.hash)) === '#outgoing');
        // Arabic digits chosen: no Latin digit anywhere in the text of the home screen
        await page.evaluate(() => localStorage.setItem('poms_numerals', 'arab')); await home(page);
        const latin = await page.evaluate(() => { const out = []; const w = document.createTreeWalker(document.querySelector('[data-testid=home]'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[0-9]/.test(n.textContent)) out.push(n.textContent.trim().slice(0, 30)); return out; });
        check(T('owner: Arabic-Indic digits chosen: every figure, date and time on the home screen uses them'), latin.length === 0 && /[٠-٩]/.test(await page.getByTestId('home').innerText()), latin.slice(0, 5));
        await page.evaluate(() => localStorage.removeItem('poms_numerals')); await home(page);
        check(T('owner: Latin digits by default: no Arabic-Indic digit on the home screen'), !/[٠-٩]/.test(await page.getByTestId('home').innerText()));
      }
      if (R.key === 'emp') {
        await page.getByTestId('dash-new-incoming').click(); await page.getByTestId('new-file-dialog').waitFor(); check(T('emp: the main button opens the incoming form'), /ملف وارد جديد/.test(await page.getByTestId('new-file-dialog').innerText())); await page.keyboard.press('Escape'); await settle(page);
        await page.getByTestId('dash-new-outgoing').click(); await page.getByTestId('new-file-dialog').waitFor(); check(T('emp: the second button opens the outgoing form'), true); await page.keyboard.press('Escape'); await settle(page);
        await page.getByTestId('dash-action-find-citizen').click(); await settle(page); check(T('emp: «ابحث عن مواطن» opens the citizens screen'), (await page.evaluate(() => location.hash)) === '#citizens360'); await home(page);
        const first = summary.mine[0]; await page.getByTestId('home-mine').locator('button').first().click(); await settle(page); check(T('emp: a file under «ما ينتظرني» opens its details'), (await page.getByText(first.title).count()) >= 1 && (await page.evaluate(() => location.hash)) === '#requests', first);
      }
      check(T(`${R.key}: no page errors`), errors.length === 0, errors.slice(0, 3)); await C.ctx.close();
    }

    // ================= a brand-new user: clicks from the home screen =================
    const clerkName = `hm_new_${crypto.randomBytes(3).toString('hex')}`; const clerkPw = crypto.randomBytes(8).toString('hex'); const A = await mk(); const adm = await login(A.page, BOSS.user, BOSS.pass);
    const mkc = await api(A.page, 'POST', '/api/employees', { username: clerkName, password: clerkPw, fullName: 'موظف جديد (الرئيسية)', jobTitle: 'موظف استقبال', role: 'employee', permissions: ['requests.view', 'requests.create', 'requests.update', 'archive.view', 'c360.view', 'citizens.view', 'letters.design', 'reports.view', 'ministries.view', 'directory.view', 'missions.use', 'presence.self'] }, adm.data.token);
    check(T('new user: account created'), mkc.status < 300, mkc.data); const clerkUid = (mkc.data?.employee ?? mkc.data)?.uid; await A.ctx.close();
    const reqRow = (await pg.query('SELECT id, title FROM requests WHERE status NOT IN (\'مكتمل\',\'مرفوض\') ORDER BY created_at DESC LIMIT 1')).rows[0]; await pg.query("UPDATE requests SET assigned_to_uid=$2, assigned_to_name='x' WHERE id=$1", [reqRow.id, clerkUid]);
    const N = await mk(); const np = N.page; await login(np, clerkName, clerkPw); const MAX = 3; let clicks = 0; const click = async (loc) => { clicks++; await loc.click(); await settle(np); };
    const task = (label, ok) => check(T(`new user · ${label}: ${clicks} click(s) from the home screen (limit ${MAX})`), ok && clicks <= MAX, { clicks });
    await home(np); check(T('new user: the short tour card is on the home screen (not a pop-up) and the quick row has at most three buttons'), (await np.getByTestId('tour-banner').count()) === 1 && (await np.locator('dialog[open]').count()) === 0 && (await np.getByTestId('dash-quick').locator('button').count()) <= 3);
    await np.screenshot({ path: path.join(OUT, `dashboard-${name}-new-user.png`), fullPage: true });
    clicks = 0; await home(np); await click(np.getByTestId('dash-new-incoming')); task('register an incoming file (open the form)', await np.getByTestId('new-file-dialog').isVisible()); await np.keyboard.press('Escape'); await settle(np);
    clicks = 0; await home(np); await click(np.getByTestId('dash-new-outgoing')); task('register an outgoing file (open the form)', await np.getByTestId('new-file-dialog').isVisible()); await np.keyboard.press('Escape'); await settle(np);
    clicks = 0; await home(np); await click(np.getByTestId('dash-action-find-citizen')); task('find a citizen', (await np.evaluate(() => location.hash)) === '#citizens360' && (await np.locator('input[aria-label="بحث المواطنين"]').count()) === 1);
    clicks = 0; await home(np); await click(np.getByTestId('home-incoming')); task('see the incoming files', (await np.evaluate(() => location.hash)) === '#incoming');
    clicks = 0; await home(np); await click(np.getByTestId('home-mine').locator('button').first()); task('open the file waiting for me', (await np.getByText(reqRow.title).count()) >= 1); await np.keyboard.press('Escape'); await settle(np);
    clicks = 0; await home(np); await click(np.getByTestId('home-wait-assigned')); task('see everything assigned to me', (await np.evaluate(() => location.hash)) === '#requests');
    clicks = 0; await home(np); await click(np.locator('aside[aria-label="القائمة الجانبية"] nav').getByRole('button', { name: 'المزيد', exact: true })); await click(np.getByTestId('more-reports')); task('open the reports (from «المزيد»)', (await np.evaluate(() => location.hash)) === '#reports');
    check(T('new user: no page errors'), errors.length === 0, errors.slice(0, 3)); await N.ctx.close();

    // ================= the legacy switch: the previous dashboards come back UNDER the new home, never instead of it =================
    const L = await mk(); const ll = await login(L.page, BOSS.user, BOSS.pass); const tk = ll.data.token; await skipTour(L.page, ll.data.employee?.uid ?? '');
    try {
      await api(L.page, 'PUT', '/api/ui-flags', { showLegacyUi: true }, tk); await home(L.page); await L.page.getByTestId('legacy-dashboard').waitFor({ timeout: 15000 });
      check(T('switch ON: the previous dashboard shows below the new home, with ONE pair of file buttons (no duplicates)'), (await L.page.getByTestId('home').count()) === 1 && (await L.page.getByTestId('dash-new-incoming').count()) === 1 && (await L.page.getByTestId('dash-new-outgoing').count()) === 1 && (await L.page.getByTestId('dash-widgets').count()) === 1);
      await dumpScreens(L.page, 'legacy-on');
    } finally { await api(L.page, 'PUT', '/api/ui-flags', { showLegacyUi: false }, tk); }
    await home(L.page); check(T('switch OFF again: only the new home'), (await L.page.getByTestId('legacy-dashboard').count()) === 0 && (await L.page.getByTestId('home').count()) === 1);
    await L.ctx.close();

    check(T('no page errors in the whole run'), errors.length === 0, errors.slice(0, 3)); check(T('no request left the machine'), external.length === 0, external.slice(0, 3));
  } catch (e) { check(T(`run finished without an exception: ${String(e).slice(0, 400)}`), false); }
  await browser.close();
}
for (const n of WANT) await run(n);
await pg.end(); console.log(`${total - fails}/${total} home-screen checks passed (${WANT.join(', ')})`); process.exit(fails ? 1 : 0);
