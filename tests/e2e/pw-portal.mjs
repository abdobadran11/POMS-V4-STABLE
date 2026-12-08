// Citizen portal in REAL Google Chrome (phase 9): the public registration still works for a new citizen, and a person typing a REGISTERED national id sees exactly what a person typing a new one sees
// (no «already registered» warning while typing, no check-nid request, the same confirmation screen apart from the random reference). Desktop and phone, light and dark. Synthetic data only.
// node pw-portal.mjs <base-url> <screenshots-dir> <state.json written here for test-portal-security.mjs> <pg-url>   (fresh database; creates its administrator)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { settle } from './lib/settle.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core'); const { Client } = require('pg');
const [BASE, OUT, STATE, PGURL] = process.argv.slice(2); fs.mkdirSync(OUT, { recursive: true });
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 400)}` : ''}`); };
const api = async (method, p, body, token) => { const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined }); const t = await r.text(); try { return { status: r.status, data: JSON.parse(t) }; } catch { return { status: r.status, data: t }; } };
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
const rnd = () => String(crypto.randomInt(0, 1e8)).padStart(8, '0'); const mkNid = () => `29001011${rnd().slice(0, 6)}`; const mkPhone = () => `0100${rnd().slice(0, 7)}`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const adminPw = crypto.randomBytes(8).toString('hex'); await api('POST', '/api/auth/setup-admin', { username: 'boss', password: adminPw, fullName: 'المدير العام' }); fs.writeFileSync(STATE, JSON.stringify({ user: 'boss', pass: adminPw }), { mode: 0o600 });
const A = (await api('POST', '/api/auth/login', { username: 'boss', password: adminPw })).data?.token;
const EXISTING = mkNid(); const EX_NAME = 'مواطن موجود اصطناعي سابق'; const EX_PHONE = '01011112222';
check('setup: an existing citizen (synthetic id) was created by staff', [200, 201].includes((await api('POST', '/api/citizens', { fullName: EX_NAME, nationalId: EXISTING, phone: EX_PHONE, governorate: 'الجيزة', center: 'الحوامدية', detailedAddress: 'عنوان المكتب الأصلي', age: 52 }, A)).status));
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] }); const errors = []; const external = []; const nidCalls = [];
let lastPage = null; const mk = async (extra) => { const ctx = await browser.newContext({ locale: 'ar-EG', reducedMotion: 'reduce', ...extra }); await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(u) || /^(data|blob|about):/.test(u)) return r.continue(); external.push(u); return r.abort(); }); const page = await ctx.newPage(); lastPage = page; page.on('pageerror', (e) => errors.push(String(e).slice(0, 200))); page.on('request', (r) => { if (/check-nid/.test(r.url())) nidCalls.push(r.url()); }); return { ctx, page }; };
const fill = async (page, { nid, name, phone }) => {
  await page.getByPlaceholder('مثال: محمد أحمد محمود عبد الله').fill(name); await page.getByPlaceholder('29001010101234').pressSequentially(nid, { delay: 15 }); await page.getByPlaceholder('35').fill('41'); await page.getByPlaceholder('01012345678').fill(phone);
  const dist = page.locator("xpath=//label[contains(.,'المركز / القسم')]/following::select[1]"); await dist.selectOption({ index: 1 });
  await page.getByPlaceholder('الشارع، رقم المنزل، معلم مميز').fill('عنوان اصطناعي للاختبار'); await page.getByPlaceholder(/اكتب تفاصيل الشكوى/).fill('وصف طلب اصطناعي للاختبار الأمني للبوابة العامة');
  const files = page.locator('input[type=file][accept="image/jpeg,image/png,image/webp"]'); for (let i = 0; i < 2; i++) { await files.first().setInputFiles({ name: `id${i}.png`, mimeType: 'image/png', buffer: PNG }); await page.locator('img[alt^="صورة البطاقة"]').nth(i).waitFor({ timeout: 10000 }); }   // each card's input disappears once its picture is chosen
};
const submit = async (page) => { await page.getByRole('button', { name: 'إرسال طلب التسجيل' }).click(); await page.locator('[data-testid=portal-reference]').waitFor({ timeout: 20000 }); return (await page.locator('main').innerText()).replace(/\s+/g, ' '); };
const norm = (t, name, ref) => t.replace(ref, '<REF>').replace(name, '<NAME>').replace(/\d{2}\/\d{2}\/\d{4}/, '<DATE>');
try {
  for (const [label, vp, extra] of [['desktop', { width: 1366, height: 900 }, {}], ['phone', { width: 390, height: 844 }, { isMobile: true, hasTouch: true }]]) {
    const { ctx, page } = await mk({ viewport: vp, ...extra, colorScheme: label === 'phone' ? 'dark' : 'light' });
    await page.goto(`${BASE}/register`); await page.getByRole('heading', { name: /تسجيل/ }).first().waitFor({ timeout: 20000 }); await settle(page);
    check(`${label}: the public portal opens without signing in`, (await page.getByPlaceholder('29001010101234').count()) === 1);
    // typing a REGISTERED id: nothing reveals it
    const nidField = page.getByPlaceholder('29001010101234'); await nidField.pressSequentially(EXISTING, { delay: 15 }); await page.waitForTimeout(700);
    check(`${label}: typing a registered national id shows no «already registered» warning and calls no check-nid route`, !/(مسجل مسبقاً|مسجل بالفعل|مسجّل)/.test(await page.locator('main').innerText()) && nidCalls.length === 0, nidCalls);
    await nidField.fill('');
    // client-side validation still works
    await page.getByPlaceholder('29001010101234').fill('123'); await page.getByRole('button', { name: 'إرسال طلب التسجيل' }).click(); await page.waitForTimeout(500);
    check(`${label}: an invalid form is still refused in the page with the field errors (no confirmation)`, (await page.locator('[data-testid=portal-reference]').count()) === 0 && /(14 رقم|الرقم القومي)/.test(await page.locator('main').innerText()));
    await page.reload(); await settle(page);
    // 1) a new citizen
    const NEW = { nid: mkNid(), name: 'مواطن جديد اصطناعي بالكامل', phone: mkPhone() }; await fill(page, NEW); const tNew = await submit(page); const refNew = (await page.locator('[data-testid=portal-reference]').innerText()).match(/PRT-[A-Z2-9]{8}/)?.[0];
    check(`${label}: a NEW citizen registers and sees the confirmation with a random reference`, !!refNew && /تم استلام تسجيلك/.test(tNew), tNew.slice(0, 160));
    await page.screenshot({ path: path.join(OUT, `portal-confirmation-new-${label}.png`) });
    // 2) a registered id, different typed identity
    await page.getByRole('button', { name: 'تسجيل مواطن آخر' }).click(); await page.getByPlaceholder('29001010101234').waitFor();
    const SPOOF = { nid: EXISTING, name: 'منتحل اصطناعي بالكامل تماما', phone: mkPhone() }; await fill(page, SPOOF); const tEx = await submit(page); const refEx = (await page.locator('[data-testid=portal-reference]').innerText()).match(/PRT-[A-Z2-9]{8}/)?.[0];
    check(`${label}: a REGISTERED id sees a confirmation with a reference too`, !!refEx && refEx !== refNew);
    check(`${label}: …and the two confirmation screens are identical apart from the reference and the typed name (nothing tells the visitor the id existed)`, norm(tNew, NEW.name, refNew) === norm(tEx, SPOOF.name, refEx), { a: norm(tNew, NEW.name, refNew).slice(0, 200), b: norm(tEx, SPOOF.name, refEx).slice(0, 200) });
    check(`${label}: the confirmation does not show the existing citizen's name, phone or file numbers`, !tEx.includes(EX_NAME) && !tEx.includes(EX_PHONE) && !/(REG-|REQ-)/.test(tEx));
    await page.screenshot({ path: path.join(OUT, `portal-confirmation-existing-${label}.png`) });
    check(`${label}: no horizontal page scroll on the portal`, (await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 2);
    // what the office got
    // the portal answers at once and processes AFTER answering, one submission after the other: wait for each of the two results (a slow runner showed the citizen before the request on the registered id)
    const waitFor = async (query, args) => { for (let i = 0; i < 80; i++) { if ((await sql(query, args)).length === 1) return true; await new Promise((r) => setTimeout(r, 250)); } return false; };
    const gotNew = await waitFor('SELECT 1 FROM citizens WHERE national_id = $1', [NEW.nid]); const gotReq = await waitFor('SELECT 1 FROM requests WHERE title LIKE $1', [`%${refEx}%`]);
    check(`${label}: the office received the new citizen «بانتظار المراجعة» and the request on the registered id (unverified)`, gotNew && gotReq, { gotNew, gotReq, failedProcessing: (await sql("SELECT details FROM audit_logs WHERE action LIKE 'فشل معالجة%' ORDER BY created_at DESC LIMIT 3")).map((r) => String(r.details).slice(0, 120)) });
    await ctx.close();
  }
  check('the portal never called the removed check-nid route during the whole session', nidCalls.length === 0, nidCalls);
  check('no external requests and no uncaught page errors', external.length === 0 && errors.length === 0, { external: external.slice(0, 3), errors: errors.slice(0, 3) });
} catch (e) { check(`suite crashed: ${String(e).slice(0, 300)}`, false); if (lastPage) { await lastPage.screenshot({ path: path.join(OUT, 'portal-failure.png'), fullPage: true }).catch(() => undefined); console.log('page text at failure:', (await lastPage.locator('main').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 500)); } }
await browser.close(); await pg.end(); const pass = results.filter(Boolean).length; console.log(`\n${pass}/${results.length} passed`); process.exit(pass === results.length ? 0 : 1);
