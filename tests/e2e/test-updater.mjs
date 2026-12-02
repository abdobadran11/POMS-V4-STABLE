// Stand-alone updater suite (tools/update/apply-update.ts bundled by esbuild) against a FAKE install tree and the throw-away PostgreSQL cluster:
// success, tampered / untrusted / downgrade packages refused before anything changes, migration failure → rollback (program AND database restored),
// new version that crashes / lies about its version → rollback, concurrent-update lock, and proof that office data is never touched.
//   node test-updater.mjs <pg-url> <work-dir> <pg-bin-dir> <app-pw> <pg-port>
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const [PGURL, WORK, PGBIN, APPPW, PGPORT] = process.argv.slice(2);
const ROOT = new URL('../../', import.meta.url).pathname;
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 300)}` : ''}`); };
const admin = new Client({ connectionString: `postgres://postgres:${process.env.PGPASSWORD}@127.0.0.1:${PGPORT}/postgres` }); await admin.connect(); await admin.query('DROP DATABASE IF EXISTS poms_upd'); await admin.query('CREATE DATABASE poms_upd OWNER poms_app');
const db = new Client({ connectionString: PGURL.replace(/\/[^/]+$/, '/poms_upd') }); await db.connect(); await db.query(`CREATE TABLE marker (v text); INSERT INTO marker VALUES ('original'), ('second row')`);
const dbRows = async () => (await db.query('SELECT v FROM marker ORDER BY v')).rows.map((r) => r.v).join(',');
const tableExists = async (t) => (await db.query(`SELECT to_regclass($1) AS r`, [t])).rows[0].r !== null;
// bundle the updater exactly as the build does
const bundle = path.join(WORK, 'apply-update.mjs'); execFileSync(path.join(ROOT, 'node_modules/.bin/esbuild'), ['tools/update/apply-update.ts', '--bundle', '--platform=node', '--target=node22', '--format=esm', `--outfile=${bundle}`, '--log-level=error', '--banner:js=import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);'], { cwd: ROOT, stdio: 'inherit' });
check('the updater bundles into a single stand-alone script', fs.existsSync(bundle) && fs.statSync(bundle).size > 20000);

let nextPort = 4601; const portFree = (port) => spawnSync('sh', ['-c', `ss -ltn | grep -q ':${port} '`]).status !== 0; const sh = (c) => spawnSync('sh', ['-c', c], { encoding: 'utf8' });
function serverJs(o = {}) { return `const http=require('http'),fs=require('fs'),path=require('path');const v=JSON.parse(fs.readFileSync(path.join(__dirname,'..','version.json'),'utf8')).version;${o.crash ? 'process.exit(1);' : ''}http.createServer((q,r)=>{r.setHeader('content-type','application/json');r.end(JSON.stringify({status:'ok',version:${o.lie ? JSON.stringify(o.lie) : 'v'}}))}).listen(Number(process.env.FAKE_PORT));`; }
function makeInstall(version = '1.0.0') {
  while (!portFree(nextPort)) nextPort++; const port = nextPort++; const root = fs.mkdtempSync(path.join(WORK, 'inst-')); const dirs = ['app/server', 'config', 'data/office', 'logs', 'scripts']; for (const d of dirs) fs.mkdirSync(path.join(root, d), { recursive: true });
  fs.writeFileSync(path.join(root, 'app/version.json'), JSON.stringify({ version })); fs.writeFileSync(path.join(root, 'app/server/server.js'), serverJs());
  fs.writeFileSync(path.join(root, 'config/poms.env'), `PORT=${port}\nSQL_HOST=127.0.0.1\nSQL_PORT=${PGPORT}\nSQL_USER=poms_app\nSQL_PASSWORD=${APPPW}\nSQL_DB_NAME=poms_upd\n`);
  fs.writeFileSync(path.join(root, 'config/secret.key'), 'KEEP-ME'); fs.writeFileSync(path.join(root, 'data/office/archive.txt'), 'ملف أرشيف المكتب — يجب ألا يتغير'); fs.writeFileSync(path.join(root, 'scripts/install.ps1'), '# v1');
  fs.writeFileSync(path.join(root, 'stop.sh'), `#!/bin/sh\n[ -f "${root}/pid" ] && kill $(cat "${root}/pid") 2>/dev/null; rm -f "${root}/pid"; sleep 0.3\n`); fs.writeFileSync(path.join(root, 'start.sh'), `#!/bin/sh\ncd "${root}/app" && FAKE_PORT=${port} nohup "${process.execPath}" server/server.js > "${root}/logs/app.out" 2>&1 &\necho $! > "${root}/pid"\n`); fs.chmodSync(path.join(root, 'stop.sh'), 0o755); fs.chmodSync(path.join(root, 'start.sh'), 0o755);
  sh(`"${root}/start.sh"`); return { root, port, pid: () => fs.readFileSync(path.join(root, 'pid'), 'utf8').trim() };
}
const health = async (port) => { try { return await (await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2000) })).json(); } catch { return null; } };
const waitUp = async (port, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { const h = await health(port); if (h?.status === 'ok') return h; await new Promise((r) => setTimeout(r, 250)); } return null; };
async function pack(version, o = {}) {
  const stage = fs.mkdtempSync(path.join(WORK, 'ustage-')); fs.mkdirSync(path.join(stage, 'app/server'), { recursive: true }); fs.mkdirSync(path.join(stage, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(stage, 'app/server/server.js'), serverJs(o)); fs.writeFileSync(path.join(stage, 'app/version.json'), JSON.stringify({ version })); fs.writeFileSync(path.join(stage, 'scripts/install.ps1'), `# ${version}`);
  const out = path.join(WORK, `U-${version}-${crypto.randomBytes(2).toString('hex')}.zip`); execFileSync('node', [path.join(ROOT, 'tools/release/make-update.mjs'), '--stage', stage, '--version', version, '--out', out, '--key', o.key ?? path.join(WORK, 'testkey.pem'), '--key-id', 'test', '--min-from', o.minFrom ?? '1.0.0'], { stdio: 'pipe' }); return out;
}
const psql = (sqlText) => `PGPASSWORD='${APPPW}' ${PGBIN}/psql -q -h 127.0.0.1 -p ${PGPORT} -U poms_app -d poms_upd -c "${sqlText}"`;
function runUpdater(inst, zip, o = {}) {
  const a = [bundle, '--package', zip, '--root', inst.root, '--health-url', `http://127.0.0.1:${inst.port}/api/health`, '--health-timeout', String(o.timeout ?? 8), '--svc-stop', `${inst.root}/stop.sh`, '--svc-start', `${inst.root}/start.sh`, '--pg-bin', PGBIN, '--node', process.execPath, '--migrate-cmd', o.migrate ?? psql('CREATE TABLE IF NOT EXISTS migrated_marker(x int)')];
  const r = spawnSync(process.execPath, a, { encoding: 'utf8', env: { ...process.env, NODE_ENV: 'development', POMS_TEST_TRUSTED_KEYS: path.join(WORK, 'trusted-test.json') } });
  let result = null; try { result = JSON.parse(fs.readFileSync(path.join(inst.root, 'data/updates/last-result.json'), 'utf8')); } catch { /* none */ } return { code: r.status, out: r.stdout + r.stderr, result };
}
const ver = (inst) => JSON.parse(fs.readFileSync(path.join(inst.root, 'app/version.json'), 'utf8')).version;
const dataIntact = (inst) => fs.readFileSync(path.join(inst.root, 'data/office/archive.txt'), 'utf8').includes('يجب ألا يتغير') && fs.readFileSync(path.join(inst.root, 'config/secret.key'), 'utf8') === 'KEEP-ME';

// ---- 1. success
let inst = makeInstall(); check('fake install is up on 1.0.0', (await waitUp(inst.port))?.version === '1.0.0'); const pid0 = inst.pid();
let r = runUpdater(inst, await pack('2.0.0')); await db.query('SELECT 1');
check('update 1.0.0 → 2.0.0 succeeds (exit 0, result success)', r.code === 0 && r.result?.ok && r.result.result === 'success' && r.result.from === '1.0.0' && r.result.to === '2.0.0', r.out.slice(-600));
check('the new version is running and answers the health check with ITS version', (await waitUp(inst.port))?.version === '2.0.0' && inst.pid() !== pid0 && ver(inst) === '2.0.0');
check('program files were replaced, scripts updated, the previous program is kept (app.prev)', fs.readFileSync(path.join(inst.root, 'scripts/install.ps1'), 'utf8') === '# 2.0.0' && JSON.parse(fs.readFileSync(path.join(inst.root, 'app.prev/version.json'), 'utf8')).version === '1.0.0');
check('database untouched except the migration; archive and secrets untouched', (await dbRows()) === 'original,second row' && await tableExists('migrated_marker') && dataIntact(inst));
check('a pre-update database dump exists and is a valid PostgreSQL archive', await (async () => { const d = result_dump(r); return !!d && fs.statSync(d).size > 1000 && spawnSync(path.join(PGBIN, 'pg_restore'), ['--list', d]).status === 0; })());
function result_dump(x) { return x.result?.dump && fs.existsSync(x.result.dump) ? x.result.dump : ''; }
check('the result file and a log file were written', !!r.result?.id && fs.readdirSync(path.join(inst.root, 'logs')).some((f) => f.startsWith('update-')));
await db.query('DROP TABLE IF EXISTS migrated_marker');
// ---- 2. a second update on top (chain) and the lock
r = runUpdater(inst, await pack('2.1.0')); check('a second update on top of the first also succeeds (4.x → 4.y chain)', r.code === 0 && ver(inst) === '2.1.0' && (await waitUp(inst.port))?.version === '2.1.0', r.out.slice(-300));
fs.mkdirSync(path.join(inst.root, 'data/updates'), { recursive: true }); fs.writeFileSync(path.join(inst.root, 'data/updates/update.lock'), '1'); r = runUpdater(inst, await pack('2.2.0'));
check('a concurrent update is refused while the lock is fresh', r.code === 1 && ver(inst) === '2.1.0' && /قيد التنفيذ/.test(r.out), r.out.slice(-200)); fs.rmSync(path.join(inst.root, 'data/updates/update.lock'));

// ---- 3. refused before anything changes
sh(`${inst.root}/stop.sh`); inst = makeInstall(); await waitUp(inst.port); const pidS = inst.pid();
const tamperedSrc = await pack('3.0.0'); const JSZip = require('jszip'); const z = await JSZip.loadAsync(fs.readFileSync(tamperedSrc)); z.file('app/server/server.js', 'require("child_process").execSync("echo pwned")'); const tampered = path.join(WORK, 'tampered-up.zip'); fs.writeFileSync(tampered, await z.generateAsync({ type: 'nodebuffer' }));
fs.writeFileSync(path.join(WORK, 'stranger2.pem'), crypto.generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }));
for (const [name, zip, re] of [['a TAMPERED package', tampered, /تالف|معدّل/], ['a package signed by an UNTRUSTED key', await pack('3.1.0', { key: path.join(WORK, 'stranger2.pem') }), /غير صحيح|غير موثوق/], ['a DOWNGRADE package', await pack('0.5.0'), /ليس أحدث/], ['an INCOMPATIBLE package (needs a newer base)', await pack('3.2.0', { minFrom: '2.0.0' }), /تتطلب إصداراً/]]) {
  r = runUpdater(inst, zip); check(`${name} is refused by the updater`, r.code === 1 && re.test(r.out) && r.result?.result === 'failed', r.out.slice(-250));
}
check('…and NOTHING changed: same version, service never restarted, no dump, data intact', ver(inst) === '1.0.0' && inst.pid() === pidS && !fs.existsSync(path.join(inst.root, 'data/db-backups')) && !fs.existsSync(path.join(inst.root, 'data/update-backups')) && !fs.existsSync(path.join(inst.root, 'app.prev')) && dataIntact(inst) && (await dbRows()) === 'original,second row');

// ---- 4. migration failure → rollback of program AND database
r = runUpdater(inst, await pack('4.0.0'), { migrate: `${psql('DROP TABLE marker')}; exit 1` });
check('a failing migration is rolled back (result rolled_back, exit 1)', r.code === 1 && r.result?.result === 'rolled_back' && /فشل ترحيل/.test(r.result.detail), r.out.slice(-400));
check('rollback restored the PROGRAM (1.0.0 running and healthy)', ver(inst) === '1.0.0' && (await waitUp(inst.port))?.version === '1.0.0', ver(inst));
check('rollback restored the DATABASE (the table the failed migration dropped is back with its rows)', (await dbRows()) === 'original,second row', await dbRows().catch((e) => String(e)));
check('rollback restored the scripts and kept the failed build for inspection; office data intact', fs.readFileSync(path.join(inst.root, 'scripts/install.ps1'), 'utf8') === '# v1' && fs.existsSync(path.join(inst.root, 'app.failed')) && dataIntact(inst));

// ---- 5. new version crashes at start
r = runUpdater(inst, await pack('5.0.0', { crash: true }), { timeout: 6 });
check('a new version that does not start is rolled back after the health-check timeout', r.code === 1 && r.result?.result === 'rolled_back' && /لم يستجب/.test(r.result.detail) && ver(inst) === '1.0.0' && (await waitUp(inst.port))?.version === '1.0.0', r.result?.detail);
check('…database identical afterwards', (await dbRows()) === 'original,second row' && dataIntact(inst));
// ---- 6. new version answers but with the wrong version
r = runUpdater(inst, await pack('6.0.0', { lie: '1.0.0' }), { timeout: 6 });
check('a build that reports a different version than its manifest is rolled back', r.result?.result === 'rolled_back' && ver(inst) === '1.0.0' && (await waitUp(inst.port))?.version === '1.0.0', r.result);
// ---- 7. after failures a good update still works (state is clean)
r = runUpdater(inst, await pack('7.0.0')); check('after rollbacks, a good update succeeds', r.code === 0 && r.result?.ok && (await waitUp(inst.port))?.version === '7.0.0' && (await dbRows()) === 'original,second row' && dataIntact(inst), r.out.slice(-300));
sh(`${inst.root}/stop.sh`); await db.end(); await admin.end();
const failed = results.filter((x) => !x).length; console.log(`\n${results.length - failed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
