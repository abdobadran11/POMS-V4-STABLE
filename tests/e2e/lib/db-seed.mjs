// Test helpers for the backup / restore suite: read the PostgreSQL catalog, fill EVERY table with synthetic rows (so no table can be forgotten by the backup code),
// and fingerprint tables so "restore = exactly the state at backup time" can be proven row by row. Synthetic data only.
import crypto from 'node:crypto';

const q = async (pg, text, params = []) => (await pg.query(text, params)).rows;
const qid = (n) => `"${n.replace(/"/g, '""')}"`;

export async function loadCatalog(pg) {
  const tables = (await q(pg, `SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r','p') ORDER BY 1`)).map((r) => r.name);
  const cols = new Map();
  for (const r of await q(pg, `SELECT table_name, column_name, data_type, udt_name, is_nullable, column_default, is_identity, is_generated FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`)) {
    const list = cols.get(r.table_name) ?? []; list.push({ name: r.column_name, type: r.data_type, udt: r.udt_name, notNull: r.is_nullable === 'NO', hasDefault: !!r.column_default || r.is_identity === 'YES', generated: r.is_generated === 'ALWAYS' }); cols.set(r.table_name, list);
  }
  const fks = (await q(pg, `SELECT cl.relname AS child, pcl.relname AS parent, con.confdeltype AS del,
      (SELECT array_agg(a.attname::text ORDER BY k.ord) FROM unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum) AS cols,
      (SELECT array_agg(a.attname::text ORDER BY k.ord) FROM unnest(con.confkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.attnum) AS pcols
    FROM pg_constraint con JOIN pg_class cl ON cl.oid = con.conrelid JOIN pg_class pcl ON pcl.oid = con.confrelid JOIN pg_namespace n ON n.oid = cl.relnamespace WHERE con.contype = 'f' AND n.nspname = 'public'`));
  return { tables, cols, fks };
}
export function topoOrder(tables, fks) {
  const set = new Set(tables); const indeg = new Map(tables.map((t) => [t, 0])); const kids = new Map();
  for (const f of fks) { if (f.child === f.parent || !set.has(f.child) || !set.has(f.parent)) continue; indeg.set(f.child, indeg.get(f.child) + 1); kids.set(f.parent, [...(kids.get(f.parent) ?? []), f.child]); }
  const ready = tables.filter((t) => indeg.get(t) === 0).sort(); const out = [];
  while (ready.length) { const t = ready.shift(); out.push(t); for (const k of kids.get(t) ?? []) { indeg.set(k, indeg.get(k) - 1); if (indeg.get(k) === 0) { ready.push(k); ready.sort(); } } }
  if (out.length !== tables.length) throw new Error(`FK cycle among ${tables.filter((t) => !out.includes(t))}`);
  return out;
}

/** Values that satisfy the table CHECK constraints of the current schema (kept here, in the test, on purpose). */
const CHECK_VALUES = { 'print_letterheads.kind': 'digital', 'print_documents.status': 'draft', 'print_documents.paper': 'digital', 'cz_categories.kind': 'text', 'cz_events.kind': 'visit', 'dir_orgs.org_kind': 'institution', 'health_availability.state': 'available', 'corr_docs.direction': 'general', 'corr_docs.kind': 'letter', 'request_archive.status': 'archived' };

const valueFor = (table, col, i) => {
  if (table === 'office_missions' && col.name === 'planned_end') return `2026-01-0${(i % 8) + 1}T11:00:00Z`;
  if (table === 'office_missions' && col.name === 'actual_end') return `2026-01-0${(i % 8) + 1}T11:00:00Z`;
  const k = `${table}.${col.name}`; if (k in CHECK_VALUES) return CHECK_VALUES[k];
  const tag = `${table}.${col.name}.${i}`;
  if (col.udt.startsWith('_')) return col.udt === '_text' ? [`قيمة-${tag}`, 'b'] : [i + 1];
  switch (col.type) {
    case 'text': case 'character varying': case 'character': return `اصطناعي ${tag}`;
    case 'integer': case 'smallint': case 'bigint': return i + 1;
    case 'numeric': case 'real': case 'double precision': return 1.5 * (i + 1);
    case 'boolean': return i % 2 === 0;
    case 'timestamp with time zone': case 'timestamp without time zone': return `2026-01-0${(i % 8) + 1}T10:00:00Z`;
    case 'date': return `2026-01-0${(i % 8) + 1}`;
    case 'jsonb': case 'json': return JSON.stringify({ k: i, t: 'اختبار' });
    case 'uuid': return crypto.randomUUID();
    default: return `x${i}`;
  }
};

/** Inserts `rows` synthetic rows into every table of `tables` (parents first). Columns that have DEFAULTs keep them. Returns the number of rows inserted per table. */
export async function seedTables(pg, cat, tables, { rows = 2, offset = 0, skip = new Set() } = {}) {
  const inserted = {};
  for (const t of topoOrder(tables, cat.fks)) {
    if (skip.has(t)) continue; inserted[t] = 0;
    const tcols = cat.cols.get(t).filter((c) => !c.generated); const fks = cat.fks.filter((f) => f.child === t);
    for (let i = 0; i < rows; i++) {
      const names = []; const vals = []; let ok = true;
      for (const c of tcols) {
        const fk = fks.find((f) => f.cols.includes(c.name));
        if (fk) {
          if (fk.child === fk.parent) { if (c.notNull) { ok = false; } continue; }
          const pc = fk.pcols[fk.cols.indexOf(c.name)]; const parents = await q(pg, `SELECT ${qid(pc)} AS v FROM ${qid(fk.parent)} ORDER BY 1 LIMIT 5`);
          if (!parents.length) { if (c.notNull) ok = false; continue; }
          names.push(c.name); vals.push(parents[i % parents.length].v); continue;
        }
        if (c.hasDefault) continue;
        names.push(c.name); vals.push(valueFor(t, c, offset + i));
      }
      if (!ok) continue;
      try {
        const r = await pg.query(`INSERT INTO ${qid(t)} (${names.map(qid).join(', ')}) VALUES (${names.map((_, j) => `$${j + 1}`).join(', ')}) ON CONFLICT DO NOTHING`, vals);
        inserted[t] += r.rowCount ?? 0;
      } catch (e) { inserted[`!${t}`] = (inserted[`!${t}`] ?? '') + String(e.message).slice(0, 80); }
    }
  }
  return inserted;
}

/** md5 over the rows of each table (as the database prints them, order-independent) + row count. `columns` restricts a table to some of its columns (merge tables). */
export async function fingerprint(pg, tables, columns = {}) {
  const out = {};
  for (const t of tables) {
    const cols = columns[t]; const expr = cols ? `to_jsonb(r)` : 'to_jsonb(t)';
    const from = cols ? `(SELECT ${cols.map(qid).join(', ')} FROM ${qid(t)}) r` : `${qid(t)} t`;
    const row = (await q(pg, `SELECT count(*)::int AS n, md5(coalesce(string_agg(${expr}::text, '|' ORDER BY ${expr}::text), '')) AS h FROM ${from}`))[0];
    out[t] = `${row.n}:${row.h}`;
  }
  return out;
}
export const diffFingerprints = (a, b) => Object.keys({ ...a, ...b }).filter((t) => a[t] !== b[t]);
