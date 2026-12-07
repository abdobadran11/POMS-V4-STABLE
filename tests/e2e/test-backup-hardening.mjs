// Backup hardening on a throw-away database, synthetic data only:
//   P) precision: bigint / numeric / jsonb / arrays above Number.MAX_SAFE_INTEGER survive backup → restore digit for digit;
//   F) files: what is covered and how (inline / mirror / not covered), > 25 MB attachments, an incomplete backup is never presented as complete, missing / corrupted mirror files are reported, never faked;
//   U) the dry run shows what is at risk; an acceptance is bound to the plan it was given for; hidden side effects abort the restore;
//   C) tables that hold secrets or machine identity are not backed up by default; a declared policy (COMMENT ON TABLE … 'poms:backup=…') is honoured.
// node test-backup-hardening.mjs <base> <pg> <office>      (server started with POMS_BACKUP_MAX_FILE_MB=64)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { diffFingerprints, fingerprint } from './lib/db-seed.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const [BASE, PGURL, OFFICE] = process.argv.slice(2);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 600)}` : ''}`); };
const api = async (method, p, body, token) => { const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined }); const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { status: r.status, data: d }; };
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const q = async (t, p) => (await pg.query(t, p)).rows;
const pass = crypto.randomBytes(8).toString('hex'); await api('POST', '/api/auth/setup-admin', { username: 'boss', password: pass, fullName: 'المدير' }); const T = (await api('POST', '/api/auth/login', { username: 'boss', password: pass })).data.token;
const backup = async (notes) => (await api('POST', '/api/backups', { notes }, T)).data.backup;
const verify = async (id) => (await api('POST', `/api/backups/${id}/verify`, {}, T));
const dry = async (id) => (await api('POST', `/api/backups/${id}/restore`, { dryRun: true }, T)).data.plan;
const restore = async (id, body = {}) => api('POST', `/api/backups/${id}/restore`, body, T);
const restoreAccepted = async (id) => restore(id, { acceptPlan: (await dry(id)).planToken });
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const mkBig = (file, mb) => { fs.mkdirSync(path.dirname(file), { recursive: true }); const fd = fs.openSync(file, 'w'); for (let i = 0; i < mb; i++) fs.writeSync(fd, crypto.randomBytes(1024 * 1024)); fs.closeSync(fd); };

// ============================================================== S) two backups at the same moment
console.log('--- S) simultaneous backups');
const burst = await Promise.all([1, 2, 3].map((i) => backup(`burst ${i}`)));
const burstVerify = await Promise.all(burst.map((b) => verify(b.id)));
check('backups created in the same second get DIFFERENT files (none overwrites another) and every one verifies — a same-second name collision used to break the earlier record\'s checksum', new Set(burst.map((b) => b.fileName)).size === 3 && burstVerify.every((v) => v.status === 200 && v.data.verified), [burst.map((b) => b.fileName), burstVerify.map((v) => v.status)]);

// ============================================================== P) precision
console.log('--- P) precision');
await pg.query(`CREATE TABLE hr_synth_precision (id text PRIMARY KEY, big bigint, num numeric, js jsonb, js2 jsonb, bigs bigint[], nums numeric[], jj json);
  COMMENT ON TABLE hr_synth_precision IS 'poms:backup=replace'`);
await pg.query(`INSERT INTO hr_synth_precision VALUES
  ('r1', 9223372036854775807, 12345678901234567890.12345678901234567890, '{"big": 12345678901234567890123, "scale": 1.10, "nested": {"n": 9007199254740993}, "s": "نص عربي"}', 'null'::jsonb, '{9223372036854775807,9007199254740993}', '{0.10,1e30}', '{"a":   1.50 }'),
  ('r2', -9223372036854775808, 'NaN', '"just a string"', NULL, NULL, '{}', NULL),
  ('r3', 9007199254740993, -0.000000000000000000001, '[1.0, 2.50, 100000000000000000000000000000]', '{}', '{}', NULL, '[1,2]')`);
const preciseSql = 'SELECT id, big::text AS big, num::text AS num, js::text AS js, js2::text AS js2, (js2 IS NULL) AS js2_sql_null, bigs::text AS bigs, nums::text AS nums, jj::text AS jj FROM hr_synth_precision ORDER BY id';
const precise0 = await q(preciseSql);
check('sanity: plain JavaScript WOULD corrupt these values (the test is meaningful)', String(Number('9007199254740993')) !== '9007199254740993' && Number(JSON.parse('{"a": 9223372036854775807}').a).toString() !== '9223372036854775807');
const bP = await backup('precision'); check('a backup containing values above Number.MAX_SAFE_INTEGER is created', !!bP?.id);
await pg.query("UPDATE hr_synth_precision SET big = 1, num = 2, js = '{}', js2 = '1', bigs = '{1}', nums = '{2}', jj = '{}'"); await pg.query("INSERT INTO hr_synth_precision (id, big) VALUES ('after', 5)");
const rP = await restoreAccepted(bP.id); const precise1 = await q(preciseSql);
check('restore succeeds', rP.status === 200, rP.data);
check('bigint (max, min, 2^53+1), numeric (20+ digits, NaN, tiny), jsonb (huge integers, scale 1.10, null scalar, string scalar, SQL NULL), json (original spacing) and bigint[] / numeric[] come back DIGIT FOR DIGIT', JSON.stringify(precise0) === JSON.stringify(precise1), precise1);
check('rows created after the backup are gone', !precise1.some((r) => r.id === 'after'));
await pg.query('DROP TABLE hr_synth_precision');

// ============================================================== F) files
console.log('--- F) files');
const D = (...p) => path.join(OFFICE, 'مرفقات', ...p);
fs.mkdirSync(D(), { recursive: true }); fs.writeFileSync(D('صغير.txt'), 'x'.repeat(50_000)); mkBig(D('متوسط.bin'), 12); mkBig(D('كبير.bin'), 30); mkBig(D('ضخم.bin'), 70);
fs.writeFileSync(D('تقرير.xlsx'), 'regenerable'); fs.writeFileSync(D('ملف.tmp'), 'transient'); fs.mkdirSync(path.join(OFFICE, 'الأرشيف'), { recursive: true }); fs.writeFileSync(path.join(OFFICE, 'الأرشيف', 'جدول.xlsx'), 'archive sheet');
const orig = { small: sha(D('صغير.txt')), medium: sha(D('متوسط.bin')), large: sha(D('كبير.bin')), huge: sha(D('ضخم.bin')) };
const b1 = await backup('files incl. 70MB'); const v1 = (await verify(b1.id)).data;
check('the backup file is small although 42 MB of attachments are covered: large files are STREAMED to the mirror, never loaded in memory or inlined', fs.statSync(path.join(OFFICE, b1.relFilePath)).size < 5 * 1024 * 1024, fs.statSync(path.join(OFFICE, b1.relFilePath)).size);
check('files > 8 MB (12 MB) and > 25 MB (30 MB, the old silent limit) are covered through the mirror, small ones inside the backup', v1.files.mirrored === 2 && v1.files.inline >= 2 && v1.files.mirroredBytes === 42 * 1024 * 1024, v1.files);
check('the 70 MB file is over the configured limit (64 MB): it is NOT covered and the backup says so, by name count and reason', v1.files.notCovered.too_large === 1, v1.files.notCovered);
check('…so the backup is NOT presented as complete (verify.complete=false, an issue is listed, the record is marked «partial» and the note says so)', v1.complete === false && v1.completeness.issues.some((i) => i.kind === 'files_not_covered') && (await q('SELECT status, notes FROM backup_records WHERE id = $1', [b1.id]))[0].status === 'partial' && /غير كاملة/.test((await q('SELECT notes FROM backup_records WHERE id = $1', [b1.id]))[0].notes), [v1.complete, v1.completeness]);
check('…and the backups list API exposes that status (so the screen can warn)', (await api('GET', '/api/backups', undefined, T)).data.backups.find((x) => x.id === b1.id)?.status === 'partial');
check('files that are deliberately not needed are counted separately: regenerable spreadsheets, half-written temp files, system folder', v1.files.notNeeded.regenerable >= 1 && v1.files.notNeeded.transient === 1 && v1.files.notNeeded.system >= 1, v1.files.notNeeded);
check('a spreadsheet inside the classic archive IS covered (only spreadsheets outside it are regenerated)', v1.counts.files >= 4);
const mirrorDir = path.join(OFFICE, '.system_db', 'office_file_backup'); const KID = v1.key.id; const blobOf = (h) => path.join(mirrorDir, h.slice(0, 2), `${h}.${KID}.enc`);
check('the mirror holds the two large files, content-addressed by SHA-256 and named with the key id', fs.existsSync(blobOf(orig.large)) && fs.existsSync(blobOf(orig.medium)) && !fs.existsSync(blobOf(orig.huge)));
const plainHead = fs.readFileSync(D('كبير.bin')).subarray(0, 4096); const blobBytes = fs.readFileSync(blobOf(orig.large));
check('the mirrored files are ENCRYPTED, not copies: the blob is plaintext size + 44 bytes (header+tag), starts with its magic, and contains none of the original bytes', blobBytes.length === 30 * 1024 * 1024 + 44 && blobBytes.subarray(0, 8).toString('ascii') === 'POMSFIL1' && !blobBytes.includes(plainHead), blobBytes.length);
const walkAll = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walkAll(path.join(d, e.name)) : [path.join(d, e.name)]));
check('attachment NAMES never appear in the mirror folder (neither in file names nor in its index)', walkAll(mirrorDir).every((f) => !/كبير|متوسط|مرفقات/.test(f) && (path.basename(f) !== 'index.json' || !/كبير|متوسط|مرفقات/.test(fs.readFileSync(f, 'utf8')))), walkAll(mirrorDir).map((f) => path.basename(f)));
const pl1 = await dry(b1.id); check('the dry run of a partial backup tells how many files could never be returned (notRecoverable = 1)', pl1.files.notRecoverable === 1 && pl1.files.inBackup >= 4, pl1.files);
const dash = (await api('GET', '/api/dashboard/executive', undefined, T)).data; const sysOv = (await api('GET', '/api/system/overview', undefined, T)).data;
check('the dashboard and the system center show that the newest backup is INCOMPLETE: lastBackupStatus «partial», and «last backup» is the last COMPLETE one (older than this partial one)', dash.system.lastBackupStatus === 'partial' && new Date(dash.system.lastBackup) < new Date(b1.createdAt) && sysOv.backup.status === 'partial', [dash.system, sysOv.backup]);
const b2 = await backup('without the 70MB file'); fs.rmSync(D('ضخم.bin')); const b3 = await backup('complete'); const v3 = (await verify(b3.id)).data;
check('once nothing necessary is left out the new backup is complete (status verified)', v3.complete === true && v3.files.mirrored === 2 && (await q('SELECT status FROM backup_records WHERE id = $1', [b3.id]))[0].status === 'verified', v3.completeness);
// restore the files
fs.rmSync(D('متوسط.bin')); fs.rmSync(D('كبير.bin')); fs.writeFileSync(D('صغير.txt'), 'CHANGED AFTER BACKUP'); fs.rmSync(path.join(OFFICE, 'الأرشيف', 'جدول.xlsx'));
const pl3 = await dry(b3.id); check('dry run lists the file exposure: files in the backup, and how many existing files will be overwritten', pl3.files.inBackup >= 4 && pl3.files.willOverwrite >= 1 && pl3.files.missingFromMirror === 0, pl3.files);
const r3 = await restoreAccepted(b3.id);
check('a clean restore is reported as complete (outcome «restored», no problems)', r3.data.complete === true && r3.data.outcome === 'restored' && !r3.data.problems.missingFiles.length && !r3.data.problems.failedFiles.length, r3.data?.problems);
check('restore returns the large files STREAMED from the mirror with the same SHA-256 (30 MB and 12 MB), the small ones from the backup, and replaces the changed one', r3.status === 200 && sha(D('كبير.bin')) === orig.large && sha(D('متوسط.bin')) === orig.medium && sha(D('صغير.txt')) === orig.small && fs.existsSync(path.join(OFFICE, 'الأرشيف', 'جدول.xlsx')), r3.data?.error);
check('the restore report counts the files written and none missing', r3.data.verification.filesReport.written >= 4 && r3.data.verification.filesReport.missing.length === 0 && r3.data.verification.filesReport.failed.length === 0, r3.data.verification?.filesReport);
// a large file missing from the mirror
fs.rmSync(D('كبير.bin')); fs.rmSync(blobOf(orig.large));
const v4 = (await verify(b3.id)).data;
check('a large file missing from the mirror makes the backup report «not complete» with the file named', v4.complete === false && v4.files.missingFromMirrorCount === 1 && v4.files.missingFromMirror[0].endsWith('كبير.bin'), v4.files);
const noAccept = await restore(b3.id); const accepted = await restore(b3.id, { acceptPlan: noAccept.data.planToken });
check('restoring without acknowledging the missing file is refused (409 restore_missing_files) and nothing is written', noAccept.status === 409 && noAccept.data.code === 'restore_missing_files' && noAccept.data.files.missingFromMirror === 1 && !fs.existsSync(D('كبير.bin')), noAccept.data);
check('…and the result is NEVER plain success: complete=false, outcome «restored_with_problems», the missing file is named in problems', accepted.data.complete === false && accepted.data.outcome === 'restored_with_problems' && accepted.data.problems.missingFiles.some((f) => f.endsWith('كبير.bin')), accepted.data?.problems);
check('with the plan accepted, the rest is restored and the missing file is REPORTED, never faked', accepted.status === 200 && accepted.data.verification.filesReport.missing.length === 1 && !fs.existsSync(D('كبير.bin')) && sha(D('متوسط.bin')) === orig.medium, accepted.data?.verification?.filesReport);
// a corrupted mirror file (same size, one flipped byte)
fs.rmSync(D('متوسط.bin')); const blob = blobOf(orig.medium); const buf = fs.readFileSync(blob); buf[1000] ^= 0xff; fs.writeFileSync(blob, buf);
const rBad = await restoreAccepted(b3.id);
check('a failed verification (corrupted file) also makes the restore «restored_with_problems»', rBad.data.complete === false && rBad.data.outcome === 'restored_with_problems' && rBad.data.problems.failedFiles.length >= 1, rBad.data?.problems);
check('a corrupted mirror file is detected (GCM authentication + hash) on restore: not written, reported as failed', rBad.status === 200 && rBad.data.verification.filesReport.failed.some((f) => f.endsWith('متوسط.bin')) && !fs.existsSync(D('متوسط.bin')), rBad.data?.verification?.filesReport);
// a file that cannot be written (a FOLDER sits where it belongs): reported, the other files still come back
fs.rmSync(D('صغير.txt'), { force: true }); fs.mkdirSync(D('صغير.txt')); fs.rmSync(path.join(OFFICE, 'الأرشيف', 'جدول.xlsx'), { force: true });
const rBlock = await restoreAccepted(b3.id);
check('one file that cannot be written does not stop the others and the restore says so (problems.failedFiles, complete=false)', rBlock.status === 200 && rBlock.data.complete === false && rBlock.data.problems.failedFiles.some((f) => f.endsWith('صغير.txt')) && fs.existsSync(path.join(OFFICE, 'الأرشيف', 'جدول.xlsx')), rBlock.data?.problems);
fs.rmSync(D('صغير.txt'), { recursive: true, force: true });
for (const f of fs.readdirSync(D())) if (!['صغير.txt'].includes(f)) fs.rmSync(D(f), { force: true });

// ============================================================== U) plan, exposure, binding, hidden side effects
console.log('--- U) plan');
await pg.query(`CREATE TABLE hr_synth_a (id text PRIMARY KEY, note text); CREATE TABLE hr_synth_b (id text PRIMARY KEY, a_id text NOT NULL REFERENCES hr_synth_a(id) ON DELETE CASCADE, note text);
  COMMENT ON TABLE hr_synth_a IS 'poms:backup=replace'; COMMENT ON TABLE hr_synth_b IS 'poms:backup=replace'`);
await pg.query("INSERT INTO hr_synth_a VALUES ('a1','x'),('a2','y'),('a3','z')"); await pg.query("INSERT INTO hr_synth_b VALUES ('b1','a1','p'),('b2','a2','q'),('b3','a3','r')");
const bU = await backup('plan');
await pg.query("DELETE FROM hr_synth_a WHERE id = 'a1'"); await pg.query("INSERT INTO hr_synth_a VALUES ('n1','new'),('n2','new')"); await pg.query("INSERT INTO hr_synth_b VALUES ('nb1','n1','new')");
const pU = await dry(bU.id); const ea = pU.exposure.find((x) => x.table === 'hr_synth_a'); const eb = pU.exposure.find((x) => x.table === 'hr_synth_b');
check('dry run: for each table it says how many rows exist now but will NOT after the restore (created after the backup) and how many will reappear', ea.currentRows === 4 && ea.backupRows === 3 && ea.willLose === 2 && ea.willAppear === 1 && eb.willLose === 1 && eb.willAppear === 1, [ea, eb]);
const empEx = pU.exposure.find((x) => x.table === 'employees'); check('…and for accounts how many will have role/title fields overwritten (passwords are never rolled back)', empEx.kind === 'merge' && typeof empEx.willOverwrite === 'number', empEx);
await pg.query("CREATE TABLE hr_synth_late (id text PRIMARY KEY, a_id text NOT NULL REFERENCES hr_synth_a(id) ON DELETE CASCADE)"); await pg.query("INSERT INTO hr_synth_late VALUES ('l1','a2')");
const pT1 = await dry(bU.id); check('collateral (a table created after the backup that depends on restored data) is listed in the dry run', pT1.collateral.some((c) => c.table === 'hr_synth_late' && c.effect === 'delete'), pT1.collateral);
await pg.query("CREATE TABLE hr_synth_late2 (id text PRIMARY KEY, a_id text NOT NULL REFERENCES hr_synth_a(id) ON DELETE CASCADE)"); await pg.query("INSERT INTO hr_synth_late2 VALUES ('m1','a3')");
const trackable = ['hr_synth_a', 'hr_synth_b', 'hr_synth_late', 'hr_synth_late2']; const fpBefore = await fingerprint(pg, trackable);
const stale = await restore(bU.id, { acceptPlan: pT1.planToken });
check('an acceptance is valid ONLY for the plan that was shown: something new appeared (another dependent table) → refused (409 restore_plan_changed), with the NEW plan token', stale.status === 409 && stale.data.code === 'restore_plan_changed' && stale.data.planToken !== pT1.planToken && stale.data.collateral.some((c) => c.table === 'hr_synth_late2'), stale.data);
check('…and nothing changed', diffFingerprints(fpBefore, await fingerprint(pg, trackable)).length === 0);
check('a made-up token is refused too', (await restore(bU.id, { acceptPlan: 'deadbeefdeadbeefdeadbeef' })).status === 409);
// hidden side effect: a trigger that wipes an unrelated table while the restore clears hr_synth_b
await pg.query(`CREATE TABLE hr_synth_unrelated (id text PRIMARY KEY); COMMENT ON TABLE hr_synth_unrelated IS 'poms:backup=replace'; INSERT INTO hr_synth_unrelated VALUES ('u1'),('u2');
  CREATE FUNCTION hr_synth_wipe() RETURNS trigger AS $$ BEGIN DELETE FROM hr_synth_unrelated; RETURN NULL; END $$ LANGUAGE plpgsql;
  CREATE TRIGGER hr_synth_wipe_t AFTER DELETE ON hr_synth_b FOR EACH STATEMENT EXECUTE FUNCTION hr_synth_wipe()`);
const pU2 = await dry(bU.id); const fpU = await fingerprint(pg, [...trackable, 'hr_synth_unrelated']);
const hidden = await restore(bU.id, { acceptPlan: pU2.planToken });
check('a change that the plan did not announce (a trigger wiping an unrelated table) makes the whole restore roll back: 409 «تغيير غير معروض», nothing changed anywhere', hidden.status === 409 && /تغيير غير معروض/.test(hidden.data.error ?? '') && diffFingerprints(fpU, await fingerprint(pg, [...trackable, 'hr_synth_unrelated'])).length === 0, [hidden.status, hidden.data, diffFingerprints(fpU, await fingerprint(pg, [...trackable, 'hr_synth_unrelated']))]);
await pg.query('DROP TRIGGER hr_synth_wipe_t ON hr_synth_b; DROP FUNCTION hr_synth_wipe(); DROP TABLE hr_synth_unrelated');
await pg.query(`CREATE FUNCTION hr_synth_swallow() RETURNS trigger AS $$ BEGIN RETURN NULL; END $$ LANGUAGE plpgsql; CREATE TRIGGER hr_synth_swallow_t BEFORE INSERT ON hr_synth_a FOR EACH ROW WHEN (NEW.id = 'a2') EXECUTE FUNCTION hr_synth_swallow()`);
const fpV = await fingerprint(pg, trackable); const swallowed = await restore(bU.id, { acceptPlan: (await dry(bU.id)).planToken });
check('a row silently swallowed during the restore (an unexplained shortfall) fails the verification: 500, everything rolled back, nothing changed', swallowed.status === 500 && /فشل التحقق|أُلغيت/.test(swallowed.data.error ?? '') && diffFingerprints(fpV, await fingerprint(pg, trackable)).length === 0, [swallowed.status, swallowed.data]);
await pg.query('DROP TRIGGER hr_synth_swallow_t ON hr_synth_a; DROP FUNCTION hr_synth_swallow()');
const okU = await restore(bU.id, { acceptPlan: (await dry(bU.id)).planToken });
check('with the CURRENT plan accepted the restore completes: backup state back, both collateral tables cleared as announced', okU.status === 200 && (await q('SELECT count(*)::int n FROM hr_synth_a'))[0].n === 3 && (await q("SELECT count(*)::int n FROM hr_synth_a WHERE id IN ('n1','n2')"))[0].n === 0 && (await q('SELECT count(*)::int n FROM hr_synth_late'))[0].n === 0 && (await q('SELECT count(*)::int n FROM hr_synth_late2'))[0].n === 0, okU.data?.error);
await pg.query('DROP TABLE hr_synth_late, hr_synth_late2, hr_synth_b, hr_synth_a');

// ============================================================== C) classification of new tables
console.log('--- C) classification');
await pg.query(`CREATE TABLE hr_synth_pol_ok (id text PRIMARY KEY, v text); COMMENT ON TABLE hr_synth_pol_ok IS 'poms:backup=replace';
  CREATE TABLE hr_synth_pol_secret (id text PRIMARY KEY, api_token text);
  CREATE TABLE hr_synth_pol_declared (id text PRIMARY KEY, api_token text); COMMENT ON TABLE hr_synth_pol_declared IS 'poms:backup=replace';
  CREATE TABLE hr_synth_pol_never (id text PRIMARY KEY, v text); COMMENT ON TABLE hr_synth_pol_never IS 'poms:backup=never';
  CREATE TABLE hr_synth_pol_device (id text PRIMARY KEY, device_id text); COMMENT ON TABLE hr_synth_pol_device IS 'poms:backup=never';
  CREATE TABLE hr_synth_pol_plain (id text PRIMARY KEY, v text)`);
for (const t of ['ok', 'secret', 'declared', 'never', 'device', 'plain']) await pg.query(`INSERT INTO hr_synth_pol_${t} (id) VALUES ('orig')`);
const bC = await backup('classification'); const vC = (await verify(bC.id)).data;
check('a table with secret-looking columns and NO declared policy is not backed up by default…', !('hr_synth_pol_secret' in vC.tables), Object.keys(vC.tables).filter((t) => t.startsWith('hr_synth_pol')));
check('…the backup says so: incomplete, naming the table and the column', vC.complete === false && vC.completeness.issues.some((i) => i.kind === 'tables_excluded_unclassified' && /hr_synth_pol_secret \(api_token\)/.test(i.detail)), vC.completeness);
check('declared tables follow their declaration: «replace» (even with a token column) is backed up, «never» is not', 'hr_synth_pol_ok' in vC.tables && 'hr_synth_pol_declared' in vC.tables && !('hr_synth_pol_never' in vC.tables) && !('hr_synth_pol_device' in vC.tables), Object.keys(vC.tables).filter((t) => t.startsWith('hr_synth_pol')));
check('an undeclared table WITHOUT sensitive columns is still backed up (a forgotten table must never mean lost data)', 'hr_synth_pol_plain' in vC.tables);
for (const t of ['ok', 'secret', 'declared', 'never', 'device', 'plain']) await pg.query(`UPDATE hr_synth_pol_${t} SET id = 'changed'`);
const rC = await restoreAccepted(bC.id);
const ids = {}; for (const t of ['ok', 'secret', 'declared', 'never', 'device', 'plain']) ids[t] = (await q(`SELECT id FROM hr_synth_pol_${t}`))[0].id;
check('restore returns ok / declared / plain to the backup state and NEVER touches the excluded tables (secret, never, device keep their current rows)', rC.status === 200 && ids.ok === 'orig' && ids.declared === 'orig' && ids.plain === 'orig' && ids.secret === 'changed' && ids.never === 'changed' && ids.device === 'changed', ids);
await pg.query("COMMENT ON TABLE hr_synth_pol_secret IS 'poms:backup=replace'"); const bC2 = await backup('declared now'); const vC2 = (await verify(bC2.id)).data;
check('once its module declares a policy the table enters the backup and the backup is complete', 'hr_synth_pol_secret' in vC2.tables && vC2.complete === true, vC2.completeness);
await pg.query('DROP TABLE hr_synth_pol_ok, hr_synth_pol_secret, hr_synth_pol_declared, hr_synth_pol_never, hr_synth_pol_device, hr_synth_pol_plain');

await pg.end(); const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
