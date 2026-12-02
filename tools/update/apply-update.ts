// Stand-alone update executor (bundled to scripts/apply-update.mjs and run with the bundled node.exe, normally from a one-time SYSTEM scheduled task).
// verify package → pre-update database dump (+ config copy) → stop service → swap program files → migrate → start → health check (version must match) → on ANY failure roll back
// (program files, scripts, and the database when migrations had started) and report. Office data (database cluster, archive, settings, secrets) is never replaced.
// node apply-update.mjs --package <zip> --root <install root> [--backup <id>] [--allow-downgrade]
// Test/dev overrides: --svc-stop "<cmd>" --svc-start "<cmd>" --node <node> --pg-bin <dir> --health-url <url> --migrate-cmd "<cmd>" --health-timeout <s>
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import trusted from '../../server/system/trusted-keys.json' with { type: 'json' };
import { effectiveKeys, extractPayload, verifyPackage } from '../../server/system/package.ts';

const args = process.argv.slice(2); const arg = (k: string, d = '') => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const pkg = arg('package'); const root = path.resolve(arg('root')); const backupRef = arg('backup');
if (!pkg || !arg('root')) { console.error('usage: apply-update --package <zip> --root <dir>'); process.exit(2); }
const IS_WIN = process.platform === 'win32';
const stamp = new Date().toISOString().replace(/[:.]/g, '-'); const logsDir = path.join(root, 'logs'); fs.mkdirSync(logsDir, { recursive: true });
const logFile = path.join(logsDir, `update-${stamp}.log`);
const log = (m: string) => { const line = `${new Date().toISOString()} ${m}`; console.log(line); try { fs.appendFileSync(logFile, line + '\n'); } catch { /* ignore */ } };
const envFile = path.join(root, 'config', 'poms.env');
const env: Record<string, string> = {}; try { for (const l of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) { const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(l); if (m) env[m[1]] = m[2].trim(); } } catch { /* tests may pass everything by flags */ }
const dataDirFile = path.join(root, 'config', 'data-dir.txt'); const dataDir = fs.existsSync(dataDirFile) ? fs.readFileSync(dataDirFile, 'utf8').trim() : path.join(root, 'data');
const updatesDir = path.join(dataDir, 'updates'); fs.mkdirSync(updatesDir, { recursive: true });
const nodeExe = arg('node') || (IS_WIN ? path.join(root, 'runtime', 'node', 'node.exe') : process.execPath);
const pgBin = arg('pg-bin') || path.join(root, 'runtime', 'pgsql', 'bin'); const exe = (n: string) => path.join(pgBin, IS_WIN ? `${n}.exe` : n);
const port = Number(env.PORT || 3000); const healthUrl = arg('health-url') || `http://127.0.0.1:${port}/api/health`; const healthTimeout = Number(arg('health-timeout', '120'));
const appDir = path.join(root, 'app'); const prevDir = path.join(root, 'app.prev'); const failedDir = path.join(root, 'app.failed'); const scriptsDir = path.join(root, 'scripts'); const scriptsPrev = path.join(root, 'scripts.prev');
// started from a one-time scheduled task: remove the task definition right away (the running instance is not affected)
const taskName = arg('task'); if (taskName && IS_WIN) spawnSync('schtasks.exe', ['/Delete', '/TN', taskName, '/F'], { windowsHide: true });
const result = { id: crypto.randomUUID(), ok: false, from: '', to: '', result: 'failed', detail: '', backup: backupRef, dump: '', steps: [] as string[] };
const step = (s: string) => { result.steps.push(s); log(`==> ${s}`); };

const sh = (cmd: string, extraEnv: Record<string, string> = {}) => spawnSync(cmd, { shell: true, env: { ...process.env, ...extraEnv }, encoding: 'utf8', windowsHide: true, timeout: 10 * 60000 });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const svcState = () => { if (!IS_WIN) return 'n/a'; const r = spawnSync('sc.exe', ['query', 'POMS-App'], { encoding: 'utf8', windowsHide: true }); return /STATE\s*:\s*\d+\s+(\w+)/.exec(r.stdout)?.[1] ?? 'UNKNOWN'; };
async function stopApp() { const c = arg('svc-stop'); if (c) { sh(c); await sleep(500); return; } if (!IS_WIN) throw new Error('no --svc-stop on this platform'); spawnSync('sc.exe', ['stop', 'POMS-App'], { windowsHide: true }); for (let i = 0; i < 60 && svcState() !== 'STOPPED'; i++) await sleep(1000); if (svcState() !== 'STOPPED') throw new Error('تعذر إيقاف خدمة POMS-App'); }
async function startApp() { const c = arg('svc-start'); if (c) { sh(c); return; } if (!IS_WIN) throw new Error('no --svc-start on this platform'); spawnSync('sc.exe', ['start', 'POMS-App'], { windowsHide: true }); }
async function health(expectVersion?: string): Promise<boolean> {
  const end = Date.now() + healthTimeout * 1000;
  while (Date.now() < end) { try { const r = await fetch(healthUrl, { signal: AbortSignal.timeout(4000) }); if (r.ok) { const j: any = await r.json(); if (j.status === 'ok' && (!expectVersion || j.version === expectVersion)) return true; } } catch { /* not up yet */ } await sleep(2000); }
  return false;
}
const dbEnv = () => ({ PGPASSWORD: env.SQL_PASSWORD ?? process.env.PGPASSWORD ?? '' });
const dbArgs = () => ['-h', env.SQL_HOST || '127.0.0.1', '-p', env.SQL_PORT || '5433', '-U', env.SQL_USER || 'poms_app'];
const q = (a: string) => `"${a}"`;
function migrate(): void { const c = arg('migrate-cmd'); const r = c ? sh(c, { DOTENV_CONFIG_PATH: envFile }) : spawnSync(nodeExe, [path.join(appDir, 'server', 'migrate.js')], { cwd: appDir, env: { ...process.env, DOTENV_CONFIG_PATH: envFile }, encoding: 'utf8', windowsHide: true }); if (r.status !== 0) throw new Error(`فشل ترحيل قاعدة البيانات: ${String(r.stderr || r.stdout).trim().slice(-300)}`); }
const rmrf = (p: string) => fs.rmSync(p, { recursive: true, force: true });
const writeResult = () => { try { fs.writeFileSync(path.join(updatesDir, 'last-result.json'), JSON.stringify(result, null, 1)); } catch (e) { log(`could not write result: ${e}`); } };

async function main() {
  const lock = path.join(updatesDir, 'update.lock'); if (fs.existsSync(lock) && Date.now() - fs.statSync(lock).mtimeMs < 2 * 3600e3) { result.detail = 'تحديث آخر قيد التنفيذ.'; log(result.detail); process.exit(1); } fs.writeFileSync(lock, String(process.pid));
  let swapped = false; let migrating = false;
  try {
    let current = '4.0.0'; /* installs older than the update center have no version.json: they are the 4.0.0 baseline */ try { current = JSON.parse(fs.readFileSync(path.join(appDir, 'version.json'), 'utf8')).version; } catch { /* first-ever update of a build without version.json */ } result.from = current;
    step(`التحقق من الحزمة (الحالي ${current})`);
    const v = await verifyPackage(fs.readFileSync(pkg), { currentVersion: current, trusted: effectiveKeys((trusted as any).keys), allowDowngrade: args.includes('--allow-downgrade') });
    if (!v.ok || !v.manifest || !v.zip) throw new Error(`الحزمة مرفوضة: ${v.errors.join(' | ')}`); result.to = v.manifest.version;
    const m = v.manifest; log(`package ${m.version} signed by ${m.keyId}, ${m.files.length} files`);

    step('نسخة قاعدة البيانات قبل التحديث');
    const dumpDir = path.join(dataDir, 'db-backups'); fs.mkdirSync(dumpDir, { recursive: true }); const dump = path.join(dumpDir, `pre-update-${current}-${stamp}.dump`); result.dump = dump;
    const d = spawnSync(exe('pg_dump'), [...dbArgs(), '-Fc', '-f', dump, env.SQL_DB_NAME || 'poms'], { env: { ...process.env, ...dbEnv() }, encoding: 'utf8', windowsHide: true });
    if (d.status !== 0 || !fs.existsSync(dump) || fs.statSync(dump).size < 1000) throw new Error(`فشلت النسخة الاحتياطية للقاعدة: ${String(d.stderr).trim().slice(-200)}`);
    const l = spawnSync(exe('pg_restore'), ['--list', dump], { encoding: 'utf8', windowsHide: true }); if (l.status !== 0) throw new Error('النسخة الاحتياطية للقاعدة غير قابلة للقراءة');
    try { const cb = path.join(dataDir, 'update-backups', stamp); fs.mkdirSync(cb, { recursive: true }); for (const f of fs.readdirSync(path.join(root, 'config'))) fs.copyFileSync(path.join(root, 'config', f), path.join(cb, f)); } catch { /* config copy is best effort; the dump is the mandatory part */ }

    step('إيقاف الخدمة'); await stopApp();
    step('استبدال ملفات البرنامج (البيانات والإعدادات لا تُمس)');
    rmrf(prevDir); fs.renameSync(appDir, prevDir); rmrf(scriptsPrev); if (fs.existsSync(scriptsDir)) fs.cpSync(scriptsDir, scriptsPrev, { recursive: true }); swapped = true;
    const n = await extractPayload(v.zip, m, root); log(`extracted ${n} files`);
    step('ترحيل قاعدة البيانات'); migrating = true; migrate();
    step('تشغيل الخدمة والتحقق من سلامتها'); await startApp();
    if (!(await health(m.version))) throw new Error(`لم يستجب الإصدار الجديد ${m.version} للفحص الصحي خلال ${healthTimeout} ثانية`);
    result.ok = true; result.result = 'success'; result.detail = `تم التحديث من ${current} إلى ${m.version}. النسخة السابقة محفوظة في app.prev.`; step('اكتمل التحديث');
  } catch (e: any) {
    result.detail = String(e?.message ?? e); log(`FAILED: ${result.detail}`); result.result = 'failed';
    if (swapped) {
      step('التراجع (Rollback)');
      try {
        await stopApp().catch(() => undefined); rmrf(failedDir); if (fs.existsSync(appDir)) fs.renameSync(appDir, failedDir); fs.renameSync(prevDir, appDir);
        if (fs.existsSync(scriptsPrev)) { rmrf(scriptsDir); fs.cpSync(scriptsPrev, scriptsDir, { recursive: true }); }
        if (migrating && result.dump) { const r = spawnSync(exe('pg_restore'), [...dbArgs(), '--clean', '--if-exists', '--no-owner', '-d', env.SQL_DB_NAME || 'poms', result.dump], { env: { ...process.env, ...dbEnv() }, encoding: 'utf8', windowsHide: true }); log(`pg_restore exit ${r.status}`); if (r.status !== 0 && !/already exists|does not exist/.test(String(r.stderr))) throw new Error(`تعذر استعادة قاعدة البيانات: ${String(r.stderr).trim().slice(-200)}`); }
        await startApp(); const ok = await health(result.from || undefined);
        if (ok) { result.result = 'rolled_back'; result.detail += ` — تم التراجع إلى ${result.from} وعادت الخدمة للعمل.`; } else { result.result = 'rollback_failed'; result.detail += ` — فشل التراجع الآلي. النسخة الاحتياطية للقاعدة: ${result.dump}. تواصل مع الدعم.`; }
      } catch (e2: any) { result.result = 'rollback_failed'; result.detail += ` — فشل التراجع: ${String(e2?.message ?? e2)}. النسخة الاحتياطية للقاعدة: ${result.dump}.`; }
    }
  } finally { try { fs.rmSync(path.join(updatesDir, 'update.lock'), { force: true }); } catch { /* ignore */ } writeResult(); }
  log(`result: ${result.result} — ${result.detail}`); process.exit(result.ok ? 0 : 1);
}
void main();
