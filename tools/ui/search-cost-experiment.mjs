// Driver of tools/ui/search-cost-experiment.sh (do not run alone). Stages: intro (function facts + inlining proof), sweep (plan choice vs COST on the inlined functions), variants (non-inlinable + COST), timing, regression.
import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const { SU_URL, APP_URL, OUTDIR, STAGES } = process.env; const want = (s) => STAGES === 'all' || STAGES.split(',').includes(s);
const SQL = JSON.parse(fs.readFileSync(new URL('./search-cost-sql.json', import.meta.url), 'utf8')); const su = new Client({ connectionString: SU_URL }); let db = new Client({ connectionString: APP_URL }); await su.connect(); await db.connect();
const out = []; const log = (s = '') => { out.push(s); console.log(s); };
const q1 = async (c, t, p) => (await c.query(t, p)).rows;
// ---------------------------------------------------------------- seed (same data as tests/e2e/test-search.mjs, plus a directory table for the other poms_key users)
const seed = async (full = true) => {
  await su.query('TRUNCATE requests, citizens CASCADE'); await su.query('TRUNCATE dir_orgs CASCADE').catch(() => undefined);
  const mid = (await q1(su, `INSERT INTO ministries (id, name, code, sector) VALUES ('m-h' || floor(random()*1e9)::text, 'وزارة الصحة والسكان - بحث', 'S-H' || floor(random()*1e9)::text, 'ق') ON CONFLICT DO NOTHING RETURNING id`))[0]?.id ?? (await q1(su, 'SELECT id FROM ministries LIMIT 1'))[0].id;
  await su.query(`INSERT INTO citizens (id, seq_number, registration_number, full_name, age, national_id, phone, whatsapp, governorate, center, village, detailed_address, review_status, registration_source, registered_by_uid, registered_by_name, version, created_at, updated_at)
    SELECT 'pc-' || g, 100000 + g, 'PC-' || g, (ARRAY['محمد','أحمد','محمود','علي','حسن'])[1 + g % 5] || ' ' || (ARRAY['سيد','إبراهيم','عبد الله','فتحي'])[1 + g % 4] || ' ' || g, 30, lpad((9000000 + g)::text, 14, '2'), '011' || lpad(g::text, 8, '0'), '', 'الجيزة', 'الهرم', '', 'عنوان', 'معتمد', 'staff', 'perf', 'perf', 1, now(), now() FROM generate_series(0, 20000) g`);
  await su.query(`INSERT INTO requests (id, request_number, direction, request_type, title, description, citizen_id, citizen_name, citizen_national_id, citizen_phone, ministry_id, ministry_name, status, priority, created_by_uid, created_by_name, submission_date, created_at, updated_at, version)
    SELECT 'perf-' || g, 'PERF-' || g, 'وارد', 'طلب', 'طلب رقم ' || g || ' بخصوص ' || (ARRAY['الصرف الصحي','الكهرباء','المياه','المعاشات','التعليم','الصحة'])[1 + g % 6], 'وصف طويل للطلب رقم ' || g || ' ' || md5(g::text), 'pc-0', 'مواطن ' || g, lpad(g::text, 14, '1'), '010' || lpad(g::text, 8, '0'), $1, 'وزارة الصحة والسكان', 'جديد', 'عادي', 'perf', 'perf', '2026-01-01', now() - (g || ' minutes')::interval, now(), 1 FROM generate_series(1, 30150) g`, [mid]);   // 30,150 rows: above the 30,000-row ANALYZE sample (300 x statistics target 100), so statistics are a random sample as in the gate (where the table also holds the suites' own rows)
  if (full) await su.query(`INSERT INTO dir_orgs (id, uid, name, name_key, org_kind, scope, address, channels, verification, version, created_at, updated_at) SELECT 'do-' || g, 'DO-' || g, 'مؤسسة ' || (ARRAY['الصحة','التعليم','المياه','الكهرباء'])[1 + g % 4] || ' ' || g, 'k' || g, 'institution', 'local', 'عنوان ' || g, '[]'::jsonb, 'verified', 1, now(), now() FROM generate_series(1, 10000) g`).catch((e) => log(`(dir_orgs seed skipped: ${e.message.slice(0, 80)})`));
};
const analyze = async () => { await su.query('ANALYZE requests'); await su.query('ANALYZE citizens'); };
const vacuum = async () => { await su.query('VACUUM ANALYZE requests'); await su.query('VACUUM ANALYZE citizens'); };
// ---------------------------------------------------------------- statements as the engine sends them (captured SQL), with literal parameters for EXPLAIN
const lit = (v) => `'${String(v).replace(/'/g, "''")}'`;
const countSql = (key) => SQL.count_requests.sql.replace('$1', lit(`%${key}%`));
const rowsSql = (key) => SQL.rows_requests.sql.replace('$1', lit(`%${key}%`)).replace('$2', `'{${lit(`%${key}%`).slice(1, -1)}}'::text[]`).replace('$3', '8').replace('$4', '0');
const plan = async (c, sql, analyzeIt) => { const r = await q1(c, `EXPLAIN (${analyzeIt ? 'ANALYZE, BUFFERS, ' : ''}COSTS, FORMAT JSON) ${sql}`); const j = r[0]['QUERY PLAN'][0]; const nodes = []; const walk = (n) => { nodes.push(n); (n.Plans ?? []).forEach(walk); }; walk(j.Plan); const scan = nodes.find((n) => /Scan/.test(n['Node Type']) && n['Relation Name']); return { node: scan ? scan['Node Type'] : '?', estRows: scan?.['Plan Rows'], scanCost: scan?.['Total Cost'], totalCost: j.Plan['Total Cost'], ms: analyzeIt ? j['Execution Time'] : undefined, hit: analyzeIt ? nodes.reduce((n, x) => n + (x['Shared Hit Blocks'] ?? 0), 0) : undefined, jit: j.JIT?.Timing?.Total }; };
const TERMS = [['HIGH ≈17% of requests (المعاشات)', 'atuoakac'], ['LOW ≈ a handful (perf-29999)', 'perf-29999'], ['ZERO (no match)', 'zzzzqqxx']];
// ---------------------------------------------------------------- STAGE intro
if (want('intro')) {
  log('## 1) الدالة وخصائصها قبل أي تعديل');
  const f = await q1(su, `SELECT p.proname, l.lanname, p.prokind, p.provolatile, p.proparallel, p.proisstrict, p.prosecdef, p.procost, p.prorows, p.proconfig, length(p.prosrc) AS src_len FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('poms_key','poms_norm') ORDER BY 1`);
  log('| الدالة | اللغة | النوع | التقلب | التوازي | STRICT | SECURITY DEFINER | procost | proconfig |\n|---|---|---|---|---|---|---|---|---|'); for (const r of f) log(`| ${r.proname} | ${r.lanname} | ${r.prokind} | ${r.provolatile} (i=immutable) | ${r.proparallel} (s=safe) | ${r.proisstrict} | ${r.prosecdef} | **${r.procost}** | ${r.proconfig ?? '—'} |`);
  const ex = (await q1(su, `EXPLAIN (VERBOSE, COSTS OFF) SELECT public.poms_key(title) FROM requests LIMIT 1`)).map((r) => r['QUERY PLAN']).join(' ');
  log(`\n**هل تُدمَج (inlined) في الاستعلام؟** ${/translate\(/.test(ex) && !/poms_key\(/.test(ex) ? '**نعم** — خطة EXPLAIN VERBOSE تُظهر جسم الدالة (translate/regexp_replace) لا استدعاء `poms_key(...)`.' : '**لا** — الاستدعاء يظهر كما هو.'}\n\`\`\`\n${ex.slice(0, 260)}…\n\`\`\``);
  const idx = await q1(su, `SELECT c.relname AS idx, t.relname AS tbl, pg_size_pretty(pg_relation_size(c.oid)) AS size, (pg_get_indexdef(c.oid) LIKE '%poms_key(%') AS mentions_key, (pg_get_indexdef(c.oid) LIKE '%translate(%') AS inlined_form FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_class t ON t.oid = i.indrelid WHERE c.relname LIKE '%search_trgm_idx' ORDER BY 1`);
  log('\n### الفهارس التي تعتمد على التعبير (كلها GIN trigram على `poms_key(...)`)\n| الفهرس | الجدول | الحجم | يذكر poms_key في تعريفه | شكل مُدمَج (translate) |\n|---|---|---|---|---|'); for (const r of idx) log(`| ${r.idx} | ${r.tbl} | ${r.size} | ${r.mentions_key} | ${r.inlined_form} |`);
  const dep = await q1(su, `SELECT count(*)::int AS n FROM pg_depend d WHERE d.refobjid IN (SELECT oid FROM pg_proc WHERE proname IN ('poms_key','poms_norm') AND pronamespace = 'public'::regnamespace) AND d.deptype = 'n' AND d.classid = 'pg_class'::regclass`);
  log(`\nاعتماديات كائنات pg_class (فهارس/جداول) المسجّلة على الدالتين في pg_depend: **${dep[0].n}** (0 يعني أن الفهارس تُخزَّن بالشكل المدمج ولا تعتمد على الدالة نفسها).`);
}
// ---------------------------------------------------------------- STAGE sweep: plan choice vs COST while the functions stay inlinable
const SWEEP = [100, 1, 10, 1000, 10000, 100000]; const ANALYZES = 10;
if (want('sweep')) {
  log('\n## 2) مسح COST مع بقاء الدالتين قابلتين للدمج (EXPLAIN فقط، 10 مرات ANALYZE لكل قيمة)');
  await seed(false); await vacuum(); const rows = [];
  for (const cost of SWEEP) {
    await su.query(`ALTER FUNCTION public.poms_norm(text) COST ${cost}`); await su.query(`ALTER FUNCTION public.poms_key(text) COST ${cost}`);
    for (const [label, key] of TERMS) { const seen = []; for (let i = 0; i < ANALYZES; i++) { await analyze(); seen.push(await plan(db, countSql(key), false)); }
      const seq = seen.filter((p) => p.node === 'Seq Scan').length; const est = seen.map((p) => p.estRows); rows.push({ cost, label, seq, bitmap: seen.length - seq, estMin: Math.min(...est), estMax: Math.max(...est), scanCost: seen[0].scanCost, totalCost: seen[0].totalCost }); } }
  log('| COST | الحالة | عدد مرات Seq Scan من 10 | Bitmap | تقدير الصفوف (min–max) | كلفة المسح التقديرية | كلفة العدّ الكلية |\n|---|---|---|---|---|---|---|'); for (const r of rows) log(`| ${r.cost} | ${r.label} | **${r.seq}** | ${r.bitmap} | ${r.estMin}–${r.estMax} | ${r.scanCost} | ${r.totalCost} |`);
  await su.query('ALTER FUNCTION public.poms_norm(text) COST 100'); await su.query('ALTER FUNCTION public.poms_key(text) COST 100');
}

// ---------------------------------------------------------------- helpers for the variant stages
const setVariant = async (v) => {   // v = 'base' | 'ni:<cost>' (SECURITY DEFINER => never inlined, COST applies) | 'sp:<cost>' (SET search_path => never inlined)
  await su.query('ALTER FUNCTION public.poms_key(text) SECURITY INVOKER RESET ALL COST 100'); await su.query('ALTER FUNCTION public.poms_norm(text) COST 100');
  if (v !== 'base' && !v.startsWith('st:')) { const [kind, cost] = v.split(':'); if (kind === 'ni') await su.query(`ALTER FUNCTION public.poms_key(text) SECURITY DEFINER COST ${Number(cost)}`); if (kind === 'sp') await su.query(`ALTER FUNCTION public.poms_key(text) SET search_path = pg_catalog, public COST ${Number(cost)}`); }
  await su.query(`ALTER INDEX requests_search_trgm_idx ALTER COLUMN 1 SET STATISTICS ${v.startsWith('st:') ? Number(v.split(':')[1]) : -1}`);   // statistics target of the indexed expression (default = database setting)
  await db.end().catch(() => undefined); db = new Client({ connectionString: APP_URL }); await db.connect();   // a session that planned before the ALTER keeps the OLD (inlined) index expression and cannot use the GIN index: always reconnect (see the DEBUG stage)
};
const timeIt = async (c, sql) => { const t = process.hrtime.bigint(); await c.query(sql); return Number(process.hrtime.bigint() - t) / 1e6; };
const forced = async (sql, mode) => { const c = new Client({ connectionString: APP_URL }); await c.connect(); try { await c.query(mode === 'seq' ? 'SET enable_bitmapscan = off; SET enable_indexscan = off' : 'SET enable_seqscan = off'); await c.query(sql); const ms = []; for (let i = 0; i < 2; i++) ms.push(await timeIt(c, sql)); return Math.min(...ms); } finally { await c.end(); } };   // experiment-only oracle (the engine never does this)
const ceil1 = (x) => Math.round(x * 10) / 10;
// ---------------------------------------------------------------- STAGE calib: how expensive is the filter really, in planner cost units?
let calib = null;
if (want('map') || want('calib')) {
  log('\n## 3) معايرة: كلفة الفلتر الحقيقية بوحدات المخطِّط'); await seed(false); await vacuum();
  const unit = (await q1(su, `EXPLAIN (ANALYZE, FORMAT JSON) SELECT count(*) FROM requests WHERE status = 'جديد'`))[0]['QUERY PLAN'][0]; const usPerUnit = unit['Execution Time'] * 1000 / unit.Plan['Total Cost'];
  await setVariant('base'); const full = await forced(`SELECT count(*) FROM requests WHERE ${SQL.count_requests.sql.match(/WHERE true AND (.*) ILIKE \$1/)[1]} ILIKE '%zzzzqqxx%'`, 'seq'); const perRow = full * 1000 / 30000;
  calib = { usPerUnit, perRowUs: perRow, neededCost: Math.round(perRow / usPerUnit / 0.0025) };
  log(`- مسح كامل لـ30,000 صف بالفلتر الكامل: **${ceil1(full)} ms** ⇒ **${ceil1(perRow)} µs/صف**.\n- وحدة كلفة المخطِّط الواحدة ≈ **${ceil1(usPerUnit)} µs** (من \`EXPLAIN ANALYZE\` لمسح عادي).\n- المخطِّط يحسب كلفة الدالة = \`procost × cpu_operator_cost (0.0025)\` لكل استدعاء **غير مدمج**؛ لتطابق الواقع يلزم \`procost\` ≈ **${calib.neededCost}**.`);
}
// ---------------------------------------------------------------- STAGE map: planner choice vs the real best plan, per term and per variant
const MAP_TERMS = ['a', 'e', 'ab', 'cafe', '7f3', 'dead', 'atuoakac', 'swhba', 'perf-1', 'perf-2999', 'perf-29999', 'zzzzqqxx', 'rspr', 'quu'];
const costs = []; let mapSummary = [];
if (want('map')) {
  log('\n## 4) خريطة قرار المخطِّط مقابل الخطة الأفضل فعليًا (استعلام العدّ، بعد VACUUM) — Seq Scan أم Bitmap؟');
  const hits = {}; await setVariant('base'); for (const t of MAP_TERMS) hits[t] = (await q1(su, `SELECT count(*)::int AS n FROM requests WHERE ${SQL.count_requests.sql.match(/WHERE true AND (.*) ILIKE \$1/)[1]} ILIKE ${lit(`%${t}%`)}`))[0].n;
  const orac = {}; for (const t of MAP_TERMS) { const sql = countSql(t); orac[t] = { seq: await forced(sql, 'seq'), bit: await forced(sql, 'bitmap') }; }
  log('| المصطلح (مفتاح ASCII) | المطابقات الفعلية | العدّ بـSeq Scan إجباريًا ms | العدّ بـBitmap إجباريًا ms | الأفضل |\n|---|---|---|---|---|'); for (const t of MAP_TERMS) log(`| ${t} | ${hits[t]} | ${ceil1(orac[t].seq)} | ${ceil1(orac[t].bit)} | ${orac[t].seq < orac[t].bit ? '**Seq**' : '**Bitmap**'} |`);
  const VARS = ['base', 'ni:1000', 'ni:4000', 'sp:4000', 'st:1000', 'st:5000']; log('\n**الخطة التي يختارها المخطِّط لكل متغيّر (S = Seq Scan، B = Bitmap) وندمها = زمن المختار − زمن الأفضل (ms)، بعد 10 عمليات ANALYZE لكل متغيّر:**\n\n| المتغيّر | ' + MAP_TERMS.join(' | ') + ' | مجموع الندم ms | اختيارات خاطئة |\n|---|' + MAP_TERMS.map(() => '---').join('|') + '|---|---|');
  for (const v of VARS) { await setVariant(v); const cells = []; let regret = 0; let wrong = 0;
    for (const t of MAP_TERMS) { let sCount = 0; let est = 0; const ests = []; for (let i = 0; i < 10; i++) { await analyze(); const p = await plan(db, countSql(t), false); if (p.node === 'Seq Scan') sCount++; ests.push(p.estRows); } est = `${Math.min(...ests)}–${Math.max(...ests)}`;
      const chosenSeqFrac = sCount / 10; const best = Math.min(orac[t].seq, orac[t].bit); const chosenMs = chosenSeqFrac * orac[t].seq + (1 - chosenSeqFrac) * orac[t].bit; const rg = chosenMs - best; regret += rg; if (chosenSeqFrac > 0 && orac[t].seq > orac[t].bit + 20) wrong += chosenSeqFrac; if (chosenSeqFrac < 1 && orac[t].bit > orac[t].seq + 20) wrong += 1 - chosenSeqFrac;
      cells.push(`${sCount}S/${10 - sCount}B (${est}) ${rg > 5 ? `+${Math.round(rg)}` : ''}`); }
    mapSummary.push({ v, regret: Math.round(regret), wrong }); log(`| ${v} | ${cells.join(' | ')} | **${Math.round(regret)}** | ${ceil1(wrong)} |`); }
  log('\n(الخلية: عدد مرات اختيار Seq/Bitmap من 10، ثم مدى تقدير الصفوف بين التحليلات، ثم الندم المتوقع إن وُجد. المطابقات الفعلية للمصطلح في الجدول أعلاه.)');
  await setVariant('base');
}

if (want('debug')) {
  log('\n## DEBUG: لماذا لا تُستعمل الفهارس مع الدالة غير المدمجة؟'); await seed(false); await vacuum(); await setVariant('base'); const old = new Client({ connectionString: APP_URL }); await old.connect(); await old.query('SELECT count(*) FROM requests WHERE true'); const sql = countSql('cafe');
  await old.query(`EXPLAIN ${sql}`);   // warms this session's relcache with the inlined index expressions
  await setVariant('ni:1000');
  const show = async (c, label) => { await c.query('SET enable_seqscan = off'); const p = (await q1(c, `EXPLAIN (COSTS ON) ${sql}`)).map((r) => r['QUERY PLAN']).join('\n'); log(`**${label}** (enable_seqscan=off):\n\`\`\`\n${p.replace(/Filter: \(translate[^\n]*/g, 'Filter: (...)').replace(/Index Cond: \([^\n]*/g, 'Index Cond: (...)').slice(0, 700)}\n\`\`\``); };
  await show(old, 'جلسة قديمة (كاش العلاقات محمّل قبل ALTER)'); const fresh = new Client({ connectionString: APP_URL }); await fresh.connect(); await show(fresh, 'جلسة جديدة بعد ALTER');
  log('تعريف الفهرس: ' + (await q1(su, `SELECT substr(pg_get_indexdef('requests_search_trgm_idx'::regclass), 1, 200) AS d`))[0].d + '…');
  await old.end(); await fresh.end(); await setVariant('base');
}

// ---------------------------------------------------------------- STAGE timing: rows + count per term, single and under stress, before/after VACUUM
const median = (a) => { const x = [...a].sort((p2, q2) => p2 - q2); return x[Math.floor(x.length / 2)]; };
const exprOf = SQL.count_requests.sql.match(/WHERE true AND (.*) ILIKE \$1/)[1];
const fuzzySql = (key) => SQL.fuzzy_citizens.sql.replaceAll('$1', `'{${key}}'::text[]`).replaceAll('$2', `'{%${key}%}'::text[]`).replaceAll('$3', '8').replaceAll('$4', '0');
const section = async (c, key) => { const r = await timeIt(c, rowsSql(key)); const k = await timeIt(c, countSql(key)); return { rows: r, count: k, total: r + k }; };   // what the Requests provider does: page query, then capped count
const T_TERMS = [['HIGH (المعاشات ≈17%)', 'atuoakac'], ['MID (ab ≈11%)', 'ab'], ['LOW (1 صف)', 'perf-29999'], ['ZERO', 'zzzzqqxx']];
let bestNi = null; let bestSt = null;
if (want('timing')) {
  bestSt = mapSummary.filter((m) => m.v.startsWith('st:')).sort((p2, q2) => p2.regret - q2.regret || Number(p2.v.split(':')[1]) - Number(q2.v.split(':')[1]))[0]?.v ?? 'st:1000';
  const cand = mapSummary.filter((m) => m.v.startsWith('ni:')).sort((p2, q2) => p2.regret - q2.regret || Number(p2.v.split(':')[1]) - Number(q2.v.split(':')[1]))[0]; bestNi = cand?.v ?? `ni:${calib?.neededCost ?? 3000}`;
  log(`\n## 5) الأزمنة: الصفوف + العدّ + المجموع (ms) — الشروط: base مقابل ${bestNi} و${bestSt}، قبل VACUUM وبعده، منفردًا وتحت ضغط (10 مستخدمين × 3 استعلامات)`);
  log('| المتغيّر | الحالة | المصطلح | الصفوف ms | العدّ ms | المجموع ms |\n|---|---|---|---|---|---|'); const stress = [];
  for (const v of ['base', bestNi, bestSt]) for (const state of ['قبل VACUUM', 'بعد VACUUM']) {
    await setVariant(v); await seed(false); if (state === 'قبل VACUUM') await analyze(); else await vacuum(); await db.end(); db = new Client({ connectionString: APP_URL }); await db.connect();
    for (const [label, key] of T_TERMS) { const runs = []; for (let i = 0; i < 3; i++) runs.push(await section(db, key)); log(`| ${v} | ${state} | ${label} | ${ceil1(median(runs.map((r) => r.rows)))} | ${ceil1(median(runs.map((r) => r.count)))} | **${ceil1(median(runs.map((r) => r.total)))}** |`); }
    const users = await Promise.all(Array.from({ length: 10 }, async (_, u) => { const c = new Client({ connectionString: APP_URL }); await c.connect(); const t0 = Date.now(); const per = []; try { for (const key of ['atuoakac', 'ab', 'perf-29999']) per.push(await section(c, key)); } finally { await c.end(); } return { wall: Date.now() - t0, worstSection: Math.max(...per.map((x) => x.total)) }; }));
    stress.push({ v, state, maxWall: Math.max(...users.map((x) => x.wall)), medWall: median(users.map((x) => x.wall)), worst: Math.round(Math.max(...users.map((x) => x.worstSection))) }); }
  log('\n**تحت الضغط (10 اتصالات متزامنة، كل منها يستعلم HIGH ثم MID ثم LOW متتابعًا):**\n\n| المتغيّر | الحالة | أطول مستخدم ms | وسيط المستخدمين ms | أبطأ قسم واحد ms |\n|---|---|---|---|---|'); for (const x of stress) log(`| ${x.v} | ${x.state} | ${x.maxWall} | ${x.medWall} | ${x.worst} |`);
  await setVariant('base');
}
// ---------------------------------------------------------------- STAGE regress: every other poms_key user + the cost of calling it per row
if (want('regress')) {
  const vs = ['base', bestNi ?? `ni:${calib?.neededCost ?? 3000}`, bestSt ?? 'st:1000']; log(`\n## 6) الانحدار: الاستخدامات الأخرى لـ\`poms_key\` (ms، وسيط 3 تشغيلات، بعد VACUUM) — base مقابل ${vs[1]}`);
  const rows = []; for (const v of vs) { await setVariant(v); await seed(true); await vacuum(); await su.query('ANALYZE dir_orgs').catch(() => undefined); await db.end(); db = new Client({ connectionString: APP_URL }); await db.connect();
    const dirLike = (t) => `SELECT count(*)::int FROM dir_orgs o WHERE public.poms_key(o.name || ' ' || o.address) ILIKE '%' || public.poms_key('${t}') || '%'`;
    const tests = [['ترتيب قائمة المواطنين `ORDER BY poms_key(full_name) collate "C" LIMIT 50`', `SELECT id FROM citizens ORDER BY public.poms_key(full_name) collate "C", id LIMIT 50`], ['كشف تكرار الاسم `poms_key(full_name) = poms_key(x)`', `SELECT id FROM citizens WHERE public.poms_key(full_name) = public.poms_key('محمد سيد 123') LIMIT 5`],
      ['دليل المؤسسات: كثير النتائج (الصحة)', dirLike('الصحة')], ['دليل المؤسسات: قليل النتائج (مؤسسة 9999)', dirLike('مؤسسة 9999')], ['البحث التقاربي للمواطنين (fuzzy، 20k صف)', fuzzySql('atuoakac')], ['مسح كامل بالفلتر (صفر مطابقات، Seq Scan إجباري — كلفة الاستدعاء لكل صف)', null]];
    for (const [label, sql] of tests) { let ms; if (sql === null) ms = await forced(`SELECT count(*) FROM requests WHERE ${exprOf} ILIKE '%zzzzqqxx%'`, 'seq'); else { const r = []; for (let i = 0; i < 3; i++) r.push(await timeIt(db, sql)); ms = median(r); } rows.push({ v, label, ms }); }
    const t0 = Date.now(); await su.query('CREATE INDEX tmp_req_trgm ON requests USING gin (public.poms_key(coalesce(title, \'\') || \' \' || coalesce(description, \'\')) public.gin_trgm_ops)'); const buildMs = Date.now() - t0; await su.query('DROP INDEX tmp_req_trgm'); rows.push({ v, label: 'بناء فهرس GIN trigram على requests (30k صف)', ms: buildMs }); }
  log('| الاستخدام | ' + vs.join(' | ') + ' | فرق ' + vs[1] + ' | فرق ' + vs[2] + ' |\n|---|---|---|---|---|---|'); const labels = [...new Set(rows.map((r) => r.label))]; for (const l of labels) { const g = (v) => rows.find((r) => r.label === l && r.v === v).ms; const a = g(vs[0]); const d = (b) => (b > a * 1.15 + 5 ? `**+${Math.round(((b - a) / a) * 100)}%**` : Math.abs(b - a) <= a * 0.15 + 5 ? '≈ نفسه' : `${Math.round(((b - a) / a) * 100)}%`); log(`| ${l} | ${ceil1(a)} | ${ceil1(g(vs[1]))} | ${ceil1(g(vs[2]))} | ${d(g(vs[1]))} | ${d(g(vs[2]))} |`); }
  await setVariant('base');
}
fs.writeFileSync(path.join(OUTDIR, 'summary.md'), out.join('\n') + '\n'); await su.end(); await db.end();
