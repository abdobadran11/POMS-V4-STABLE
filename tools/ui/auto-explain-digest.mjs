// Digest of the PostgreSQL auto_explain log written by the gate when POMS_TEST_AUTO_EXPLAIN=1 (<results>/pg-auto-explain.log) — read-only, nothing is run against any database.
// For every slow search statement it prints: time, duration, kind (ROWS = page query, COUNT = capped total, FUZZY = typo-tolerant pass), plan node, the planner's ESTIMATED match count and scan cost, buffers, JIT.
// usage: node tools/ui/auto-explain-digest.mjs <pg-auto-explain.log> [--only=ROWS,COUNT,FUZZY] [--from=HH:MM:SS] [--to=HH:MM:SS]
import fs from 'node:fs';
const [FILE, ...opts] = process.argv.slice(2); if (!FILE) { console.error('usage: auto-explain-digest.mjs <log> [--only=ROWS,COUNT] [--from=HH:MM:SS] [--to=HH:MM:SS]'); process.exit(2); }
const opt = (k) => (opts.find((o) => o.startsWith(`--${k}=`)) ?? '').split('=')[1]; const only = opt('only')?.split(','); const from = opt('from'); const to = opt('to');
const text = fs.readFileSync(FILE, 'utf8'); const entries = text.split(/\n(?=\d{4}-\d\d-\d\d [\d:.]+ \w+ \[\d+\] LOG:  duration:)/).filter((e) => /LOG:  duration:/.test(e));
const kindOf = (q) => (q.startsWith('SELECT *, (CASE WHEN tn ILIKE ALL') ? 'ROWS' : q.includes('SELECT count(*)::int AS n FROM (SELECT 1 FROM') ? 'COUNT' : q.startsWith('WITH f AS MATERIALIZED') ? 'FUZZY' : q.startsWith('INSERT') ? 'INSERT' : q.startsWith('DELETE') ? 'DELETE' : 'OTHER');
const out = []; for (const e of entries) {
  const ts = e.match(/^\d{4}-\d\d-\d\d ([\d:.]+)/)[1]; if ((from && ts < from) || (to && ts > to)) continue;
  const q = ((e.match(/Query Text: ([\s\S]*?)\n\t[A-Z(]/) ?? [])[1] ?? '').replace(/\s+/g, ' '); const kind = kindOf(q); if (only && !only.includes(kind)) continue;
  const dur = Number(e.match(/duration: ([\d.]+) ms/)[1]); const tbl = (q.match(/FROM (requests|citizens|ministries|dir_orgs|printed_docs|employees|chat_messages|audit_logs|archive_docs|notifications|secretariats)/) ?? [])[1] ?? '';
  const node = /Seq Scan/.test(e) ? 'Seq Scan' : /Bitmap Heap Scan/.test(e) ? 'Bitmap' : /Index (Only )?Scan/.test(e) ? 'Index' : '—'; const est = e.match(/(?:Seq Scan|Bitmap Heap Scan|Index Scan) on \w+\s+\(cost=[\d.]+\.\.([\d.]+) rows=(\d+)/);
  const buf = (e.match(/Buffers: (shared[^\n]*)/) ?? [])[1] ?? ''; const jit = Number((e.match(/JIT:[\s\S]*?Total ([\d.]+) ms/) ?? [])[1] ?? 0); const par = (e.match(/Query Parameters: \$1 = '([^']*)'/) ?? [])[1] ?? '';
  out.push({ ts, kind, tbl, dur: Math.round(dur), node, estRows: est?.[2] ?? '', scanCost: est?.[1] ?? '', buf: buf.slice(0, 46), jit, par });
}
console.log('time | kind | table | ms | node | planner est. rows | scan cost | buffers | jit ms | $1'); for (const r of out) console.log([r.ts, r.kind, r.tbl, r.dur, r.node, r.estRows, r.scanCost, r.buf, r.jit, r.par].join(' | '));
console.log(`\n${out.length} statements`);
