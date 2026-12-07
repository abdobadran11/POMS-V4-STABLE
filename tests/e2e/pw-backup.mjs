// Settings → backups in REAL Google Chrome: the restore dialog asks the server what the restore would do BEFORE the administrator confirms,
// shows data that would be lost (tables the backup does not contain) and blocks the confirm button until it is accepted explicitly. Synthetic data only.
// node pw-backup.mjs <base-url> <screenshots-dir> <pg-url>      (fresh database; creates its own administrator)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core'); const { Client } = require('pg');
const [BASE, OUT, PGURL, OFFICE] = process.argv.slice(2); fs.mkdirSync(OUT, { recursive: true });
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 400)}` : ''}`); };
const api = async (method, p, body, token) => { const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined }); const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { status: r.status, data: d }; };
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const q = async (t, p) => (await pg.query(t, p)).rows;
const pass = crypto.randomBytes(8).toString('hex'); await api('POST', '/api/auth/setup-admin', { username: 'boss', password: pass, fullName: 'المدير' }); const T = (await api('POST', '/api/auth/login', { username: 'boss', password: pass })).data.token;
const cit = await api('POST', '/api/citizens', { fullName: 'مواطن اصطناعي للنسخ', nationalId: '29001010000044', phone: '01000000044', governorate: 'القاهرة', detailedAddress: 'اصطناعي', age: 40 }, T); const cid = cit.data.citizen?.id ?? cit.data.id;
const bk = await api('POST', '/api/backups', { notes: 'نسخة واجهة' }, T); check('setup: a backup exists', bk.status === 200);
// a file over the configured limit (the server runs with POMS_BACKUP_MAX_FILE_MB=2): its backup must be shown as INCOMPLETE
fs.mkdirSync(path.join(OFFICE, 'مرفقات'), { recursive: true }); fs.writeFileSync(path.join(OFFICE, 'مرفقات', 'ملف-كبير.bin'), crypto.randomBytes(10 * 1024 * 1024));
const partial = await api('POST', '/api/backups', { notes: 'نسخة بملف كبير' }, T); check('setup: a backup that cannot cover a file is created and marked partial', partial.status === 200 && partial.data.backup.status === 'partial', partial.data.backup?.status);
fs.rmSync(path.join(OFFICE, 'مرفقات', 'ملف-كبير.bin'));
// data newer than the backup, in a table the backup does not contain
await pg.query("CREATE TABLE hr_synth_late (id text PRIMARY KEY, citizen_id text NOT NULL REFERENCES citizens(id) ON DELETE RESTRICT)"); await pg.query("INSERT INTO hr_synth_late VALUES ('a', $1), ('b', $1)", [cid]);

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] }); const errors = []; const external = [];
try {
  for (const [label, vp, extra] of [['phone', { width: 390, height: 844 }, { isMobile: true, hasTouch: true }], ['desktop', { width: 1366, height: 900 }, {}]]) {   // phone first: the desktop pass really restores
    const ctx = await browser.newContext({ locale: 'ar-EG', reducedMotion: 'reduce', viewport: vp, ...extra });
    await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(u) || /^(data|blob):/.test(u)) return r.continue(); external.push(u); return r.abort(); });
    const page = await ctx.newPage(); page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
    await page.goto(BASE + '/'); await page.evaluate(async ([u, p]) => { await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: u, password: p }) }); }, ['boss', pass]);
    await page.goto('about:blank'); await page.goto(`${BASE}/#settings`); await page.locator('main').first().waitFor({ timeout: 30000 }); await page.waitForTimeout(1500);
    await page.locator('tr', { hasText: 'نسخة واجهة' }).first().waitFor({ timeout: 90000 });   // the list arrives with the settings data; wait for it instead of a fixed pause
    check(`${label}: the incomplete backup is flagged in the list so nobody relies on it alone`, (await page.locator('[data-testid=backup-partial]').count()) >= 1 && /غير كاملة/.test(await page.locator('[data-testid=backup-partial]').first().innerText()));
    await page.locator('tr', { hasText: 'نسخة واجهة' }).getByRole('button', { name: 'استعادة' }).first().click();
    const restoreBtn = page.getByRole('button', { name: 'استعادة' }).first(); await restoreBtn.waitFor({ timeout: 20000 });
    await page.locator('[data-testid=restore-plan]').waitFor({ timeout: 30000 });
    const txt = await page.locator('[data-testid=restore-plan]').innerText();
    check(`${label}: the dialog shows how many tables will be restored and that it is all-or-nothing with an automatic safety backup`, /جدولًا/.test(txt) && /معاملة واحدة/.test(txt) && /نسخة أمان/.test(txt), txt.slice(0, 200));
    check(`${label}: data that would be lost (a table the backup does not contain) is listed with its row count`, /hr_synth_late/.test(txt) && /2 سجلًا/.test(txt), txt);
    const confirm = page.getByRole('button', { name: 'تأكيد الاستعادة' });
    check(`${label}: the confirm button is DISABLED until the loss is accepted`, await confirm.isDisabled());
    await page.screenshot({ path: path.join(OUT, `backup-restore-dialog-${label}.png`) });
    await page.locator('[data-testid=restore-accept-loss]').check(); check(`${label}: ticking the acceptance enables the button`, await confirm.isEnabled());
    await page.locator('[data-testid=restore-accept-loss]').uncheck(); check(`${label}: unticking disables it again`, await confirm.isDisabled());
    if (label === 'desktop') {
      await page.locator('[data-testid=restore-accept-loss]').check(); await confirm.click();
      await page.locator('text=تمت استعادة البيانات').first().waitFor({ timeout: 60000 });
      check('desktop: after acceptance the restore runs and the success message appears', true);
      check('desktop: the table that was announced as lost is now empty, the citizen is intact', Number((await q('SELECT count(*)::int n FROM hr_synth_late'))[0].n) === 0 && Number((await q('SELECT count(*)::int n FROM citizens WHERE id = $1', [cid]))[0].n) === 1);

      // a restore whose large attachment is missing from the mirror must NEVER look like a success
      const big = path.join(OFFICE, 'مرفقات', 'ملف-متوسط.bin'); fs.writeFileSync(big, crypto.randomBytes(3 * 1024 * 1024));
      check('setup: a 3 MB attachment is covered through the (encrypted) mirror, so its backup is complete', (await api('POST', '/api/backups', { notes: 'نسخة بمرفق في المرآة' }, T)).data.backup.status === 'verified');
      const walkEnc = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walkEnc(path.join(d, e.name)) : e.name.endsWith('.enc') ? [path.join(d, e.name)] : []));
      for (const f of walkEnc(path.join(OFFICE, '.system_db', 'office_file_backup'))) fs.rmSync(f); fs.rmSync(big);
      await page.goto('about:blank'); await page.goto(`${BASE}/#settings`); await page.locator('main').first().waitFor({ timeout: 30000 });
      await page.locator('tr', { hasText: 'نسخة بمرفق في المرآة' }).first().waitFor({ timeout: 90000 }); await page.locator('tr', { hasText: 'نسخة بمرفق في المرآة' }).first().getByRole('button', { name: 'استعادة' }).click();
      await page.locator('[data-testid=restore-files]').waitFor({ timeout: 30000 });
      check('desktop: the dialog warns that a large file is missing from the mirror and requires acceptance', /مفقود من مرآة/.test(await page.locator('[data-testid=restore-files]').innerText()) && await page.getByRole('button', { name: 'تأكيد الاستعادة' }).isDisabled());
      await page.locator('[data-testid=restore-accept-loss]').check(); await page.getByRole('button', { name: 'تأكيد الاستعادة' }).click();
      await page.locator('text=الاستعادة غير مكتملة').first().waitFor({ timeout: 60000 });
      check('desktop: the result is shown as an INCOMPLETE restore (warning naming the missing file), never as a success message', (await page.locator('text=تمت استعادة البيانات والملفات من النسخة الاحتياطية المشفرة بنجاح').count()) === 0 && /1 ملف مفقود/.test(await page.locator('text=الاستعادة غير مكتملة').first().innerText()));    } else {
      await page.getByRole('button', { name: 'إلغاء' }).first().click(); check('phone: cancelling closes the dialog and changes nothing', (await page.locator('[data-testid=restore-plan]').count()) === 0);
    }
    check(`${label}: no horizontal page scroll`, await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth <= 2));
    await ctx.close();
  }
  check('no external request and no uncaught error in Chrome', external.length === 0 && errors.length === 0, [external.slice(0, 3), errors.slice(0, 3)]);
} catch (e) { check(`unexpected failure: ${e.message}`, false, e.stack?.split('\n').slice(0, 3)); }
await browser.close(); await pg.end(); const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
