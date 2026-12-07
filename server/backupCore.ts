// Generic, catalog-driven database snapshot / restore for the POMS encrypted backup (format v2).
//
// Why generic: the first format (v1) listed 22 tables by hand. Every module added since (Citizen 360, directory, health, correspondence, e-forms, …) was silently left out, and
// restoring deleted `citizens`, which wiped Citizen 360 data through ON DELETE CASCADE (or failed on ON DELETE RESTRICT). Here the table list, columns, primary keys and foreign keys
// come from the PostgreSQL catalog at backup / restore time, so a table added by a FUTURE migration (e.g. `hr_*`) is backed up and restored with no code change, in the right order.
//
// Rules (see BACKUP_POLICY):
//   · replace  (default)  — the table is emptied and refilled from the snapshot, inside ONE transaction (all or nothing);
//   · merge               — accounts / office settings: rows are inserted or updated, nothing is deleted, passwords and machine settings are never rolled back;
//   · insertMissing       — secrets that must come back on a new machine but never overwrite current ones;
//   · never               — not part of the snapshot at all (login sessions, audit log, idempotency keys, machine-specific settings, the backup catalogue itself).
//   · tables that are NOT in the snapshot but depend (FK) on a table being replaced would be emptied or blocked by the database: that is reported as "collateral" and the restore
//     refuses to run until the administrator accepts it explicitly. Nothing is ever lost silently.
import type { Pool, PoolClient } from 'pg';
import { AppError } from './pgStore.ts';

export type TablePolicy = { kind: 'replace' } | { kind: 'merge'; updateColumns: string[] | 'all' } | { kind: 'insertMissing' } | { kind: 'never' };

/** Tables with special handling. Anything not listed (including every future table) is `replace`. `dms_*` is handled by server/dms/backup.ts (files are mirrored separately). */
export const BACKUP_POLICY: Record<string, TablePolicy> = {
  employees: { kind: 'merge', updateColumns: ['full_name', 'role', 'permissions', 'status', 'department', 'secretariat_id', 'job_title'] },   // never roll back passwords, lockouts, counters
  office_settings: { kind: 'merge', updateColumns: ['office_name', 'deputy_name', 'governorate', 'address', 'phone', 'email', 'default_footer', 'custom_districts'] },
  chat_settings: { kind: 'merge', updateColumns: 'all' },
  account_recovery_keys: { kind: 'insertMissing' },
  sessions: { kind: 'never' },            // the signed-in administrator must stay signed in; revoked sessions must not come back
  sys_idempotency: { kind: 'never' },
  backup_records: { kind: 'never' },      // the catalogue of backup files lives outside the snapshot
  audit_logs: { kind: 'never' },          // append-only: a restore must not erase its own history
  network_settings: { kind: 'never' },    // machine-specific (LAN addresses, certificates)
  sys_settings: { kind: 'never' },
  sys_devices: { kind: 'never' },
  sys_totp: { kind: 'never' },
  sys_login_log: { kind: 'never' },
  sys_update_log: { kind: 'never' },
  search_settings: { kind: 'never' },
};
const isDmsTable = (t: string) => t.startsWith('dms_');
export const policyOf = (table: string): TablePolicy => (isDmsTable(table) ? { kind: 'never' } : BACKUP_POLICY[table] ?? { kind: 'replace' });

export interface ColumnInfo { name: string; generated: boolean }
export interface ForeignKey { child: string; parent: string; columns: string[]; parentColumns: string[]; onDelete: 'c' | 'r' | 'n' | 'a' | 'd'; }
export interface Catalog { tables: string[]; columns: Map<string, ColumnInfo[]>; primaryKey: Map<string, string[]>; fks: ForeignKey[]; serials: { table: string; column: string; sequence: string }[] }

const qid = (n: string) => `"${n.replace(/"/g, '""')}"`;

export async function readCatalog(c: PoolClient): Promise<Catalog> {
  const tables = (await c.query(`SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition ORDER BY 1`)).rows.map((r) => r.name as string);
  const columns = new Map<string, ColumnInfo[]>();
  for (const r of (await c.query(`SELECT table_name, column_name, is_generated FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`)).rows) {
    const list = columns.get(r.table_name) ?? []; list.push({ name: r.column_name, generated: r.is_generated === 'ALWAYS' }); columns.set(r.table_name, list);
  }
  const primaryKey = new Map<string, string[]>();
  for (const r of (await c.query(`SELECT cl.relname AS t, array_agg(a.attname::text ORDER BY k.ord) AS cols FROM pg_constraint con JOIN pg_class cl ON cl.oid = con.conrelid JOIN pg_namespace n ON n.oid = cl.relnamespace
      CROSS JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum WHERE con.contype = 'p' AND n.nspname = 'public' GROUP BY cl.relname`)).rows) primaryKey.set(r.t, r.cols);
  const fks: ForeignKey[] = (await c.query(`SELECT cl.relname AS child, pcl.relname AS parent, con.confdeltype AS ondel,
        (SELECT array_agg(a.attname::text ORDER BY k.ord) FROM unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum) AS cols,
        (SELECT array_agg(a.attname::text ORDER BY k.ord) FROM unnest(con.confkey) WITH ORDINALITY AS k(attnum, ord) JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.attnum) AS pcols
      FROM pg_constraint con JOIN pg_class cl ON cl.oid = con.conrelid JOIN pg_class pcl ON pcl.oid = con.confrelid JOIN pg_namespace n ON n.oid = cl.relnamespace
      WHERE con.contype = 'f' AND n.nspname = 'public'`)).rows.map((r) => ({ child: r.child, parent: r.parent, columns: r.cols, parentColumns: r.pcols, onDelete: r.ondel }));
  const serials: Catalog['serials'] = [];
  for (const t of tables) for (const col of columns.get(t) ?? []) {
    const s = (await c.query(`SELECT pg_get_serial_sequence($1, $2) AS s`, [qid(t), col.name])).rows[0]?.s as string | null;
    if (s) serials.push({ table: t, column: col.name, sequence: s });
  }
  return { tables, columns, primaryKey, fks, serials };
}

export interface DbSnapshot { tables: Record<string, Record<string, unknown>[]>; skipped: string[] }

/** One consistent picture of every table (REPEATABLE READ, read-only): rows are the database's own `to_jsonb`, so any column type round-trips. */
export async function snapshotDatabase(pool: Pool): Promise<DbSnapshot> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const cat = await readCatalog(c); const tables: DbSnapshot['tables'] = {}; const skipped: string[] = [];
    for (const t of cat.tables) {
      if (policyOf(t).kind === 'never') { skipped.push(t); continue; }
      tables[t] = (await c.query(`SELECT to_jsonb(t) AS r FROM ${qid(t)} t`)).rows.map((x) => x.r);
    }
    await c.query('COMMIT');
    return { tables, skipped };
  } catch (e) { await c.query('ROLLBACK').catch(() => undefined); throw e; } finally { c.release(); }
}

// ------------------------------------------------------------------------------------------------ v1 (hand-listed, camelCase) → generic
const V1_TABLES: Record<string, string> = { secretariats: 'secretariats', employees: 'employees', citizens: 'citizens', citizenDocs: 'citizen_docs', ministries: 'ministries', requests: 'requests', requestMinistries: 'request_ministries',
  requestHistory: 'request_history', archiveDocs: 'archive_docs', letterTemplates: 'letter_templates', printedDocs: 'printed_docs', notifications: 'notifications', trashItems: 'trash_items', officeSettings: 'office_settings',
  whatsappGroups: 'whatsapp_groups', whatsappTemplates: 'whatsapp_templates' };
const V1_CHAT: Record<string, string> = { conversations: 'chat_conversations', members: 'chat_members', messages: 'chat_messages', edits: 'chat_message_edits', acks: 'chat_announcement_acks', settings: 'chat_settings' };
const snake = (k: string) => k.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`);
const snakeRow = (r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [snake(k), v]));
/** Old backups (format v1) carry drizzle camelCase rows for the tables that existed then. Only those tables appear in the converted snapshot; everything else is reported as «not in the backup». */
export function v1ToGeneric(tables: Record<string, unknown>): Record<string, Record<string, unknown>[]> {
  const out: Record<string, Record<string, unknown>[]> = {};
  for (const [k, t] of Object.entries(V1_TABLES)) { const rows = (tables as Record<string, unknown>)[k]; if (Array.isArray(rows)) out[t] = rows.map((r) => snakeRow(r as Record<string, unknown>)); }
  const chat = (tables as { chat?: Record<string, unknown> }).chat;
  if (chat) for (const [k, t] of Object.entries(V1_CHAT)) { const rows = chat[k]; if (Array.isArray(rows)) out[t] = rows.map((r) => snakeRow(r as Record<string, unknown>)); }
  return out;
}

// ------------------------------------------------------------------------------------------------ plan
export interface Collateral { table: string; rows: number; effect: 'delete' | 'nullify'; via: string }
export interface RestorePlan {
  replace: { table: string; backupRows: number; currentRows: number }[];
  merge: { table: string; backupRows: number }[];
  insertMissing: { table: string; backupRows: number }[];
  notInBackup: string[];                // tables that exist now but are not in the snapshot and are unaffected
  droppedFromSchema: string[];          // in the snapshot but no longer in the database (a later migration removed them)
  collateral: Collateral[];             // tables NOT in the snapshot whose rows the restore would delete / nullify
  clearOrder: string[];                 // explicit delete order: children first
  insertOrder: string[];                // parents first
}
export class RestoreNeedsAcceptance extends AppError {
  constructor(public plan: RestorePlan) { super('الاستعادة ستحذف بيانات في جداول غير موجودة في هذه النسخة؛ راجع القائمة ووافق صراحةً للمتابعة.', 409); }
}

function topo(tables: string[], fks: ForeignKey[]): string[] {
  const set = new Set(tables); const indeg = new Map(tables.map((t) => [t, 0])); const kids = new Map<string, string[]>();
  for (const f of fks) { if (f.child === f.parent || !set.has(f.child) || !set.has(f.parent)) continue; indeg.set(f.child, (indeg.get(f.child) ?? 0) + 1); kids.set(f.parent, [...(kids.get(f.parent) ?? []), f.child]); }
  const ready = tables.filter((t) => (indeg.get(t) ?? 0) === 0).sort(); const out: string[] = [];
  while (ready.length) { const t = ready.shift()!; out.push(t); for (const k of kids.get(t) ?? []) { indeg.set(k, (indeg.get(k) ?? 1) - 1); if (indeg.get(k) === 0) { ready.push(k); ready.sort(); } } }
  if (out.length !== tables.length) throw new AppError(`تعذّر ترتيب الجداول للاستعادة (ارتباط دائري بين: ${tables.filter((t) => !out.includes(t)).join('، ')}). لم يُغيَّر شيء.`, 500);
  return out;
}

export async function planRestore(c: PoolClient, snap: Record<string, Record<string, unknown>[]>, cat?: Catalog): Promise<{ plan: RestorePlan; cat: Catalog }> {
  const catalog = cat ?? await readCatalog(c); const existing = new Set(catalog.tables);
  const inSnap = Object.keys(snap).filter((t) => existing.has(t)); const droppedFromSchema = Object.keys(snap).filter((t) => !existing.has(t));
  const kindOf = (t: string) => policyOf(t).kind;
  const replaceT = inSnap.filter((t) => kindOf(t) === 'replace'); const mergeT = inSnap.filter((t) => kindOf(t) === 'merge'); const missT = inSnap.filter((t) => kindOf(t) === 'insertMissing');
  // collateral: tables outside the snapshot that reference (directly or through other collateral tables) a table that is about to be emptied
  const replaced = new Set(replaceT); const inPlan = new Set([...replaceT, ...mergeT, ...missT]); const collateral: Collateral[] = []; const seen = new Set<string>(); const queue = [...replaceT];
  const cnt = async (t: string, where = '') => Number((await c.query(`SELECT count(*)::bigint AS n FROM ${qid(t)} ${where}`)).rows[0].n);
  while (queue.length) {
    const parent = queue.shift()!;
    for (const f of catalog.fks.filter((x) => x.parent === parent && x.child !== parent)) {
      if (inPlan.has(f.child) || seen.has(f.child)) continue;
      if (f.onDelete === 'n') { const n = await cnt(f.child, `WHERE ${f.columns.map((col) => `${qid(col)} IS NOT NULL`).join(' OR ')}`); if (n) { seen.add(f.child); collateral.push({ table: f.child, rows: n, effect: 'nullify', via: parent }); } continue; }
      const n = await cnt(f.child); seen.add(f.child); if (n) collateral.push({ table: f.child, rows: n, effect: 'delete', via: parent }); queue.push(f.child);
    }
  }
  const clearT = collateral.filter((x) => x.effect === 'delete').map((x) => x.table);
  const orderAll = topo([...new Set([...replaceT, ...mergeT, ...missT, ...clearT])], catalog.fks);
  const plan: RestorePlan = {
    replace: [], merge: mergeT.map((t) => ({ table: t, backupRows: snap[t].length })), insertMissing: missT.map((t) => ({ table: t, backupRows: snap[t].length })),
    notInBackup: catalog.tables.filter((t) => !inSnap.includes(t) && policyOf(t).kind !== 'never' && !seen.has(t)), droppedFromSchema, collateral,
    insertOrder: orderAll.filter((t) => inPlan.has(t)), clearOrder: [...orderAll].reverse().filter((t) => replaced.has(t) || clearT.includes(t)),
  };
  for (const t of replaceT) plan.replace.push({ table: t, backupRows: snap[t].length, currentRows: await cnt(t) });
  return { plan, cat: catalog };
}

// ------------------------------------------------------------------------------------------------ execute
export interface RestoreReport { replaced: Record<string, number>; merged: Record<string, number>; insertedMissing: Record<string, number>; cleared: Record<string, number>; skippedRows: Record<string, number>; nulledReferences: Record<string, number> }
const CHUNK = 1000;

export async function executeRestore(c: PoolClient, snap: Record<string, Record<string, unknown>[]>, accept: boolean): Promise<{ plan: RestorePlan; report: RestoreReport }> {
  const { plan, cat } = await planRestore(c, snap);
  if (plan.collateral.length && !accept) throw new RestoreNeedsAcceptance(plan);
  const report: RestoreReport = { replaced: {}, merged: {}, insertedMissing: {}, cleared: {}, skippedRows: {}, nulledReferences: {} };
  // 1) empty children first (replace tables and accepted collateral)
  for (const t of plan.clearOrder) { const r = await c.query(`DELETE FROM ${qid(t)}`); if (!plan.replace.some((x) => x.table === t)) report.cleared[t] = r.rowCount ?? 0; }
  // 2) refill parents first
  for (const t of plan.insertOrder) {
    const rows = snap[t]; if (!rows.length) { if (plan.replace.some((x) => x.table === t)) report.replaced[t] = 0; continue; }
    const colInfo = cat.columns.get(t) ?? []; const dbCols = new Set(colInfo.filter((x) => !x.generated).map((x) => x.name));
    const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((k) => dbCols.has(k)); if (!keys.length) continue;
    const pk = cat.primaryKey.get(t) ?? []; const policy = policyOf(t);
    const selfRef = cat.fks.some((f) => f.child === t && f.parent === t);
    // referential filter: a row whose parent is missing (account deleted since, …) is skipped (or its optional reference nulled) instead of aborting the whole restore
    const filters: string[] = []; const select = keys.map((k) => `r.${qid(k)}`);
    for (const f of cat.fks.filter((x) => x.child === t && x.columns.length === 1 && x.child !== x.parent)) {
      const col = f.columns[0]; const exists = `EXISTS (SELECT 1 FROM ${qid(f.parent)} p WHERE p.${qid(f.parentColumns[0])} = r.${qid(col)})`; const i = keys.indexOf(col); if (i < 0) continue;
      if (f.onDelete === 'n') select[i] = `CASE WHEN r.${qid(col)} IS NULL OR ${exists} THEN r.${qid(col)} END`; else filters.push(`(r.${qid(col)} IS NULL OR ${exists})`);
    }
    const selectSql = (extraWhere = '') => `SELECT ${select.join(', ')} FROM jsonb_populate_recordset(null::${qid(t)}, $1::jsonb) AS r${filters.length || extraWhere ? ` WHERE ${[...filters, extraWhere].filter(Boolean).join(' AND ')}` : ''}`;
    const parts = selfRef ? [rows] : Array.from({ length: Math.ceil(rows.length / CHUNK) }, (_, i) => rows.slice(i * CHUNK, (i + 1) * CHUNK));   // a self-referencing table goes in ONE statement (FK checked at the end of it)
    let done = 0;
    if (policy.kind === 'replace') {
      for (const part of parts) done += (await c.query(`INSERT INTO ${qid(t)} (${keys.map(qid).join(', ')}) ${selectSql()}`, [JSON.stringify(part)])).rowCount ?? 0;
      report.replaced[t] = done; if (done < rows.length) report.skippedRows[t] = rows.length - done;
    } else {
      // merge / insertMissing never delete. Existing rows (same primary key) are updated in the allowed columns only (merge); every other row is inserted, and a row that would break ANOTHER unique rule
      // (e.g. a different local account already uses that username) is skipped instead of aborting the whole restore.
      const upd = policy.kind === 'merge' ? (policy.updateColumns === 'all' ? keys.filter((k) => !pk.includes(k)) : policy.updateColumns.filter((k) => keys.includes(k))) : [];
      for (const part of parts) {
        if (upd.length && pk.length && pk.every((k) => keys.includes(k))) done += (await c.query(`UPDATE ${qid(t)} AS t SET ${upd.map((k) => `${qid(k)} = r.${qid(k)}`).join(', ')} FROM jsonb_populate_recordset(null::${qid(t)}, $1::jsonb) AS r WHERE ${pk.map((k) => `t.${qid(k)} = r.${qid(k)}`).join(' AND ')}`, [JSON.stringify(part)])).rowCount ?? 0;
        done += (await c.query(`INSERT INTO ${qid(t)} (${keys.map(qid).join(', ')}) ${selectSql()} ON CONFLICT DO NOTHING`, [JSON.stringify(part)])).rowCount ?? 0;
      }
      (policy.kind === 'merge' ? report.merged : report.insertedMissing)[t] = done;
      const conflicted = rows.length - done; if (policy.kind === 'merge' && conflicted > 0) report.skippedRows[t] = conflicted;
    }
  }
  // 3) sequences stay ahead of restored rows
  for (const s of cat.serials) if (plan.insertOrder.includes(s.table)) await c.query(`SELECT setval($1, GREATEST((SELECT COALESCE(MAX(${qid(s.column)}), 0) FROM ${qid(s.table)}), 1))`, [s.sequence]);
  // 4) the restored tables must hold exactly what the backup held (minus rows the referential filter skipped): otherwise roll everything back
  for (const x of plan.replace) {
    const n = Number((await c.query(`SELECT count(*)::bigint AS n FROM ${qid(x.table)}`)).rows[0].n); const expected = x.backupRows - (report.skippedRows[x.table] ?? 0);
    if (n !== expected) throw new AppError(`فشل التحقق بعد الاستعادة في الجدول ${x.table} (المتوقع ${expected} والموجود ${n}). أُلغيت الاستعادة ولم يُغيَّر شيء.`, 500);
  }
  return { plan, report };
}
