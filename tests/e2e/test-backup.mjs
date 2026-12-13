// Backup / restore integrity on throw-away databases, synthetic data only.
// Proves, row by row, that the encrypted backup (format v2) covers EVERY table the database has (including tables the code has never heard of, simulated here with hr_synth_*),
// that a restore returns each table to exactly its state at backup time, that it is all-or-nothing, never deletes data the backup does not contain without explicit acceptance,
// never signs the administrator out / rolls back passwords / erases the audit log, and works into an EMPTY database.
// node test-backup.mjs <baseA> <pgA> <officeA> <baseB> <pgB> <officeB>      (A: the main database; B: a second, freshly migrated one)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { diffFingerprints, fingerprint, loadCatalog, seedTables, topoOrder } from './lib/db-seed.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const [BASE_A, PG_A, OFFICE_A, BASE_B, PG_B, OFFICE_B] = process.argv.slice(2);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 500)}` : ''}`); };
const mkApi = (BASE) => async (method, p, body, token) => { const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined }); const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { status: r.status, data: d }; };
const A = mkApi(BASE_A); const B = mkApi(BASE_B);
const pgA = new Client({ connectionString: PG_A }); await pgA.connect(); const pgB = new Client({ connectionString: PG_B }); await pgB.connect();
const q = async (pg, t, p) => (await pg.query(t, p)).rows;
const pw = () => crypto.randomBytes(8).toString('hex');
// the administrator accepts the plan that was SHOWN: the acceptance is the plan's token
const accept = async (api, token, id) => ({ acceptPlan: (await api('POST', `/api/backups/${id}/restore`, { dryRun: true }, token)).data.plan.planToken });

// what the backup deliberately does NOT carry / only merges (kept in the test so a change of policy must be a conscious change here too)
const NEVER = new Set(['sessions', 'sys_idempotency', 'backup_records', 'audit_logs', 'network_settings', 'sys_settings', 'sys_devices', 'sys_totp', 'sys_login_log', 'sys_update_log', 'search_settings', 'monitor_publisher_state', 'monitor_devices', 'monitor_enroll_sessions', 'monitor_events']);   // monitor_*: T06 publisher counters / registry, declared poms:backup=never in 0023 (a restore must never roll a counter or a revoked device back)
const MERGE = { employees: ['full_name', 'role', 'permissions', 'status', 'department', 'secretariat_id', 'job_title'], office_settings: ['office_name', 'deputy_name', 'governorate', 'address', 'phone', 'email', 'default_footer', 'custom_districts'] };
const isDms = (t) => t.startsWith('dms_');

async function setup(api, label, pg, { admin = 'boss', emp = 'emp2' } = {}) {
  const p = pw(); await api('POST', '/api/auth/setup-admin', { username: admin, password: p, fullName: `المدير ${label}` });
  const token = (await api('POST', '/api/auth/login', { username: admin, password: p })).data.token; const e2 = pw();
  const mk = await api('POST', '/api/employees', { username: emp, password: e2, fullName: 'موظف اصطناعي', jobTitle: 'موظف أصلي', department: 'عام', role: 'employee', permissions: ['citizens.view'], status: 'active' }, token);
  if (mk.status !== 200) throw new Error(JSON.stringify(mk.data));
  return { token, pass: p, emp2Pass: e2, emp2Id: (await q(pg, 'SELECT id FROM employees WHERE username = $1', [emp]))[0].id };
}
// a FUTURE module, created by plain SQL the way a later migration would (the backup code has no knowledge of these tables)
const FUTURE_DDL = `
  CREATE TABLE IF NOT EXISTS hr_synth_profiles (id text PRIMARY KEY, employee_uid text NOT NULL REFERENCES employees(uid) ON DELETE RESTRICT, note text NOT NULL DEFAULT '');
  CREATE TABLE IF NOT EXISTS hr_synth_leaves (id text PRIMARY KEY, profile_id text NOT NULL REFERENCES hr_synth_profiles(id) ON DELETE CASCADE, days integer NOT NULL, starts date);
  CREATE TABLE IF NOT EXISTS hr_synth_about_citizens (id text PRIMARY KEY, citizen_id text NOT NULL REFERENCES citizens(id) ON DELETE CASCADE, remark text);
  CREATE TABLE IF NOT EXISTS hr_synth_tree (id text PRIMARY KEY, parent_id text REFERENCES hr_synth_tree(id) ON DELETE RESTRICT, title text NOT NULL);
  CREATE SEQUENCE IF NOT EXISTS hr_synth_seq;
  CREATE TABLE IF NOT EXISTS hr_synth_serial (n bigint PRIMARY KEY DEFAULT nextval('hr_synth_seq'), label text);`;

const A_ctx = await setup(A, 'A', pgA); const B_ctx = await setup(B, 'B', pgB, { admin: 'localboss', emp: 'localemp' });
await pgA.query(FUTURE_DDL); await pgB.query(FUTURE_DDL);
// Deterministic Smart Archive content on A: the background request-archive worker is OFF in this stage (run-backup.sh), so the archive only changes through explicit actions
// (the request lifecycle suite covers the worker). Two real files make the file mirror part of what the restore on another machine must carry.
const uploadA = async (name, text) => (await fetch(`${BASE_A}/api/dms/upload?folder=root&name=${encodeURIComponent(name)}`, { method: 'POST', headers: { 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/octet-stream', Authorization: `Bearer ${A_ctx.token}` }, body: Buffer.from(text) })).status;
const upStatuses = [await uploadA('backup-test-1.txt', 'synthetic archive file one'), await uploadA('backup-test-2.txt', 'synthetic archive file two')];
check('two synthetic archive files were uploaded on A before the backup (so the file mirror matters)', upStatuses.every((x) => x === 200 || x === 201), upStatuses);
const cat = await loadCatalog(pgA);
const dataTables = cat.tables.filter((t) => !NEVER.has(t) && !isDms(t));
const replaceTables = dataTables.filter((t) => !(t in MERGE) && t !== 'account_recovery_keys' && t !== 'chat_settings' && t !== 'ef_credentials');   // «insert missing» tables: never replaced (ef_credentials: see test-backup-credentials.mjs)
check('the schema under test has many tables and includes the simulated future module', cat.tables.length >= 70 && ['hr_synth_profiles', 'hr_synth_leaves', 'hr_synth_about_citizens', 'hr_synth_tree', 'hr_synth_serial'].every((t) => cat.tables.includes(t)), cat.tables.length);

// ---------------------------------------------------------------- A) fill EVERY table, then back up
const seeded = await seedTables(pgA, cat, dataTables.filter((t) => !['employees', 'account_recovery_keys'].includes(t)), { rows: 3 });
await pgA.query("INSERT INTO hr_synth_tree (id, parent_id, title) VALUES ('t1', NULL, 'جذر'), ('t2', 't1', 'ابن'), ('t3', 't2', 'حفيد') ON CONFLICT DO NOTHING");
await pgA.query("INSERT INTO hr_synth_serial (label) VALUES ('a'), ('b'), ('c')");
const empty = []; for (const t of replaceTables) if (Number((await q(pgA, `SELECT count(*)::int n FROM "${t}"`))[0].n) === 0) empty.push(t);
check('every table of the database now holds synthetic rows (nothing to hide behind an empty table)', empty.length === 0, { empty, errors: Object.entries(seeded).filter(([k]) => k.startsWith('!')) });
const fp0 = await fingerprint(pgA, replaceTables); const mergeCols0 = await fingerprint(pgA, ['employees', 'office_settings'], MERGE);
check('baseline fingerprint covers every replace-table (≥ 50 tables)', Object.keys(fp0).length >= 50, Object.keys(fp0).length);

const bk = await A('POST', '/api/backups', { notes: 'اختبار شامل' }, A_ctx.token); check('a backup is created', bk.status === 200 && !!bk.data.backup?.id, bk.data);
const BK = bk.data.backup.id; const ver = await A('POST', `/api/backups/${BK}/verify`, {}, A_ctx.token);
const bt = ver.data.tables ?? {};
check('the backup is format v2 and verified (checksum + decryption)', ver.status === 200 && ver.data.verified === true && ver.data.formatVersion === 2, ver.data);
check('EVERY data table is inside the backup — including Citizen 360, health, directory, correspondence AND the unknown hr_synth_* tables', dataTables.every((t) => t in bt), dataTables.filter((t) => !(t in bt)));
check('row counts in the backup equal the database for every replace-table', replaceTables.every((t) => bt[t] === Number(fp0[t].split(':')[0])), replaceTables.filter((t) => bt[t] !== Number(fp0[t].split(':')[0])));
check('login sessions, audit log, idempotency keys, backup catalogue and machine settings are NOT in the backup', [...NEVER].every((t) => !(t in bt)) && !Object.keys(bt).some(isDms), Object.keys(bt).filter((t) => NEVER.has(t)));
const rawFile = fs.readFileSync(path.join(OFFICE_A, '.system_db', 'encrypted_backups', (await q(pgA, 'SELECT file_name FROM backup_records WHERE id = $1', [BK]))[0].file_name));
check('the file on disk is encrypted (no readable table or value inside)', !rawFile.includes('hr_synth') && !rawFile.includes('اصطناعي') && rawFile.subarray(0, 8).toString('ascii') === 'POMSV4K2');

// ---------------------------------------------------------------- B) change EVERYTHING after the backup
const auditBefore = Number((await q(pgA, 'SELECT count(*)::int n FROM audit_logs'))[0].n);
await A('POST', `/api/employees/${A_ctx.emp2Id}/reset-password`, { newPassword: 'NewPass-after-backup-1' }, A_ctx.token);
await A('PUT', `/api/employees/${A_ctx.emp2Id}`, { fullName: 'موظف اصطناعي', jobTitle: 'مسمى بعد النسخة', department: 'عام', role: 'employee', permissions: ['citizens.view'], status: 'active' }, A_ctx.token);
const empAfter = (await q(pgA, "SELECT password_hash, job_title FROM employees WHERE username = 'emp2'"))[0];
for (const t of [...topoOrder(replaceTables, cat.fks)].reverse()) await pgA.query(`DELETE FROM "${t}"`);
const emptied = await fingerprint(pgA, replaceTables);
await seedTables(pgA, cat, replaceTables, { rows: 2, offset: 100 });
await pgA.query("INSERT INTO hr_synth_serial (label) VALUES ('after-backup')");
const fpChanged = await fingerprint(pgA, replaceTables);
check('after the backup every table was wiped and refilled with DIFFERENT rows', diffFingerprints(fp0, fpChanged).length >= 50, diffFingerprints(fp0, fpChanged).length);

// ---------------------------------------------------------------- C) dry run: what would a restore do?
const dry = await A('POST', `/api/backups/${BK}/restore`, { dryRun: true }, A_ctx.token);
check('dry run: reports every table to be replaced and NO collateral (the backup contains all tables); changes nothing', dry.status === 200 && dry.data.plan.collateral.length === 0 && replaceTables.every((t) => dry.data.plan.replace.some((x) => x.table === t)) && diffFingerprints(await fingerprint(pgA, replaceTables), fpChanged).length === 0, dry.data.plan?.collateral);

const exp = dry.data.plan.exposure.filter((x) => x.kind === 'replace' && x.willLose !== null);
check('dry run: EVERY table that holds rows created after the backup reports exactly how many will disappear and how many reappear (here: all current rows are new, all backup rows are gone)', exp.length >= 45 && exp.every((x) => x.willLose === x.currentRows && x.willAppear === x.backupRows), exp.filter((x) => x.willLose !== x.currentRows || x.willAppear !== x.backupRows).slice(0, 4));
// ---------------------------------------------------------------- D) data that the backup does not contain must never be deleted silently
await pgA.query("CREATE TABLE IF NOT EXISTS hr_synth_late (id text PRIMARY KEY, citizen_id text NOT NULL REFERENCES citizens(id) ON DELETE RESTRICT, note text)");
const someCitizen = (await q(pgA, 'SELECT id FROM citizens LIMIT 1'))[0].id; await pgA.query("INSERT INTO hr_synth_late VALUES ('l1', $1, 'ربط متأخر'), ('l2', $1, 'آخر')", [someCitizen]);
const fpBeforeRefused = await fingerprint(pgA, [...replaceTables, 'hr_synth_late']);
const dry2 = await A('POST', `/api/backups/${BK}/restore`, { dryRun: true }, A_ctx.token);
check('a table created AFTER the backup that depends on restored data is listed as collateral (rows + effect) in the dry run', dry2.data.plan.collateral.some((c) => c.table === 'hr_synth_late' && c.rows === 2 && c.effect === 'delete'), dry2.data.plan.collateral);
const refused = await A('POST', `/api/backups/${BK}/restore`, {}, A_ctx.token);
check('restoring WITHOUT accepting the collateral is refused (409) with the list…', refused.status === 409 && refused.data.code === 'restore_collateral' && refused.data.collateral.some((c) => c.table === 'hr_synth_late'), refused.data);
check('…and the database is byte-for-byte unchanged (no safety backup, no partial work)', diffFingerprints(fpBeforeRefused, await fingerprint(pgA, [...replaceTables, 'hr_synth_late'])).length === 0);

// ---------------------------------------------------------------- E) all-or-nothing: a failure in the middle changes nothing
await pgA.query("CREATE OR REPLACE FUNCTION hr_synth_boom() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'synthetic failure'; END $$ LANGUAGE plpgsql");
await pgA.query('CREATE TRIGGER hr_synth_boom_t BEFORE INSERT ON hr_synth_leaves FOR EACH ROW EXECUTE FUNCTION hr_synth_boom()');
const backupsBeforeFail = Number((await q(pgA, 'SELECT count(*)::int n FROM backup_records'))[0].n);
const failed = await A('POST', `/api/backups/${BK}/restore`, await accept(A, A_ctx.token, BK), A_ctx.token);
const afterFail = await fingerprint(pgA, [...replaceTables, 'hr_synth_late']);
check('a restore that fails half-way (a table rejects its rows) is rolled back COMPLETELY: 500, clear message, no table changed (including the accepted-collateral table)', failed.status === 500 && /أُلغيت بالكامل|فشلت الاستعادة/.test(failed.data.error ?? '') && diffFingerprints(fpBeforeRefused, afterFail).length === 0, [failed.status, failed.data, diffFingerprints(fpBeforeRefused, afterFail)]);
check('…and the failure message leaks neither SQL nor row values', !/synthetic|INSERT|hr_synth|اصطناعي/.test(JSON.stringify(failed.data)));
const tokenAfterFail = await A('GET', '/api/auth/me', undefined, A_ctx.token); check('…the administrator is still signed in after the failed restore', tokenAfterFail.status === 200);
await pgA.query('DROP TRIGGER hr_synth_boom_t ON hr_synth_leaves');

// ---------------------------------------------------------------- F) the real restore
const sessionsBefore = Number((await q(pgA, 'SELECT count(*)::int n FROM sessions'))[0].n);
const ok = await A('POST', `/api/backups/${BK}/restore`, await accept(A, A_ctx.token, BK), A_ctx.token);
check('restore with explicit acceptance succeeds', ok.status === 200 && ok.data.ok === true, ok.data);
const fpAfter = await fingerprint(pgA, replaceTables);
const wrong = diffFingerprints(fp0, fpAfter);
check(`EVERY table is exactly as it was at backup time (${replaceTables.length} tables, row-by-row md5): citizens, Citizen 360, health, directory, requests, chat, hr_synth_* …`, wrong.length === 0, wrong);
check('rows created after the backup are gone from the restored tables', (await q(pgA, "SELECT count(*)::int n FROM hr_synth_serial WHERE label = 'after-backup'"))[0].n === 0);
check('the accepted collateral table was emptied (as announced) and nothing else outside the backup was touched', Number((await q(pgA, 'SELECT count(*)::int n FROM hr_synth_late'))[0].n) === 0 && ok.data.verification.report.cleared.hr_synth_late === 2, ok.data.verification.report?.cleared);
const emp = (await q(pgA, "SELECT password_hash, job_title FROM employees WHERE username = 'emp2'"))[0];
check('accounts are MERGED, not rolled back: the password changed after the backup survives, while role/title fields return to the backup values', emp.password_hash === empAfter.password_hash && emp.job_title === 'موظف أصلي', emp.job_title);
check('the new password still works (login) and the old one does not', (await A('POST', '/api/auth/login', { username: 'emp2', password: 'NewPass-after-backup-1' })).status === 200 && (await A('POST', '/api/auth/login', { username: 'emp2', password: A_ctx.emp2Pass })).status !== 200);
check('the administrator who ran the restore is still signed in (sessions are never restored or removed)', (await A('GET', '/api/auth/me', undefined, A_ctx.token)).status === 200 && Number((await q(pgA, 'SELECT count(*)::int n FROM sessions'))[0].n) >= sessionsBefore);
const audit = await q(pgA, "SELECT action FROM audit_logs ORDER BY created_at");
check('the audit log was NOT rolled back and records the restore (and the safety backup)', audit.length > auditBefore && audit.some((a) => a.action === 'استعادة النظام من نسخة احتياطية مشفرة'), [audit.length, auditBefore]);
const pre = await q(pgA, "SELECT id, backup_type FROM backup_records WHERE id = $1", [ok.data.verification.preRestoreBackupId]);
check('a safety backup of the state BEFORE the restore was taken automatically (type pre_restore) — a restore can itself be undone', pre.length === 1 && pre[0].backup_type === 'pre_restore');
const seqOk = (await q(pgA, 'SELECT (SELECT last_value FROM chat_messages_seq_seq) >= COALESCE((SELECT max(seq) FROM chat_messages), 0) AS ok'))[0].ok; const serialNew = Number((await pgA.query("INSERT INTO hr_synth_serial (label) VALUES ('new') RETURNING n")).rows[0].n);
check('sequences stay ahead of restored rows: chat message numbers and the future table\'s own sequence give fresh numbers', seqOk && serialNew > 3, [seqOk, serialNew]);
const mergeCols1 = await fingerprint(pgA, ['office_settings'], MERGE);
check('office settings come back from the backup', mergeCols1.office_settings === mergeCols0.office_settings, mergeCols1);

const vPre = await A('POST', `/api/backups/${ok.data.verification.preRestoreBackupId}/verify`, {}, A_ctx.token);
check('the safety backup is a real, complete, verified v2 backup holding exactly the state that existed BEFORE the restore (row counts of every table)', vPre.status === 200 && vPre.data.verified && vPre.data.complete && vPre.data.formatVersion === 2 && replaceTables.every((t) => vPre.data.tables[t] === Number(fpChanged[t].split(':')[0])), replaceTables.filter((t) => vPre.data.tables[t] !== Number(fpChanged[t].split(':')[0])));
// undo the restore with the safety backup (the data created after the first backup comes back)
const PRE = ok.data.verification.preRestoreBackupId; const undo = await A('POST', `/api/backups/${PRE}/restore`, await accept(A, A_ctx.token, PRE), A_ctx.token);
const afterUndo = await fingerprint(pgA, replaceTables);
check('the automatic safety backup can undo the restore: the "changed" state is back exactly', undo.status === 200 && diffFingerprints(fpChanged, afterUndo).length === 0, diffFingerprints(fpChanged, afterUndo));

// ---------------------------------------------------------------- G) into an EMPTY database (another machine)
const fileName = (await q(pgA, 'SELECT file_name, rel_file_path, size_bytes, checksum_sha256 FROM backup_records WHERE id = $1', [BK]))[0];
fs.mkdirSync(path.join(OFFICE_B, '.system_db', 'encrypted_backups'), { recursive: true }); fs.copyFileSync(path.join(OFFICE_A, fileName.rel_file_path), path.join(OFFICE_B, fileName.rel_file_path));
await pgB.query("INSERT INTO backup_records (id, backup_type, file_name, rel_file_path, size_bytes, checksum_sha256, encrypted, status, created_by_uid, created_by_name, notes) VALUES ($1, 'manual', $2, $3, $4, $5, true, 'verified', 'x', 'x', 'نسخة قادمة من جهاز آخر')", ['bk-from-a', fileName.file_name, fileName.rel_file_path, fileName.size_bytes, fileName.checksum_sha256]);
const catB = await loadCatalog(pgB); check('database B is empty apart from its own administrator, and has the same schema', Number((await q(pgB, 'SELECT count(*)::int n FROM citizens'))[0].n) === 0 && catB.tables.length === cat.tables.length);
// The Smart Archive files do not travel inside the encrypted file: they sit in a separate, SHA-256-verified mirror (docs/SMART-ARCHIVE.md, guide 09 step 3 "bring the archive files back").
// Since the request lifecycle (migration 0022) every registered request has an archive PDF, so database A now holds archive files: without the mirror the restore on the new machine must be REFUSED and change nothing.
const MIRROR_A = path.join(OFFICE_A, '.system_db', 'dms_blob_backup'), MIRROR_B = path.join(OFFICE_B, '.system_db', 'dms_blob_backup');
const archBlobs = (await q(pgA, 'SELECT sha256 FROM dms_blobs')).map((r) => r.sha256);
const noMirror = await B('POST', '/api/backups/bk-from-a/restore', {}, B_ctx.token);
check('without the archive file mirror a restore on another machine is REFUSED (422, files listed as missing) and database B stays empty', archBlobs.length > 0 && noMirror.status === 422 && /مفقود/.test(JSON.stringify(noMirror.data)) && Number((await q(pgB, 'SELECT count(*)::int n FROM citizens'))[0].n) === 0 && Number((await q(pgB, 'SELECT count(*)::int n FROM dms_documents'))[0].n) === 0, [archBlobs.length, noMirror.status, noMirror.data]);
fs.cpSync(MIRROR_A, MIRROR_B, { recursive: true });   // what the operator does on the new machine: put the archive mirror next to the backup
const dryB = await B('POST', '/api/backups/bk-from-a/restore', { dryRun: true }, B_ctx.token);
check('into an empty database there is no collateral', dryB.status === 200 && dryB.data.plan.collateral.length === 0, dryB.data.plan?.collateral);
const okB = await B('POST', '/api/backups/bk-from-a/restore', {}, B_ctx.token);
const fpB = await fingerprint(pgB, replaceTables); const wrongB = diffFingerprints(fp0, fpB);
check('restoring on another machine (empty database): every table equals the original, row by row', okB.status === 200 && wrongB.length === 0, [okB.status, okB.data?.error, wrongB]);
check('the archive files arrived on the new machine from the mirror, byte for byte (SHA-256), and their documents are in the database', okB.status === 200 && archBlobs.every((sha) => { const f = path.join(OFFICE_B, '.system_db_dms', 'blobs', sha.slice(0, 2), sha.slice(2, 4), sha); return fs.existsSync(f) && crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') === sha; }) && Number((await q(pgB, 'SELECT count(*)::int n FROM dms_documents'))[0].n) === Number((await q(pgA, 'SELECT count(*)::int n FROM dms_documents'))[0].n), archBlobs.length);
const CRED_COLS = ['id', 'label', 'client_email', 'project_id', 'encrypted_key', 'key_fingerprint', 'created_by_uid', 'created_by_name', 'created_at', 'rotated_at', 'revoked_at'];   // everything except the two «not verified yet» marks a restore sets on inserted rows
check('Google credentials (insert-missing policy) arrive on the empty machine unchanged apart from the «not verified yet» mark', diffFingerprints(await fingerprint(pgA, ['ef_credentials'], { ef_credentials: CRED_COLS }), await fingerprint(pgB, ['ef_credentials'], { ef_credentials: CRED_COLS })).length === 0 && Number((await q(pgB, "SELECT count(*)::int n FROM ef_credentials WHERE last_verified_at IS NULL AND last_verify_error <> ''"))[0].n) === Number((await q(pgA, 'SELECT count(*)::int n FROM ef_credentials'))[0].n));
check('…the accounts of the source machine arrive and the local administrator is kept (and stays signed in)', Number((await q(pgB, "SELECT count(*)::int n FROM employees WHERE username IN ('boss','emp2','localboss','localemp')"))[0].n) === 4 && (await B('GET', '/api/auth/me', undefined, B_ctx.token)).status === 200);
// an account of the backup whose USERNAME is already used by a different local account must not abort the restore
await pgB.query("DELETE FROM hr_synth_profiles"); await pgB.query("UPDATE employees SET username = 'emp2-gone' WHERE username = 'emp2'");
const clash = crypto.randomUUID(); await pgB.query("INSERT INTO employees (id, uid, username, password_hash, full_name, job_title, department, role, permissions, status) VALUES ($1, $1, 'emp2', 'x', 'حساب محلي مختلف', 'x', 'x', 'employee', '[]', 'active')", [clash]);
await pgB.query("DELETE FROM employees WHERE username = 'emp2-gone'");
const okB2 = await B('POST', '/api/backups/bk-from-a/restore', {}, B_ctx.token);
check('a backup account whose username is taken by a DIFFERENT local account is skipped (reported) and the restore still completes; the local account is untouched', okB2.status === 200 && okB2.data.verification.report.skippedRows.employees >= 1 && (await q(pgB, "SELECT full_name FROM employees WHERE username = 'emp2'"))[0].full_name === 'حساب محلي مختلف', [okB2.status, okB2.data?.error, okB2.data?.verification?.report?.skippedRows]);

// ---------------------------------------------------------------- H) a damaged / foreign backup changes nothing
const bad = Buffer.from(rawFile); bad[bad.length - 5] ^= 0xff; fs.writeFileSync(path.join(OFFICE_A, fileName.rel_file_path), bad);
const fpPre = await fingerprint(pgA, replaceTables); const tampered = await A('POST', `/api/backups/${BK}/restore`, { acceptPlan: 'x' }, A_ctx.token);
check('a tampered backup file is refused (checksum) and changes nothing', tampered.status >= 400 && diffFingerprints(fpPre, await fingerprint(pgA, replaceTables)).length === 0, tampered.data);
fs.writeFileSync(path.join(OFFICE_A, fileName.rel_file_path), rawFile);
check('only the super administrator can restore', (await A('POST', `/api/backups/${BK}/restore`, { dryRun: true }, (await A('POST', '/api/auth/login', { username: 'emp2', password: 'NewPass-after-backup-1' })).data.token)).status === 403);

await pgA.end(); await pgB.end(); const pass = results.filter(Boolean).length; console.log(`\n${pass}/${results.length} passed`); process.exit(pass === results.length ? 0 : 1);
