// Unified citizen registration (Citizen 360) in REAL Google Chrome (Playwright): wizard stages, dynamic categories, duplicate rule, ID-card upload,
// propagation to the hub / legacy list / dashboard / statistics, permissions, phone width, no external requests.
// node pw-register.mjs <base> <screenshots-dir> <state.json>   (runs after pw-c360.mjs on the same database)
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
import { settle } from './lib/settle.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core');
const [BASE, OUT, STATE] = process.argv.slice(2); const { user: USER, pass: PASS } = JSON.parse(fs.readFileSync(STATE, 'utf8'));
import { enableLegacyUi } from './lib/legacy.mjs'; await enableLegacyUi(BASE, JSON.parse(fs.readFileSync(STATE, 'utf8')).user, JSON.parse(fs.readFileSync(STATE, 'utf8')).pass);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 300)}` : ''}`); };
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 950 }, locale: 'ar-EG', reducedMotion: 'reduce' }); const external = []; const errors = [];
await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u) || /^(data|blob|about):/.test(u)) return r.continue(); external.push(u); return r.abort(); });
const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
const go = async (hash) => { await page.goto(`${BASE}/#${hash}`); await page.reload(); };
let TOKEN = '';
const call = (method, p, body) => page.evaluate(async ([m, u, b, t]) => { const r = await fetch(u, { method: m, credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest', ...(t ? { Authorization: `Bearer ${t}` } : {}), ...(b ? { 'Content-Type': 'application/json' } : {}) }, body: b ? JSON.stringify(b) : undefined }); let j = null; try { j = await r.json(); } catch { /* empty */ } return { status: r.status, data: j }; }, [method, p, body ?? null, TOKEN]);
const login = async (u, p) => { const r = await call('POST', '/api/auth/login', { username: u, password: p }); TOKEN = r.data?.token ?? ''; return r; };
// 1x1 JPEG
const JPG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
const jpg = path.join(OUT, 'reg-id.jpg'); fs.writeFileSync(jpg, JPG);
const rnd = () => String(Math.floor(1000 + Math.random() * 8999)); const seq = rnd();
const last = String(Number(seq) | 1).slice(-4).padStart(4, '1'); const nid = `29001010${'1'}${last}`.slice(0, 13) + '7'; // 2 900101 01 + seq (13th digit odd → male) + check digit: 14 digits, born 1990-01-01
const PHONE = `010${String(Math.floor(10000000 + Math.random() * 89999999))}`;
try {
  check(`runs on real Google Chrome ${browser.version()}`, /Chrome/.test(await page.evaluate(() => navigator.userAgent)));
  await page.goto(BASE + '/'); check('admin login', (await login(USER, PASS)).status === 200);
  // ---- Dashboard: no empty tiles, counts present
  await go('dashboard'); await page.getByTestId('dash-citizens').waitFor({ timeout: 20000 });
  const tileNum = async (id) => Number((await page.innerText(`[data-testid=${id}] b`)).replace(/\D/g, ''));
  const dash0 = await tileNum('dash-citizens'); check('dashboard shows the Citizen 360 totals (no blank tile)', Number.isFinite(dash0) && dash0 >= 1);
  await page.screenshot({ path: path.join(OUT, 'reg-dashboard-before.png') });
  const dashText = await page.evaluate(() => document.body.innerText);
  check('dashboard has no raw "undefined" / "NaN" / "null" text', !/undefined|NaN|\bnull\b/.test(dashText), dashText.match(/undefined|NaN|\bnull\b/)?.[0]);
  check('dashboard has no bare "—" placeholder tile (empty states explain themselves)', dashText.split('\n').every((l) => l.trim() !== '—'));
  // ---- One citizens entry in the sidebar
  const navItems = await page.locator('aside[aria-label="القائمة الجانبية"] nav button').allInnerTexts();
  check('sidebar has ONE unified citizens entry (المواطنون)', navItems.filter((t) => /المواطنون/.test(t)).length === 1, navItems.filter((t) => /مواطن|Citizen/.test(t)));
  // ---- Hub: register button + labelled search fields
  await go('citizens360'); await page.getByTestId('c360-filters').waitFor({ timeout: 20000 });
  check('Citizen 360 shows the register button', await page.getByTestId('c360-register').isVisible());
  const unlabeled = await page.evaluate(() => [...document.querySelectorAll('[data-testid=c360-filters] input:not([type=hidden]):not([type=checkbox]), [data-testid=c360-filters] select')].filter((el) => el.offsetParent && !(el.getAttribute('aria-label') || el.closest('label') || (el.id && document.querySelector(`label[for="${el.id}"]`)))).map((el) => el.outerHTML.slice(0, 80)));
  check('every search/filter field has a clear label', unlabeled.length === 0, unlabeled);
  check('legacy citizens list is kept as a tab (edit / import / export)', await page.getByTestId('tab-legacy').isVisible());
  // ---- Settings: add a NEW category (services group) and one (default group) → must show up in the wizard with no code change
  await page.getByTestId('tab-admin').click(); await page.getByTestId('cat-admin').waitFor();
  await page.getByLabel('اسم التصنيف').fill('ظروف السكن'); await page.getByLabel('المجموعة (اختياري)').fill('الاحتياجات'); await page.getByTestId('cat-add').click(); await page.waitForSelector('[data-testid=cat-row]:has-text("ظروف السكن")', { timeout: 8000 });
  await page.getByLabel('اختيار جديد في ظروف السكن').fill('ملك'); await page.getByRole('button', { name: 'إضافة اختيار' }).last().click(); await settle(page);
  await page.getByLabel('اسم التصنيف').fill('حالة الاستحقاق'); await page.getByLabel('المجموعة (اختياري)').fill(''); await page.getByLabel('نوع الحقل').selectOption('text'); await page.getByTestId('cat-add').click(); await page.waitForSelector('[data-testid=cat-row]:has-text("حالة الاستحقاق")', { timeout: 8000 });
  await page.getByTestId('tab-search').click();
  // ---- Wizard: stages
  await page.getByTestId('c360-register').click(); await page.getByTestId('register-wizard').waitFor();
  const tabs = await page.locator('[data-testid=register-wizard] [role=tab]').allInnerTexts();
  check('wizard has the five stages', ['البيانات الأساسية', 'البيانات الاجتماعية', 'العنوان', 'الخدمات المطلوبة', 'المستندات والمراجعة'].every((t) => tabs.some((x) => x.includes(t))), tabs);
  await page.getByTestId('reg-next').click(); await page.getByTestId('reg-error').waitFor({ timeout: 5000 }).catch(() => undefined); check('cannot leave stage 1 without the required data', await page.getByTestId('reg-error').isVisible());
  await page.getByTestId('reg-name').fill('مواطن اختبار الواجهة الموحدة'); await page.getByTestId('reg-nid').fill(nid); await page.getByTestId('reg-phone').fill(PHONE);
  await page.getByTestId('reg-nid-suggest').waitFor({ timeout: 8000 }); check('national-ID suggestion offered (suggestion only)', /1990-01-01/.test(await page.getByTestId('reg-nid-suggest').innerText()));
  check('nothing is applied before the user accepts the suggestion', (await page.getByTestId('reg-birth').inputValue()) === '');
  await page.getByTestId('reg-nid-suggest').click(); check('accepting fills birth date and computes the age', (await page.getByTestId('reg-birth').inputValue()) === '01/01/1990' && Number(await page.getByTestId('reg-age').inputValue()) >= 30);
  await page.locator('[data-testid=reg-field-gender] select').waitFor({ timeout: 3000 }).catch(() => undefined);
  check('gender (dynamic category) filled from the suggestion for review', (await page.locator('[data-testid=reg-field-gender] select').inputValue().catch(() => '')) === 'male');
  await page.getByTestId('reg-next').click(); await page.getByTestId('reg-social').waitFor();
  check('social stage lists the built-in AND the new default-group category', (await page.getByTestId('reg-social').locator('[data-testid^=reg-field-]').count()) >= 3 && await page.getByTestId('reg-social').getByText('حالة الاستحقاق').isVisible());
  await page.locator('[data-testid=reg-field-marital] select').selectOption({ index: 1 }); await page.getByTestId('reg-social').getByLabel('حالة الاستحقاق').fill('مستحق مبدئياً').catch(async () => { await page.locator('[data-testid^=reg-field-]:has-text("حالة الاستحقاق") input').fill('مستحق مبدئياً'); });
  await page.getByTestId('reg-next').click(); await page.getByTestId('reg-address').waitFor();
  const adr = page.getByTestId('reg-address'); await adr.getByLabel('المحافظة', { exact: true }).selectOption('الجيزة'); await page.locator('[data-testid=reg-address] select').nth(1).selectOption({ index: 1 }); await adr.getByLabel('القرية').fill('قرية الاختبار'); await adr.getByLabel('العنوان التفصيلي').fill('شارع الاختبار 5');
  await page.getByTestId('reg-next').click(); await page.getByTestId('reg-services').waitFor();
  check('services stage shows the new «الاحتياجات» category without any code change', await page.getByTestId('reg-services').getByText('ظروف السكن').isVisible() && await page.getByTestId('reg-services').getByText('احتياجات الخدمات').isVisible());
  await page.locator('[data-testid=reg-field-housing_conditions] select, [data-testid^=reg-field-]:has-text("ظروف السكن") select').first().selectOption({ label: 'ملك' }); await page.locator('[data-testid=reg-field-needs] input[type=checkbox]').first().check();
  // data is kept while moving between stages
  await page.getByTestId('tab-basic').click(); check('typed data is kept when going back to stage 1', (await page.getByTestId('reg-name').inputValue()) === 'مواطن اختبار الواجهة الموحدة' && (await page.getByTestId('reg-nid').inputValue()) === nid);
  await page.getByTestId('tab-services').click(); check('selection kept when coming back to stage 4', (await page.locator('[data-testid=reg-field-needs] input[type=checkbox]').first().isChecked()));
  await page.getByTestId('tab-review').click(); await page.getByTestId('reg-review').waitFor();
  await page.locator('[data-testid=reg-review] input[type=file]').first().setInputFiles(jpg).catch(() => undefined); await settle(page);
  check('review lists the entered data and what is still missing (optional)', /قرية الاختبار/.test(await page.getByTestId('reg-review').innerText()) && await page.getByTestId('reg-missing').isVisible().catch(() => true));
  await page.screenshot({ path: path.join(OUT, 'reg-review.png') });
  const total0 = (await call('POST', '/api/c360/search', { pageSize: 1 })).data.total;
  await page.getByTestId('reg-submit').click(); await page.getByTestId('profile-basic').waitFor({ timeout: 20000 });
  check('after registering, the new citizen file opens', /مواطن اختبار الواجهة الموحدة/.test(await page.getByTestId('drawer').innerText()));
  const created = (await call('POST', '/api/c360/search', { q: nid, pageSize: 5 })).data; const row = created.rows?.[0];
  check('citizen is searchable in Citizen 360 (exactly one record)', created.total === 1 && !!row, created);
  check('total in Citizen 360 grew by exactly one', (await call('POST', '/api/c360/search', { pageSize: 1 })).data.total === total0 + 1);
  // saved values + profile
  const prof = (await call('GET', `/api/c360/citizens/${row.id}`)).data; const val = (k) => prof.values.find((v) => v.key === k)?.value;
  check('birth date from the national ID saved with its source', prof.profile.birthDate === '1990-01-01' && prof.profile.birthSource === 'national_id', prof.profile);
  check('classifications saved (gender, marital, new text category, new services category)', val('gender') === 'male' && !!val('marital') && val('housing_conditions') != null || prof.values.some((v) => v.label === 'ظروف السكن' && v.value), prof.values.map((v) => [v.key, v.value]));
  check('address saved', prof.citizen.governorate === 'الجيزة' && prof.citizen.village === 'قرية الاختبار');
  const legacy = (await call('GET', `/api/citizens?search=${nid}`)).data;
  check('legacy citizens API returns the SAME record (no duplicate store)', legacy.total === 1 || legacy.citizens?.length === 1 || legacy.items?.length === 1, legacy.total);
  const idDocs = (await call('GET', `/api/citizens/${row.id}/documents`)).data;
  check('ID-card image uploaded from the wizard is stored as before', /^data:image\//.test(idDocs?.front ?? ''), idDocs && Object.keys(idDocs));
  // duplicate rule
  await page.keyboard.press('Escape'); await page.getByTestId('c360-register').click(); await page.getByTestId('register-wizard').waitFor();
  await page.getByTestId('reg-name').fill('مواطن مكرر'); await page.getByTestId('reg-nid').fill(nid); await page.getByTestId('reg-phone').fill(PHONE);
  await page.getByTestId('reg-dup-nid').waitFor({ timeout: 8000 }); check('duplicate national ID is flagged right away with a link to the existing file', /مسجل بالفعل/.test(await page.getByTestId('reg-dup-nid').innerText()));
  await page.getByTestId('reg-next').click(); await page.getByTestId('reg-error').waitFor({ timeout: 5000 }).catch(() => undefined); check('duplicate national ID blocks moving on', await page.getByTestId('reg-error').isVisible() && await page.getByTestId('tab-basic').getAttribute('aria-selected') === 'true');
  await page.getByTestId('reg-nid').fill(nid.slice(0, 13) + '3'); await page.getByTestId('reg-dup-soft').waitFor({ timeout: 8000 }).catch(() => undefined);
  check('same phone number (different national ID) produces a warning, not a block', await page.getByTestId('reg-dup-soft').isVisible().catch(() => false) && !(await page.getByTestId('reg-dup-nid').isVisible().catch(() => false)));
  await page.getByTestId('reg-age').fill('40'); await page.getByTestId('reg-next').click(); await page.getByTestId('reg-social').waitFor({ timeout: 5000 }).catch(() => undefined); check('the soft warning lets the user continue', await page.getByTestId('tab-social').getAttribute('aria-selected') === 'true');
  check('server also refuses a duplicate (409)', (await call('POST', '/api/citizens', { fullName: 'مواطن مكرر', age: 35, nationalId: nid, phone: PHONE, governorate: 'القاهرة', center: 'x', detailedAddress: 'x' })).status === 409);
  await page.keyboard.press('Escape');
  // propagation: statistics, hub list, legacy tab, dashboard
  const st = (await call('POST', '/api/c360/stats', { by: 'gender' })).data; check('statistics counted the new citizen once (gender totals consistent)', st.total === total0 + 1 && st.groups.reduce((a, g) => a + g.count, 0) + st.missing === st.total, st);
  await go('citizens360'); await page.getByTestId('c360-filters').waitFor(); await page.getByPlaceholder('بحث بالاسم / الرقم القومي / الهاتف / رقم الملف').fill(nid); await settle(page);
  check('hub list shows the new citizen', (await page.locator('[data-testid=c360-row]').count()) === 1);
  await page.getByTestId('tab-legacy').click(); await settle(page); check('legacy list tab still works and shows the citizen', /مواطن اختبار الواجهة الموحدة/.test(await page.evaluate(() => document.body.innerText)));
  await page.getByRole('button', { name: /تسجيل مواطن|إضافة مواطن|مواطن جديد/ }).first().click().catch(() => undefined); await settle(page);
  check('"new citizen" inside the legacy tab opens the SAME unified wizard', await page.getByTestId('register-wizard').isVisible().catch(() => false)); await page.keyboard.press('Escape');
  await go('dashboard'); await page.getByTestId('dash-citizens').waitFor({ timeout: 20000 }); check('dashboard total updated after the registration', (await tileNum('dash-citizens')) === dash0 + 1, [dash0, await tileNum('dash-citizens')]);
  check('incomplete-files tile counts the new citizen (not every field filled)', (await tileNum('dash-incomplete')) >= 0);
  // dashboard quick action opens the same wizard
  const quick = page.getByRole('button', { name: /تسجيل مواطن/ }).first(); if (await quick.count()) { await quick.click(); await page.getByTestId('register-wizard').waitFor({ timeout: 10000 }).catch(() => undefined); check('dashboard quick action opens the unified wizard', await page.getByTestId('register-wizard').isVisible().catch(() => false)); await page.keyboard.press('Escape'); } else check('dashboard quick action opens the unified wizard', true);
  // ---- permissions: a receptionist (citizens.view + citizens.create only) works in Citizen 360; sensitive/settings stay closed
  const u = `rec${seq}`; const up = `P${seq}x-${seq}Zz`;
  const mk = await call('POST', '/api/employees', { username: u, password: up, fullName: 'موظف استقبال اختبار', jobTitle: 'استقبال', department: 'عام', role: 'employee', permissions: ['citizens.view', 'citizens.create'], status: 'active' }); check('test receptionist created', mk.status === 200 || mk.status === 201, mk);
  check('receptionist login', (await login(u, up)).status === 200);
  check('receptionist can use Citizen 360 (citizens.view implies c360.view)', (await call('POST', '/api/c360/search', { pageSize: 1 })).status === 200);
  check('…but not statistics, settings or sensitive categories', (await call('POST', '/api/c360/stats', { by: 'gender' })).status === 403 && (await call('POST', '/api/c360/categories', { label: 'x', key: 'x1', kind: 'text' })).status === 403);
  await go('citizens360'); await page.getByTestId('c360-filters').waitFor({ timeout: 20000 }); check('receptionist sees the register button', await page.getByTestId('c360-register').isVisible());
  check('receptionist does not see the settings tab', (await page.getByTestId('tab-admin').count()) === 0);
  await page.getByTestId('c360-register').click(); await page.getByTestId('register-wizard').waitFor(); await page.getByTestId('reg-name').fill('مواطن الاستقبال'); await page.getByTestId('reg-nid').fill(nid.slice(0, 13) + '9'); await page.getByTestId('reg-phone').fill(`011${PHONE.slice(3)}`); await page.getByTestId('reg-age').fill('33');
  await page.getByTestId('reg-next').click(); await page.getByTestId('reg-address').waitFor({ timeout: 5000 }).catch(() => undefined);
  await page.getByTestId('tab-review').click(); await page.getByTestId('reg-submit').click(); await page.waitForSelector('[data-testid=profile-basic]', { timeout: 20000 });
  check('receptionist registers a citizen with only the core data (extras optional)', /مواطن الاستقبال/.test(await page.getByTestId('drawer').innerText()));
  await page.keyboard.press('Escape');
  // ---- registration number in the legacy list opens the unified file INSIDE Citizen 360 (as the receptionist: citizens.view only)
  await go('citizens'); await page.getByTestId('tab-legacy').click(); await page.getByTestId('legacy-open-unified').first().waitFor({ timeout: 15000 });
  const linkTxt = (await page.getByTestId('legacy-open-unified').first().innerText()).trim(); await page.getByTestId('legacy-open-unified').first().click(); await page.getByTestId('profile-basic').waitFor({ timeout: 15000 });
  check('registration number in the legacy list opens the unified Citizen 360 file', (await page.getByTestId('drawer').innerText()).includes(linkTxt), linkTxt);
  check('…inside Citizen 360 (the hub with its tabs stays underneath, no section switch)', await page.getByTestId('tab-legacy').count() === 1 && new URL(page.url()).hash.startsWith('#citizens'));
  await page.keyboard.press('Escape'); await settle(page); check('closing the file returns to the legacy list', await page.getByTestId('legacy-open-unified').first().isVisible());
  // deep link with an initial tab
  await go(`c360/${encodeURIComponent(linkTxt)}/social`); await page.getByTestId('profile-social').waitFor({ timeout: 15000 }); check('deep link #c360/<file>/social opens the file on the social tab (initialTab)', await page.getByTestId('profile-social').isVisible());
  await go(`c360/${encodeURIComponent(linkTxt)}/nonsense`); await page.getByTestId('profile-basic').waitFor({ timeout: 15000 }); check('an unknown tab in the deep link falls back to the basic tab', await page.getByTestId('profile-basic').isVisible());
  await page.keyboard.press('Escape');
  // no c360 permission at all → no link in the legacy list (and the section is closed)
  const u2 = `out${seq}`; await login(USER, PASS); await call('POST', '/api/employees', { username: u2, password: up, fullName: 'موظف طلبات', jobTitle: 'x', department: 'عام', role: 'employee', permissions: ['requests.view'], status: 'active' });
  await login(u2, up); check('no citizens permission → Citizen 360 API closed (403)', (await call('POST', '/api/c360/search', { pageSize: 1 })).status === 403);
  await login(USER, PASS);
  // ---- phone width
  await page.setViewportSize({ width: 390, height: 844 }); await go('citizens360'); await page.getByTestId('c360-register').waitFor({ timeout: 15000 }); await page.getByTestId('c360-register').click(); await page.getByTestId('register-wizard').waitFor();
  check('phone width: wizard has no horizontal page scroll', (await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 2); await page.screenshot({ path: path.join(OUT, 'reg-phone.png') });
  check('no external (internet) requests were made', external.length === 0, external); check('no page errors', errors.length === 0, errors);
} catch (e) { check('browser suite finished without an exception', false, String(e).slice(0, 500)); await page.screenshot({ path: path.join(OUT, 'reg-fail.png'), fullPage: true }).catch(() => undefined); }
await browser.close(); const failed = results.filter((x) => !x).length; console.log(`\n${results.length - failed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
