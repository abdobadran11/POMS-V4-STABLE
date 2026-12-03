// Fills the UI preview database with SYNTHETIC data only (made-up names, ids, phones, documents). Never run it against a real database.
// usage: node tools/ui/seed-synthetic.mjs <base-url> [citizens=60] [requests=45]
// Test credentials are generated at run time and written (mode 600) to ~/POMS-Dev/ui-preview/credentials.txt, outside Git.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { PDFDocument } = require('pdf-lib');

const BASE = process.argv[2] ?? 'http://127.0.0.1:3110';
const N_CIT = Number(process.argv[3] ?? 60); const N_REQ = Number(process.argv[4] ?? 45);
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) { console.error('refusing: base URL must be local'); process.exit(2); }
if (/:(3000)$/.test(BASE)) { console.error('refusing: port 3000 is the live system'); process.exit(2); }
const credFile = path.join(os.homedir(), 'POMS-Dev', 'ui-preview', 'credentials.txt');
fs.mkdirSync(path.dirname(credFile), { recursive: true });

const rnd = (() => { let s = 20261203; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32; })();
const pick = (a) => a[Math.floor(rnd() * a.length)];
const digits = (n) => Array.from({ length: n }, () => Math.floor(rnd() * 10)).join('');
const first = ['أحمد', 'محمود', 'محمد', 'علي', 'حسن', 'إبراهيم', 'سامي', 'ياسر', 'هاني', 'خالد', 'فاطمة', 'منى', 'سعاد', 'نورا', 'هدى', 'سلمى'];
const mid = ['عبد الله', 'سيد', 'رمضان', 'جمال', 'فتحي', 'عادل', 'صلاح', 'مصطفى'];
const fam = ['السيد', 'عبد الحميد', 'الشاذلي', 'منصور', 'الجمال', 'حجازي', 'العطار', 'الصاوي', 'نصار', 'درويش'];
const govs = [['المنوفية', ['شبين الكوم', 'أشمون', 'الباجور']], ['الغربية', ['طنطا', 'المحلة الكبرى']], ['القاهرة', ['المعادي', 'مدينة نصر']], ['الجيزة', ['إمبابة', 'الهرم']], ['الدقهلية', ['المنصورة', 'ميت غمر']]];

let token = ''; let user = ''; let pass = '';
async function api(method, p, body, raw = false) {
  const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body && !raw ? { 'Content-Type': 'application/json' } : {}) }, body: body ? (raw ? body : JSON.stringify(body)) : undefined });
  const j = await r.json().catch(() => ({})); return { status: r.status, data: j };
}

const boot = await api('GET', '/api/auth/bootstrap-status');
if (fs.existsSync(credFile)) { [user, pass] = fs.readFileSync(credFile, 'utf8').split('\n')[0].split(' / '); }
else { user = 'ui_admin'; pass = 'Ui-' + crypto.randomBytes(9).toString('base64url'); }
if (boot.data.needsSetup ?? boot.data.setupRequired ?? !fs.existsSync(credFile)) {
  const s = await api('POST', '/api/auth/setup-admin', { username: user, password: pass, fullName: 'مدير المعاينة (اصطناعي)', jobTitle: 'مدير النظام' });
  if (s.status >= 400 && s.status !== 409) { console.error('setup-admin failed', s.status, s.data); process.exit(1); }
}
const lg = await api('POST', '/api/auth/login', { username: user, password: pass });
if (lg.status !== 200) { console.error('login failed', lg.status, lg.data); process.exit(1); }
token = lg.data.token;
if (!fs.existsSync(credFile)) fs.writeFileSync(credFile, `${user} / ${pass}\n`, { mode: 0o600 });

// limited employee (second account for permission screenshots); its password is kept on line 2 of the credentials file
const credLines = fs.readFileSync(credFile, 'utf8').trim().split('\n');
if (!credLines[1]) {
  const empPass = 'Em-' + crypto.randomBytes(9).toString('base64url');
  let e = await api('POST', '/api/employees', { username: 'ui_employee', password: empPass, fullName: 'موظف المعاينة (اصطناعي)', jobTitle: 'موظف استقبال', department: 'الاستقبال', role: 'employee', phone: '01000000001' });
  if (e.status === 409 || e.status === 400) {
    const id = ((await api('GET', '/api/data')).data.employees ?? []).find((x) => x.username === 'ui_employee')?.id;
    if (id) e = await api('POST', `/api/employees/${id}/reset-password`, { newPassword: empPass });
  }
  if (e.status < 300) fs.appendFileSync(credFile, `ui_employee / ${empPass}\n`); else console.log('employee account:', e.status, e.data);
}

console.log('ministries:', (await api('POST', '/api/ministries/seed-official')).status);
const mins = (await api('GET', '/api/data')).data;
const ministryIds = (mins.ministries ?? []).filter((m) => m.isActive !== false).map((m) => m.id);

const have = new Set((mins.citizens ?? []).map((c) => c.nationalId)); const cit = [...(mins.citizens ?? [])].filter((c) => /بيانات اصطناعية/.test(c.reviewNotes ?? '') || true);
for (let i = cit.length; i < N_CIT; i++) {
  const [gov, centers] = pick(govs); const y = 60 + Math.floor(rnd() * 40); let nid;
  do { nid = `2${String(y).padStart(2, '0')}${String(1 + Math.floor(rnd() * 12)).padStart(2, '0')}${String(1 + Math.floor(rnd() * 28)).padStart(2, '0')}${digits(2)}${digits(5)}`; } while (have.has(nid)); have.add(nid);
  const r = await api('POST', '/api/citizens', { fullName: `${pick(first)} ${pick(mid)} ${pick(fam)}`, age: 2026 - 1900 - y, nationalId: nid, phone: '01000' + digits(6), governorate: gov, center: pick(centers), village: 'قرية تجريبية ' + (1 + (i % 6)), detailedAddress: `شارع تجريبي ${1 + (i % 40)}`, registrationSource: pick(['استقبال المكتب', 'استيراد']), reviewNotes: 'بيانات اصطناعية للمعاينة فقط' });
  if (r.status >= 300) { console.log('citizen fail', r.status, r.data); break; }
}
const citizens = ((await api('GET', '/api/data')).data.citizens ?? []);
console.log('citizens:', citizens.length);

const types = ['شكوى', 'طلب', 'تزكية', 'علاج', 'وظيفة', 'خدمة عامة']; const prios = ['عادي', 'عاجل', 'عادي', 'عادي'];
const existing = ((await api('GET', '/api/data')).data.requests ?? []).length;
for (let i = existing; i < N_REQ && citizens.length && ministryIds.length; i++) {
  const t = pick(types);
  const r = await api('POST', '/api/requests', { citizenId: pick(citizens).id, ministryIds: [pick(ministryIds)], requestType: t, direction: i % 4 === 0 ? 'صادر' : 'وارد', title: `${t} تجريبي رقم ${i + 1}`, description: 'طلب اصطناعي لأغراض معاينة الواجهة فقط.', priority: pick(prios) });
  if (r.status >= 300) { console.log('request fail', r.status, r.data); break; }
}
console.log('requests:', ((await api('GET', '/api/data')).data.requests ?? []).length);

// archive: folders + small synthetic PDFs (layout only); runs once, skipped when folders already exist
const tree = (await api('GET', '/api/dms/tree')).data.folders ?? [];
if (!tree.length) {
  const made = [];
  for (const name of ['الوارد 2026', 'الصادر 2026', 'خطابات رسمية']) made.push((await api('POST', '/api/dms/folders', { name })).data.folder);
  const pdfBuf = async (t) => { const pdf = await PDFDocument.create(); pdf.addPage([595, 842]).drawText(t, { x: 60, y: 760, size: 20 }); return Buffer.from(await pdf.save()); };
  for (let i = 1; i <= 8; i++) await api('POST', `/api/dms/upload?folder=${made[i % 3]?.id ?? 'root'}&name=${encodeURIComponent(`مستند اصطناعي ${i}.pdf`)}`, await pdfBuf('Synthetic preview document ' + i), true);
}
console.log('seed done; credentials in', credFile);
