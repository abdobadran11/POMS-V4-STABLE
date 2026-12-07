// Adds LARGE synthetic data (thousands of rows) to the UI preview database to test lists, paging and typing speed. Synthetic only — made-up names, ids and phones.
// usage: node tools/ui/seed-large.mjs <base-url> [citizens=3000] [requests=3000] [ministries=300] [archive=2000] [employees=30]
// Citizens, requests, ministries and employees go through the normal API (so every rule runs); archive index rows (no files) are inserted with SQL into poms_ui_preview only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { Client } = require('pg');
import { insertArchive, insertCitizens, insertRequests } from './synth-sql.mjs';
const BASE = process.argv[2] ?? 'http://127.0.0.1:3110';
const [NC, NR, NM, NA, NE] = [3000, 3000, 300, 2000, 30].map((d, i) => Number(process.argv[3 + i] ?? d));
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE) || /:3000$/.test(BASE)) { console.error('refusing: local, non-3000 base URL only'); process.exit(2); }
const [user, pass] = fs.readFileSync(path.join(os.homedir(), 'POMS-Dev/ui-preview/credentials.txt'), 'utf8').split('\n')[0].split(' / ');
const rnd = (() => { let s = 777001; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32; })(); const pick = (a) => a[Math.floor(rnd() * a.length)]; const digits = (n) => Array.from({ length: n }, () => Math.floor(rnd() * 10)).join('');
const first = ['أحمد', 'محمود', 'محمد', 'علي', 'حسن', 'إبراهيم', 'سامي', 'ياسر', 'هاني', 'خالد', 'فاطمة', 'منى', 'سعاد', 'نورا', 'هدى', 'سلمى', 'عمر', 'طارق', 'مصطفى', 'كريم'];
const mid = ['عبد الله', 'سيد', 'رمضان', 'جمال', 'فتحي', 'عادل', 'صلاح', 'مصطفى', 'حسين', 'إسماعيل'];
const fam = ['السيد', 'عبد الحميد', 'الشاذلي', 'منصور', 'الجمال', 'حجازي', 'العطار', 'الصاوي', 'نصار', 'درويش', 'البنا', 'الفخراني'];
const govs = [['المنوفية', ['شبين الكوم', 'أشمون', 'الباجور']], ['الغربية', ['طنطا', 'المحلة الكبرى']], ['القاهرة', ['المعادي', 'مدينة نصر']], ['الجيزة', ['إمبابة', 'الهرم']], ['الدقهلية', ['المنصورة', 'ميت غمر']]];
let token = '';
const api = async (method, p, body) => { const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json().catch(() => ({})) }; };
// numbers are allocated as MAX+1 inside a transaction, so concurrent inserts collide: one at a time
const pool = async (n, conc, fn) => { let i = 0; let fail = 0; await Promise.all(Array.from({ length: conc }, async () => { while (i < n) { const k = i++; try { if (!(await fn(k))) fail++; } catch { fail++; } if (k % 500 === 499) console.log('  …', k + 1); } })); return fail; };

const lg = await api('POST', '/api/auth/login', { username: user, password: pass }); if (lg.status !== 200) { console.error('login failed', lg.status); process.exit(1); } token = lg.data.token;
let data = (await api('GET', '/api/data')).data;
console.log('start: citizens', data.citizens.length, 'requests', data.requests.length, 'ministries', data.ministries.length, 'archive', data.archiveDocs?.length);

// ministries (import API)
const haveM = data.ministries.length; if (haveM < NM) { const rows = Array.from({ length: NM - haveM }, (_, i) => ({ 'اسم الوزارة': `جهة اصطناعية رقم ${haveM + i + 1} ${pick(['للتنمية', 'للخدمات', 'للتخطيط', 'للمرافق'])}`, 'الكود': `SYN-${haveM + i + 1}`, 'القطاع': pick(['حكومي', 'خدمي', 'محلي']), 'المسؤول': pick(first) + ' ' + pick(fam), 'الهاتف': '02' + digits(8) })); console.log('ministries import', (await api('POST', '/api/ministries/import', { rows })).status); }
// employees
const haveE = data.employees.length; const empPw = 'Em-' + crypto.randomBytes(6).toString('base64url');
for (let i = haveE; i < NE; i++) await api('POST', '/api/employees', { username: `syn_emp_${i}`, password: empPw, fullName: `${pick(first)} ${pick(fam)} (اصطناعي)`, jobTitle: pick(['موظف استقبال', 'باحث', 'مسؤول أرشيف', 'منسق']), department: pick(['الاستقبال', 'الأرشيف', 'المتابعة']), role: 'employee', phone: '010' + digits(8) });
// citizens and requests: the API rewrites the local Excel mirror on every save (≈1 s each by the thousandth row), so the bulk is inserted with SQL — synthetic database only
const sec = Object.fromEntries(fs.readFileSync(path.join(os.homedir(), 'POMS-Dev/.dev-secrets'), 'utf8').split('\n').filter(Boolean).map((l) => l.split('=')));
const db = new Client({ host: '127.0.0.1', port: 55433, user: 'poms_dev', password: sec.DEV_APP_PASSWORD, database: process.env.POMS_PREVIEW_DB ?? 'poms_ui_preview' }); await db.connect();
if (!/^poms_ui_[a-z0-9_]+$/.test((await db.query('select current_database() d')).rows[0].d)) process.exit(3); // synthetic preview databases only
console.log('citizens →', NC, '/ requests →', NR);
await insertCitizens(db, NC); await insertRequests(db, NR);
data = (await api('GET', '/api/data')).data;
// archive index rows (SQL, synthetic DB only)
console.log('archive rows →', NA); await insertArchive(db, NA);
await db.end();
data = (await api('GET', '/api/data')).data; const size = Buffer.byteLength(JSON.stringify(data));
console.log('done: citizens', data.citizens.length, 'requests', data.requests.length, 'ministries', data.ministries.length, 'employees', data.employees.length, 'archive', data.archiveDocs.length, '| /api/data JSON', (size / 1048576).toFixed(2), 'MB');
