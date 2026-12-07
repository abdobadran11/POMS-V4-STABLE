// One command to prepare a development machine (Kali/Debian, Windows, macOS — Node only, no bash needed).
//   npm run setup                       creates .env from .env.example with fresh random secrets, creates .dev-storage/, enables the git hooks
//   npm run setup -- --create-db        also creates the development role + database in YOUR local PostgreSQL (needs its administrator password)
//   npm run setup -- --force            replaces an existing .env (the old one is kept as .env.old-<time>)
// The administrator password is read from the environment (PGADMIN_PASSWORD) or asked once; it is never written anywhere.
// Refuses: port 3000 (the live system), a database name that does not end in _dev/_test, dropping anything. Prints what it did.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = new Set(process.argv.slice(2)); const val = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1];
const hex = (n) => crypto.randomBytes(n).toString('hex'); const say = (m) => console.log(m); const fail = (m) => { console.error(`خطأ: ${m}`); process.exit(1); };

const major = Number(process.versions.node.split('.')[0]); const minor = Number(process.versions.node.split('.')[1]);
if (major < 22 || (major === 22 && minor < 12)) fail(`Node.js ${process.versions.node} قديم. المطلوب 22.12 أو أحدث (LTS). حمّله من https://nodejs.org`);
const examplePath = path.join(ROOT, '.env.example'); const envPath = path.join(ROOT, '.env');
if (!fs.existsSync(examplePath)) fail('.env.example غير موجود: شغّل الأمر من داخل مجلد المشروع بعد git clone');

// 1) .env with fresh secrets
const port = val('port') ?? '3100'; const dbName = val('db') ?? 'poms_dev'; const dbUser = val('user') ?? 'poms_dev'; const pgPort = val('pg-port') ?? '5432'; const pgHost = val('pg-host') ?? '127.0.0.1';
if (port === '3000') fail('المنفذ 3000 للنظام الحي. استعمل 3100 أو أي منفذ آخر.');
if (!/(_dev|_test)$/.test(dbName)) fail(`اسم القاعدة "${dbName}" يجب أن ينتهي بـ_dev أو _test حتى لا تُستعمل قاعدة المكتب الحقيقية بالخطأ.`);
let password = hex(16);
if (fs.existsSync(envPath) && !args.has('--force')) {
  say('.env موجود — لن أستبدله (استعمل --force لإنشاء جديد). أستعمل قيمه الحالية لإنشاء القاعدة إن طلبتَ --create-db.');
  const cur = Object.fromEntries(fs.readFileSync(envPath, 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  if (cur.SQL_PASSWORD && !cur.SQL_PASSWORD.startsWith('__')) password = cur.SQL_PASSWORD;
} else {
  if (fs.existsSync(envPath)) { const old = `${envPath}.old-${Date.now()}`; fs.renameSync(envPath, old); say(`حُفظ .env القديم باسم ${path.basename(old)}`); }
  const set = { PORT: port, APP_URL: `http://localhost:${port}`, SESSION_SECRET: hex(32), BACKUP_ENCRYPTION_KEY: hex(32), SQL_HOST: pgHost, SQL_PORT: pgPort, SQL_USER: dbUser, SQL_PASSWORD: password, SQL_DB_NAME: dbName, OFFICE_STORAGE_DIR: path.join(ROOT, '.dev-storage') };
  const out = fs.readFileSync(examplePath, 'utf8').split(/\r?\n/).map((l) => { const m = /^([A-Z_]+)=/.exec(l); return m && m[1] in set ? `${m[1]}=${set[m[1]]}` : l; }).join('\n');
  fs.writeFileSync(envPath, out, { mode: 0o600 }); say('تم إنشاء .env بأسرار عشوائية جديدة (ملف محلي لا يُرفع إلى Git).');
}
fs.mkdirSync(path.join(ROOT, '.dev-storage'), { recursive: true });

// 2) git hooks (blocks pushing secrets/data)
try { execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: ROOT, stdio: 'ignore' }); say('فُعّل حارس الرفع (.githooks): يمنع رفع الأسرار وملفات البيانات.'); } catch { say('تنبيه: لم أستطع تفعيل .githooks (هل المجلد نسخة git؟). نفّذ: git config core.hooksPath .githooks'); }

// 3) optional: create the development role + database
if (args.has('--create-db')) {
  const admin = process.env.PGADMIN_USER ?? 'postgres'; let adminPw = process.env.PGADMIN_PASSWORD;
  if (adminPw === undefined) { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); adminPw = await new Promise((res) => rl.question(`كلمة مرور مدير PostgreSQL المحلي (${admin}) — لا تُحفظ: `, (a) => { rl.close(); res(a); })); }
  const { Client } = createRequire(path.join(ROOT, 'package.json'))('pg');
  const c = new Client({ host: pgHost, port: Number(pgPort), user: admin, password: adminPw, database: 'postgres' });
  try { await c.connect(); } catch (e) { fail(`تعذّر الاتصال بـPostgreSQL على ${pgHost}:${pgPort} (${String(e.message).slice(0, 90)}). تأكد أنه يعمل وأن كلمة المرور صحيحة.`); }
  const q = (s, p) => c.query(s, p); const ident = (s) => `"${s.replace(/"/g, '""')}"`; const lit = (s) => `'${s.replace(/'/g, "''")}'`;
  if (!(await q('select 1 from pg_roles where rolname=$1', [dbUser])).rowCount) { await q(`create role ${ident(dbUser)} login password ${lit(password)}`); say(`أُنشئ الدور ${dbUser}.`); } else { await q(`alter role ${ident(dbUser)} password ${lit(password)}`); say(`الدور ${dbUser} موجود: ضُبطت كلمة مروره لتطابق .env.`); }
  if (!(await q('select 1 from pg_database where datname=$1', [dbName])).rowCount) { await q(`create database ${ident(dbName)} owner ${ident(dbUser)}`); say(`أُنشئت القاعدة ${dbName}.`); } else say(`القاعدة ${dbName} موجودة (لم أمسّها).`);
  await c.end();
  say('تطبيق الترحيلات (إنشاء الجداول)…');
  execFileSync(process.execPath, [path.join(ROOT, 'node_modules/tsx/dist/cli.mjs'), 'scripts/migrate.ts'], { cwd: ROOT, stdio: 'inherit' });
} else {
  say(`\nلإنشاء قاعدة التطوير تلقائيًا:  npm run setup -- --create-db   (أو نفّذ يدويًا في psql كمدير:\n  CREATE ROLE ${dbUser} LOGIN PASSWORD '<كلمة المرور في .env>';\n  CREATE DATABASE ${dbName} OWNER ${dbUser};\n  ثم: npx tsx scripts/migrate.ts )`);
}
say(`\nجاهز. التشغيل:  npm run dev   ثم افتح http://localhost:${port}  (المدير الأول يُنشأ من شاشة الدخول).`);
