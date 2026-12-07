// Electronic forms performance on SYNTHETIC data: 100 / 1,000 / 10,000 responses imported from the local Google mock.
// Measures (ms): first import, re-sync with no change, re-sync after editing 5 % of the rows, list / search / sort / filter / overview on the API, and in REAL Chrome
// (normal CPU and 4× slower CPU = a modest office PC): open the section, search, sort. Results are printed as «PERF» lines and written to <out>/eforms-perf.json for the report.
// node pw-eforms-perf.mjs <base-url> <screenshots-dir> <pg-url> <mock-url>      (fresh database; creates its own administrator)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { MAPS, mkSa } from './lib/eforms-fixtures.mjs';
import { settle } from './lib/settle.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { chromium } = require('playwright-core'); const { Client } = require('pg');
const [BASE, OUT, PGURL, MOCK] = process.argv.slice(2); fs.mkdirSync(OUT, { recursive: true });
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 400)}` : ''}`); };
const api = async (method, p, body, token) => { const t0 = performance.now(); const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined }); const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { status: r.status, data: d, ms: Math.round(performance.now() - t0) }; };
const mock = (op, body = {}) => fetch(`${MOCK}/__ctl/${op}`, { method: 'POST', body: JSON.stringify(body) }).then((r) => r.json());
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
const pw = crypto.randomBytes(8).toString('hex'); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stats = (a) => { const s = [...a].sort((x, y) => x - y); return { n: s.length, min: s[0], median: s[Math.floor(s.length / 2)], p95: s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)], max: s.at(-1) }; };
const report = { generatedAt: new Date().toISOString(), volumes: {} };
const perf = (label, v) => console.log(`PERF ${label}: ${typeof v === 'object' ? `median ${v.median} ms · p95 ${v.p95} ms · max ${v.max} ms (n=${v.n})` : `${v} ms`}`);
const VOLUMES = (process.env.EFORMS_PERF_VOLUMES ?? '100,1000,10000').split(',').map(Number);

await api('POST', '/api/auth/setup-admin', { username: 'boss', password: pw, fullName: 'المدير العام' }); const T = (await api('POST', '/api/auth/login', { username: 'boss', password: pw })).data.token;
const SA = mkSa('poms-perf@poms-test.iam.gserviceaccount.com'); await mock('reset'); await mock('account', { email: SA.email, publicKeyPem: SA.pub });
const CRED = (await api('POST', '/api/eforms/credentials', { label: 'حساب الأداء', keyJson: SA.json }, T)).data.id;
const setups = [];
for (const n of VOLUMES) {
  const sid = `PERF${n}`.padEnd(36, 'x'); await mock('generate', { id: sid, kind: 'graduates', n, sharedWith: [SA.email] });
  const type = (await api('POST', '/api/eforms/types', { label: `حجم ${n} رد` }, T)).data;
  const form = await api('POST', '/api/eforms/forms', { typeId: type.id, name: `أداء ${n}`, credentialId: CRED, url: `https://docs.google.com/spreadsheets/d/${sid}/edit`, sheet: 'Form Responses 1', mapping: MAPS.graduates, consentField: 'consent', intervalMinutes: 0 }, T);
  if (form.status !== 200) throw new Error(JSON.stringify(form.data)); setups.push({ n, sid, type, formId: form.data.id });
}

// ================= sync =================
for (const { n, sid, type, formId } of setups) {
  const R = (report.volumes[n] = { rows: n, type: type.key });
  const s1 = await api('POST', `/api/eforms/forms/${formId}/sync`, {}, T); R.firstImport = { serverMs: s1.data.durationMs, wallMs: s1.ms, inserted: s1.data.inserted };
  const s2 = await api('POST', `/api/eforms/forms/${formId}/sync`, {}, T); R.resyncUnchanged = { serverMs: s2.data.durationMs, wallMs: s2.ms, unchanged: s2.data.unchanged };
  const edits = Math.max(1, Math.round(n * 0.05)); const cells = Array.from({ length: edits }, (_, i) => [1 + i * Math.floor(n / edits), 4, `كلية معدلة ${i}`]);
  await mock('mutate', { id: sid, tab: 'Form Responses 1', op: 'edit', cells }); const s3 = await api('POST', `/api/eforms/forms/${formId}/sync`, {}, T); R.resyncEdited = { serverMs: s3.data.durationMs, wallMs: s3.ms, updated: s3.data.updated, edits };
  await mock('mutate', { id: sid, tab: 'Form Responses 1', op: 'shuffle', seed: 11 }); const s4 = await api('POST', `/api/eforms/forms/${formId}/sync`, {}, T); R.resyncShuffled = { serverMs: s4.data.durationMs, wallMs: s4.ms, inserted: s4.data.inserted, updated: s4.data.updated };
  perf(`${n} rows · first import (server)`, R.firstImport.serverMs); perf(`${n} rows · re-sync, nothing changed (server)`, R.resyncUnchanged.serverMs); perf(`${n} rows · re-sync after editing ${edits} rows (server)`, R.resyncEdited.serverMs); perf(`${n} rows · re-sync after re-ordering all rows (server)`, R.resyncShuffled.serverMs);
  const dbN = (await sql('SELECT count(*)::int n FROM ef_submissions WHERE type_id = $1', [type.id]))[0].n;
  check(`${n} rows: first import stored every row exactly once`, s1.status === 200 && s1.data.inserted === n && dbN === n, [s1.data, dbN]);
  check(`${n} rows: re-sync without changes inserts/updates nothing`, s2.data.inserted === 0 && s2.data.updated === 0 && s2.data.unchanged === n, s2.data);
  check(`${n} rows: editing ${edits} rows updates exactly those`, s3.data.updated === edits && s3.data.inserted === 0, s3.data);
  check(`${n} rows: re-ordering every row creates no duplicate and no update`, s4.data.inserted === 0 && s4.data.updated === 0 && (await sql('SELECT count(*)::int n FROM ef_submissions WHERE type_id = $1', [type.id]))[0].n === n, s4.data);
  // two syncs at once on the biggest sheet: one runs, one is refused, no duplicates
  if (n === Math.max(...VOLUMES)) { const [a, b] = await Promise.all([api('POST', `/api/eforms/forms/${formId}/sync`, {}, T), api('POST', `/api/eforms/forms/${formId}/sync`, {}, T)]); const codes = [a.status, b.status].sort();
    check(`${n} rows: two simultaneous manual syncs → one runs, the other answers «busy» (409); still ${n} rows`, JSON.stringify(codes) === '[200,409]' && (await sql('SELECT count(*)::int n FROM ef_submissions WHERE type_id = $1', [type.id]))[0].n === n, codes); }
}

// ================= API: list / search / sort / filter / overview =================
const REPS = 7;
for (const { n, type } of setups) {
  const R = report.volumes[n]; const t = type.id; const nid = (await sql("SELECT data->>'nid' v FROM ef_submissions WHERE type_id = $1 ORDER BY source_row OFFSET $2 LIMIT 1", [t, Math.floor(n / 2)]))[0].v;
  const cases = { list: `type=${t}`, listPage: `type=${t}&page=${Math.max(1, Math.ceil(n / 25) - 1)}&pageSize=25`, searchName: `type=${t}&q=${encodeURIComponent(`خريج اصطناعي ${Math.floor(n / 2)}`)}`, searchNid: `type=${t}&q=${nid}`, searchPartial: `type=${t}&q=${encodeURIComponent('الهندسة')}`, sortName: `type=${t}&sort=f:name&dir=asc`, sortImported: `type=${t}&sort=imported&dir=desc`, filterStatus: `type=${t}&status=new&consent=ok` };
  R.api = {}; for (const [name, qs] of Object.entries(cases)) { const times = []; let ok = true; for (let i = 0; i < REPS; i++) { const r = await api('GET', `/api/eforms/submissions?${qs}${/pageSize=/.test(qs) ? '' : '&pageSize=25'}`, undefined, T); if (r.status !== 200) ok = false; times.push(r.ms); } R.api[name] = stats(times); perf(`${n} rows · API ${name}`, R.api[name]); if (!ok) check(`${n} rows: API ${name} answered 200`, false); }
  const ov = []; for (let i = 0; i < REPS; i++) ov.push((await api('GET', '/api/eforms/overview', undefined, T)).ms); R.api.overview = stats(ov); perf(`${n} rows · API overview (dashboard)`, R.api.overview);
  const ex = await api('GET', `/api/eforms/export?type=${t}`, undefined, T); R.api.exportAllMs = ex.ms; perf(`${n} rows · API export of ALL rows (CSV)`, ex.ms);
  const worst = Math.max(...Object.entries(R.api).filter(([k]) => k !== 'exportAllMs').map(([, v]) => v.p95)); R.apiWorstP95 = worst;
  check(`${n} rows: every list / search / sort / filter / dashboard call answers within 1500 ms (p95 ${worst} ms)`, worst <= 1500, R.api);
}

// ================= Chrome (normal CPU and 4× slower CPU) =================
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ locale: 'ar-EG', reducedMotion: 'reduce', viewport: { width: 1366, height: 900 } }); const page = await ctx.newPage(); const cdp = await ctx.newCDPSession(page);
await page.goto(BASE + '/'); await page.evaluate(async ([u, p]) => { await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: u, password: p }) }); }, ['boss', pw]);
const rows = () => page.locator('[data-testid=eforms-table] tbody tr[data-row]'); const firstText = async () => ((await rows().count()) ? (await rows().first().innerText()) : '');
const timeUntil = async (action, cond, timeout = 20000) => { const t0 = performance.now(); await action(); const end = Date.now() + timeout; while (Date.now() < end) { if (await cond()) return Math.round(performance.now() - t0); await sleep(15); } return -1; };
for (const rate of [1, 4]) {
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  for (const { n, type } of setups) {
    const R = report.volumes[n]; const key = rate === 1 ? 'chrome' : 'chromeCpu4x'; R[key] = {};
    const open = []; for (let i = 0; i < 3; i++) { await page.goto('about:blank'); await page.goto(`${BASE}/#eforms`); await page.locator('[data-testid=eforms-view]').waitFor({ timeout: 30000 }); await settle(page);
      open.push(await timeUntil(() => page.locator(`[data-testid=eforms-tab-${type.key}]`).click(), async () => (await rows().count()) > 0)); }
    R[key].openSection = stats(open); perf(`${n} rows · Chrome${rate === 4 ? ' (CPU ×4)' : ''} · open the section (click → first rows shown)`, R[key].openSection);
    const nm = `خريج اصطناعي ${Math.floor(n / 2)}`; const search = page.locator('[data-testid=eforms-search]'); const sm = [];
    for (let i = 0; i < 3; i++) { await search.fill(''); await settle(page, { quiet: 400 }); sm.push(await timeUntil(() => search.fill(nm), async () => (await firstText()).includes(nm) && (await rows().count()) <= 12)); }
    R[key].search = stats(sm); perf(`${n} rows · Chrome${rate === 4 ? ' (CPU ×4)' : ''} · search by name (typing → result, includes the 250 ms typing pause)`, R[key].search);
    await search.fill(''); await settle(page, { quiet: 400 }); const hdr = page.locator('[data-testid=eforms-table] thead th button').first(); const so = [];
    for (let i = 0; i < 3; i++) { const before = await firstText(); so.push(await timeUntil(() => hdr.click(), async () => (await firstText()) !== before)); }
    R[key].sort = stats(so); perf(`${n} rows · Chrome${rate === 4 ? ' (CPU ×4)' : ''} · sort by a column (click → new first row)`, R[key].sort);
    R[key].domNodes = await page.evaluate(() => document.getElementsByTagName('*').length); if (n === Math.max(...VOLUMES) && rate === 1) await page.screenshot({ path: path.join(OUT, `eforms-perf-${n}.png`) });
    check(`${n} rows · Chrome${rate === 4 ? ' CPU ×4' : ''}: open / search / sort complete (never time out)`, [R[key].openSection.max, R[key].search.max, R[key].sort.max].every((v) => v > 0), R[key]);
    const bud = rate === 1 ? 2000 : 4000; const worst = Math.max(R[key].openSection.median, R[key].search.median, R[key].sort.median);
    check(`${n} rows · Chrome${rate === 4 ? ' CPU ×4' : ''}: median open / search / sort ≤ ${bud} ms (worst ${worst} ms) — only 25 rows are drawn whatever the volume`, worst <= bud, R[key]);
  }
}
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }); await browser.close();
fs.writeFileSync(path.join(OUT, 'eforms-perf.json'), JSON.stringify(report, null, 2)); console.log(`PERF report written: ${path.join(OUT, 'eforms-perf.json')}`);
await pg.end(); const pass = results.filter(Boolean).length; console.log(`\n${pass}/${results.length} passed`); process.exit(pass === results.length ? 0 : 1);
