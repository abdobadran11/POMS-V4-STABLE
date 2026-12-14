// Back-up of a server holding the organised archive, restored on ANOTHER machine (new database, new office folder, the archive-file mirror moved with the backup): folders, documents, versions,
// links, step journal and bookkeeping come back identical, the files are byte-exact, and the archive keeps working (an explicit run changes nothing).
//   node test-archive-structure-backup.mjs <baseA> <pgA> <officeA> <baseB> <pgB> <officeB> <state.json> <mirrorB>
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const [BASE_A, PG_A, OFFICE_A, BASE_B, PG_B, OFFICE_B, STATE, MIRROR_B] = process.argv.slice(2);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 500)}` : ''}`); };
const mk = (BASE) => async (method, p, body, token, raw = false) => { const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); if (raw) return { status: r.status, bytes: Buffer.from(await r.arrayBuffer()) }; const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { status: r.status, data: d }; };
const A = mk(BASE_A), B = mk(BASE_B);
const pgA = new Client({ connectionString: PG_A }); await pgA.connect(); const pgB = new Client({ connectionString: PG_B }); await pgB.connect();
const rows = async (pg, t, p) => (await pg.query(t, p)).rows;
const st = JSON.parse(fs.readFileSync(STATE, 'utf8')); const tokA = (await A('POST', '/api/auth/login', { username: st.user, password: st.pass })).data.token;
const passB = crypto.randomBytes(8).toString('hex'); await B('POST', '/api/auth/setup-admin', { username: 'localboss', password: passB, fullName: 'مدير الجهاز الجديد' }); const tokB = (await B('POST', '/api/auth/login', { username: 'localboss', password: passB })).data.token;
const TABLES = [['archive_items', 'kind, ref, folder_id, document_id, fingerprint, sha256, version, status'], ['request_steps', 'id, request_id, step_key, kind, label, details, actor_name, occurred_at'], ['dms_folders', 'id, parent_id, name, path, is_system'],
  ['dms_documents', 'id, archive_no, folder_id, folder_path, name, sha256, version, locked, status, title'], ['dms_versions', 'document_id, version, sha256, size, name'], ['dms_links', 'id, document_id, target_type, target_id, label'], ['dms_acl', 'id, folder_id, subject_type, subject, level']];
const snap = async (pg) => Object.fromEntries(await Promise.all(TABLES.map(async ([t, cols]) => [t, crypto.createHash('sha256').update(JSON.stringify(await rows(pg, `SELECT ${cols} FROM ${t} ORDER BY ${cols}`))).digest('hex') + ':' + (await rows(pg, `SELECT count(*)::int n FROM ${t}`))[0].n])));
const snapA = await snap(pgA);
check('machine A holds the organised archive (folders, documents, versions, links, step journal, bookkeeping)', ['archive_items', 'request_steps', 'dms_folders', 'dms_documents', 'dms_versions', 'dms_links'].every((t) => Number(snapA[t].split(':')[1]) > 20) && Number(snapA.dms_acl.split(':')[1]) >= 4, snapA);
const bk = await A('POST', '/api/backups', { notes: 'الأرشيف المنظّم' }, tokA); const BK = bk.data.backup?.id;
const ver = await A('POST', `/api/backups/${BK}/verify`, {}, tokA);
check('a backup is created and verified; archive_items and request_steps are inside it (replace policy), the archive files are in the mirror', bk.status === 200 && ver.data.verified === true && ver.data.tables?.archive_items > 0 && ver.data.tables?.request_steps > 0, ver.data);
const rec = (await rows(pgA, 'SELECT file_name, rel_file_path, size_bytes, checksum_sha256 FROM backup_records WHERE id = $1', [BK]))[0];
fs.mkdirSync(path.join(OFFICE_B, '.system_db', 'encrypted_backups'), { recursive: true }); fs.copyFileSync(path.join(OFFICE_A, rec.rel_file_path), path.join(OFFICE_B, rec.rel_file_path));
await pgB.query("INSERT INTO backup_records (id, backup_type, file_name, rel_file_path, size_bytes, checksum_sha256, encrypted, status, created_by_uid, created_by_name, notes) VALUES ('bk-from-a', 'manual', $1, $2, $3, $4, true, 'verified', 'x', 'x', 'من جهاز آخر')", [rec.file_name, rec.rel_file_path, rec.size_bytes, rec.checksum_sha256]);
const blobs = (await rows(pgA, 'SELECT sha256 FROM dms_blobs')).map((r) => r.sha256);
const refused = await B('POST', '/api/backups/bk-from-a/restore', {}, tokB);
check('without the archive-file mirror the restore on the new machine is REFUSED (422) and nothing is changed', refused.status === 422 && Number((await rows(pgB, 'SELECT count(*)::int n FROM dms_documents'))[0].n) === 0 && Number((await rows(pgB, 'SELECT count(*)::int n FROM archive_items'))[0].n) === 0, [refused.status, refused.data]);
fs.mkdirSync(MIRROR_B, { recursive: true }); fs.cpSync(path.join(OFFICE_A, '.system_db', 'dms_blob_backup'), MIRROR_B, { recursive: true });   // the operator moves the mirror with the backup
const ok = await B('POST', '/api/backups/bk-from-a/restore', {}, tokB);
check('restore on the new machine succeeds', ok.status === 200, [ok.status, ok.data?.error]);
const snapB = await snap(pgB);
check('every table of the organised archive on machine B equals machine A, row by row (hash + count)', JSON.stringify(snapA) === JSON.stringify(snapB), Object.keys(snapA).filter((k) => snapA[k] !== snapB[k]));
const same = blobs.every((sha) => { const f = path.join(OFFICE_B, '.system_db_dms', 'blobs', sha.slice(0, 2), sha.slice(2, 4), sha); return fs.existsSync(f) && crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex') === sha; });
check(`all ${blobs.length} archive files (every card version, step-log version, request PDF, daily document) arrived byte-exact`, same);
const card = (await rows(pgB, `SELECT d.id, d.sha256 FROM dms_documents d WHERE d.name = 'بطاقة البيانات.pdf' ORDER BY d.created_at LIMIT 1`))[0];
const content = await B('GET', `/api/dms/documents/${card.id}/content`, undefined, tokB, true);
check('a card opens on machine B (PDF bytes equal the stored SHA-256)', content.status === 200 && crypto.createHash('sha256').update(content.bytes).digest('hex') === card.sha256 && content.bytes.subarray(0, 4).toString() === '%PDF');
const oldV = (await rows(pgB, `SELECT v.sha256 FROM dms_versions v JOIN dms_documents d ON d.id = v.document_id WHERE d.name = 'سجل الخطوات.pdf' AND v.version = 1 LIMIT 1`))[0];
check('old versions of a step log are intact on machine B', oldV && fs.existsSync(path.join(OFFICE_B, '.system_db_dms', 'blobs', oldV.sha256.slice(0, 2), oldV.sha256.slice(2, 4), oldV.sha256)));
const roots = (await B('GET', '/api/dms/browse?view=folder&folder=root', undefined, tokB)).data.folders.map((f) => f.name);
check('the organised roots are browsable on machine B', ['المواطنون', 'الوزارات والجهات', 'الصادر', 'الوارد', 'السجل الأمني'].every((n) => roots.includes(n)), roots);
const run = await B('POST', '/api/archive-structure/run', { daily: false }, tokB);
check('an explicit run on machine B creates nothing and changes nothing (the bookkeeping came with the backup)', run.status === 200 && run.data.report.citizens + run.data.report.ministries + run.data.report.requests + run.data.report.submissions === 0 && JSON.stringify(await snap(pgB)) === JSON.stringify(snapA), run.data.report);
check('the append-only journal still refuses edits after the restore', await pgB.query(`UPDATE request_steps SET label = 'x'`).then(() => false, () => true));
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`); await pgA.end(); await pgB.end(); process.exit(results.every(Boolean) ? 0 : 1);
