// Backward compatibility: a backup FILE written by the previous release (format v1, hand-listed camelCase tables, produced by that release's own code) must still restore
// with the current code, exactly, and must NOT silently wipe the data of modules the old file never knew (Citizen 360, health, directory…): that is reported as collateral first.
//   node test-backup-v1.mjs seed   <base> <pg> <office> <state.json>     (against the OLD code)
//   node test-backup-v1.mjs verify <base> <pg> <office> <state.json>     (against the NEW code, same database and office folder)
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { diffFingerprints, fingerprint, loadCatalog, seedTables } from './lib/db-seed.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const [MODE, BASE, PGURL, , STATE] = process.argv.slice(2);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} [v1] ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 500)}` : ''}`); };
const api = async (method, p, body, token) => { const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined }); const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { status: r.status, data: d }; };
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const q = async (t, p) => (await pg.query(t, p)).rows;
// the tables the v1 format knows (employees / office_settings / chat_settings are merged by design)
const V1_REPLACE = ['secretariats', 'citizens', 'citizen_docs', 'ministries', 'requests', 'request_ministries', 'request_history', 'archive_docs', 'letter_templates', 'printed_docs', 'notifications', 'trash_items', 'whatsapp_groups', 'whatsapp_templates', 'chat_conversations', 'chat_members', 'chat_messages', 'chat_message_edits', 'chat_announcement_acks'];

if (MODE === 'seed') {
  const pass = crypto.randomBytes(8).toString('hex'); await api('POST', '/api/auth/setup-admin', { username: 'boss', password: pass, fullName: 'المدير القديم' });
  const token = (await api('POST', '/api/auth/login', { username: 'boss', password: pass })).data.token;
  const cat = await loadCatalog(pg); await seedTables(pg, cat, V1_REPLACE.filter((t) => t !== 'secretariats' || true), { rows: 3 });
  // the old format stores JavaScript dates (millisecond precision): make every timestamp of these tables millisecond-exact so the comparison is fair
  for (const t of V1_REPLACE) for (const c of cat.cols.get(t).filter((x) => x.type === 'timestamp with time zone')) await pg.query(`UPDATE "${t}" SET "${c.name}" = date_trunc('milliseconds', "${c.name}")`);
  const empty = []; for (const t of V1_REPLACE) if (Number((await q(`SELECT count(*)::int n FROM "${t}"`))[0].n) === 0) empty.push(t);
  check('the old release\'s database holds synthetic rows in every table it knows', empty.length === 0, empty);
  const bk = await api('POST', '/api/backups', { notes: 'نسخة من الإصدار السابق' }, token);
  check('the OLD code wrote a backup file', bk.status === 200 && !!bk.data.backup?.id, bk.data);
  fs.writeFileSync(STATE, JSON.stringify({ pass, backupId: bk.data.backup.id, fp: await fingerprint(pg, V1_REPLACE) }));
} else {
  const st = JSON.parse(fs.readFileSync(STATE, 'utf8')); const token = (await api('POST', '/api/auth/login', { username: 'boss', password: st.pass })).data.token;
  const ver = await api('POST', `/api/backups/${st.backupId}/verify`, {}, token);
  check('the NEW code reads and verifies the old file and reports it as format v1', ver.status === 200 && ver.data.verified === true && ver.data.formatVersion === 1 && V1_REPLACE.every((t) => t in ver.data.tables), [ver.status, ver.data?.formatVersion, Object.keys(ver.data?.tables ?? {}).length]);
  // data of modules the old file never knew about, created since (Citizen 360, health, directory, correspondence…)
  const cat = await loadCatalog(pg); const newer = cat.tables.filter((t) => !V1_REPLACE.includes(t) && !['employees', 'office_settings', 'chat_settings', 'account_recovery_keys'].includes(t) && !t.startsWith('dms_') && !t.startsWith('sys_') && !['sessions', 'audit_logs', 'backup_records', 'network_settings', 'search_settings'].includes(t));
  await seedTables(pg, cat, newer, { rows: 2 });
  const richCount = Number((await q('SELECT (SELECT count(*) FROM cz_profile) + (SELECT count(*) FROM health_requests) AS n'))[0].n);
  check('modules the old file never knew now hold data (Citizen 360 profile, health requests, …)', richCount >= 2, richCount);
  await pg.query("UPDATE citizens SET full_name = 'تعديل بعد النسخة'"); await pg.query('DELETE FROM chat_message_edits'); await pg.query('DELETE FROM chat_announcement_acks'); await pg.query('DELETE FROM chat_messages');
  const dry = await api('POST', `/api/backups/${st.backupId}/restore`, { dryRun: true }, token);
  const names = (dry.data.plan?.collateral ?? []).map((c) => c.table);
  check('dry run: restoring the OLD file would delete Citizen 360 / health data it does not contain — listed table by table, with row counts', dry.status === 200 && names.includes('cz_profile') && names.includes('health_requests') && dry.data.plan.collateral.every((c) => c.rows > 0), dry.data.plan?.collateral);
  const before = await fingerprint(pg, [...V1_REPLACE, 'cz_profile', 'health_requests']);
  const refused = await api('POST', `/api/backups/${st.backupId}/restore`, {}, token);
  check('without explicit acceptance the restore of the old file is REFUSED (409) — the silent wipe of the old implementation can no longer happen', refused.status === 409 && refused.data.code === 'restore_collateral', refused.data);
  check('…and nothing changed', diffFingerprints(before, await fingerprint(pg, [...V1_REPLACE, 'cz_profile', 'health_requests'])).length === 0);
  const ok = await api('POST', `/api/backups/${st.backupId}/restore`, { acceptPlan: dry.data.plan.planToken }, token);
  check('with explicit acceptance the old file restores', ok.status === 200 && ok.data.ok === true, ok.data);
  const wrong = diffFingerprints(st.fp, await fingerprint(pg, V1_REPLACE));
  check(`every table the old release knew is exactly as it was when the OLD code backed it up (${V1_REPLACE.length} tables, row-by-row) — camelCase→column conversion lost nothing`, wrong.length === 0, wrong);
  check('the accepted collateral (modules newer than the file) was cleared as announced and reported', Number((await q('SELECT count(*)::int n FROM cz_profile'))[0].n) === 0 && !!ok.data.verification?.report?.cleared?.cz_profile, ok.data.verification?.report?.cleared);
  check('the administrator is still signed in and a safety backup (v2) of the state before the restore exists', (await api('GET', '/api/auth/me', undefined, token)).status === 200 && (await q("SELECT count(*)::int n FROM backup_records WHERE backup_type = 'pre_restore'"))[0].n >= 1);
}
await pg.end(); const pass = results.filter(Boolean).length; console.log(`\n${MODE}: ${pass}/${results.length} passed`); process.exit(pass === results.length ? 0 : 1);
