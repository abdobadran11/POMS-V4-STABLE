// Driver of tools/ui/search-diagnose.sh (do not run alone): seeds the throw-away database exactly like tests/e2e/test-search.mjs, then repeats the test's three timed
// queries under several conditions and digests PostgreSQL's auto_explain log (plan nodes, JIT, buffers) of the statements slower than 250 ms.
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process'; import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const { POSTGRES_SU, PGPORT, PGBIN, PGDATA, PGLOG, PGSOCK, APPPW, BASE, OUTDIR, ROUNDS } = process.env; const N = Number(ROUNDS || 6);
const su = fs.readFileSync(POSTGRES_SU, 'utf8').trim(); const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const url = (user, pass) => `postgres://${user}:${pass}@127.0.0.1:${PGPORT}/poms_diag?application_name=diag`;   // the driver's own connections are named so that killApp() leaves them alone
const api = async (method, p, body, token) => { const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined }); let data = null; try { data = await r.json(); } catch { /* none */ } return { status: r.status, data }; };
const pass = 'Diag-' + Math.random().toString(36).slice(2, 10);
await api('POST', '/api/auth/setup-admin', { username: 'boss', password: pass, fullName: 'المدير العام' }); const token = (await api('POST', '/api/auth/login', { username: 'boss', password: pass })).data?.token; if (!token) { console.error('login failed'); process.exit(1); }
const mH = (await api('POST', '/api/ministries', { name: 'وزارة الصحة والسكان - بحث', code: 'S-H' }, token)).data.ministry;
let db = new Client({ connectionString: url('poms_app', APPPW) }); await db.connect(); const t0 = Date.now();
const seed = async () => {
await db.query(`INSERT INTO citizens (id, seq_number, registration_number, full_name, age, national_id, phone, whatsapp, governorate, center, village, detailed_address, review_status, registration_source, registered_by_uid, registered_by_name, version, created_at, updated_at)
  SELECT 'pc-' || g, 100000 + g, 'PC-' || g, (ARRAY['محمد','أحمد','محمود','علي','حسن'])[1 + g % 5] || ' ' || (ARRAY['سيد','إبراهيم','عبد الله','فتحي'])[1 + g % 4] || ' ' || g, 30, lpad((9000000 + g)::text, 14, '2'), '011' || lpad(g::text, 8, '0'), '', 'الجيزة', 'الهرم', '', 'عنوان', 'معتمد', 'staff', 'perf', 'perf', 1, now(), now() FROM generate_series(0, 20000) g`);
  await db.query(`INSERT INTO requests (id, request_number, direction, request_type, title, description, citizen_id, citizen_name, citizen_national_id, citizen_phone, ministry_id, ministry_name, status, priority, created_by_uid, created_by_name, submission_date, created_at, updated_at, version)
  SELECT 'perf-' || g, 'PERF-' || g, 'وارد', 'طلب', 'طلب رقم ' || g || ' بخصوص ' || (ARRAY['الصرف الصحي','الكهرباء','المياه','المعاشات','التعليم','الصحة'])[1 + g % 6], 'وصف طويل للطلب رقم ' || g || ' ' || md5(g::text), 'pc-0', 'مواطن ' || g, lpad(g::text, 14, '1'), '010' || lpad(g::text, 8, '0'), $1, 'وزارة الصحة والسكان', 'جديد', 'عادي', 'perf', 'perf', '2026-01-01', now() - (g || ' minutes')::interval, now(), 1 FROM generate_series(1, 30000) g`, [mH.id]);
};
await seed();
const seedMs = Date.now() - t0;
const sdb = async (sql) => { const c = new Client({ connectionString: url('postgres', su) }); await c.connect(); try { return await c.query(sql); } finally { await c.end(); } };
const vacuum = async () => { await db.query('VACUUM ANALYZE requests'); await db.query('VACUUM ANALYZE citizens'); };
const QUERIES = ['المعاشات', 'مواطن 777', 'كهربا'];
const timed = async (q) => { const s = Date.now(); const r = await api('GET', `/api/search?q=${encodeURIComponent(q)}`, undefined, token); return { ms: Date.now() - s, ok: r.status === 200, total: r.data?.total }; };
let logPos = 0; const readLog = () => { const b = fs.readFileSync(PGLOG); const t = b.subarray(logPos).toString('utf8'); logPos = b.length; return t; };
const parse = (text) => text.split(/\n(?=\d{4}-\d\d-\d\d [\d:.]+ \w+ \[\d+\] LOG:  duration:)/).filter((e) => /LOG:  duration:/.test(e)).map((e) => {
  const dur = Number((e.match(/duration: ([\d.]+) ms/) ?? [])[1] ?? 0); const qt = (e.match(/Query Text: ([\s\S]*?)\n\t[A-Z(]/) ?? [])[1] ?? ''; const head = qt.replace(/\s+/g, ' ').slice(0, 90);
  const nodes = [...new Set([...e.matchAll(/(Seq Scan|Bitmap Heap Scan|Bitmap Index Scan|Index Scan|Index Only Scan|Parallel Seq Scan|CTE Scan|Sort|Limit|Aggregate|Gather)/g)].map((m) => m[1]))];
  const jit = Number((e.match(/JIT:[\s\S]*?Timing:[^\n]*Total ([\d.]+) ms/) ?? [])[1] ?? 0); const buf = (e.match(/Buffers: (shared[^\n]*)/) ?? [])[1] ?? '';
  return { dur, head, nodes: nodes.join(' > '), jitMs: jit, buffers: buf.slice(0, 60) };
});
const rounds = []; const slow = [];
const run = async (cond, n, prep) => { for (let i = 1; i <= n; i++) { if (prep) await prep(); await vacuum(); readLog(); const ms = []; for (const q of QUERIES) ms.push((await timed(q)).ms); const st = parse(readLog()); rounds.push({ cond, round: i, ms }); for (const s of st) slow.push({ cond, round: i, ...s }); console.log(`${cond} #${i}: ${ms.join(' / ')} ms · slow statements ${st.length}`); } };
const killApp = async () => { await sdb(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'poms_app' AND application_name <> 'diag' AND pid <> pg_backend_pid()`); await sleep(500); await timed('تهيئة'); };   // pool reconnects; one throw-away query re-opens connections
await timed('تهيئة'); await run('A default (jit on, warm)', N);
await sdb(`ALTER DATABASE poms_diag SET jit = off`); await killApp(); await run('B jit=off', N, null);
await sdb(`ALTER DATABASE poms_diag RESET jit`); await killApp();
await run('C cold buffers (PostgreSQL restarted before each round)', Math.max(3, Math.floor(N / 2)), async () => { await db.end().catch(() => undefined); execFileSync(path.join(PGBIN, 'pg_ctl'), ['-D', PGDATA, '-o', `-p ${PGPORT} -k ${PGSOCK} -c listen_addresses=127.0.0.1`, '-l', PGLOG, '-w', 'restart'], { stdio: 'ignore' }); logPos = fs.statSync(PGLOG).size; db = new Client({ connectionString: url('poms_app', APPPW) }); await db.connect(); await sleep(500); await timed('تهيئة'); });
// D: CPU contention like the gate (the search suite runs while the WhatsApp/auth suites and a voice transcription use the same machine): K busy loops during the queries
{ const { spawn } = await import('node:child_process'); const os = await import('node:os'); const K = Math.max(2, Math.floor(os.cpus().length / 2)); let burners = [];
  await run(`D CPU contention (${K} busy loops running)`, Math.max(4, Math.floor(N / 2)), async () => { burners.forEach((b) => b.kill()); burners = Array.from({ length: K }, () => spawn(process.execPath, ['-e', 'for(;;){}'], { stdio: 'ignore' })); await sleep(800); });
  burners.forEach((b) => b.kill()); }
// E: the gate's exact sequence on a FRESH bulk load each time (unmerged GIN pending lists, no autovacuum yet): ANALYZE → 3 queries → VACUUM ANALYZE → 3 queries
{ const E = Math.max(3, Math.floor(N / 2)); for (let i = 1; i <= E; i++) { await db.query('TRUNCATE requests, citizens CASCADE'); await seed(); await db.query('ANALYZE requests'); await db.query('ANALYZE citizens'); readLog();
    const pre = []; for (const q of QUERIES) pre.push((await timed(q)).ms); await vacuum(); const ms = []; for (const q of QUERIES) ms.push((await timed(q)).ms); const st = parse(readLog());
    rounds.push({ cond: 'E gate sequence (fresh bulk load → 3 queries → VACUUM ANALYZE → 3 queries)', round: i, ms, pre }); for (const x of st) slow.push({ cond: 'E', round: i, ...x }); console.log(`E #${i}: before VACUUM ${pre.join(' / ')} · after ${ms.join(' / ')} ms · slow statements ${st.length}`); } }
// ----------------------------------------------------------------------------------------------- report
const stats = (a) => { const s = [...a].sort((x, y) => x - y); return a.length ? { min: s[0], med: s[Math.floor(s.length / 2)], max: s[s.length - 1] } : null; };
const conds = [...new Set(rounds.map((r) => r.cond))]; let md = `# تشخيص تذبذب أول استعلام بحث (EXPLAIN ANALYZE + BUFFERS عبر auto_explain)\n\nبيانات اصطناعية كاختبار البحث: 30,000 طلب + 20,000 مواطن (زُرعت في ${(seedMs / 1000).toFixed(0)} ث) · عنقود PostgreSQL مؤقت معزول · الاستعلامات الثلاثة: «${QUERIES.join('» / «')}» · كل جولة تبدأ بـ VACUUM ANALYZE كاختبار البحث. لا يُغيَّر محرك البحث ولا الحد (1500 ms).\n\n## أزمنة الاستعلام (ms)\n| الشرط | جولات | الأول (min/med/max) | الثاني | الثالث | كل الجولات (الأول/الثاني/الثالث) |\n|---|---|---|---|---|---|\n`;
for (const c of conds) { const rs = rounds.filter((r) => r.cond === c); const f = (i) => { const s = stats(rs.map((r) => r.ms[i])); return `${s.min}/${s.med}/${s.max}`; }; md += `| ${c} | ${rs.length} | ${f(0)} | ${f(1)} | ${f(2)} | ${rs.map((r) => (r.pre ? `[قبل VACUUM ${r.pre.join('/')}] ` : '') + r.ms.join('/')).join(' · ')} |\n`; }
md += `\n## العبارات الأبطأ من 250 ms كما سجّلها auto_explain (الخطة والتجميع JIT والصفحات)\n| الشرط | جولة | المدة ms | JIT ms | عقد الخطة | Buffers | العبارة |\n|---|---|---|---|---|---|---|\n`;
for (const s of slow.sort((a, b) => b.dur - a.dur).slice(0, 40)) md += `| ${s.cond.split(' ')[0]} | ${s.round} | ${s.dur.toFixed(0)} | ${s.jitMs ? s.jitMs.toFixed(0) : '0'} | ${s.nodes || '—'} | ${s.buffers || '—'} | ${s.head.replace(/\|/g, '/')} |\n`;
const withJit = slow.filter((s) => s.jitMs > 0).length; const planKinds = [...new Set(slow.map((s) => `${s.head.slice(0, 40)} :: ${s.nodes}`))].length;
md += `\n## خلاصة آلية\n- عبارات بطيئة مسجّلة: ${slow.length}؛ منها بتجميع JIT: ${withJit}؛ أنماط خطة مميزة: ${planKinds}.\n- فرق أول استعلام بين الشروط يظهر في الجدول الأول: إن اختفى التذبذب عند \`jit=off\` فالسبب تجميع JIT؛ وإن ظهر فقط في الشرط C فهو كاش باردة؛ وإن اختلفت العقد (Seq Scan مقابل Bitmap) بين جولات متشابهة فهو تقلب خطة ANALYZE.\n`;
fs.writeFileSync(path.join(OUTDIR, 'summary.md'), md); fs.writeFileSync(path.join(OUTDIR, 'rounds.json'), JSON.stringify({ rounds, slow }, null, 1)); console.log(md);
await db.end().catch(() => undefined);
