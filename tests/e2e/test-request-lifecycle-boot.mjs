// Start-up back-fill: a legacy office database (3 requests, migration 0022 just applied) is archived by the server's own worker, once.   node test-request-lifecycle-boot.mjs <base> <pg-url>
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const [BASE, PGURL] = process.argv.slice(2);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 400)}` : ''}`); };
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
const state = async () => (await sql(`SELECT (SELECT count(*)::int FROM requests) req, (SELECT count(*)::int FROM request_archive WHERE status='archived') archived, (SELECT count(*)::int FROM dms_documents WHERE category='تسجيل طلب') docs, (SELECT string_agg(document_id||':'||sha256, ',' ORDER BY request_id) FROM request_archive) fp`))[0];
let s = await state(); for (let i = 0; i < 60 && s.archived < s.req; i++) { await new Promise((r) => setTimeout(r, 1000)); s = await state(); }
check('the start-up worker archived every legacy request by itself (3 of 3)', s.req === 3 && s.archived === 3 && s.docs === 3, s);
await new Promise((r) => setTimeout(r, 70_000)); const s2 = await state(); // the worker's next minute-tick must not add anything
check('after another worker cycle nothing was added and every fingerprint is unchanged', s2.docs === 3 && s2.fp === s.fp, [s, s2]);
check('legacy request numbers are untouched', (await sql(`SELECT string_agg(request_number, ',' ORDER BY request_number) n FROM requests`))[0].n === 'REQ-2025-00001,REQ-2025-00002,REQ-2026-00003');
check('the tabs list them by direction (incoming 2, outgoing 1, kind request)', (await sql(`SELECT direction, count(*)::int n FROM corr_docs WHERE kind='request' GROUP BY direction ORDER BY direction`)).map((r) => `${r.direction}=${r.n}`).join() === 'incoming=2,outgoing=1');
const failed = results.filter((x) => !x).length; console.log(`${results.length - failed} passed, ${failed} failed`); await pg.end(); process.exit(failed ? 1 : 0);
