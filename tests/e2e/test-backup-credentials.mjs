// Restore of Google service-account credentials (ef_credentials, policy «insertMissing»), synthetic keys + a local Google mock only. Nothing real, nothing leaves the machine.
//   a) master key PRESENT (same vault key as when the backup was made): a credential rotated since the backup is NOT replaced, a revoked one is NOT resurrected, a newer one is NOT deleted,
//      a credential missing now comes back (flagged «not verified yet», verifies fine), and a form that pointed at it is linked again;
//   b) a LOCAL account for the same Google e-mail under another id is never merged or overwritten (both rows stay, the local one untouched);
//   c) master key ABSENT (other machine / lost key file): the rows arrive, the restore does NOT claim they work — verification says «upload the key again», the re-upload fixes it,
//      and a local credential sealed with the NEW key survives the restore untouched.
// node test-backup-credentials.mjs a|b <base> <pg-url> <mock-url> <state.json>
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { mkSa } from './lib/eforms-fixtures.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const [PHASE, BASE, PGURL, MOCK, STATE] = process.argv.slice(2);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 500)}` : ''}`); };
const api = async (method, p, body, token) => { const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined }); const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { status: r.status, data: d, raw: t }; };
const mock = async (op, body = {}) => fetch(`${MOCK}/__ctl/${op}`, { method: 'POST', body: JSON.stringify(body) }).then((r) => r.json());
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const q = async (t, p) => (await pg.query(t, p)).rows;
const login = async (u, p) => (await api('POST', '/api/auth/login', { username: u, password: p })).data?.token;
const cred = async (id) => (await q('SELECT * FROM ef_credentials WHERE id = $1', [id]))[0];
const verifyCred = async (T, id) => (await api('POST', `/api/eforms/credentials/${id}/verify`, {}, T)).data;
const addCred = async (T, label, sa) => { await mock('account', { email: sa.email, publicKeyPem: sa.pub }); const r = await api('POST', '/api/eforms/credentials', { label, keyJson: sa.json }, T); if (r.status !== 200) throw new Error(`add ${label}: ${r.raw}`); return r.data.id; };
const dry = async (T, id) => (await api('POST', `/api/backups/${id}/restore`, { dryRun: true }, T)).data.plan;
const restoreAccepted = async (T, id) => { const plan = await dry(T, id); return { plan, res: await api('POST', `/api/backups/${id}/restore`, { acceptPlan: plan.planToken }, T) }; };
const noKeyLeak = (s) => !/PRIVATE KEY|private_key|encrypted_key/.test(s);

if (PHASE === 'a') {
  const pass = crypto.randomBytes(8).toString('hex'); await api('POST', '/api/auth/setup-admin', { username: 'boss', password: pass, fullName: 'المدير' }); const A = await login('boss', pass);
  const mp = crypto.randomBytes(8).toString('hex');
  const mk = await api('POST', '/api/employees', { username: 'mgr', password: mp, fullName: 'مدير الاستمارات', jobTitle: 'موظف', department: 'عام', role: 'employee', permissions: ['eforms.manage'], status: 'active' }, A); if (mk.status !== 200) throw new Error(mk.raw);
  const M = await login('mgr', mp); await mock('reset');
  const SA = { c1: mkSa('cred-one@poms-test.iam.gserviceaccount.com'), c1r: mkSa('cred-one-rotated@poms-test.iam.gserviceaccount.com'), c2: mkSa('cred-revoked@poms-test.iam.gserviceaccount.com'), c3: mkSa('cred-newer@poms-test.iam.gserviceaccount.com'), c4: mkSa('cred-lost@poms-test.iam.gserviceaccount.com'), c4b: mkSa('cred-lost@poms-test.iam.gserviceaccount.com') };
  await mock('account', { email: SA.c1r.email, publicKeyPem: SA.c1r.pub });
  const C1 = await addCred(M, 'الحساب الأول', SA.c1); const C2 = await addCred(M, 'سيُلغى', SA.c2); const C4 = await addCred(M, 'سيُحذف', SA.c4);
  await q(`INSERT INTO ef_forms (id, type_id, name, credential_id, spreadsheet_id, sheet_title) VALUES ('f_cred_link', 'ef_type_graduates', 'استمارة اختبار', $1, 'SHEET${'x'.repeat(30)}', 'Form Responses 1')`, [C4]);
  console.log('--- a) master key present');
  const before = { c1: await cred(C1), c4: await cred(C4) };
  const b1 = (await api('POST', '/api/backups', { notes: 'credentials' }, A)).data.backup; check('a backup that contains Google credentials is created (their sealed keys are in it, plaintext keys never are)', !!b1?.id && b1.status !== 'failed', b1);
  const bkRaw = fs.readFileSync(`${process.env.POMS_TEST_OFFICE}/${b1.relFilePath}`); check('the backup file is encrypted: no key material, e-mail or label of any credential is readable inside', !bkRaw.includes('PRIVATE KEY') && !bkRaw.includes('cred-lost@poms-test') && !bkRaw.includes('سيُحذف'));
  // what happens AFTER the backup
  const rot = await api('PUT', `/api/eforms/credentials/${C1}/key`, { keyJson: SA.c1r.json }, M); check('after the backup the first account is ROTATED to a new key (valid at Google)', rot.status === 200 && rot.data.verify?.ok === true, rot.data);
  await api('DELETE', `/api/eforms/credentials/${C2}`, undefined, M);
  await q('DELETE FROM ef_credentials WHERE id = $1', [C4]);
  const C3 = await addCred(M, 'أحدث من النسخة', SA.c3);
  const afterMut = { c1: await cred(C1), c2: await cred(C2), c3: await cred(C3) };
  check('sanity: c1 was rotated, c2 revoked with its sealed key destroyed, c4 gone (its form lost the link), c3 is new', afterMut.c1.key_fingerprint !== before.c1.key_fingerprint && afterMut.c2.revoked_at && afterMut.c2.encrypted_key === '' && !(await cred(C4)) && (await q("SELECT credential_id FROM ef_forms WHERE id = 'f_cred_link'"))[0].credential_id === null);
  const plan = await dry(A, b1.id); const ex = plan.exposure.find((e) => e.table === 'ef_credentials');
  check('the dry run shows ef_credentials as «insert only what is missing»: it will lose NOTHING and says how many current rows are kept as they are', ex && ex.kind === 'insertMissing' && ex.willLose === 0 && ex.keepExisting === 2, ex);
  const { res } = await restoreAccepted(A, b1.id);
  check('the restore succeeds completely (no problems)', res.status === 200 && res.data.outcome === 'restored' && res.data.complete === true && !(res.data.problems?.length), res.data);
  check('the restore answer carries no key material', noKeyLeak(res.raw));
  const now = { c1: await cred(C1), c2: await cred(C2), c3: await cred(C3), c4: await cred(C4) };
  check('the account rotated since the backup is NOT replaced by the older key (same sealed key, fingerprint, verification time)', now.c1.encrypted_key === afterMut.c1.encrypted_key && now.c1.key_fingerprint === afterMut.c1.key_fingerprint && String(now.c1.last_verified_at) === String(afterMut.c1.last_verified_at) && now.c1.rotated_at, [now.c1.key_fingerprint, afterMut.c1.key_fingerprint]);
  check('…and it still signs in with its CURRENT key', (await verifyCred(M, C1)).ok === true);
  check('an account revoked after the backup is NOT resurrected (still revoked, sealed key still destroyed)', now.c2.revoked_at && now.c2.encrypted_key === '');
  check('an account created after the backup is NOT deleted and stays valid', !!now.c3 && now.c3.encrypted_key === afterMut.c3.encrypted_key && (await verifyCred(M, C3)).ok === true);
  check('an account missing now comes back from the backup with its sealed key, flagged «not verified yet» with an explicit note', now.c4 && now.c4.encrypted_key === before.c4.encrypted_key && now.c4.last_verified_at === null && /مستعاد/.test(now.c4.last_verify_error) && now.c4.revoked_at === null, now.c4);
  check('the form that used it is linked to it again', (await q("SELECT credential_id FROM ef_forms WHERE id = 'f_cred_link'"))[0]?.credential_id === C4);
  const v4 = await verifyCred(M, C4); check('with the vault key present the restored account verifies at once and the note is cleared', v4.ok === true && (await cred(C4)).last_verify_error === '' && (await cred(C4)).last_verified_at !== null, v4);
  check('the credentials list API shows 4 accounts and never a key', (await api('GET', '/api/eforms/credentials', undefined, M)).data.items.length === 4 && noKeyLeak((await api('GET', '/api/eforms/credentials', undefined, M)).raw));

  console.log('--- b) a local account for the same Google e-mail');
  const b2 = (await api('POST', '/api/backups', { notes: 'state two' }, A)).data.backup;
  await q('DELETE FROM ef_credentials WHERE id = $1', [C4]);
  await mock('account', { email: SA.c4b.email, publicKeyPem: SA.c4b.pub });   // the e-mail is re-used by a NEW local account (a fresh key of the same Google account)
  const C4B = await addCred(M, 'أُضيف محليًا بدل المحذوف', SA.c4b); const localBefore = await cred(C4B);
  const r2 = await restoreAccepted(A, b2.id);
  const rows = await q('SELECT id, label FROM ef_credentials WHERE client_email = $1 ORDER BY created_at', [SA.c4.email]); const localAfter = await cred(C4B);
  check('the restore succeeds and BOTH rows exist side by side: the backup\'s row is inserted, nothing is merged and no row is overwritten', r2.res.status === 200 && r2.res.data.outcome === 'restored' && rows.length === 2 && rows.some((r) => r.id === C4) && rows.some((r) => r.id === C4B), [r2.res.data, rows]);
  check('the LOCAL account is byte-for-byte what it was (key, fingerprint, verification state) and still works', localAfter.encrypted_key === localBefore.encrypted_key && localAfter.key_fingerprint === localBefore.key_fingerprint && String(localAfter.last_verified_at) === String(localBefore.last_verified_at) && (await verifyCred(M, C4B)).ok === true);
  check('the restored duplicate is flagged «not verified yet» (so the screen asks the administrator to check it)', (await cred(C4)).last_verified_at === null && /مستعاد/.test((await cred(C4)).last_verify_error));
  fs.writeFileSync(STATE, JSON.stringify({ b2: b2.id, C1, C2, C3, C4, C4B, passA: pass, mgrPass: mp, c1rJson: SA.c1r.json, c1rEmail: SA.c1r.email }));
}

if (PHASE === 'b') {
  const S = JSON.parse(fs.readFileSync(STATE, 'utf8')); const A = await login('boss', S.passA); const M = await login('mgr', S.mgrPass);
  console.log('--- c) master key ABSENT (another vault key: other machine or lost key file)');
  const SAL = mkSa('cred-local-new@poms-test.iam.gserviceaccount.com'); await mock('account', { email: SAL.email, publicKeyPem: SAL.pub });
  await q('DELETE FROM ef_credentials');                                       // an empty database on a «new machine»; the vault key of this server is a different one
  const CL = await addCred(M, 'حساب محلي بمفتاح هذا الجهاز', SAL); const local0 = await cred(CL);
  const { plan, res } = await restoreAccepted(A, S.b2);
  check('the restore does not fail because of credentials it cannot open: the rows arrive (they are data) and nothing is deleted', res.status === 200 && plan.exposure.find((e) => e.table === 'ef_credentials')?.kind === 'insertMissing', res.data);
  const rows = await q('SELECT id, revoked_at, encrypted_key, last_verified_at, last_verify_error FROM ef_credentials ORDER BY id'); const ids = new Set(rows.map((r) => r.id));
  check('the accounts of the backup are back (c1, c3, c4 and the revoked c2; c4b was created after that backup) next to the local one', [S.C1, S.C2, S.C3, S.C4, CL].every((i) => ids.has(i)), [...ids]);
  const local1 = await cred(CL);
  check('the local credential sealed with THIS machine\'s key is untouched and still works', local1.encrypted_key === local0.encrypted_key && String(local1.last_verified_at) === String(local0.last_verified_at) && (await verifyCred(M, CL)).ok === true);
  const v1 = await verifyCred(M, S.C1);
  check('a restored credential sealed by the OLD vault key does not pretend to work: verification fails with a clear instruction to upload the key file again', v1.ok === false && /ارفع/.test(v1.error), v1);
  check('…the failure is recorded on the row (so it is visible in the screen) and the restore flag is replaced by that explicit reason', /ارفع/.test((await cred(S.C1)).last_verify_error));
  const dg = await api('POST', '/api/eforms/diagnose', {}, M); check('the readiness check keeps working (reports the unopenable accounts, never throws, never shows a key)', dg.status === 200 && Array.isArray(dg.data.checks) && dg.data.checks.some((c) => /^cred:/.test(c.id) && c.ok === false) && noKeyLeak(dg.raw), dg.data?.checks?.map((c) => [c.id, c.level]));
  const up = await api('PUT', `/api/eforms/credentials/${S.C1}/key`, { keyJson: S.c1rJson }, M);
  check('uploading the key file again repairs it: it verifies and the error is cleared', up.status === 200 && up.data.verify?.ok === true && (await cred(S.C1)).last_verify_error === '', up.data);
  check('the revoked account stays revoked (empty key) after the restore', (await cred(S.C2)).revoked_at && (await cred(S.C2)).encrypted_key === '');
}
await pg.end();
const p = results.filter(Boolean).length; console.log(`\n${p}/${results.length} passed`); process.exit(p === results.length ? 0 : 1);
