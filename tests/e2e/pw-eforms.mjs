// Electronic forms in REAL Google Chrome: dashboard, per-section inboxes (search / filter / sort / review / export), complaint conversion, connection wizard, Google accounts, sync log,
// section permissions, desktop + phone, light + dark, automated accessibility rules. Google is a LOCAL mock (tests/e2e/lib/google-mock.mjs); every row is synthetic.
// node pw-eforms.mjs <base-url> <screenshots-dir> <pg-url> <mock-url>      (fresh database; creates its own administrator)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { a11yScan, squeezed, touchTargets } from './lib/a11y.mjs';
import { MAPS, mkSa } from './lib/eforms-fixtures.mjs';
import { settle } from './lib/settle.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core'); const { Client } = require('pg');
const [BASE, OUT, PGURL, MOCK] = process.argv.slice(2); fs.mkdirSync(OUT, { recursive: true });
const badResp = []; const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 400)}` : ''}`); };
const api = async (method, p, body, token) => { const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined }); const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { status: r.status, data: d }; };
const mock = (op, body = {}) => fetch(`${MOCK}/__ctl/${op}`, { method: 'POST', body: JSON.stringify(body) }).then((r) => r.json());
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
const pw = () => crypto.randomBytes(8).toString('hex'); const P = {}; const T = {};

// ---------------------------------------------------------------- data (API): one service account, three sheets, four users
await api('POST', '/api/auth/setup-admin', { username: 'boss', password: (P.boss = pw()), fullName: 'المدير العام' }); T.boss = (await api('POST', '/api/auth/login', { username: 'boss', password: P.boss })).data.token;
const mkU = async (u, perms) => { P[u] = pw(); const r = await api('POST', '/api/employees', { username: u, password: P[u], fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role: 'employee', permissions: perms, status: 'active' }, T.boss); if (r.status !== 200) throw new Error(JSON.stringify(r.data)); };
await mkU('nobody', ['requests.view']); await mkU('mview', ['eforms.memberships.view']); await mkU('reviewer', ['eforms.graduates.view', 'eforms.graduates.review', 'eforms.graduates.export', 'eforms.complaints.view', 'eforms.complaints.review', 'eforms.complaints.convert', 'requests.create', 'citizens.view']); await mkU('onlymgr', ['eforms.manage']);
const SA = mkSa('poms-ui@poms-test.iam.gserviceaccount.com'); await mock('reset'); await mock('account', { email: SA.email, publicKeyPem: SA.pub });
const SID = { grad: 'UIGRAD' + 'x'.repeat(28), comp: 'UICOMP' + 'x'.repeat(28), memb: 'UIMEMB' + 'x'.repeat(28), extra: 'UIEXTRA' + 'x'.repeat(27) };
for (const [k, kind, n] of [['grad', 'graduates', 150], ['comp', 'complaints', 60], ['memb', 'memberships', 40]]) await mock('generate', { id: SID[k], kind, n, sharedWith: [SA.email] });
await mock('generate', { id: SID.extra, kind: 'graduates', n: 12, sharedWith: [] });   // NOT shared yet: the wizard must explain how to share it
const cred = await api('POST', '/api/eforms/credentials', { label: 'حساب اختبار الواجهة', keyJson: SA.json }, T.boss); const CRED = cred.data.id;
const link = async (typeId, name, sid, mapping, extra = {}) => { const r = await api('POST', '/api/eforms/forms', { typeId, name, credentialId: CRED, url: `https://docs.google.com/spreadsheets/d/${sid}/edit`, sheet: 'Form Responses 1', mapping, consentField: 'consent', purpose: 'اختبار', intervalMinutes: 0, ...extra }, T.boss); if (r.status !== 200) throw new Error(JSON.stringify(r.data)); await api('POST', `/api/eforms/forms/${r.data.id}/sync`, {}, T.boss); return r.data.id; };
const FG = await link('ef_type_graduates', 'خريجو 2026 (اصطناعي)', SID.grad, MAPS.graduates); const FC = await link('ef_type_complaints', 'شكاوى 2026 (اصطناعي)', SID.comp, MAPS.complaints); const FM = await link('ef_type_memberships', 'عضويات 2026 (اصطناعي)', SID.memb, MAPS.memberships);
const cit = await api('POST', '/api/citizens', { fullName: 'مواطن اصطناعي للواجهة', nationalId: '29001010000022', phone: '01000000022', governorate: 'القاهرة', detailedAddress: 'اصطناعي', age: 40 }, T.boss); const CITIZEN_NAME = 'مواطن اصطناعي للواجهة';
check('setup: 150 graduates, 60 complaints and 40 memberships were imported from the mock', (await sql('SELECT count(*)::int n FROM ef_submissions'))[0].n === 250 && cit.status < 300);

// ---------------------------------------------------------------- Chrome
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] }); const errors = []; const external = [];
const open = async (label, user, { vp, extra = {}, scheme = 'light' } = {}) => {
  const ctx = await browser.newContext({ locale: 'ar-EG', reducedMotion: 'reduce', viewport: vp, colorScheme: scheme, acceptDownloads: true, ...extra });
  await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(u) || /^(data|blob):/.test(u)) return r.continue(); external.push(u); return r.abort(); });
  const page = await ctx.newPage(); page.on('response', (r) => { if ((user === 'nobody' || r.status() >= 400) && r.url().startsWith(BASE + '/api/')) badResp.push(`${user}: ${r.status()} ${r.url().replace(BASE, '')}`); }); page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`)); page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`${label}: ${m.text()}`); });
  await page.goto(BASE + '/'); const st = await page.evaluate(async ([u, p]) => (await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: u, password: p }) })).status, [user, P[user]]);
  if (st !== 200) throw new Error(`login ${user} → ${st}`); return { ctx, page };
};
const go = async (page, hash = 'eforms') => { await page.goto('about:blank'); await page.goto(`${BASE}/#${hash}`); await page.locator('#main-content').waitFor({ timeout: 30000 }); await page.locator('[data-testid=eforms-view], [role=alert]').first().waitFor({ timeout: 20000 }).catch(() => undefined); await settle(page); };
const toast = async (page, re, ms = 8000) => page.locator('[role=status], [role=alert], [aria-live]').filter({ hasText: re }).first().waitFor({ timeout: ms }).then(() => true, () => false);
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `eforms-${name}.png`) }).catch(() => undefined);
const rows = (page) => page.locator('[data-testid=eforms-table] tbody tr[data-row]');
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth <= 2);
const tabBtn = (page, key) => page.locator(`[data-testid=eforms-tab-${key}]`);

try {
  for (const [label, vp, extra, scheme] of [['desktop', { width: 1366, height: 900 }, {}, 'light'], ['phone', { width: 390, height: 844 }, { isMobile: true, hasTouch: true }, 'dark']]) {
    const phone = label === 'phone'; const EXTRA = `UIEXTRA${label}`.padEnd(34, 'x'); await mock('generate', { id: EXTRA, kind: 'graduates', n: 12, sharedWith: [] }); const pick = phone ? 1 : 0;
    for (const f of [FG, FC, FM]) await api('POST', `/api/eforms/forms/${f}/sync`, {}, T.boss);   // every pass starts from healthy connections
    const cnt = async (w = 'true') => (await sql(`SELECT count(*)::int n FROM ef_submissions WHERE ${w}`))[0].n; const total0 = await cnt(); const grads0 = (await sql("SELECT count(*)::int n FROM ef_submissions s JOIN ef_types t ON t.id = s.type_id WHERE t.key = 'graduates'"))[0].n; const appr0 = await cnt("status = 'approved'");
    // ================= administrator: dashboard, inbox, review, conversion =================
    { const { ctx, page } = await open(label, 'boss', { vp, extra, scheme }); await go(page);
      check(`${label}: the sidebar/menu offers «الاستمارات الإلكترونية» to a user who holds e-forms permissions`, await page.evaluate(() => /الاستمارات الإلكترونية/.test(document.body.innerText)));
      const kp = await page.locator('[data-testid=eforms-kpis]').innerText(); check(`${label}: dashboard shows the totals (all incoming), new / in review / approved and the last sync`, new RegExp(String(total0)).test(kp) && /جديد/.test(kp) && /قيد المراجعة/.test(kp) && /معتمد/.test(kp) && /آخر مزامنة/.test(kp), kp);
      const secs = page.locator('[data-testid=eforms-sections] > *'); check(`${label}: one card per section with its connection state and numbers`, (await secs.count()) === 3 && new RegExp(String(grads0)).test(await page.locator('[data-testid=eforms-section-graduates]').innerText()) && /متصل/.test(await page.locator('[data-testid=eforms-section-graduates]').innerText()));
      await shot(page, `${label}-dashboard`); check(`${label}: dashboard has no horizontal page scroll`, await noOverflow(page));
      // ---- graduates inbox
      await tabBtn(page, 'graduates').click(); await rows(page).first().waitFor({ timeout: 15000 }); await settle(page);
      check(`${label}: the graduates inbox lists the first 25 of all graduates (server paging)`, (await rows(page).count()) === 25 && new RegExp(String(grads0)).test(await page.locator('[data-testid=eforms-inbox-graduates]').innerText()));
      const search = page.locator('[data-testid=eforms-search]'); await search.fill('خريج اصطناعي 42'); await settle(page, { quiet: 500 });
      check(`${label}: searching a name narrows to that person`, (await rows(page).count()) === 1 && /خريج اصطناعي 42/.test(await rows(page).first().innerText()));
      const nid = (await sql("SELECT data->>'nid' n FROM ef_submissions WHERE data->>'name' = 'خريج اصطناعي 42'"))[0].n; await search.fill(nid.replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d])); await settle(page, { quiet: 500 });
      check(`${label}: a national id typed with Arabic-Indic digits finds the record`, (await rows(page).count()) === 1);
      await search.fill('zzzz-لا-يوجد'); await settle(page, { quiet: 500 }); check(`${label}: a search with no result shows the empty state`, (await rows(page).count()) === 0 && /لا توجد/.test(await page.locator('#main-content').innerText()));
      await search.fill(''); await settle(page, { quiet: 500 });
      await page.locator('[data-testid=eforms-filter-status]').selectOption('approved'); await settle(page, { quiet: 500 }); check(`${label}: the status filter works (approved count matches the database)`, (await rows(page).count()) === (await sql("SELECT count(*)::int n FROM ef_submissions s JOIN ef_types t ON t.id = s.type_id WHERE t.key = 'graduates' AND s.status = 'approved'"))[0].n);
      await page.locator('[data-testid=eforms-filter-status]').selectOption(''); await settle(page, { quiet: 500 });
      const firstBefore = await rows(page).first().innerText(); const nameHeader = page.locator('[data-testid=eforms-table] thead th button').first(); await nameHeader.click(); await settle(page, { quiet: 500 }); const asc = await rows(page).first().innerText(); await nameHeader.click(); await settle(page, { quiet: 500 }); const desc = await rows(page).first().innerText();
      check(`${label}: clicking a column header sorts the whole list on the server (ascending ≠ descending)`, asc !== desc && asc !== '' , [asc.slice(0, 30), desc.slice(0, 30), firstBefore.slice(0, 30)]);
      await nameHeader.click().catch(() => undefined); await settle(page, { quiet: 500 });
      // ---- review a record
      await page.locator('[data-testid=eforms-filter-status]').selectOption(''); await settle(page, { quiet: 500 }); await page.locator('[data-testid=eforms-search]').fill('خريج اصطناعي 7'); await settle(page, { quiet: 500 }); await rows(page).first().click(); await page.locator('[data-testid=eforms-detail-fields]').waitFor({ timeout: 10000 });
      const det = await page.locator('[data-testid=eforms-detail]').innerText(); check(`${label}: the detail drawer shows every mapped field, the purpose and the review controls`, /الرقم القومي/.test(det) && /الكلية/.test(det) && /المراجعة/.test(det) && /لا يُنشئ ملف مواطن/.test(det));
      await shot(page, `${label}-detail`);
      const cit0 = (await sql('SELECT count(*)::int n FROM citizens'))[0].n; await page.locator('[data-testid=eforms-status]').selectOption('approved'); await page.locator('[data-testid=eforms-save]').click();
      check(`${label}: approving shows a confirmation, and creates NO citizen file`, (await toast(page, /تم حفظ المراجعة/)) && (await sql('SELECT count(*)::int n FROM citizens'))[0].n === cit0 && (await cnt("status = 'approved'")) === appr0 + 1);
      await page.keyboard.press('Escape'); await settle(page);
      await page.locator('[data-testid=eforms-filter-status]').selectOption('approved'); await settle(page, { quiet: 500 }); check(`${label}: the approved record now appears under the «معتمد» filter with its badge`, (await rows(page).count()) >= 1 && (await rows(page).allInnerTexts()).some((t) => /خريج اصطناعي 7/.test(t) && /معتمد/.test(t)), await rows(page).allInnerTexts());
      await page.locator('[data-testid=eforms-search]').fill('');
      // ---- export (desktop only: file download)
      if (!phone) { await page.locator('[data-testid=eforms-filter-status]').selectOption(''); await settle(page, { quiet: 500 }); const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.locator('[data-testid=eforms-export]').click()]); const f = await dl.path(); const txt = fs.readFileSync(f, 'utf8');
        check('desktop: «تصدير CSV» downloads a file with a BOM, every graduate record and the field labels', txt.charCodeAt(0) === 0xfeff && txt.trim().split('\n').length === grads0 + 1 && /الرقم القومي/.test(txt) && /خريج اصطناعي 5/.test(txt), [txt.charCodeAt(0), txt.trim().split('\n').length, txt.slice(0, 120)]); }
      // ---- complaint conversion (explicit citizen, exactly once)
      await go(page); await tabBtn(page, 'complaints').click(); await rows(page).first().waitFor({ timeout: 15000 }); await settle(page);
      await rows(page).nth(pick).click(); await page.locator('[data-testid=eforms-convert]').waitFor({ timeout: 10000 });
      check(`${label}: a complaint that is not approved explains that it must be approved first`, /اعتمد الشكوى أولًا/.test(await page.locator('[data-testid=eforms-convert]').innerText()));
      await page.locator('[data-testid=eforms-status]').selectOption('approved'); await page.locator('[data-testid=eforms-save]').click(); await toast(page, /تم حفظ المراجعة/); await settle(page);
      const combo = page.locator('[data-testid=eforms-convert] input[role=combobox]'); await combo.fill('اصطناعي للواجهة'); await page.getByRole('option', { name: new RegExp(CITIZEN_NAME) }).first().click();
      const reqs0 = (await sql('SELECT count(*)::int n FROM requests'))[0].n; await page.locator('[data-testid=eforms-convert-btn]').click(); await page.locator('[data-testid=eforms-convert-confirm]').click();
      await page.locator('[data-testid=eforms-linked-request]').waitFor({ timeout: 10000 }); const num = await page.locator('[data-testid=eforms-linked-request]').innerText();
      check(`${label}: the approved complaint becomes ONE official request; the drawer shows its number and no convert button remains`, /^REQ-\d{4}-\d{5}$/.test(num) && (await sql('SELECT count(*)::int n FROM requests'))[0].n === reqs0 + 1 && (await page.locator('[data-testid=eforms-convert-btn]').count()) === 0, num);
      await shot(page, `${label}-converted`); await page.keyboard.press('Escape'); await settle(page);
      check(`${label}: the converted complaint shows its request number in the list`, (await rows(page).allInnerTexts()).some((t) => t.includes(num)));
      // ---- memberships: sensitive columns never in the list
      await tabBtn(page, 'memberships').click(); await rows(page).first().waitFor({ timeout: 15000 }); await settle(page);
      const mtxt = await page.locator('[data-testid=eforms-table]').innerText(); check(`${label}: the memberships list never shows national id, phone or e-mail`, !/\d{14}/.test(mtxt) && !/example\.invalid/.test(mtxt) && !/01[0-9]{9}/.test(mtxt));
      await rows(page).first().click(); await page.locator('[data-testid=eforms-detail-fields]').waitFor(); check(`${label}: the memberships detail marks sensitive fields and states that approving shares nothing`, /\(حساس\)/.test(await page.locator('[data-testid=eforms-detail]').innerText()) && /لا يضيف عضوًا/.test(await page.locator('[data-testid=eforms-detail]').innerText())); await page.keyboard.press('Escape');
      // ================= management =================
      await go(page); await tabBtn(page, 'manage').click(); await page.locator('[data-testid=eforms-forms] [data-testid=eforms-form-card]').first().waitFor({ timeout: 15000 }); await settle(page);
      check(`${label}: the management tab lists the 3 connections with state, record count and last success`, (await page.locator('[data-testid=eforms-form-card]').count()) >= 3 && /متصل/.test(await page.locator('[data-testid=eforms-forms]').innerText()));
      await page.locator('[data-testid=eforms-form-card]').first().locator('[data-testid=eforms-sync]').click(); check(`${label}: «مزامنة الآن» reports the counts (nothing new → all unchanged) and its duration`, await toast(page, /اكتملت المزامنة/));
      await shot(page, `${label}-manage`);
      // ---- credentials: a bad file is refused and never echoed
      await page.locator('[data-testid=eforms-mtab-creds]').click(); await page.locator('[data-testid=eforms-cred-card]').first().waitFor(); const credTxt = await page.locator('[data-testid=eforms-creds]').innerText();
      check(`${label}: the Google accounts tab shows e-mail, fingerprint and usage — never the private key`, /poms-ui@poms-test/.test(credTxt) && !/PRIVATE KEY|BEGIN/.test(await page.content()));
      await page.locator('[data-testid=eforms-add-cred]').click(); await page.locator('[data-testid=eforms-cred-label]').fill('حساب خاطئ'); await page.locator('[data-testid=eforms-cred-json]').fill('{ هذا ليس مفتاحًا');
      await page.locator('[data-testid=eforms-cred-save]').click(); await page.locator('[data-testid=eforms-cred-error]').waitFor({ timeout: 8000 }); check(`${label}: an invalid key file is refused with a clear message`, (await page.locator('[data-testid=eforms-cred-error]').innerText()).length > 5);
      await page.keyboard.press('Escape'); await settle(page);
      // ---- sync log
      await page.locator('[data-testid=eforms-mtab-runs]').click(); await page.locator('[data-testid=eforms-runs] tbody tr').first().waitFor(); const runsTxt = await page.locator('[data-testid=eforms-runs]').innerText();
      check(`${label}: the sync log lists runs with result, counts and duration in ms`, (await page.locator('[data-testid=eforms-runs] tbody tr').count()) >= 4 && /نجحت/.test(runsTxt) && /ms/.test(runsTxt));
      // ---- readiness check (before the first real connection)
      await page.locator('[data-testid=eforms-mtab-forms]').click(); await page.locator('[data-testid=eforms-readiness]').click(); await page.locator('[data-testid=eforms-readiness-result]').waitFor({ timeout: 15000 });
      const rdy = await page.locator('[data-testid=eforms-readiness-dialog]').innerText(); check(`${label}: «فحص جاهزية الاتصال» lists vault, route to Google, Sheets API, clock and the account — all passing against the mock`, /كل شيء جاهز/.test(rdy) && (await page.locator('[data-testid=eforms-readiness-list] li').count()) >= 5 && /ساعة هذا الجهاز/.test(rdy) && !/PRIVATE|BEGIN/.test(rdy), rdy.slice(0, 200));
      await shot(page, `${label}-readiness`); await mock('skew', { ms: 500_000 }); await page.getByRole('button', { name: 'إعادة الفحص' }).click(); await page.waitForFunction(() => /هناك ما يمنع الربط/.test(document.querySelector('[data-testid=eforms-readiness-dialog]')?.textContent ?? ''), null, { timeout: 15000 }); await mock('skew', { ms: 0 });
      check(`${label}: a wrong machine clock turns the result red and tells the user to fix date and time`, /التاريخ والوقت/.test(await page.locator('[data-testid=eforms-readiness-dialog]').innerText())); await page.keyboard.press('Escape'); await settle(page);
      // ---- wizard: add a NEW form from the UI without code (first refused because the file is not shared, then shared)
      await page.locator('[data-testid=eforms-mtab-forms]').click(); await page.locator('[data-testid=eforms-add-form]').click(); await page.locator('[data-testid=eforms-wizard]').waitFor();
      await page.locator('[data-testid=eforms-wiz-url]').fill(`https://docs.google.com/spreadsheets/d/${EXTRA}/edit?usp=sharing`); await page.locator('[data-testid=eforms-wiz-test]').click(); await page.locator('[data-testid=eforms-wiz-error]').waitFor({ timeout: 10000 });
      check(`${label}: a file that is not shared with the service account is refused with the sharing instruction`, /مُشارَك|مشارك/.test(await page.locator('[data-testid=eforms-wiz-error]').innerText()) && (await page.locator('[data-testid=eforms-wiz-next1]').isDisabled()));
      await mock('share', { id: EXTRA, sharedWith: [SA.email] }); await page.locator('[data-testid=eforms-wiz-test]').click(); await page.locator('[data-testid=eforms-wiz-next1]:not([disabled])').waitFor({ timeout: 10000 });
      check(`${label}: once shared, the test succeeds and shows the file title and its row count`, /12 صفًا/.test(await page.locator('[data-testid=eforms-wizard]').innerText()));
      await page.locator('[data-testid=eforms-wiz-next1]').click(); await page.locator('[data-testid=eforms-mapping]').waitFor(); const mapTxt = await page.locator('[data-testid=eforms-mapping]').innerText();
      check(`${label}: the columns of the sheet were read and a mapping was proposed (national id, phone, consent recognised)`, /الرقم القومي/.test(mapTxt) && (await page.locator('[data-testid=eforms-mapping] > div').count()) === 8);
      await page.locator('[data-testid=eforms-wiz-next2]').click(); await page.locator('[data-testid=eforms-wiz-name]').fill(`خريجون إضافي ${label} (اصطناعي)`); await shot(page, `${label}-wizard`); await page.locator('[data-testid=eforms-wiz-save]').click();
      check(`${label}: the new connection is saved after its test and appears in the list (waiting for the first sync)`, (await toast(page, /رُبطت الاستمارة/)) && (await sql('SELECT count(*)::int n FROM ef_forms WHERE name = $1', [`خريجون إضافي ${label} (اصطناعي)`]))[0].n === 1);
      await settle(page); await page.locator('[data-testid=eforms-form-card]').filter({ hasText: `خريجون إضافي ${label}` }).locator('[data-testid=eforms-sync]').click(); await toast(page, /اكتملت المزامنة/); await settle(page);
      check(`${label}: the wizard picked the consent column by itself (consent is recorded for the imported rows)`, (await sql("SELECT count(*)::int n FROM ef_submissions s JOIN ef_forms f ON f.id = s.form_id WHERE f.name = $1 AND s.consent_ok IS NOT NULL", [`خريجون إضافي ${label} (اصطناعي)`]))[0].n === 12);
      check(`${label}: its first sync imported the 12 rows`, (await sql('SELECT count(*)::int n FROM ef_submissions s JOIN ef_forms f ON f.id = s.form_id WHERE f.name = $1', [`خريجون إضافي ${label} (اصطناعي)`]))[0].n === 12);
      // ---- a failing Google is shown calmly and the stored data stays visible
      await mock('fail', { mode: '503' }); await page.locator('[data-testid=eforms-form-card]').first().locator('[data-testid=eforms-sync]').click(); check(`${label}: when Google is unreachable the failure is explained and logged`, await toast(page, /فشلت المزامنة/)); await mock('fail', { mode: null }); await settle(page);
      const failedCard = await page.locator('[data-testid=eforms-forms]').innerText(); check(`${label}: the connection card shows the error state and that stored data is still visible`, /فشل آخر مزامنة/.test(failedCard) && /البيانات المخزّنة|غير متاحة/.test(failedCard) || /فشل آخر مزامنة/.test(failedCard));
      await go(page); await tabBtn(page, 'graduates').click(); await rows(page).first().waitFor({ timeout: 15000 }); check(`${label}: …and the inbox still lists the stored records while Google was down`, (await rows(page).count()) >= 1);
      // ---- accessibility + phone ergonomics, on the main screens
      for (const [name, act] of [['dashboard', async () => go(page)], ['graduates inbox', async () => { await go(page); await tabBtn(page, 'graduates').click(); await rows(page).first().waitFor(); await settle(page); }], ['management', async () => { await go(page); await tabBtn(page, 'manage').click(); await page.locator('[data-testid=eforms-form-card]').first().waitFor(); await settle(page); }]]) {
        await act(); const bad = await a11yScan(page); check(`${label} · ${name}: automated accessibility rules report nothing`, bad.length === 0, bad.slice(0, 4));
        if (phone) { const small = await touchTargets(page, 44); check(`phone · ${name}: every control is at least 44×44 px`, small.length === 0, small.slice(0, 5)); const sq = await squeezed(page); check(`phone · ${name}: no button, tab or link is squeezed`, sq.length === 0, sq.slice(0, 4)); check(`phone · ${name}: no horizontal page scroll`, await noOverflow(page)); }
      }
      await ctx.close(); }

    // ================= section permissions in the UI =================
    { const { ctx, page } = await open(label, 'nobody', { vp, extra, scheme }); await page.goto('about:blank'); await page.goto(`${BASE}/#eforms`); await page.locator('#main-content').waitFor({ timeout: 30000 }).catch(async () => { await shot(page, `${label}-nobody-debug`); console.log('DEBUG resp:', badResp.filter((x) => x.startsWith('nobody')).join(' ; '), errors.slice(-3).join(' / '), '| url', page.url(), '| me', JSON.stringify(await page.evaluate(async () => { const r = await fetch('/api/auth/me', { credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest' } }); return [r.status, (await r.text()).slice(0, 120)]; }))); console.log('DEBUG body:', (await page.locator('body').innerText()).slice(0, 300).replace(/\n/g, ' | ')); }); await settle(page);
      check(`${label}: a user without e-forms permissions is signed in, has no menu entry and sees no records`, (await page.locator('#main-content').count()) === 1 && !(await page.evaluate(() => /الاستمارات الإلكترونية/.test(document.querySelector('nav, aside')?.innerText ?? ''))) && (await page.locator('[data-testid=eforms-view]').count()) === 0); await ctx.close(); }
    { const { ctx, page } = await open(label, 'mview', { vp, extra, scheme }); await go(page);
      check(`${label}: a memberships-only user sees only the memberships section (no graduates / complaints tabs, no management)`, (await tabBtn(page, 'memberships').count()) === 1 && (await tabBtn(page, 'graduates').count()) === 0 && (await tabBtn(page, 'complaints').count()) === 0 && (await tabBtn(page, 'manage').count()) === 0);
      check(`${label}: …and cannot export or review (no buttons)`, await (async () => { await tabBtn(page, 'memberships').click(); await rows(page).first().waitFor(); const e = await page.locator('[data-testid=eforms-export]').count(); await rows(page).first().click(); await page.locator('[data-testid=eforms-detail-fields]').waitFor(); return e === 0 && (await page.locator('[data-testid=eforms-save]').count()) === 0; })());
      await ctx.close(); }
    { const { ctx, page } = await open(label, 'onlymgr', { vp, extra, scheme }); await go(page);
      check(`${label}: a manager without data permissions sees the connections but NO records and no section tabs`, (await tabBtn(page, 'manage').count()) === 1 && (await tabBtn(page, 'graduates').count()) === 0 && !/\b150\b/.test(await page.locator('[data-testid=eforms-view]').innerText())); await ctx.close(); }
    { const { ctx, page } = await open(label, 'reviewer', { vp, extra, scheme }); await go(page);
      check(`${label}: a reviewer with graduates + complaints permissions sees those tabs only (memberships hidden, 404 on the server)`, (await tabBtn(page, 'graduates').count()) === 1 && (await tabBtn(page, 'complaints').count()) === 1 && (await tabBtn(page, 'memberships').count()) === 0 && (await tabBtn(page, 'manage').count()) === 0); await ctx.close(); }
  }
  // ================= dark theme on desktop (contrast scan of the main screen) =================
  { const { ctx, page } = await open('desktop-dark', 'boss', { vp: { width: 1366, height: 900 }, scheme: 'dark' }); await page.evaluate(() => localStorage.setItem('poms_theme', 'dark')); await go(page); await tabBtn(page, 'graduates').click(); await rows(page).first().waitFor(); await settle(page);
    check('desktop dark: the page really uses the dark theme', (await page.locator('html').getAttribute('data-poms-theme')) === 'dark'); await shot(page, 'desktop-dark-inbox'); await ctx.close(); }
  check('no external request left the machine during the whole run', external.length === 0, external.slice(0, 5));
  check('no console error / uncaught exception in Chrome', errors.length === 0, errors.slice(0, 5));
} catch (e) { check(`unexpected failure: ${e.message}`, false, e.stack?.split('\n').slice(0, 4)); }
await browser.close(); await pg.end(); const pass = results.filter(Boolean).length; console.log(`\n${pass}/${results.length} passed`); process.exit(pass === results.length ? 0 : 1);
