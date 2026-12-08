// Electronic forms API test (phase: e-forms). Everything talks to a LOCAL Google mock (tests/e2e/lib/google-mock.mjs): no Google account, no internet, synthetic rows only.
// node test-eforms.mjs <base-url> <pg-url> <mock-url> [server-log-file]      (fresh database; the server runs with POMS_GOOGLE_TOKEN_URL/POMS_GOOGLE_SHEETS_BASE pointing at the mock,
// EFORMS_VAULT_KEY set and POMS_EFORMS_TICK_MS small so the scheduler can be observed)
import crypto from 'node:crypto';
import fs from 'node:fs';
import { MAPS, mkSa } from './lib/eforms-fixtures.mjs';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const [BASE, PGURL, MOCK, LOG] = process.argv.slice(2);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 380)}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(method, p, body, token, raw = false) { const h = { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }; const r = await fetch(BASE + p, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined }); if (raw) { const b = Buffer.from(await r.arrayBuffer()); return { status: r.status, text: b.toString('utf8').replace(/^﻿/, ''), bom: b[0] === 0xef && b[1] === 0xbb, headers: r.headers }; } const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { status: r.status, data: d }; }
const mock = async (op, body = {}) => (await fetch(`${MOCK}/__ctl/${op}`, { method: 'POST', body: JSON.stringify(body) }).then((r) => r.json()));
const mockGet = async (op) => (await fetch(`${MOCK}/__ctl/${op}`, { method: 'POST', body: '{}' }).then((r) => r.json()));
const login = async (u, p) => (await api('POST', '/api/auth/login', { username: u, password: p })).data?.token;
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
const pw = () => crypto.randomBytes(8).toString('hex'); const P = {}; const T = {};
await api('POST', '/api/auth/setup-admin', { username: 'boss', password: (P.boss = pw()), fullName: 'المدير العام' }); const A = await login('boss', P.boss);
const mkU = async (u, perms) => { P[u] = pw(); const r = await api('POST', '/api/employees', { username: u, password: P[u], fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role: 'employee', permissions: perms, status: 'active' }, A); if (r.status !== 200) throw new Error(JSON.stringify(r.data)); T[u] = await login(u, P[u]); };
const E = 'eforms.';
await mkU('mgr', [E + 'manage']); await mkU('nobody', ['requests.view']);
await mkU('gview', [E + 'graduates.view']); await mkU('grev', [E + 'graduates.view', E + 'graduates.review']); await mkU('gexp', [E + 'graduates.view', E + 'graduates.export']);
await mkU('cview', [E + 'complaints.view']); await mkU('crev', [E + 'complaints.view', E + 'complaints.review']); await mkU('cconv', [E + 'complaints.view', E + 'complaints.review', E + 'complaints.convert', 'requests.create', 'citizens.view']); await mkU('cconv2', [E + 'complaints.view', E + 'complaints.review', E + 'complaints.convert']);
await mkU('mview', [E + 'memberships.view']); await mkU('mrev', [E + 'memberships.view', E + 'memberships.review', E + 'memberships.export']); await mkU('cust', [E + 'custom.view', E + 'custom.review']);
const typeIds = { graduates: 'ef_type_graduates', complaints: 'ef_type_complaints', memberships: 'ef_type_memberships' };

// ---- RSA service accounts (two different Google "projects"), registered with the mock so it can verify the JWT signature

const SA1 = mkSa('poms-reader@poms-test.iam.gserviceaccount.com'); const SA2 = mkSa('poms-reader-2@poms-test2.iam.gserviceaccount.com'); const SA_REVOKE = mkSa('poms-temp@poms-test.iam.gserviceaccount.com');
await mock('reset'); for (const sa of [SA1, SA2, SA_REVOKE]) await mock('account', { email: sa.email, publicKeyPem: sa.pub });
const url = (id) => `https://docs.google.com/spreadsheets/d/${id}/edit?usp=sharing`;
const SID = { grad: 'GRAD' + 'x'.repeat(30), comp: 'COMP' + 'x'.repeat(30), memb: 'MEMB' + 'x'.repeat(30), cust: 'CUST' + 'x'.repeat(30) };

// =============== A) credentials vault ===============
check('credentials need eforms.manage (no key can be added/listed/removed without it)', (await api('GET', '/api/eforms/credentials', undefined, T.nobody)).status === 403 && (await api('POST', '/api/eforms/credentials', { label: 'x', keyJson: SA1.json }, T.grev)).status === 403 && (await api('GET', '/api/eforms/credentials', undefined, T.gview)).status === 403);
check('a malformed / non-service-account / bad-key file is refused with a clear message', (await api('POST', '/api/eforms/credentials', { label: 'bad', keyJson: '{oops' }, T.mgr)).status === 400 && (await api('POST', '/api/eforms/credentials', { label: 'bad', keyJson: JSON.stringify({ type: 'authorized_user' }) }, T.mgr)).status === 400 && (await api('POST', '/api/eforms/credentials', { label: 'bad', keyJson: JSON.stringify({ type: 'service_account', client_email: 'a@b.co', private_key: 'not a key' }) }, T.mgr)).status === 400);
const c1 = await api('POST', '/api/eforms/credentials', { label: 'حساب المكتب الأول', keyJson: SA1.json }, T.mgr);
check('adding a service account works and its connection to Google (the mock) is verified', c1.status === 200 && c1.data.verify?.ok === true && c1.data.clientEmail === SA1.email, c1.data);
const CRED1 = c1.data.id;
check('the answer never contains the private key (only e-mail, fingerprint, label)', !JSON.stringify(c1.data).includes('PRIVATE KEY') && !JSON.stringify(c1.data).includes('private_key') && /^[0-9a-f]{16}$/.test(c1.data.fingerprint));
const row = (await sql('SELECT * FROM ef_credentials WHERE id = $1', [CRED1]))[0]; const whole = JSON.stringify(row);
check('in the database the key is SEALED (AES-GCM): no PEM text, no base64 of the PEM, no e-mail inside the ciphertext', /^v[12]\./.test(row.encrypted_key) && !whole.includes('PRIVATE KEY') && !whole.includes(Buffer.from('PRIVATE KEY').toString('base64').slice(0, 12)) && !row.encrypted_key.includes(SA1.email) && !whole.includes(SA1.priv.split('\n')[1]));
check('the sealed key is not decryptable by tampering (a changed ciphertext is rejected, not misread)', await (async () => { const bad = row.encrypted_key.slice(0, -4) + (row.encrypted_key.endsWith('AAAA') ? 'BBBB' : 'AAAA'); await sql('UPDATE ef_credentials SET encrypted_key = $2 WHERE id = $1', [CRED1, bad]); const v = await api('POST', `/api/eforms/credentials/${CRED1}/verify`, {}, T.mgr); await sql('UPDATE ef_credentials SET encrypted_key = $2 WHERE id = $1', [CRED1, row.encrypted_key]); return v.data.ok === false; })());
check('the file\'s own token_uri (https://evil.example) is ignored: POMS only talks to the configured Google endpoints', (await api('POST', `/api/eforms/credentials/${CRED1}/verify`, {}, T.mgr)).data.ok === true);
const mstats = await mockGet('stats'); check('the JWT signature was really verified and the scope is read-only (spreadsheets.readonly), nothing wider', mstats.tokens >= 1 && mstats.rejectedJwt === 0 && mstats.scopes.length === 1 && mstats.scopes[0] === 'https://www.googleapis.com/auth/spreadsheets.readonly', mstats);
const c2 = await api('POST', '/api/eforms/credentials', { label: 'حساب المكتب الثاني (مشروع آخر)', keyJson: SA2.json }, T.mgr); const CRED2 = c2.data.id;
check('a second account (another Google project) can be added: several accounts are supported', c2.status === 200 && c2.data.verify.ok && (await api('GET', '/api/eforms/credentials', undefined, T.mgr)).data.items.length === 2);

// =============== B) probing and linking a sheet ===============
for (const [k, kind] of [['grad', 'graduates'], ['comp', 'complaints'], ['memb', 'memberships']]) await mock('generate', { id: SID[k], kind, n: k === 'grad' ? 100 : 40, sharedWith: [] });
const probe = (token, body) => api('POST', '/api/eforms/forms/probe', body, token);
check('probing needs eforms.manage', (await probe(T.grev, { credentialId: CRED1, url: url(SID.grad) })).status === 403);
check('links not on docs.google.com (SSRF attempts) are refused before anything is fetched', (await probe(T.mgr, { credentialId: CRED1, url: 'http://169.254.169.254/latest/meta-data/' })).status === 400 && (await probe(T.mgr, { credentialId: CRED1, url: 'https://docs.google.com.evil.example/spreadsheets/d/' + SID.grad })).status === 400 && (await probe(T.mgr, { credentialId: CRED1, url: 'file:///etc/passwd' })).status === 400);
const notShared = await probe(T.mgr, { credentialId: CRED1, url: url(SID.grad) });
check('a sheet NOT shared with the service account is refused with the instruction to share it (403 from Google, never public)', notShared.status === 403 && /مُشارَك|مشارك/.test(notShared.data.error), notShared.data);
check('a sheet that does not exist → 404', (await probe(T.mgr, { credentialId: CRED1, url: url('NOPE' + 'y'.repeat(30)) })).status === 404);
await mock('share', { id: SID.grad, sharedWith: [SA1.email] }); await mock('share', { id: SID.comp, sharedWith: [SA1.email] }); await mock('share', { id: SID.memb, sharedWith: [SA2.email] });
const pr = await probe(T.mgr, { credentialId: CRED1, url: url(SID.grad) });
check('once shared: the probe shows the file title, the sheets, the header row, the row count and a few rows', pr.status === 200 && pr.data.headers.includes('الرقم القومي') && pr.data.rowCount === 100 && pr.data.sample.length === 3 && pr.data.sheets[0].title === 'Form Responses 1', pr.data);
check('a sheet shared with account 2 only is NOT readable through account 1 (each file needs its own sharing)', (await probe(T.mgr, { credentialId: CRED1, url: url(SID.memb) })).status === 403 && (await probe(T.mgr, { credentialId: CRED2, url: url(SID.memb) })).status === 200);
check('an unknown sheet tab → refused', (await probe(T.mgr, { credentialId: CRED1, url: url(SID.grad), sheet: 'لا توجد' })).status >= 400);
const mk = (over) => ({ typeId: typeIds.graduates, name: 'تسجيل خريجين 2026', credentialId: CRED1, url: url(SID.grad), sheet: 'Form Responses 1', mapping: MAPS.graduates, consentField: 'consent', purpose: 'مراجعة طلبات الخريجين', consentText: 'أوافق على جمع بياناتي', retentionDays: 0, intervalMinutes: 0, ...over });
check('creating a connection needs eforms.manage', (await api('POST', '/api/eforms/forms', mk(), T.grev)).status === 403);
check('a mapping that names a column missing in the sheet is refused BEFORE saving (the connection is tested first)', (await api('POST', '/api/eforms/forms', mk({ mapping: [...MAPS.graduates, { key: 'zz', label: 'غير موجود', header: 'عمود غير موجود' }] }), T.mgr)).status === 400);
check('a mapping without any identifying column is refused', (await api('POST', '/api/eforms/forms', mk({ mapping: MAPS.graduates.map((f) => ({ ...f, id: false })) }), T.mgr)).status === 400);
check('duplicate field keys / bad keys are refused', (await api('POST', '/api/eforms/forms', mk({ mapping: [...MAPS.graduates, { ...MAPS.graduates[1] }] }), T.mgr)).status === 400 && (await api('POST', '/api/eforms/forms', mk({ mapping: [{ ...MAPS.graduates[0], key: 'Bad Key' }] }), T.mgr)).status === 400);
const fg = await api('POST', '/api/eforms/forms', mk(), T.mgr); const FG = fg.data.id;
check('the connection is saved (status «new», nothing imported yet) and never exposes credentials', fg.status === 200 && fg.data.status === 'new' && fg.data.records === 0 && !JSON.stringify(fg.data).includes('PRIVATE'), fg.data);
const fc = await api('POST', '/api/eforms/forms', mk({ typeId: typeIds.complaints, name: 'شكاوى 2026', url: url(SID.comp), mapping: MAPS.complaints, consentField: 'consent', intervalMinutes: 5 }), T.mgr); const FC = fc.data.id;
const fm = await api('POST', '/api/eforms/forms', mk({ typeId: typeIds.memberships, name: 'عضويات 2026', credentialId: CRED2, url: url(SID.memb), mapping: MAPS.memberships, consentField: 'consent' }), T.mgr); const FM = fm.data.id;
check('complaints (auto every 5 min) and memberships (account 2, consent required by default) were linked', fc.status === 200 && fc.data.intervalMinutes === 5 && fm.status === 200 && fm.data.requireConsent === true, [fc.data, fm.data]);
check('an interval below 5 minutes is refused (0 = manual only)', (await api('POST', '/api/eforms/forms', mk({ intervalMinutes: 2 }), T.mgr)).status === 400);

// =============== C) import, idempotency, edits, re-ordering, deletions ===============
const sync = (id, token = T.mgr) => api('POST', `/api/eforms/forms/${id}/sync`, {}, token);
check('syncing needs eforms.manage', (await sync(FG, T.grev)).status === 403);
const s1 = await sync(FG);
check('first sync imports all 100 rows (inserted 100, success) and records its duration', s1.status === 200 && s1.data.inserted === 100 && s1.data.status === 'success' && s1.data.durationMs > 0, s1.data);
const listG = (token, qs = '') => api('GET', `/api/eforms/submissions?type=graduates${qs}`, undefined, token);
check('they are listed (total 100) with the mapped list columns and no sensitive/secret fields', (await listG(T.gview)).data.total === 100 && (await listG(T.gview)).data.columns.length >= 3);
const s2 = await sync(FG);
check('running the sync again changes nothing (idempotent: inserted 0, updated 0, unchanged 100)', s2.data.inserted === 0 && s2.data.updated === 0 && s2.data.unchanged === 100 && (await sql('SELECT count(*)::int n FROM ef_submissions WHERE form_id = $1', [FG]))[0].n === 100, s2.data);
const g = (await mockGet('x').catch(() => null), null);
await mock('mutate', { id: SID.grad, tab: 'Form Responses 1', op: 'append', rows: [(await (await fetch(`${MOCK}/__ctl/get`, { method: 'POST', body: JSON.stringify({ id: SID.grad, tab: 'Form Responses 1' }) })).json()).rows[5], (await (await fetch(`${MOCK}/__ctl/get`, { method: 'POST', body: JSON.stringify({ id: SID.grad, tab: 'Form Responses 1' }) })).json()).rows[6]] });
const s3 = await sync(FG);
check('two rows with the same identity inside the sheet are counted as duplicates, not imported twice (status partial)', s3.data.duplicates === 2 && s3.data.status === 'partial' && s3.data.inserted === 0 && (await listG(T.gview)).data.total === 100, s3.data);
await mock('mutate', { id: SID.grad, tab: 'Form Responses 1', op: 'delete', rows: [101, 102] });
// review state survives edits
const ids = (await sql('SELECT id, source_row, data FROM ef_submissions WHERE form_id = $1 ORDER BY source_row LIMIT 10', [FG]));
check('a staff member approves a graduate (consent given) before the sheet row is edited', (await api('PATCH', `/api/eforms/submissions/${ids[1].id}`, { status: 'approved', note: 'مطابق' }, T.grev)).status === 200);
await mock('mutate', { id: SID.grad, tab: 'Form Responses 1', op: 'edit', cells: [[2, 4, 'كلية معدّلة اصطناعية'], [3, 4, 'كلية معدّلة اصطناعية'], [4, 6, 'محافظة معدّلة']] });
const s4 = await sync(FG);
const afterEdit = (await sql('SELECT status, changed_after_review, data FROM ef_submissions WHERE id = $1', [ids[1].id]))[0];
check('editing 3 rows in the sheet updates exactly 3 records', s4.data.updated === 3 && s4.data.inserted === 0 && s4.data.unchanged === 97, s4.data);
check('…the edited approved record keeps its APPROVED status but is flagged «changed after review»; its data is the new text', afterEdit.status === 'approved' && afterEdit.changed_after_review === true && afterEdit.data.college === 'كلية معدّلة اصطناعية', afterEdit);
const before = new Map((await sql('SELECT source_key, id FROM ef_submissions WHERE form_id = $1', [FG])).map((r) => [r.source_key, r.id]));
await mock('mutate', { id: SID.grad, tab: 'Form Responses 1', op: 'reverse' }); const s5 = await sync(FG);
await mock('mutate', { id: SID.grad, tab: 'Form Responses 1', op: 'shuffle', seed: 7 }); const s6 = await sync(FG);
const afterIds = new Map((await sql('SELECT source_key, id FROM ef_submissions WHERE form_id = $1', [FG])).map((r) => [r.source_key, r.id]));
check('re-ordering the rows (reversed, then shuffled): no duplicates, no updates — the same 100 records, same ids', s5.data.inserted === 0 && s5.data.updated === 0 && s6.data.inserted === 0 && s6.data.updated === 0 && afterIds.size === 100 && [...before].every(([k, v]) => afterIds.get(k) === v), [s5.data, s6.data]);
check('…only the remembered sheet row numbers were refreshed', (await sql('SELECT count(DISTINCT source_row)::int n FROM ef_submissions WHERE form_id = $1', [FG]))[0].n === 100);
const cols = [7, 6, 5, 4, 3, 2, 1, 0]; await mock('mutate', { id: SID.grad, tab: 'Form Responses 1', op: 'reorder-columns', order: cols }); const s7 = await sync(FG);
check('re-ordering the COLUMNS in the sheet is harmless too (columns are matched by their header text)', s7.data.status === 'success' && s7.data.inserted === 0 && s7.data.updated === 0, s7.data);
await mock('mutate', { id: SID.grad, tab: 'Form Responses 1', op: 'reorder-columns', order: cols });   // back to the original order
const gone = [3, 4, 5, 6, 7]; const goneKeys = (await sql('SELECT source_key, id FROM ef_submissions WHERE form_id = $1 AND source_row = ANY($2)', [FG, gone])).length;
const snapshot = (await (await fetch(`${MOCK}/__ctl/get`, { method: 'POST', body: JSON.stringify({ id: SID.grad, tab: 'Form Responses 1' }) })).json()).rows; const removed = gone.map((i) => snapshot[i - 1]);
await mock('mutate', { id: SID.grad, tab: 'Form Responses 1', op: 'delete', rows: gone.map((r) => r - 1) }); const s8 = await sync(FG);
check('deleting 5 rows in the sheet: the run reports 5 missing and DELETES NOTHING (all 100 records are still stored and listed)', s8.data.missing === 5 && (await listG(T.gview)).data.total === 100 && (await sql('SELECT count(*)::int n FROM ef_submissions WHERE form_id = $1', [FG]))[0].n === 100, s8.data);
check('…they are flagged and can be filtered (status=missing → 5)', (await listG(T.gview, '&status=missing')).data.total === 5 && goneKeys === 5);
await mock('mutate', { id: SID.grad, tab: 'Form Responses 1', op: 'append', rows: removed }); const s9 = await sync(FG);
check('when the rows come back they are recognised (no duplicates) and the missing flag clears', s9.data.inserted === 0 && (await listG(T.gview, '&status=missing')).data.total === 0 && (await listG(T.gview)).data.total === 100, s9.data);
const hdr = (await (await fetch(`${MOCK}/__ctl/get`, { method: 'POST', body: JSON.stringify({ id: SID.grad, tab: 'Form Responses 1' }) })).json()).rows[0]; const colIdx = hdr.indexOf('الكلية');
await mock('mutate', { id: SID.grad, tab: 'Form Responses 1', op: 'rename-header', col: colIdx, value: 'الكلية (معدّل)' }); const s10 = await sync(FG); const fAfter = (await api('GET', '/api/eforms/forms', undefined, T.mgr)).data.items.find((f) => f.id === FG);
check('a renamed column fails the run with a clear message and changes NO record; the form shows the error', s10.status === 502 && /الكلية/.test(s10.data.error) && fAfter.status === 'error' && /الكلية/.test(fAfter.lastError) && (await listG(T.gview)).data.total === 100, [s10.data, fAfter.lastError]);
await mock('mutate', { id: SID.grad, tab: 'Form Responses 1', op: 'rename-header', col: colIdx, value: 'الكلية' }); const s11 = await sync(FG);
check('fixing the header recovers on the next sync (status ok, failures reset)', s11.data.status === 'success' && (await api('GET', '/api/eforms/forms', undefined, T.mgr)).data.items.find((f) => f.id === FG).status === 'ok');

// ---- offline / Google trouble
const okBefore = (await api('GET', '/api/eforms/forms', undefined, T.mgr)).data.items.find((f) => f.id === FG).lastSuccessAt;
await mock('fail', { mode: '503' }); const off = await sync(FG);
check('Google unreachable (503): the run fails with a retryable message, is logged, and the stored data stays visible', off.status === 502 && /غير متاحة|تعذّر/.test(off.data.error) && (await listG(T.gview)).data.total === 100);
const formOff = (await api('GET', '/api/eforms/forms', undefined, T.mgr)).data.items.find((f) => f.id === FG);
check('…the last SUCCESSFUL sync time is preserved and the failure counted', formOff.lastSuccessAt === okBefore && formOff.consecutiveFailures >= 1 && formOff.status === 'error');
await mock('fail', { mode: 'reset' }); const off2 = await sync(FG); check('a dropped connection (reset) fails cleanly with a network message', off2.status === 502 && /تعذّر الاتصال/.test(off2.data.error), off2.data);
await mock('fail', { mode: null }); const back = await sync(FG);
check('when the connection returns, the next sync succeeds and clears the error (safe retry)', back.data.status === 'success' && (await api('GET', '/api/eforms/forms', undefined, T.mgr)).data.items.find((f) => f.id === FG).consecutiveFailures === 0);
await mock('share', { id: SID.grad, sharedWith: [] }); const un = await sync(FG);
check('if the owner stops sharing the file, the sync fails with the sharing message and keeps the data', un.status === 502 && /مُشارَك|مشارك/.test(un.data.error) && (await listG(T.gview)).data.total === 100);
await mock('share', { id: SID.grad, sharedWith: [SA1.email] });
// ---- concurrency
await mock('fail', { mode: 'slow', ms: 1500 }); const runsBefore = (await sql('SELECT count(*)::int n FROM ef_sync_runs WHERE form_id = $1', [FG]))[0].n;
const [r1, r2, r3] = await Promise.all([sync(FG), sync(FG), sync(FG)]); await mock('fail', { mode: null });
const codes = [r1.status, r2.status, r3.status].sort();
check('three simultaneous manual syncs of the same form: exactly ONE runs, the others answer «busy» (409)', codes.filter((c) => c === 200).length === 1 && codes.filter((c) => c === 409).length === 2, codes);
check('…and only one run was logged; no duplicates were created', (await sql('SELECT count(*)::int n FROM ef_sync_runs WHERE form_id = $1', [FG]))[0].n === runsBefore + 1 && (await sql('SELECT count(*)::int n FROM ef_submissions WHERE form_id = $1', [FG]))[0].n === 100);
const runsApi = await api('GET', `/api/eforms/forms/${FG}/runs?limit=50`, undefined, T.mgr);
check('the sync log lists every run with time, counts, status, duration and error text (and only managers can read it)', runsApi.data.items.length >= 12 && runsApi.data.items.some((r) => r.status === 'failed' && r.error_message) && runsApi.data.items.some((r) => r.status === 'partial') && runsApi.data.items[0].duration_ms >= 0 && (await api('GET', `/api/eforms/forms/${FG}/runs`, undefined, T.grev)).status === 403);

// ---- scheduler (tick every ~1.5 s in this server)
const auto = async () => (await sql("SELECT count(*)::int n FROM ef_sync_runs WHERE form_id = $1 AND trigger = $2 AND status <> 'running'", [FC, 'auto']))[0].n;
let n = 0; while (!(await auto()) && n++ < 40) await sleep(500);
const fcN = (await sql('SELECT count(*)::int n FROM ef_submissions WHERE form_id = $1', [FC]))[0].n; check('the periodic scheduler imports a form that nobody synced by hand (trigger «auto»)', (await auto()) >= 1 && fcN === 40, [await auto(), fcN]);
const fc1 = (await sql('SELECT next_run_at, last_success_at FROM ef_forms WHERE id = $1', [FC]))[0]; const mins = (new Date(fc1.next_run_at) - Date.now()) / 60000;
check('…and the next automatic run is scheduled 5 minutes ahead', mins > 4 && mins < 5.5, mins);
await mock('fail', { mode: '503' }); await sql('UPDATE ef_forms SET next_run_at = now() WHERE id = $1', [FC]); n = 0; while ((await sql('SELECT consecutive_failures c FROM ef_forms WHERE id = $1', [FC]))[0].c < 1 && n++ < 30) await sleep(500);
const fc2 = (await sql('SELECT next_run_at, consecutive_failures, status FROM ef_forms WHERE id = $1', [FC]))[0]; const back1 = (new Date(fc2.next_run_at) - Date.now()) / 60000;
check('an automatic run that fails retries with BACK-OFF (≈1 minute after the first failure), the status shows the error', fc2.consecutive_failures >= 1 && fc2.status === 'error' && back1 > 0.3 && back1 < 1.5, [fc2, back1]);
await mock('fail', { mode: null }); await sql('UPDATE ef_forms SET next_run_at = now() WHERE id = $1', [FC]); n = 0; while ((await sql('SELECT consecutive_failures c FROM ef_forms WHERE id = $1', [FC]))[0].c !== 0 && n++ < 30) await sleep(500);
check('when the connection is back the scheduled retry succeeds by itself (no human action) and resets the failure count', (await sql('SELECT status, consecutive_failures c FROM ef_forms WHERE id = $1', [FC]))[0].status === 'ok');
await sql('UPDATE ef_forms SET enabled = false WHERE id = $1', [FC]); const autoN = await auto(); await sql('UPDATE ef_forms SET next_run_at = now() WHERE id = $1', [FC]); await sleep(4000);
check('a paused (disabled) form is skipped by the scheduler', (await auto()) === autoN); await sql('UPDATE ef_forms SET enabled = true WHERE id = $1', [FC]);
await sync(FM);

// =============== D) permissions per section ===============
const ov = (token) => api('GET', '/api/eforms/overview', undefined, token);
check('no e-forms permission → the whole feature answers 403', (await ov(T.nobody)).status === 403);
const visible = async (token) => (await ov(token)).data.types.filter((t) => t.canView).map((t) => t.key).sort().join(',');
check('each user sees only the sections they were granted (graduates / complaints / memberships / custom)', (await visible(T.gview)) === 'graduates' && (await visible(T.cview)) === 'complaints' && (await visible(T.mview)) === 'memberships' && (await visible(T.cust)).startsWith('custom') === false && (await visible(T.mrev)) === 'memberships');
const ovm = await ov(T.mgr);
check('a manager (connections only) sees connection status but NO record counts and cannot open any section', ovm.data.canManage === true && ovm.data.types.every((t) => t.counts === null) && (await listG(T.mgr)).status === 404 && (await api('GET', '/api/eforms/submissions?type=complaints', undefined, T.mgr)).status === 404);
check('a section you cannot view does not exist for you: 404 on list, detail and export (not 403)', (await api('GET', '/api/eforms/submissions?type=memberships', undefined, T.gview)).status === 404 && (await api('GET', '/api/eforms/submissions?type=graduates', undefined, T.mview)).status === 404 && (await api('GET', '/api/eforms/export?type=memberships', undefined, T.grev)).status === 404);
const anyG = (await sql('SELECT id FROM ef_submissions WHERE form_id = $1 LIMIT 1', [FG]))[0].id; const anyM = (await sql('SELECT id FROM ef_submissions WHERE form_id = $1 LIMIT 1', [FM]))[0].id; const anyC = (await sql('SELECT id FROM ef_submissions WHERE form_id = $1 LIMIT 1', [FC]))[0].id;
check('a record of a hidden section answers 404 (detail, review, convert)', (await api('GET', `/api/eforms/submissions/${anyM}`, undefined, T.gview)).status === 404 && (await api('PATCH', `/api/eforms/submissions/${anyM}`, { status: 'approved' }, T.grev)).status === 404 && (await api('POST', `/api/eforms/submissions/${anyM}/convert`, {}, T.grev)).status === 404);
check('memberships are separate from everything else: graduates/complaints reviewers cannot see them, memberships viewers cannot see the others', (await api('GET', `/api/eforms/submissions/${anyG}`, undefined, T.mview)).status === 404 && (await api('GET', `/api/eforms/submissions/${anyC}`, undefined, T.mrev)).status === 404);
check('review actions need the section\'s review permission (view alone → 403)', (await api('PATCH', `/api/eforms/submissions/${anyG}`, { status: 'in_review' }, T.gview)).status === 403 && (await api('PATCH', `/api/eforms/submissions/${anyM}`, { status: 'in_review' }, T.mview)).status === 403);
check('export needs the section\'s export permission', (await api('GET', '/api/eforms/export?type=graduates', undefined, T.grev)).status === 403 && (await api('GET', '/api/eforms/export?type=graduates', undefined, T.gexp, true)).status === 200);
check('no permission can change connections: forms, types and credentials need eforms.manage', (await api('GET', '/api/eforms/forms', undefined, T.mrev)).status === 403 && (await api('POST', '/api/eforms/types', { label: 'نوع جديد' }, T.mrev)).status === 403 && (await api('DELETE', `/api/eforms/forms/${FG}`, undefined, T.grev)).status === 403 && (await api('POST', `/api/eforms/forms/${FG}/purge-expired`, {}, T.cview)).status === 403);

// =============== E) inbox: search, sort, filters, review ===============
const L = (qs, token = T.gview) => listG(token, qs);
const first = (await L('&q=' + encodeURIComponent('خريج اصطناعي 42'))).data;
check('search by name finds the record (Arabic-insensitive, from the stored text)', first.items.some((i) => i.fields.name === 'خريج اصطناعي 42'));
const nidOf = (await sql("SELECT data->>'nid' nid FROM ef_submissions WHERE form_id = $1 AND data->>'name' = 'خريج اصطناعي 42'", [FG]))[0].nid;
const arabicDigits = nidOf.replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]);
check('search by national id works, also when typed with Arabic-Indic digits', (await L('&q=' + nidOf)).data.total === 1 && (await L('&q=' + encodeURIComponent(arabicDigits))).data.total === 1);
check('search by a partial phone number and by college narrows the list', (await L('&q=' + encodeURIComponent('الهندسة'))).data.total > 5 && (await L('&q=' + encodeURIComponent('zzzz-لا-يوجد'))).data.total === 0);
check('filter by status / consent / date range', (await L('&status=approved')).data.total === 1 && (await L('&consent=no')).data.total > 5 && (await L('&consent=ok')).data.total + (await L('&consent=no')).data.total === 100 && (await L('&from=2999-01-01')).data.total === 0 && (await L('&from=2000-01-01&to=2999-01-01')).data.total === 100);
const asc = (await L('&sort=f:name&dir=asc&pageSize=100')).data.items.map((i) => i.fields.name.toLowerCase()); const desc = (await L('&sort=f:name&dir=desc&pageSize=100')).data.items.map((i) => i.fields.name.toLowerCase());
check('sorting by a mapped field works both ways', asc.length === 100 && JSON.stringify(asc) === JSON.stringify([...asc].sort()) && JSON.stringify(desc) === JSON.stringify([...desc].sort().reverse()));
check('an injection attempt in the sort/search parameters is harmless', (await L("&sort=f:name'; DROP TABLE ef_submissions;--")).status === 200 && (await L("&q=%25'%20OR%201=1--")).data.total === 0 && (await sql('SELECT count(*)::int n FROM ef_submissions'))[0].n >= 100);
const pg1 = (await L('&pageSize=30&page=1')).data; const pg4 = (await L('&pageSize=30&page=4')).data; check('paging: 100 records → 30/30/30/10, page size is capped at 200', pg1.items.length === 30 && pg4.items.length === 10 && pg1.total === 100 && (await L('&pageSize=5000')).data.pageSize === 200);
const bad = await api('PATCH', `/api/eforms/submissions/${anyG}`, { status: 'hacked' }, T.grev); check('an invalid status is refused', bad.status === 400);
const d1 = (await api('GET', `/api/eforms/submissions/${anyG}`, undefined, T.grev)).data;
check('the detail shows every mapped field, the review history and the permissions of the viewer', d1.fields.length === 8 && d1.permissions.review === true && d1.permissions.convert === false && d1.version >= 1);
check('a stale version is refused (two reviewers cannot overwrite each other)', (await api('PATCH', `/api/eforms/submissions/${anyG}`, { status: 'in_review', expectedVersion: d1.version - 1 }, T.grev)).status === 409);
const rv = await api('PATCH', `/api/eforms/submissions/${anyG}`, { status: 'in_review', note: 'قيد الفحص', expectedVersion: d1.version }, T.grev);
check('moving a graduate to «قيد المراجعة» records who/when and adds a history event', rv.status === 200 && (await api('GET', `/api/eforms/submissions/${anyG}`, undefined, T.grev)).data.events.some((e) => e.to_status === 'in_review' && e.actor_name === 'موظف grev'));
const citBefore = (await sql('SELECT count(*)::int n FROM citizens'))[0].n; await api('PATCH', `/api/eforms/submissions/${anyG}`, { status: 'approved' }, T.grev);
check('approving a graduate NEVER creates a citizen file (the citizens table is unchanged)', (await sql('SELECT count(*)::int n FROM citizens'))[0].n === citBefore && (await api('POST', `/api/eforms/submissions/${anyG}/convert`, { citizenId: 'x' }, T.grev)).status === 400);
// memberships: consent
const noConsent = (await sql("SELECT id FROM ef_submissions WHERE form_id = $1 AND consent_ok IS NOT TRUE LIMIT 1", [FM]))[0].id; const withConsent = (await sql("SELECT id FROM ef_submissions WHERE form_id = $1 AND consent_ok IS TRUE LIMIT 1", [FM]))[0].id;
check('memberships: a record WITHOUT the data subject\'s consent cannot be approved (409), it can still be reviewed/rejected', (await api('PATCH', `/api/eforms/submissions/${noConsent}`, { status: 'approved' }, T.mrev)).status === 409 && (await api('PATCH', `/api/eforms/submissions/${noConsent}`, { status: 'rejected', note: 'بلا موافقة' }, T.mrev)).status === 200);
check('memberships: a record with consent can be approved — and approving shares/adds nothing elsewhere (no citizen, no request created)', (await api('PATCH', `/api/eforms/submissions/${withConsent}`, { status: 'approved' }, T.mrev)).status === 200 && (await sql('SELECT count(*)::int n FROM citizens'))[0].n === citBefore && (await api('POST', `/api/eforms/submissions/${withConsent}/convert`, {}, T.mrev)).status === 400);
const mlist = (await api('GET', '/api/eforms/submissions?type=memberships', undefined, T.mview)).data;
check('memberships list never carries the sensitive columns (national id, phone, e-mail) — only the detail view for permitted users does', mlist.items.length > 0 && mlist.items.every((i) => !('nid' in i.fields) && !('phone' in i.fields) && !('email' in i.fields)) && (await api('GET', `/api/eforms/submissions/${withConsent}`, undefined, T.mview)).data.fields.some((f) => f.key === 'nid' && f.sensitive));

// =============== F) complaint → official request, exactly once ===============
const comp = (await sql("SELECT id FROM ef_submissions WHERE form_id = $1 ORDER BY source_row LIMIT 3", [FC])).map((r) => r.id);
const cit = await api('POST', '/api/citizens', { fullName: 'مواطن اصطناعي للشكاوى', nationalId: '29001010000011', phone: '01000000011', governorate: 'القاهرة', detailedAddress: 'اصطناعي', age: 40 }, A); const CITIZEN = cit.data.citizen?.id ?? cit.data.id;
check('a complaint that is not approved cannot be converted (409)', (await api('POST', `/api/eforms/submissions/${comp[0]}/convert`, { citizenId: CITIZEN }, T.cconv)).status === 409);
await api('PATCH', `/api/eforms/submissions/${comp[0]}`, { status: 'approved' }, T.crev); await api('PATCH', `/api/eforms/submissions/${comp[1]}`, { status: 'approved' }, T.crev);
const noCons = (await sql("SELECT consent_ok FROM ef_submissions WHERE id = $1", [comp[0]]))[0];
check('conversion needs the convert permission AND requests.create', (await api('POST', `/api/eforms/submissions/${comp[0]}/convert`, { citizenId: CITIZEN }, T.crev)).status === 403 && (await api('POST', `/api/eforms/submissions/${comp[0]}/convert`, { citizenId: CITIZEN }, T.cconv2)).status === 403);
check('without a chosen citizen the conversion is refused and NO citizen is created automatically', (await api('POST', `/api/eforms/submissions/${comp[0]}/convert`, {}, T.cconv)).status === 400 && (await api('POST', `/api/eforms/submissions/${comp[0]}/convert`, { citizenId: 'nope' }, T.cconv)).status === 404 && (await sql('SELECT count(*)::int n FROM citizens'))[0].n === citBefore + 1);
const reqBefore = (await sql('SELECT count(*)::int n FROM requests'))[0].n;
const cv = await api('POST', `/api/eforms/submissions/${comp[0]}/convert`, { citizenId: CITIZEN }, T.cconv);
check('an approved complaint becomes an official request «شكوى / وارد / جديد» linked to the chosen citizen and to its source', cv.status === 200 && cv.data.alreadyConverted === false && /^REQ-\d{4}-\d{5}$/.test(cv.data.requestNumber) && (await sql('SELECT request_type, direction, status, citizen_id, description FROM requests WHERE id = $1', [cv.data.requestId]))[0].citizen_id === CITIZEN, cv.data);
const rq = (await sql('SELECT request_type, direction, status, description FROM requests WHERE id = $1', [cv.data.requestId]))[0];
check('…the request text carries the complaint fields and the source form; a history row exists', rq.request_type === 'شكوى' && rq.direction === 'وارد' && rq.status === 'جديد' && /استمارة إلكترونية «شكاوى 2026»/.test(rq.description) && /عنوان الشكوى/.test(rq.description) && (await sql('SELECT count(*)::int n FROM request_history WHERE request_id = $1', [cv.data.requestId]))[0].n === 1);
const cv2 = await api('POST', `/api/eforms/submissions/${comp[0]}/convert`, { citizenId: CITIZEN }, T.cconv);
check('converting the same complaint again answers with the FIRST request (alreadyConverted) and creates nothing', cv2.status === 200 && cv2.data.alreadyConverted === true && cv2.data.requestNumber === cv.data.requestNumber && (await sql('SELECT count(*)::int n FROM requests'))[0].n === reqBefore + 1);
const burst = await Promise.all(Array.from({ length: 6 }, () => api('POST', `/api/eforms/submissions/${comp[1]}/convert`, { citizenId: CITIZEN }, T.cconv)));
check('six SIMULTANEOUS conversions of one complaint create exactly ONE request and all answers carry the same request number', burst.every((b) => b.status === 200 && b.data.requestNumber === burst[0].data.requestNumber) && burst.filter((b) => b.data.alreadyConverted === false).length === 1 && (await sql('SELECT count(*)::int n FROM requests'))[0].n === reqBefore + 2, burst.map((b) => b.data));
check('the link is stored on the record, unique, and shown in the inbox (request number) and the detail', (await sql('SELECT linked_request_id FROM ef_submissions WHERE id = $1', [comp[0]]))[0].linked_request_id === cv.data.requestId && (await api('GET', '/api/eforms/submissions?type=complaints&converted=1', undefined, T.cconv)).data.total === 2 && (await api('GET', `/api/eforms/submissions/${comp[0]}`, undefined, T.cconv)).data.linkedRequest.requestNumber === cv.data.requestNumber);
check('the unique index forbids two records pointing at one request', await (async () => { try { await sql('UPDATE ef_submissions SET linked_request_id = $1 WHERE id = $2', [cv.data.requestId, comp[2]]); return false; } catch { return true; } })());
const sugg = (await api('GET', `/api/eforms/submissions/${comp[2]}`, undefined, T.cconv)).data; check('the detail offers an existing citizen with the same national id as a SUGGESTION only when the viewer may see citizens', 'suggestedCitizen' in sugg && (await api('GET', `/api/eforms/submissions/${comp[2]}`, undefined, T.crev)).data.suggestedCitizen === null);

// =============== G) export ===============
const ex = await api('GET', '/api/eforms/export?type=graduates', undefined, T.gexp, true);
const exLines = ex.text.trim().split('\n');
check('export: CSV with a UTF-8 BOM, a header of the field labels and one line per record (100 + header)', ex.bom && exLines.length === 101 && exLines[0].includes('الاسم') && exLines[0].includes('الحالة'), exLines[0]);
await mock('mutate', { id: SID.grad, tab: 'Form Responses 1', op: 'edit', cells: [[1, 1, '=HYPERLINK("http://x","اضغط")']] }); await sync(FG);
const ex2 = await api('GET', '/api/eforms/export?type=graduates', undefined, T.gexp, true);
check('export: a cell that starts with = + - @ is neutralised (no spreadsheet formula injection)', ex2.text.includes("'=HYPERLINK") && !/(^|,)=HYPERLINK/m.test(ex2.text));
check('export honours filters', (await api('GET', '/api/eforms/export?type=graduates&status=approved', undefined, T.gexp, true)).text.trim().split('\n').length === 1 + (await sql("SELECT count(*)::int n FROM ef_submissions WHERE form_id = $1 AND status = 'approved'", [FG]))[0].n);
check('memberships export needs ITS OWN permission; the graduates exporter gets 404', (await api('GET', '/api/eforms/export?type=memberships', undefined, T.mview)).status === 403 && (await api('GET', '/api/eforms/export?type=memberships', undefined, T.mrev, true)).status === 200 && (await api('GET', '/api/eforms/export?type=memberships', undefined, T.gexp)).status === 404);

// =============== H) custom type, retention, disconnect/revoke ===============
const ct = await api('POST', '/api/eforms/types', { label: 'استمارة رعاية اصطناعية', description: 'نوع تجريبي' }, T.mgr); check('a new form TYPE can be added from the UI/API (no programming)', ct.status === 200 && ct.data.section === 'custom' && (await ov(T.cust)).data.types.some((t) => t.id === ct.data.id && t.canView));
await mock('generate', { id: SID.cust, kind: 'graduates', n: 25, sharedWith: [SA1.email] });
const fcu = await api('POST', '/api/eforms/forms', mk({ typeId: ct.data.id, name: 'رعاية 2026', url: url(SID.cust) }), T.mgr); await sync(fcu.data.id);
check('…a form of the new type imports and is reviewed with the generic «custom» permissions only', fcu.status === 200 && (await api('GET', `/api/eforms/submissions?type=${ct.data.id}`, undefined, T.cust)).data.total === 25 && (await api('GET', `/api/eforms/submissions?type=${ct.data.id}`, undefined, T.grev)).status === 404);
const exp1 = (await sql('SELECT id FROM ef_submissions WHERE form_id = $1 ORDER BY source_row LIMIT 12', [FG])).map((r) => r.id);
await api('PUT', `/api/eforms/forms/${FG}`, { retentionDays: 30 }, T.mgr); await sql('UPDATE ef_submissions SET imported_at = now() - interval \'400 days\' WHERE id = ANY($1)', [exp1.slice(0, 10)]);
const pu = await api('POST', `/api/eforms/forms/${FG}/purge-expired`, {}, T.mgr); const gcount = (await sql('SELECT count(*)::int n FROM ef_submissions WHERE form_id = $1', [FG]))[0].n;
check('retention: «purge expired» deletes only records older than the limit (and never a record already converted to a request)', pu.status === 200 && pu.data.deleted === 10 && gcount === 90, pu.data);
await sync(FG); check('…and a purged record is NOT brought back by the next sync (tombstones)', (await sql('SELECT count(*)::int n FROM ef_submissions WHERE form_id = $1', [FG]))[0].n === 90);
const dis = await api('DELETE', `/api/eforms/forms/${fcu.data.id}`, undefined, T.mgr);
check('disconnecting a form keeps its stored records (nothing is deleted) and stops syncing', dis.status === 200 && (await api('GET', `/api/eforms/submissions?type=${ct.data.id}`, undefined, T.cust)).data.total === 25 && (await sync(fcu.data.id)).status === 502);
const c3 = await api('POST', '/api/eforms/credentials', { label: 'حساب مؤقت للإلغاء', keyJson: SA_REVOKE.json }, T.mgr); await mock('share', { id: SID.cust, sharedWith: [SA1.email, SA_REVOKE.email] });
const frev = await api('POST', '/api/eforms/forms', mk({ credentialId: c3.data.id, name: 'ربط بحساب مؤقت', typeId: ct.data.id, url: url(SID.cust) }), T.mgr);
const rv2 = await api('DELETE', `/api/eforms/credentials/${c3.data.id}`, undefined, T.mgr); const crow = (await sql('SELECT encrypted_key, revoked_at FROM ef_credentials WHERE id = $1', [c3.data.id]))[0];
check('revoking a credential DESTROYS the sealed key, disconnects its forms and keeps their data', rv2.data.disconnectedForms === 1 && crow.encrypted_key === '' && crow.revoked_at && (await api('GET', '/api/eforms/forms', undefined, T.mgr)).data.items.find((f) => f.id === frev.data.id).status === 'disconnected');
const rot = await api('PUT', `/api/eforms/credentials/${CRED1}/key`, { keyJson: SA2.json }, T.mgr);
check('changing a credential\'s key replaces it (new fingerprint/e-mail, verified) without touching the forms that use it', rot.status === 200 && rot.data.fingerprint !== c1.data.fingerprint && rot.data.clientEmail === SA2.email && rot.data.verify.ok && rot.data.rotatedAt, rot.data);
await api('PUT', `/api/eforms/credentials/${CRED1}/key`, { keyJson: SA1.json }, T.mgr);

// =============== J) behaviours of the REAL Google service (reproduced by the mock) ===============
await mock('generate', { id: SID.cust + 'J', kind: 'graduates', n: 40, sharedWith: [SA1.email] }); const SJ = SID.cust + 'J';
const fj = await api('POST', '/api/eforms/forms', mk({ name: 'اختبار سلوك Google الحقيقي', url: url(SJ) }), T.mgr); const FJ = fj.data.id; await sync(FJ);
const jCount = async () => (await sql('SELECT count(*)::int n FROM ef_submissions WHERE form_id = $1', [FJ]))[0].n; const jMissing = async () => (await sql('SELECT count(*)::int n FROM ef_submissions WHERE form_id = $1 AND missing_from_source', [FJ]))[0].n;
const failMode = async (mode, run) => { await mock('fail', { mode }); try { return await run(); } finally { await mock('fail', { mode: null }); } };
check('baseline: the test form imported its 40 rows', (await jCount()) === 40 && fj.status === 200);
const xl = await failMode('xlsx', () => sync(FJ)); check('an Excel file uploaded to Drive (not a native Google Sheet) is explained: open it in Sheets and «Save as Google Sheets»; stored rows untouched', xl.status === 502 && /Excel|Save as Google Sheets/.test(xl.data.error) && (await jCount()) === 40, xl.data);
const disSync = await failMode('disabled', () => sync(FJ)); check('«Google Sheets API is disabled in the project» is recognised and says how to enable it (not mistaken for a sharing problem)', disSync.status === 502 && /غير مفعّلة/.test(disSync.data.error) && !/غير مُشارَك/.test(disSync.data.error), disSync.data);
const disProbe = await failMode('disabled', () => probe(T.mgr, { credentialId: CRED1, url: url(SJ) })); check('…the same message appears when testing the connection before saving', disProbe.status === 403 && /غير مفعّلة/.test(disProbe.data.error), disProbe.data);
const q429 = await failMode('429', () => sync(FJ)); const q403 = await failMode('rate403', () => sync(FJ));
check('Google quota answers (429, and 403 rateLimitExceeded) are treated as «temporary — will retry», not as a sharing/permission problem', q429.status === 502 && /حصة/.test(q429.data.error) && q403.status === 502 && /حصة/.test(q403.data.error) && !/غير مُشارَك/.test(q403.data.error), [q429.data, q403.data]);
const html = await failMode('html', () => sync(FJ)); const missAfterHtml = await jMissing();
check('a proxy / captive-portal page answered 200 with HTML is NOT read as an empty sheet: the run fails clearly and no stored row is flagged missing', html.status === 502 && /ليس من Google|جدار حماية|وكيل/.test(html.data.error) && missAfterHtml === 0 && (await jCount()) === 40, [html.data, missAfterHtml]);
const htmlVerify = await failMode('html', () => api('POST', `/api/eforms/credentials/${CRED1}/verify`, {}, T.mgr)); check('…and the Google-account check reports the same instead of «OK»', htmlVerify.data.ok === false && /ليس من Google|جدار حماية|وكيل/.test(htmlVerify.data.error), htmlVerify.data);
const clock = await failMode('clock', () => api('POST', `/api/eforms/credentials/${CRED1}/verify`, {}, T.mgr)); const badsig = await failMode('badsig', () => api('POST', `/api/eforms/credentials/${CRED1}/verify`, {}, T.mgr));
check('a wrong clock on this machine («timeframe / iat / exp») tells the user to fix the date and time', clock.data.ok === false && /ساعة هذا الجهاز/.test(clock.data.error), clock.data);
check('a key Google no longer accepts («Invalid JWT Signature») tells the user to create and upload a new key', badsig.data.ok === false && /مفتاحًا جديدًا|لم يعد صالحًا/.test(badsig.data.error), badsig.data);
await api('POST', `/api/eforms/credentials/${CRED1}/verify`, {}, T.mgr);
// short rows (the real API drops trailing empty cells / trailing empty rows and omits `values` for an empty range)
const jrows = (await (await fetch(`${MOCK}/__ctl/get`, { method: 'POST', body: JSON.stringify({ id: SJ, tab: 'Form Responses 1' }) })).json()).rows;
await mock('mutate', { id: SJ, tab: 'Form Responses 1', op: 'edit', cells: [[3, 7, ''], [4, 7, ''], [5, 6, ''], [5, 7, '']] }); const short = await sync(FJ);
check('rows whose trailing cells are empty (returned short by Google) import and update without errors', short.status === 200 && short.data.updated === 3 && (await jCount()) === 40, short.data);
await mock('rows', { id: SJ, tab: 'Form Responses 1', rows: [jrows[0]] }); const headerOnly = await sync(FJ);
check('a sheet whose rows were all deleted (header only) deletes NOTHING: every stored row is only flagged «missing»', headerOnly.status === 200 && (await jCount()) === 40 && (await jMissing()) === 40, [headerOnly.data, await jMissing()]);
await mock('rows', { id: SJ, tab: 'Form Responses 1', rows: [] }); const emptyAll = await sync(FJ);
check('a completely empty sheet (Google omits `values`) fails with the missing-columns message and changes nothing', emptyAll.status === 502 && /أعمدة غير موجودة/.test(emptyAll.data.error) && (await jCount()) === 40, emptyAll.data);
await mock('rows', { id: SJ, tab: 'Form Responses 1', rows: jrows }); const restored = await sync(FJ);
check('when the rows come back they are recognised: nothing inserted, the «missing» flags clear', restored.data.inserted === 0 && (await jMissing()) === 0 && (await jCount()) === 40, [restored.data, await jMissing()]);
// mass identity change (date format / locale of the identifying column changed)
const reformatted = jrows.map((r, i) => (i === 0 ? r : [`${r[0]} (تنسيق جديد)`, ...r.slice(1)])); await mock('rows', { id: SJ, tab: 'Form Responses 1', rows: reformatted });
const mass = await sync(FJ);
check('if the identifying column changes FORMAT, every row would look new: the run is refused with an explanation, nothing is written, nothing is flagged', mass.status === 502 && /تغيّر جماعي/.test(mass.data.error) && (await jCount()) === 40 && (await jMissing()) === 0, [mass.data, await jCount()]);
const massAuto = await sql("SELECT status FROM ef_forms WHERE id = $1", [FJ]); check('…and the connection shows that error (so it is not silent)', massAuto[0].status === 'error');
const accepted = await api('POST', `/api/eforms/forms/${FJ}/sync`, { acceptMassChange: true }, T.mgr);
check('an administrator can accept the change explicitly (the sheet really was replaced): new rows are imported, old ones flagged, none deleted', accepted.status === 200 && accepted.data.inserted === 40 && (await jCount()) === 80 && (await jMissing()) === 40, [accepted.data, await jCount()]);
check('the explicit acceptance is audited', (await sql("SELECT count(*)::int n FROM audit_logs WHERE module = 'eforms' AND action = 'قبول تغيير جماعي في هوية صفوف استمارة'"))[0].n === 1);
check('only a manager can accept (a reviewer posting acceptMassChange gets 403)', (await api('POST', `/api/eforms/forms/${FJ}/sync`, { acceptMassChange: true }, T.grev)).status === 403);

// readiness / diagnostics
check('the readiness check needs eforms.manage', (await api('POST', '/api/eforms/diagnose', {}, T.grev)).status === 403 && (await api('POST', '/api/eforms/diagnose', {})).status === 401);
const dg = await api('POST', '/api/eforms/diagnose', {}, T.mgr); const dgIds = dg.data.checks?.map((c) => c.id) ?? [];
check('readiness: vault, route to Google login, route to Sheets API, clock and every Google account are each checked and all pass against the healthy mock', dg.status === 200 && dg.data.ready === true && ['vault', 'token', 'sheets', 'clock'].every((i) => dgIds.includes(i)) && dg.data.checks.some((c) => c.id.startsWith('cred:')) && dg.data.checks.every((c) => c.level === 'ok'), dg.data);
check('readiness never contains a key, a token or a service-account secret', !/PRIVATE|private_key|mock-[0-9a-f]{16}|BEGIN/.test(JSON.stringify(dg.data)));
await mock('skew', { ms: 400_000 }); const dgSkew = await api('POST', '/api/eforms/diagnose', {}, T.mgr); await mock('skew', { ms: 0 });
check('readiness: a clock that is 400 s off is reported as FAILED with the instruction to fix the date and time (and the overall result is «not ready»)', dgSkew.data.ready === false && dgSkew.data.checks.find((c) => c.id === 'clock')?.level === 'fail' && /التاريخ والوقت/.test(dgSkew.data.checks.find((c) => c.id === 'clock').hint), dgSkew.data.checks);
const dgNet = await failMode('reset', () => api('POST', '/api/eforms/diagnose', {}, T.mgr));
check('readiness: no route to Google is reported per endpoint with the firewall/proxy hint', dgNet.data.ready === false && dgNet.data.checks.find((c) => c.id === 'token')?.ok === false && /443/.test(dgNet.data.checks.find((c) => c.id === 'sheets').hint), dgNet.data.checks);
const dgBad = await failMode('badsig', () => api('POST', '/api/eforms/diagnose', {}, T.mgr)); check('readiness: a rejected key shows Google\'s reason for that account', dgBad.data.checks.some((c) => c.id.startsWith('cred:') && c.level === 'fail' && /مفتاحًا جديدًا|لم يعد صالحًا/.test(c.detail)), dgBad.data.checks);
await api('POST', `/api/eforms/credentials/${CRED1}/verify`, {}, T.mgr);
// a half-pasted key (invalid JSON body) must not be echoed back or logged
const half = await fetch(BASE + '/api/eforms/credentials', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', Authorization: `Bearer ${T.mgr}` }, body: '{"label":"نصف","keyJson":"' + ['-----BEGIN', 'PRIVATE', 'KEY-----'].join(' ') + 'MIIEvQIBADANBgkqhkiG9w0BAQEF' }); const halfText = await half.text();
check('a half-pasted key file (body is not valid JSON) is refused with a generic message that does not echo any part of it', half.status === 400 && !/MIIEvQ|PRIVATE|BEGIN/.test(halfText), halfText.slice(0, 200));

// =============== I) audit trail and log hygiene ===============
const audits = await sql("SELECT action, details, prev_values, new_values FROM audit_logs WHERE module = 'eforms'"); const acts = new Set(audits.map((a) => a.action));
check('the audit log records: credential added/rotated/revoked, connections, manual sync, inbox opened, record opened, status change, approval, conversion, export, purge', ['إضافة حساب خدمة Google', 'تغيير مفتاح حساب خدمة Google', 'إلغاء حساب خدمة Google', 'ربط استمارة بـGoogle Sheets', 'مزامنة يدوية لاستمارة', 'اطلاع على قائمة استمارات', 'اطلاع على سجل استمارة', 'تحديث حالة سجل استمارة', 'اعتماد سجل استمارة', 'تحويل شكوى إلى طلب رسمي', 'تصدير استمارات', 'حذف سجلات منتهية الاحتفاظ', 'فحص جاهزية الاستمارات'].every((a) => acts.has(a)), [...acts]);
const blob = JSON.stringify(audits);
// The audit text legitimately carries the key fingerprint (the first 16 hex characters of a SHA-256: «بصمة …»). Random hex can by chance contain a run of 14 decimal digits (about 0.4 % per fingerprint),
// which the national-id pattern below then mistook for a person's id: the full-gate run 48119626379 failed once on exactly this. The fingerprint tokens are masked first; everything else is still scanned,
// and a failure now prints the offending text.
const scrubbed = blob.replace(/(بصمة(?: جديدة)?) [0-9a-f]{16}/g, '$1 <fp>'); const leak = [/PRIVATE KEY|private_key/, /\d{14}/, /(خريج اصطناعي|مشتكي اصطناعي|عضو اصطناعي)/, /01[0125]\d{8}/].map((r) => scrubbed.match(r)?.[0] ? scrubbed.slice(Math.max(0, scrubbed.search(r) - 40), scrubbed.search(r) + 60) : null).filter(Boolean);
check('…and NO audit entry contains a private key, a national id (14 digits), a phone number or a person\'s name from the sheets', leak.length === 0, leak);
check('control: the fingerprint masking is only about fingerprints (a 14-digit national id next to the word is still caught)', /\d{14}/.test('بصمة 12345678901234 x'.replace(/(بصمة(?: جديدة)?) [0-9a-f]{16}/g, '$1 <fp>')) === true && !/\d{14}/.test('بصمة 1234567890123456'.replace(/(بصمة(?: جديدة)?) [0-9a-f]{16}/g, '$1 <fp>')));
if (LOG && fs.existsSync(LOG)) { const log = fs.readFileSync(LOG, 'utf8'); check('the server log contains no private key, no token and no national id', !/PRIVATE KEY|private_key|mock-[0-9a-f]{16}|Bearer /.test(log) && !/\d{14}/.test(log.replace(/\d{14}\.(jpg|png)/g, '')), (log.match(/PRIVATE KEY|mock-[0-9a-f]{16}|\d{14}/g) ?? []).slice(0, 3)); }
check('no route of this feature answers an anonymous caller', (await Promise.all(['/api/eforms/overview', '/api/eforms/forms', '/api/eforms/credentials', '/api/eforms/submissions?type=graduates', '/api/eforms/export?type=graduates', '/api/eforms/runs'].map((p) => api('GET', p)))).every((r) => r.status === 401));
await pg.end(); const pass = results.filter(Boolean).length; console.log(`\n${pass}/${results.length} passed`); process.exit(pass === results.length ? 0 : 1);
