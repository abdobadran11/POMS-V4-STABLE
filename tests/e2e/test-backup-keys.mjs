// The backup encryption key lives APART from the backups, and keys of older releases keep working. Synthetic data only. Run in two steps on the same database and office folder:
//   node test-backup-keys.mjs seed   <base> <pg> <office> <state.json> <keydir>    (PREVIOUS release, no key in the environment: it creates .system_db/.backup_key next to its backups)
//   node test-backup-keys.mjs verify <base> <pg> <office> <state.json> <keydir>    (CURRENT code, no BACKUP_ENCRYPTION_KEY, POMS_KEY_DIR=<keydir>)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const [MODE, BASE, PGURL, OFFICE, STATE, KEYDIR] = process.argv.slice(2);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} [keys] ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 500)}` : ''}`); };
const api = async (method, p, body, token) => { const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined }); const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { status: r.status, data: d }; };
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const q = async (t, p) => (await pg.query(t, p)).rows;
const legacyKey = path.join(OFFICE, '.system_db', '.backup_key'); const backupsDir = path.join(OFFICE, '.system_db', 'encrypted_backups'); const fileHash = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

if (MODE === 'seed') {
  const pass = crypto.randomBytes(8).toString('hex'); await api('POST', '/api/auth/setup-admin', { username: 'boss', password: pass, fullName: 'المدير' }); const T = (await api('POST', '/api/auth/login', { username: 'boss', password: pass })).data.token;
  await api('POST', '/api/citizens', { fullName: 'مواطن اصطناعي', nationalId: '29001010000055', phone: '01000000055', governorate: 'القاهرة', detailedAddress: 'اصطناعي', age: 40 }, T);
  const bk = await api('POST', '/api/backups', { notes: 'نسخة الإصدار السابق' }, T);
  check('the PREVIOUS release wrote a backup and its key file sits in .system_db next to the backups (the situation we are fixing)', bk.status === 200 && fs.existsSync(legacyKey) && fs.existsSync(backupsDir), bk.data);
  const file = path.join(OFFICE, bk.data.backup.relFilePath); check('…with the old envelope (POMSV4BK, no key id)', fs.readFileSync(file).subarray(0, 8).toString('ascii') === 'POMSV4BK');
  fs.writeFileSync(STATE, JSON.stringify({ pass, oldBackup: bk.data.backup.id, legacySha: fileHash(legacyKey), legacyMtime: fs.statSync(legacyKey).mtimeMs, legacyMode: fs.statSync(legacyKey).mode & 0o777 }));
} else {
  const st = JSON.parse(fs.readFileSync(STATE, 'utf8')); const T = (await api('POST', '/api/auth/login', { username: 'boss', password: st.pass })).data.token;
  check('before any new backup nothing was created in the key directory and the legacy key file is untouched', !fs.existsSync(KEYDIR) && fileHash(legacyKey) === st.legacySha);
  const vOld = await api('POST', `/api/backups/${st.oldBackup}/verify`, {}, T);
  check('a backup made by the previous release (old envelope, old key file) still opens: the legacy key is read from its old place', vOld.status === 200 && vOld.data.verified === true && vOld.data.formatVersion === 1 && vOld.data.key.source === 'legacy-file', vOld.data);
  check('…and it is reported as NOT separated (the screen can warn about old backups)', vOld.data.key.separatedFromBackups === false);
  const ks0 = (await api('GET', '/api/backups/key-status', undefined, T)).data;
  check('key status (never the key itself): new backups will use the key directory, separated from the backups', ks0.source === 'key-dir' && ks0.separatedFromBackups === true && typeof ks0.keyId === 'string' && !JSON.stringify(ks0).match(/[0-9a-f]{32}/), ks0);
  const bk = await api('POST', '/api/backups', { notes: 'نسخة جديدة' }, T); const nb = bk.data.backup;
  const newFile = path.join(OFFICE, nb.relFilePath); const raw = fs.readFileSync(newFile);
  check('a NEW backup is written with the new envelope that names its key (POMSV4K2 + key id)', bk.status === 200 && raw.subarray(0, 8).toString('ascii') === 'POMSV4K2' && /^[0-9a-f]{8}$/.test(raw.subarray(8, 16).toString('ascii')), raw.subarray(0, 16).toString('ascii'));
  const keyFiles = fs.existsSync(KEYDIR) ? fs.readdirSync(KEYDIR) : []; const keyFile = path.join(KEYDIR, keyFiles[0] ?? 'none');
  check('its key was created in the key directory OUTSIDE the office folder, owner-only (0600), and the file name matches the key id', keyFiles.length === 1 && keyFiles[0] === `backup-${raw.subarray(8, 16).toString('ascii')}.key` && (fs.statSync(keyFile).mode & 0o777) === 0o600 && !path.resolve(KEYDIR).startsWith(path.resolve(OFFICE)), keyFiles);
  check('the backups folder holds NO key material (only .pomsbak files)', fs.readdirSync(backupsDir).every((f) => f.endsWith('.pomsbak')) && !fs.readFileSync(newFile).includes(fs.readFileSync(keyFile)));
  check('the legacy key file was NOT moved, rewritten, re-created or deleted (same content, same modification time, same mode)', fs.existsSync(legacyKey) && fileHash(legacyKey) === st.legacySha && fs.statSync(legacyKey).mtimeMs === st.legacyMtime && (fs.statSync(legacyKey).mode & 0o777) === st.legacyMode);
  const vNew = await api('POST', `/api/backups/${nb.id}/verify`, {}, T);
  check('the new backup verifies, and reports its key as separated', vNew.status === 200 && vNew.data.verified === true && vNew.data.key.source === 'key-dir' && vNew.data.key.separatedFromBackups === true, vNew.data.key);
  check('the legacy key is NOT the key of the new backup (two different keys)', vNew.data.key.id !== vOld.data.key.id);
  // losing the key directory: the new backup cannot open (clear message), the old one still can
  const moved = `${KEYDIR}.away`; fs.renameSync(KEYDIR, moved);
  const vLost = await api('POST', `/api/backups/${nb.id}/verify`, {}, T);
  check('without the key directory the new backup is refused with a precise message naming the missing key id (it is not silently «corrupt»)', vLost.status === 409 && new RegExp(`backup-${raw.subarray(8, 16).toString('ascii')}\\.key`).test(vLost.data.error ?? '') && !/تالف/.test(vLost.data.error ?? ''), vLost.data);
  check('…while the old backup still opens with its legacy key', (await api('POST', `/api/backups/${st.oldBackup}/verify`, {}, T)).status === 200);
  const rLost = await api('POST', `/api/backups/${nb.id}/restore`, { dryRun: true }, T); check('…and a restore of the new backup is refused before anything changes', rLost.status === 409);
  fs.renameSync(moved, KEYDIR);
  check('putting the key directory back makes the new backup open again (the key is the only thing missing)', (await api('POST', `/api/backups/${nb.id}/verify`, {}, T)).status === 200);
  const dry = await api('POST', `/api/backups/${st.oldBackup}/restore`, { dryRun: true }, T); const rOld = await api('POST', `/api/backups/${st.oldBackup}/restore`, { acceptPlan: dry.data.plan?.planToken }, T);
  check('the old (v1, legacy-key) backup can still be RESTORED by the current code', rOld.status === 200 || (rOld.status === 409 && rOld.data.code === 'restore_collateral'), rOld.data);
  const nb2 = (await api('POST', '/api/backups', { notes: 'another' }, T)).data.backup;
  check('a second new backup reuses the same key (one key file, not one per backup)', fs.readdirSync(KEYDIR).length === 1 && fs.readFileSync(path.join(OFFICE, nb2.relFilePath)).subarray(8, 16).toString('ascii') === raw.subarray(8, 16).toString('ascii'));
  check('a damaged new backup is reported as damaged (not as a missing key)', await (async () => { const f = path.join(OFFICE, nb2.relFilePath); const b = fs.readFileSync(f); b[b.length - 3] ^= 0xff; fs.writeFileSync(f, b); const r = await api('POST', `/api/backups/${nb2.id}/verify`, {}, T); return r.status >= 400 && !/backup-[0-9a-f]{8}\.key/.test(r.data.error ?? ''); })());
}
await pg.end(); const n = results.filter(Boolean).length; console.log(`\n${MODE}: ${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
