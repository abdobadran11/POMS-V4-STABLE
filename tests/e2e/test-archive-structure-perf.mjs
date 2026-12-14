// Scale: thousands of synthetic citizens / requests are back-filled in batches; measures the throughput and the responsiveness of the server WHILE the back-fill runs.
//   node test-archive-structure-perf.mjs <base> <pg-url>       The two figures are printed (not asserted as limits of the hardware, only sanity bounds).
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const [BASE, PGURL] = process.argv.slice(2);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 400)}` : ''}`); };
async function api(method, p, body, token) { const t0 = performance.now(); const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { status: r.status, data: d, ms: performance.now() - t0 }; }
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
const pass = crypto.randomBytes(8).toString('hex');
await api('POST', '/api/auth/setup-admin', { username: 'boss', password: pass, fullName: 'المدير' }); const token = (await api('POST', '/api/auth/login', { username: 'boss', password: pass })).data.token;
const N = (await sql('SELECT (SELECT count(*)::int FROM citizens) c, (SELECT count(*)::int FROM ministries) m, (SELECT count(*)::int FROM requests) r'))[0];
console.log(`synthetic records: ${N.c} citizens, ${N.m} ministries, ${N.r} requests`);
// small batches (25) WITHOUT the worker's 150 ms pause (worst case for the staff; AS_PERF_PAUSE=150 reproduces the worker), driven through the explicit run, AND a probe of ordinary API calls at the same time
const lat = []; let stop = false;
const probe = (async () => { while (!stop) { const r = await api('GET', '/api/dms/browse?view=folder&folder=root&limit=50', undefined, token); lat.push(r.ms); await new Promise((x) => setTimeout(x, 200)); } })();
const t0 = performance.now(); const rep = { citizens: 0, ministries: 0, requests: 0, failed: 0, remaining: { x: 1 } };
for (let i = 0; i < 400 && Object.values(rep.remaining).some((x) => x > 0); i++) {   // pieces of at most 4 rounds of 25 records each, so one call never lasts minutes
  const part = (await api('POST', '/api/archive-structure/run', { daily: false, batch: 25, maxRounds: 4, pauseMs: Number(process.env.AS_PERF_PAUSE ?? 0) }, token)).data.report;
  for (const k of ['citizens', 'ministries', 'requests', 'failed']) rep[k] += part[k]; rep.remaining = part.remaining;
}
const secs = (performance.now() - t0) / 1000; stop = true; await probe; const done = rep.citizens + rep.ministries + rep.requests;
lat.sort((a, b) => a - b); const p95 = lat[Math.floor(lat.length * 0.95)] ?? 0; const max = lat.at(-1) ?? 0;
console.log(`back-fill: ${done} records in ${secs.toFixed(1)} s = ${(done / secs).toFixed(1)} records/s (${((secs / done) * 1000).toFixed(0)} ms each); probe of ${lat.length} browse calls during the run: p95 ${p95.toFixed(0)} ms, max ${max.toFixed(0)} ms`);
const arch = (await sql(`SELECT kind, count(*)::int n FROM archive_items WHERE status = 'archived' AND kind IN ('citizen','ministry','request') GROUP BY 1`)).reduce((o, r) => ({ ...o, [r.kind]: r.n }), {});
check(`every record was archived (${N.c} citizens, ${N.m} ministries, ${N.r} requests), nothing failed, nothing remaining`, arch.citizen === N.c && arch.ministry === N.m && arch.request === N.r && rep.failed === 0 && Object.values(rep.remaining).every((x) => x === 0), [arch, rep]);
check('the server stayed responsive while the back-fill ran (browse p95 < 3 s)', lat.length > 5 && p95 < 3000, { p95, max, n: lat.length });
const again = await api('POST', '/api/archive-structure/run', { daily: false }, token);
check('a second run over the same thousands of records creates nothing and is quick (< 20 s)', again.data.report.citizens + again.data.report.ministries + again.data.report.requests === 0 && again.ms < 20000, [again.ms, again.data.report]);
check('the folders of the biggest folder («المواطنون») list with a page size, not all at once (browse answers)', (await api('GET', '/api/dms/browse?view=folder&folder=root', undefined, token)).status === 200);
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`); await pg.end(); process.exit(results.every(Boolean) ? 0 : 1);
