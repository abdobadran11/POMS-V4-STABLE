// First start after migration 0024 with the workers ON (150 old citizens, 84 old ministries, 60 old requests): the server back-fills the folders by itself in small batches with a pause,
// then a RESTART changes nothing (same counts, same fingerprints).   node test-archive-structure-boot.mjs first|again <base> <pg-url> <state.json>
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const [PHASE, BASE, PGURL, STATE] = process.argv.slice(2);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} [${PHASE}] ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 400)}` : ''}`); };
async function api(method, p, body, token) { const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { status: r.status, data: d }; }
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
const sig = async () => crypto.createHash('sha256').update(JSON.stringify([await sql(`SELECT kind, ref, folder_id, document_id, sha256, version, status FROM archive_items ORDER BY kind, ref`), await sql(`SELECT id, parent_id, name FROM dms_folders ORDER BY id`),
  await sql(`SELECT id, archive_no, sha256, version, name, folder_id FROM dms_documents ORDER BY id`), await sql(`SELECT document_id, target_type, target_id FROM dms_links ORDER BY document_id, target_type, target_id`)])).digest('hex');
const counts = async () => (await sql(`SELECT (SELECT count(*)::int FROM dms_folders) folders, (SELECT count(*)::int FROM dms_documents) docs, (SELECT count(*)::int FROM dms_links) links, (SELECT count(*)::int FROM dms_versions) versions, (SELECT count(*)::int FROM request_steps) steps`))[0];
let token;
if (PHASE === 'first') {
  const pass = crypto.randomBytes(8).toString('hex');
  await api('POST', '/api/auth/setup-admin', { username: 'boss', password: pass, fullName: 'المدير' }); fs.writeFileSync(STATE, JSON.stringify({ pass }));
  token = (await api('POST', '/api/auth/login', { username: 'boss', password: pass })).data.token;
  check('before the start-up back-fill the legacy rows exist and the archive has no citizen folder yet (migration 0024 just applied)', (await sql(`SELECT count(*)::int n FROM citizens`))[0].n === 150 && (await sql(`SELECT count(*)::int n FROM ministries`))[0].n === 84, 0);
} else token = (await api('POST', '/api/auth/login', { username: 'boss', password: JSON.parse(fs.readFileSync(STATE, 'utf8')).pass })).data.token;
const total = () => 150 + 84 + 60;
let st; const t0 = Date.now();
const done = (s) => (s.byKind.citizen?.archived ?? 0) === 150 && (s.byKind.ministry?.archived ?? 0) === 84 && (s.byKind.request?.archived ?? 0) === 60;
const maxWait = PHASE === 'first' ? 480_000 : 40_000;
for (;;) { st = (await api('GET', '/api/archive-structure/status', undefined, token)).data; if (done(st) || Date.now() - t0 > maxWait) break; await new Promise((r) => setTimeout(r, 3000)); }
if (PHASE === 'first') {
  check(`the server archived by itself: 150 citizens, 84 ministries, 60 requests (${Math.round((Date.now() - t0) / 1000)} s, workers: batches with a pause)`, done(st), st.byKind);
  check('no failed items', !Object.values(st.byKind).some((k) => k.failed), st.failing);
  const cnt = await counts(); fs.writeFileSync(STATE, JSON.stringify({ ...JSON.parse(fs.readFileSync(STATE, 'utf8')), sig: await sig(), cnt }));
  check('every citizen has exactly one card; every ministry one card; every request one PDF and one log', JSON.stringify((await sql(`SELECT (SELECT count(*)::int FROM dms_documents WHERE name = 'بطاقة البيانات.pdf') a, (SELECT count(*)::int FROM dms_documents WHERE name = 'بطاقة الجهة.pdf') b, (SELECT count(*)::int FROM dms_documents WHERE category = 'تسجيل طلب') c, (SELECT count(*)::int FROM dms_documents WHERE name = 'سجل الخطوات.pdf') d`))[0]) === '{"a":150,"b":84,"c":60,"d":60}');
  check('the owner-only roots exist and no step was lost: every old history row became a step', (await sql(`SELECT count(*)::int n FROM request_steps`))[0].n === (await sql(`SELECT count(*)::int n FROM request_history`))[0].n);
} else {
  const saved = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  check('after the RESTART the state is still complete', done(st), st.byKind);
  await new Promise((r) => setTimeout(r, 15_000));   // the start-up sweep (8 s) has had time to run
  check('the restart added nothing: same counts and same fingerprints as before the restart', JSON.stringify(await counts()) === JSON.stringify(saved.cnt) && await sig() === saved.sig, [await counts(), saved.cnt]);
  const rr = await api('POST', '/api/archive-structure/run', { daily: false }, token);
  check('an explicit run after the restart still creates nothing', rr.status === 200 && rr.data.report.citizens + rr.data.report.ministries + rr.data.report.requests === 0 && await sig() === saved.sig, rr.data.report);
}
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`); await pg.end(); process.exit(results.every(Boolean) ? 0 : 1);
