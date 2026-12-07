// Checks this machine for everything POMS development needs and says exactly what is missing (Kali/Debian, Windows, macOS).
//   npm run doctor            exit code 1 only if something REQUIRED for running the app is missing
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const win = process.platform === 'win32'; const rows = []; let blocked = false;
const run = (cmd, a = ['--version']) => { const r = spawnSync(cmd, a, { encoding: 'utf8', shell: win }); return r.status === 0 ? (r.stdout || r.stderr).trim().split('\n')[0] : null; };
const add = (level, name, detail, hint = '') => { rows.push({ level, name, detail, hint }); if (level === 'FAIL') blocked = true; };
const [maj, min] = process.versions.node.split('.').map(Number);
maj > 22 || (maj === 22 && min >= 12) ? add('OK', 'Node.js', process.versions.node) : add('FAIL', 'Node.js', process.versions.node, 'المطلوب 22.12+ (LTS): https://nodejs.org أو nvm');
const npm = run('npm'); npm ? add('OK', 'npm', npm) : add('FAIL', 'npm', 'غير موجود', 'يأتي مع Node.js');
const git = run('git'); git ? add('OK', 'Git', git) : add('FAIL', 'Git', 'غير موجود', win ? 'https://git-scm.com/download/win' : 'sudo apt install git');
const psql = run('psql'); psql ? add('OK', 'psql (عميل PostgreSQL)', psql) : add('WARN', 'psql', 'غير موجود', win ? 'ثبّت PostgreSQL 16+ من https://www.postgresql.org/download/windows/' : 'sudo apt install postgresql postgresql-client');
const pgBins = win ? [] : fs.existsSync('/usr/lib/postgresql') ? fs.readdirSync('/usr/lib/postgresql').sort() : [];
if (!win) pgBins.length ? add('OK', 'خادم PostgreSQL (لسكربتات tools/dev والاختبارات)', `/usr/lib/postgresql/${pgBins.at(-1)}`) : add('WARN', 'ثنائيات خادم PostgreSQL (/usr/lib/postgresql)', 'غير موجودة', 'sudo apt install postgresql postgresql-contrib  (مطلوبة لـtools/dev/dev-db.sh ولاختبارات tests/e2e)');
if (win) add('INFO', 'الاختبارات الشاملة (tests/e2e/*.sh)', 'لا تعمل على ويندوز الأصلي', 'استعمل WSL2 (Ubuntu) لها: wsl --install -d Ubuntu');
if (!win) { const py = run('python3'); py ? add('OK', 'Python 3 (بعض الاختبارات)', py) : add('WARN', 'Python 3', 'غير موجود', 'sudo apt install python3'); const ssl = run('openssl', ['version']); ssl ? add('OK', 'OpenSSL', ssl) : add('WARN', 'OpenSSL', 'غير موجود', 'sudo apt install openssl'); }
const chromes = win ? ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].filter(fs.existsSync).length > 0 : !!run('google-chrome');
chromes ? add('OK', 'Google Chrome (المتصفح الرسمي واختبارات الواجهة)', win ? 'موجود' : run('google-chrome')) : add('WARN', 'Google Chrome', 'غير موجود', win ? 'https://www.google.com/chrome/' : 'ثبّت google-chrome-stable (Chrome 111+ مطلوب للتشغيل، والاختبارات بـChrome الرسمي لا Chromium)');
fs.existsSync(path.join(ROOT, 'node_modules')) ? add('OK', 'تبعيات npm', 'node_modules موجود') : add('WARN', 'تبعيات npm', 'لم تُثبَّت', 'npm ci');
fs.existsSync(path.join(ROOT, '.env')) ? add('OK', '.env', 'موجود') : add('INFO', '.env', 'غير موجود', 'npm run setup  (أو استعمل tools/dev/dev-run.sh على لينكس فلا تحتاج .env)');
const env = fs.existsSync(path.join(ROOT, '.env')) ? fs.readFileSync(path.join(ROOT, '.env'), 'utf8') : '';
if (env) { /__generated|change-me/.test(env) ? add('FAIL', '.env', 'ما زال فيه قيم نموذجية', 'شغّل: npm run setup -- --force') : add('OK', 'أسرار .env', 'ليست قيمًا نموذجية'); /^SQL_DB_NAME=.*_(dev|test)\s*$/m.test(env) ? add('OK', 'قاعدة التطوير', 'اسمها ينتهي بـ_dev/_test') : add('WARN', 'اسم القاعدة في .env', 'لا ينتهي بـ_dev/_test', 'تأكد أنها ليست قاعدة المكتب الحقيقية'); /^PORT=3000\s*$/m.test(env) && add('FAIL', 'PORT', '3000 هو منفذ النظام الحي', 'غيّره إلى 3100'); }
const hp = spawnSync('git', ['config', 'core.hooksPath'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim(); hp === '.githooks' ? add('OK', 'حارس الرفع', '.githooks مفعّل') : add('WARN', 'حارس الرفع', 'غير مفعّل', 'git config core.hooksPath .githooks');
const free = (p) => new Promise((r) => { const s = net.createServer().once('error', () => r(false)).once('listening', () => s.close(() => r(true))).listen(p, '127.0.0.1'); });
for (const p of [3100, 55433]) (await free(p)) ? add('OK', `المنفذ ${p}`, 'متاح') : add('INFO', `المنفذ ${p}`, 'مشغول', p === 3100 ? 'خادم تطوير يعمل أو غيّر PORT' : 'عنقود تطوير PostgreSQL يعمل (طبيعي)');
const icon = { OK: '✔', WARN: '!', FAIL: '✘', INFO: 'i' };
for (const r of rows) console.log(`${icon[r.level]} ${r.name}: ${r.detail}${r.hint ? `\n    ← ${r.hint}` : ''}`);
console.log(blocked ? '\nيوجد ما يمنع التشغيل (✘). أصلحه ثم أعد: npm run doctor' : '\nلا شيء يمنع التشغيل. التحذيرات (!) تخص الاختبارات أو الراحة فقط.');
process.exit(blocked ? 1 : 0);
