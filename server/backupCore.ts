// Generic, catalog-driven database snapshot / restore for the POMS encrypted backup (format v2).
//
// Why generic: the first format (v1) listed 22 tables by hand. Every module added since (Citizen 360, directory, health, correspondence, e-forms, …) was silently left out, and
// restoring deleted `citizens`, which wiped Citizen 360 data through ON DELETE CASCADE (or failed on ON DELETE RESTRICT). Here the table list, columns, primary keys and foreign keys
// come from the PostgreSQL catalog at backup / restore time, so a table added by a FUTURE migration (e.g. `hr_*`) is backed up and restored with no code change, in the right order.
//
// Rules for every table (see resolvePolicy):
//   · replace  (default)  — the table is emptied and refilled from the snapshot, inside ONE transaction (all or nothing);
//   · merge               — accounts / office settings: rows are inserted or updated, nothing is deleted, passwords and machine settings are never rolled back;
//   · insertMissing       — secrets that must come back on a new machine but never overwrite current ones;
//   · never               — not part of the snapshot at all (login sessions, audit log, idempotency keys, machine-specific settings, the backup catalogue itself).
// A module declares its policy NEXT TO THE TABLE, in its own migration:   COMMENT ON TABLE hr_x IS 'poms:backup=replace';   (replace | never | insertMissing)
// A table with NO declaration is still backed up (a forgotten table must never mean silently lost data) — unless it has columns that look like secrets or machine identity
// (password, token, key material, device/machine ids…): then it is EXCLUDED, the backup is marked incomplete and says why, until its module declares a policy. A test fails the build for such a table.
//
// Precision: bigint / numeric / jsonb / their arrays travel as TEXT inside the snapshot (JavaScript numbers lose digits above 2^53, and jsonb scale like 1.10), and are decoded by PostgreSQL on restore.
// Safety: tables outside the snapshot that depend on a replaced table are "collateral" and need explicit acceptance bound to the plan that was shown (planToken); every table of the backup
// domain is locked while restoring and must end up exactly as announced, otherwise everything is rolled back.
import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { AppError } from './pgStore.ts';

export type TablePolicy = { kind: 'replace' } | { kind: 'merge'; updateColumns: string[] | 'all' } | { kind: 'insertMissing'; /** columns set on the rows that were actually INSERTED by a restore (never on rows that already existed), e.g. «not verified on this machine yet» */ markInserted?: Record<string, string | null> } | { kind: 'never' };

/** Policies kept in code for tables created before the comment convention existed. A new module should use the COMMENT form instead. */
export const BACKUP_POLICY: Record<string, TablePolicy> = {
  employees: { kind: 'merge', updateColumns: ['full_name', 'role', 'permissions', 'status', 'department', 'secretariat_id', 'job_title'] },   // never roll back passwords, lockouts, counters
  office_settings: { kind: 'merge', updateColumns: ['office_name', 'deputy_name', 'governorate', 'address', 'phone', 'email', 'default_footer', 'custom_districts'] },
  chat_settings: { kind: 'merge', updateColumns: 'all' },
  account_recovery_keys: { kind: 'insertMissing' },
  // Google service-account keys of the e-forms module (sealed with a master key that is NOT in the database). A restore must never replace a CURRENT valid credential (rotated since the backup) nor
  // resurrect one that was deliberately revoked, and never delete one: rows missing here are inserted from the backup, rows that exist stay exactly as they are. Inserted rows are flagged
  // «not verified» because on another machine the master key may be absent (the key must then be uploaded again). See docs/BACKUP-RESTORE.md, «بيانات اعتماد Google».
  ef_credentials: { kind: 'insertMissing', markInserted: { last_verified_at: null, last_verify_error: 'مستعاد من نسخة احتياطية: اضغط «تحقق»؛ إن فشل التحقق على هذا الجهاز فارفع ملف مفتاح حساب الخدمة من جديد.' } },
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
const isDmsTable = (t: string) => t.startsWith('dms_');   // handled by server/dms/backup.ts (files are mirrored separately)
/** Column names that look like secrets or machine identity: such a table must declare its policy before it can enter a backup. */
export const SENSITIVE_COLUMN = /(^|_)(password|passwd|secret|token|private_?key|credentials?_(secret|key|json|hash|enc)|api_?key|key_hash|key_enc|secret_enc|encrypted_?key|totp|recovery_hashes?|seed|cert(ificate)?_?(pem|key)|device_id|machine_id|hostname)(_|$)/i;
const COMMENT_POLICY = /poms:backup=(replace|never|insertMissing)\b/;

export interface ColumnInfo { name: string; generated: boolean; type: string; udt: string }
export interface ForeignKey { child: string; parent: string; columns: string[]; parentColumns: string[]; onDelete: 'c' | 'r' | 'n' | 'a' | 'd'; }
export interface Catalog { tables: string[]; columns: Map<string, ColumnInfo[]>; primaryKey: Map<string, string[]>; fks: ForeignKey[]; serials: { table: string; column: string; sequence: string }[]; comments: Map<string, string> }
export interface ResolvedPolicy { policy: TablePolicy; origin: 'code' | 'comment' | 'dms' | 'unclassified'; sensitiveColumns: string[] }

const qid = (n: string) => `"${n.replace(/"/g, '""')}"`;

export function resolvePolicy(table: string, cat: Pick<Catalog, 'columns' | 'comments'>): ResolvedPolicy {
  if (isDmsTable(table)) return { policy: { kind: 'never' }, origin: 'dms', sensitiveColumns: [] };
  if (BACKUP_POLICY[table]) return { policy: BACKUP_POLICY[table], origin: 'code', sensitiveColumns: [] };
  const m = COMMENT_POLICY.exec(cat.comments.get(table) ?? ''); if (m) return { policy: { kind: m[1] as 'replace' | 'never' | 'insertMissing' }, origin: 'comment', sensitiveColumns: [] };
  const sensitive = (cat.columns.get(table) ?? []).map((c) => c.name).filter((n) => SENSITIVE_COLUMN.test(n));
  return sensitive.length ? { policy: { kind: 'never' }, origin: 'unclassified', sensitiveColumns: sensitive } : { policy: { kind: 'replace' }, origin: 'unclassified', sensitiveColumns: [] };
}
export const policyKind = (table: string, cat: Pick<Catalog, 'columns' | 'comments'>) => resolvePolicy(table, cat).policy.kind;

export async function readCatalog(c: PoolClient): Promise<Catalog> {
  const tables = (await c.query(`SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition ORDER BY 1`)).rows.map((r) => r.name as string);
  const columns = new Map<string, ColumnInfo[]>();
  for (const r of (await c.query(`SELECT table_name, column_name, is_generated, data_type, udt_name FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`)).rows) {
    const list = columns.get(r.table_name) ?? []; list.push({ name: r.column_name, generated: r.is_generated === 'ALWAYS', type: r.data_type, udt: r.udt_name }); columns.set(r.table_name, list);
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
  const comments = new Map<string, string>();
  for (const r of (await c.query(`SELECT c.relname AS t, obj_description(c.oid, 'pg_class') AS d FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')`)).rows) if (r.d) comments.set(r.t, r.d);
  return { tables, columns, primaryKey, fks, serials, comments };
}

// ------------------------------------------------------------------------------------------------ snapshot (lossless)
export const ENCODING = 'lossless-1';
export interface DbSnapshot { tables: Record<string, Record<string, unknown>[]>; skipped: string[]; encoding: typeof ENCODING; unclassified: string[]; excludedUnclassified: { table: string; columns: string[] }[] }

/** `to_jsonb(row)` with every precision-sensitive column replaced by its TEXT form: bigint / numeric, jsonb / json (kept verbatim, scale included), and arrays of bigint / numeric. */
export const snapshotSelect = (table: string, cols: ColumnInfo[]): string => {
  const over: string[] = [];
  for (const c of cols) {
    if (c.generated) continue; const ref = `t.${qid(c.name)}`;
    if (c.type === 'bigint' || c.type === 'numeric' || c.type === 'jsonb' || c.type === 'json') over.push(`'${c.name.replace(/'/g, "''")}', ${ref}::text`);
    else if (c.type === 'ARRAY' && (c.udt === '_int8' || c.udt === '_numeric')) over.push(`'${c.name.replace(/'/g, "''")}', ${ref}::text[]`);
  }
  let expr = 'to_jsonb(t)'; for (let i = 0; i < over.length; i += 40) expr += ` || jsonb_build_object(${over.slice(i, i + 40).join(', ')})`;
  return `SELECT ${expr} AS r FROM ${qid(table)} t`;
};
/** How a column is read back from the snapshot (decoding the text form of jsonb / json). */
export const decodeExpr = (col: ColumnInfo | undefined, lossless: boolean): string => {
  const ref = `r.${qid(col?.name ?? '')}`;
  if (!col || !lossless || (col.type !== 'jsonb' && col.type !== 'json')) return ref;
  return `CASE WHEN ${ref} IS NULL THEN NULL WHEN jsonb_typeof(${ref}::jsonb) = 'null' THEN NULL WHEN jsonb_typeof(${ref}::jsonb) = 'string' THEN (${ref}::jsonb #>> '{}')::${col.type} ELSE ${ref}::${col.type} END`;
};

/** One consistent picture of every table (REPEATABLE READ, read-only). */
export async function snapshotDatabase(pool: Pool): Promise<DbSnapshot> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const cat = await readCatalog(c); const tables: DbSnapshot['tables'] = {}; const skipped: string[] = []; const unclassified: string[] = []; const excludedUnclassified: DbSnapshot['excludedUnclassified'] = [];
    for (const t of cat.tables) {
      const rp = resolvePolicy(t, cat);
      if (rp.policy.kind === 'never') { skipped.push(t); if (rp.origin === 'unclassified') excludedUnclassified.push({ table: t, columns: rp.sensitiveColumns }); continue; }
      if (rp.origin === 'unclassified') unclassified.push(t);
      tables[t] = (await c.query(snapshotSelect(t, cat.columns.get(t) ?? []))).rows.map((x) => x.r);
    }
    await c.query('COMMIT');
    return { tables, skipped, encoding: ENCODING, unclassified, excludedUnclassified };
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
export interface Exposure { table: string; kind: 'replace' | 'merge' | 'insertMissing'; currentRows: number; backupRows: number; willLose: number | null; willAppear: number | null; willOverwrite?: number; /** insertMissing: rows of the backup whose key already exists now — the CURRENT row stays, it is not replaced */ keepExisting?: number }
export interface FilesExposure { inBackup: number; willOverwrite: number; missingFromMirror: number; notRecoverable: number }
export interface RestorePlan {
  replace: { table: string; backupRows: number; currentRows: number }[];
  merge: { table: string; backupRows: number }[];
  insertMissing: { table: string; backupRows: number }[];
  exposure: Exposure[];                 // what is at risk, table by table: rows that exist now and will NOT exist after (created after the backup), rows that will reappear, merged fields overwritten
  notInBackup: string[];                // tables that exist now but are not in the snapshot and are unaffected
  droppedFromSchema: string[];          // in the snapshot but no longer in the database (a later migration removed them)
  excludedByPolicy: string[];           // tables never touched by a restore (sessions, audit log, machine settings, …)
  collateral: Collateral[];             // tables NOT in the snapshot whose rows the restore would delete / nullify
  clearOrder: string[];                 // explicit delete order: children first
  insertOrder: string[];                // parents first
  files?: FilesExposure;                // filled in by the backup service (office files)
  planToken: string;                    // binds an acceptance to exactly this plan (table names + effects, never row counts)
}
export class RestoreNeedsAcceptance extends AppError {
  constructor(public plan: RestorePlan, public reason: 'collateral' | 'plan_changed' | 'missing_files' = 'collateral') {
    super(reason === 'plan_changed' ? 'تغيّرت خطة الاستعادة منذ عرضها (ظهرت بيانات أو جداول جديدة). راجع الخطة من جديد قبل الموافقة.' : reason === 'missing_files' ? 'بعض الملفات المطلوبة غير موجودة في مرآة النسخة؛ راجع الخطة ووافق صراحةً للمتابعة.' : 'الاستعادة ستحذف بيانات في جداول غير موجودة في هذه النسخة؛ راجع القائمة ووافق صراحةً للمتابعة.', 409);
  }
}

export const planTokenOf = (p: Pick<RestorePlan, 'replace' | 'merge' | 'insertMissing' | 'collateral' | 'droppedFromSchema'>, extra: string[] = []) =>
  crypto.createHash('sha256').update(JSON.stringify({ r: p.replace.map((x) => x.table).sort(), m: p.merge.map((x) => x.table).sort(), i: p.insertMissing.map((x) => x.table).sort(),
    c: p.collateral.map((x) => `${x.table}:${x.effect}`).sort(), d: [...p.droppedFromSchema].sort(), x: [...extra].sort() })).digest('hex').slice(0, 24);

function topo(tables: string[], fks: ForeignKey[]): string[] {
  const set = new Set(tables); const indeg = new Map(tables.map((t) => [t, 0])); const kids = new Map<string, string[]>();
  for (const f of fks) { if (f.child === f.parent || !set.has(f.child) || !set.has(f.parent)) continue; indeg.set(f.child, (indeg.get(f.child) ?? 0) + 1); kids.set(f.parent, [...(kids.get(f.parent) ?? []), f.child]); }
  const ready = tables.filter((t) => (indeg.get(t) ?? 0) === 0).sort(); const out: string[] = [];
  while (ready.length) { const t = ready.shift()!; out.push(t); for (const k of kids.get(t) ?? []) { indeg.set(k, (indeg.get(k) ?? 1) - 1); if (indeg.get(k) === 0) { ready.push(k); ready.sort(); } } }
  if (out.length !== tables.length) throw new AppError(`تعذّر ترتيب الجداول للاستعادة (ارتباط دائري بين: ${tables.filter((t) => !out.includes(t)).join('، ')}). لم يُغيَّر شيء.`, 500);
  return out;
}

export interface PlanOptions { lossless: boolean; extraTokenParts?: string[] }

export async function planRestore(c: PoolClient, snap: Record<string, Record<string, unknown>[]>, opts: PlanOptions, cat?: Catalog): Promise<{ plan: RestorePlan; cat: Catalog }> {
  const catalog = cat ?? await readCatalog(c); const existing = new Set(catalog.tables);
  const inSnap = Object.keys(snap).filter((t) => existing.has(t)); const droppedFromSchema = Object.keys(snap).filter((t) => !existing.has(t));
  const kindOf = (t: string) => policyKind(t, catalog);
  const replaceT = inSnap.filter((t) => kindOf(t) === 'replace'); const mergeT = inSnap.filter((t) => kindOf(t) === 'merge'); const missT = inSnap.filter((t) => kindOf(t) === 'insertMissing');
  // collateral: tables outside the snapshot that reference (directly or through other collateral tables) a table that is about to be emptied
  const inPlan = new Set([...replaceT, ...mergeT, ...missT]); const collateral: Collateral[] = []; const seen = new Set<string>(); const queue = [...replaceT];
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
  const replaced = new Set(replaceT);
  const plan: RestorePlan = {
    replace: [], merge: mergeT.map((t) => ({ table: t, backupRows: snap[t].length })), insertMissing: missT.map((t) => ({ table: t, backupRows: snap[t].length })), exposure: [],
    notInBackup: catalog.tables.filter((t) => !inSnap.includes(t) && kindOf(t) !== 'never' && !seen.has(t)), droppedFromSchema, excludedByPolicy: catalog.tables.filter((t) => kindOf(t) === 'never'), collateral,
    insertOrder: orderAll.filter((t) => inPlan.has(t)), clearOrder: [...orderAll].reverse().filter((t) => replaced.has(t) || clearT.includes(t)), planToken: '',
  };
  for (const t of replaceT) {
    const rows = snap[t]; const current = await cnt(t); plan.replace.push({ table: t, backupRows: rows.length, currentRows: current });
    // rows that exist NOW but not in the backup are the data this restore would lose (created after the backup)
    const pk = catalog.primaryKey.get(t) ?? []; let lose: number | null = null; let appear: number | null = null;
    if (pk.length && pk.every((k) => (catalog.columns.get(t) ?? []).some((x) => x.name === k))) {
      const pkRows = rows.map((r) => Object.fromEntries(pk.map((k) => [k, r[k]])));
      lose = Number((await c.query(`SELECT count(*)::bigint AS n FROM ${qid(t)} t WHERE NOT EXISTS (SELECT 1 FROM jsonb_populate_recordset(null::${qid(t)}, $1::jsonb) r WHERE ${pk.map((k) => `t.${qid(k)} = r.${qid(k)}`).join(' AND ')})`, [JSON.stringify(pkRows)])).rows[0].n);
      appear = rows.length - (current - lose);
    }
    if (current > 0 || rows.length > 0) plan.exposure.push({ table: t, kind: 'replace', currentRows: current, backupRows: rows.length, willLose: lose, willAppear: appear });
  }
  for (const m of mergeT) {   // fields of existing accounts / settings that the restore would overwrite
    const policy = resolvePolicy(m, catalog).policy; const rows = snap[m]; const pk = catalog.primaryKey.get(m) ?? [];
    if (policy.kind !== 'merge' || !pk.length) continue; const colInfo = catalog.columns.get(m) ?? [];
    const upd = (policy.updateColumns === 'all' ? colInfo.map((x) => x.name).filter((n) => !pk.includes(n)) : policy.updateColumns).filter((k) => colInfo.some((x) => x.name === k) && rows.some((r) => k in r)); if (!upd.length) continue;
    const info = (k: string) => colInfo.find((x) => x.name === k);
    const over = Number((await c.query(`SELECT count(*)::bigint AS n FROM ${qid(m)} t JOIN jsonb_populate_recordset(null::${qid(m)}, $1::jsonb) r ON ${pk.map((k) => `t.${qid(k)} = r.${qid(k)}`).join(' AND ')}
      WHERE (${upd.map((k) => `t.${qid(k)}`).join(', ')}) IS DISTINCT FROM (${upd.map((k) => decodeExpr(info(k), opts.lossless)).join(', ')})`, [JSON.stringify(rows)])).rows[0].n);
    plan.exposure.push({ table: m, kind: 'merge', currentRows: await cnt(m), backupRows: rows.length, willLose: 0, willAppear: null, willOverwrite: over });
  }
  for (const t of missT) {   // «insert missing» tables: what stays exactly as it is now
    const pk = catalog.primaryKey.get(t) ?? []; const rows = snap[t]; let keep = 0;
    if (pk.length && rows.length) keep = Number((await c.query(`SELECT count(*)::bigint AS n FROM ${qid(t)} t JOIN jsonb_populate_recordset(null::${qid(t)}, $1::jsonb) r ON ${pk.map((k) => `t.${qid(k)} = r.${qid(k)}`).join(' AND ')}`, [JSON.stringify(rows.map((r) => Object.fromEntries(pk.map((k) => [k, r[k]]))))])).rows[0].n);
    plan.exposure.push({ table: t, kind: 'insertMissing', currentRows: await cnt(t), backupRows: rows.length, willLose: 0, willAppear: null, keepExisting: keep });
  }
  plan.planToken = planTokenOf(plan, opts.extraTokenParts ?? []);
  return { plan, cat: catalog };
}

// ------------------------------------------------------------------------------------------------ execute
export interface RestoreReport { replaced: Record<string, number>; merged: Record<string, number>; insertedMissing: Record<string, number>; cleared: Record<string, number>; skippedRows: Record<string, number>; nulledReferences: Record<string, number> }
export interface ExecuteOptions extends PlanOptions { acceptPlan?: string }
const CHUNK = 1000;

export async function executeRestore(c: PoolClient, snap: Record<string, Record<string, unknown>[]>, opts: ExecuteOptions): Promise<{ plan: RestorePlan; report: RestoreReport }> {
  const catalog = await readCatalog(c);
  // lock every table of the backup domain (writers wait; readers continue) so what is planned is what is executed — then plan AGAIN under the lock
  const domain = catalog.tables.filter((t) => policyKind(t, catalog) !== 'never');
  if (domain.length) await c.query(`LOCK TABLE ${domain.map(qid).join(', ')} IN EXCLUSIVE MODE`);
  const { plan, cat } = await planRestore(c, snap, opts, catalog);
  if (plan.collateral.length || (opts.extraTokenParts ?? []).length) {
    if (!opts.acceptPlan) throw new RestoreNeedsAcceptance(plan, plan.collateral.length ? 'collateral' : 'missing_files');
    if (opts.acceptPlan !== plan.planToken) throw new RestoreNeedsAcceptance(plan, 'plan_changed');
  } else if (opts.acceptPlan && opts.acceptPlan !== plan.planToken) throw new RestoreNeedsAcceptance(plan, 'plan_changed');
  const report: RestoreReport = { replaced: {}, merged: {}, insertedMissing: {}, cleared: {}, skippedRows: {}, nulledReferences: {} };
  // every domain table that the plan does not touch must end with the same number of rows (a hidden cascade / trigger would show here)
  const touched = new Set([...plan.insertOrder, ...plan.clearOrder]); const untouched = domain.filter((t) => !touched.has(t) && !plan.collateral.some((x) => x.table === t));
  const countOf = async (t: string) => Number((await c.query(`SELECT count(*)::bigint AS n FROM ${qid(t)}`)).rows[0].n);
  const before: Record<string, number> = {}; for (const t of untouched) before[t] = await countOf(t);
  // 1) empty children first (replace tables and accepted collateral)
  for (const t of plan.clearOrder) { const r = await c.query(`DELETE FROM ${qid(t)}`); if (!plan.replace.some((x) => x.table === t)) report.cleared[t] = r.rowCount ?? 0; }
  // 2) refill parents first
  for (const t of plan.insertOrder) {
    const rows = snap[t]; if (!rows.length) { if (plan.replace.some((x) => x.table === t)) report.replaced[t] = 0; continue; }
    const colInfo = cat.columns.get(t) ?? []; const dbCols = new Set(colInfo.filter((x) => !x.generated).map((x) => x.name));
    const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((k) => dbCols.has(k)); if (!keys.length) continue;
    const pk = cat.primaryKey.get(t) ?? []; const policy = resolvePolicy(t, cat).policy; const info = (k: string) => colInfo.find((x) => x.name === k);
    const selfRef = cat.fks.some((f) => f.child === t && f.parent === t);
    // referential filter: a row whose parent is missing (account deleted since, …) is skipped (or its optional reference nulled) instead of aborting the whole restore
    const filters: string[] = []; const select = keys.map((k) => decodeExpr(info(k), opts.lossless));
    for (const f of cat.fks.filter((x) => x.child === t && x.columns.length === 1 && x.child !== x.parent)) {
      const col = f.columns[0]; const exists = `EXISTS (SELECT 1 FROM ${qid(f.parent)} p WHERE p.${qid(f.parentColumns[0])} = r.${qid(col)})`; const i = keys.indexOf(col); if (i < 0) continue;
      if (f.onDelete === 'n') select[i] = `CASE WHEN r.${qid(col)} IS NULL OR ${exists} THEN r.${qid(col)} END`; else filters.push(`(r.${qid(col)} IS NULL OR ${exists})`);
    }
    const selectSql = `SELECT ${select.join(', ')} FROM jsonb_populate_recordset(null::${qid(t)}, $1::jsonb) AS r${filters.length ? ` WHERE ${filters.join(' AND ')}` : ''}`;
    const parts = selfRef ? [rows] : Array.from({ length: Math.ceil(rows.length / CHUNK) }, (_, i) => rows.slice(i * CHUNK, (i + 1) * CHUNK));   // a self-referencing table goes in ONE statement (FK checked at the end of it)
    let done = 0;
    if (policy.kind === 'replace') {
      // rows the referential filter legitimately leaves out (their parent no longer exists) are counted BEFORE inserting; any other shortfall is an unexplained loss and aborts everything
      let eligible = 0; const where = filters.length ? ` WHERE ${filters.join(' AND ')}` : '';
      for (const part of parts) eligible += Number((await c.query(`SELECT count(*)::bigint AS n FROM jsonb_populate_recordset(null::${qid(t)}, $1::jsonb) AS r${where}`, [JSON.stringify(part)])).rows[0].n);
      for (const part of parts) done += (await c.query(`INSERT INTO ${qid(t)} (${keys.map(qid).join(', ')}) ${selectSql}`, [JSON.stringify(part)])).rowCount ?? 0;
      if (done !== eligible) throw new AppError(`فشل التحقق بعد إدراج الجدول ${t} (المتوقع ${eligible} والمُدرَج ${done}). أُلغيت الاستعادة بالكامل ولم يُغيَّر شيء.`, 500);
      report.replaced[t] = done; if (eligible < rows.length) report.skippedRows[t] = rows.length - eligible;
    } else {
      // merge / insertMissing never delete. Existing rows (same primary key) are updated in the allowed columns only (merge); every other row is inserted, and a row that would break ANOTHER unique rule
      // (e.g. a different local account already uses that username) is skipped instead of aborting the whole restore.
      const upd = policy.kind === 'merge' ? (policy.updateColumns === 'all' ? keys.filter((k) => !pk.includes(k)) : policy.updateColumns.filter((k) => keys.includes(k))) : [];
      let alreadyThere = 0; const insertedKeys: unknown[] = []; const mark = policy.kind === 'insertMissing' ? policy.markInserted : undefined; const single = pk.length === 1 && keys.includes(pk[0]);
      for (const part of parts) {
        if (policy.kind === 'insertMissing' && pk.length && pk.every((k) => keys.includes(k))) alreadyThere += Number((await c.query(`SELECT count(*)::bigint AS n FROM ${qid(t)} t JOIN jsonb_populate_recordset(null::${qid(t)}, $1::jsonb) r ON ${pk.map((k) => `t.${qid(k)} = r.${qid(k)}`).join(' AND ')}`, [JSON.stringify(part)])).rows[0].n);
        if (upd.length && pk.length && pk.every((k) => keys.includes(k))) done += (await c.query(`UPDATE ${qid(t)} AS t SET ${upd.map((k) => `${qid(k)} = ${decodeExpr(info(k), opts.lossless)}`).join(', ')} FROM jsonb_populate_recordset(null::${qid(t)}, $1::jsonb) AS r WHERE ${pk.map((k) => `t.${qid(k)} = r.${qid(k)}`).join(' AND ')}`, [JSON.stringify(part)])).rowCount ?? 0;
        const ins = await c.query(`INSERT INTO ${qid(t)} (${keys.map(qid).join(', ')}) ${selectSql} ON CONFLICT DO NOTHING${mark && single ? ` RETURNING ${qid(pk[0])}` : ''}`, [JSON.stringify(part)]);
        done += ins.rowCount ?? 0; if (mark && single) insertedKeys.push(...ins.rows.map((r) => r[pk[0]]));
      }
      // only the rows this restore actually inserted get the «not verified yet» marks; rows that already existed are never touched
      if (mark && single && insertedKeys.length) { const cols = Object.keys(mark); await c.query(`UPDATE ${qid(t)} SET ${cols.map((k, i) => `${qid(k)} = $${i + 2}`).join(', ')} WHERE ${qid(pk[0])} = ANY($1::text[])`, [insertedKeys, ...cols.map((k) => mark[k])]); }
      (policy.kind === 'merge' ? report.merged : report.insertedMissing)[t] = done;
      // a row that was neither updated/inserted nor already present was refused by ANOTHER rule (e.g. a local account owns that username): reported, never silent
      const conflicted = rows.length - done - (policy.kind === 'insertMissing' ? alreadyThere : 0); if (conflicted > 0) report.skippedRows[t] = conflicted;
    }
  }
  // 3) sequences stay ahead of restored rows
  for (const s of cat.serials) if (plan.insertOrder.includes(s.table)) await c.query(`SELECT setval($1, GREATEST((SELECT COALESCE(MAX(${qid(s.column)}), 0) FROM ${qid(s.table)}), 1))`, [s.sequence]);
  // 4) the restored tables must hold exactly what the backup held (minus rows the referential filter skipped), and nothing outside the plan may have changed: otherwise roll everything back
  for (const x of plan.replace) {
    const n = await countOf(x.table); const expected = x.backupRows - (report.skippedRows[x.table] ?? 0);
    if (n !== expected) throw new AppError(`فشل التحقق بعد الاستعادة في الجدول ${x.table} (المتوقع ${expected} والموجود ${n}). أُلغيت الاستعادة ولم يُغيَّر شيء.`, 500);
  }
  for (const t of untouched) { const n = await countOf(t); if (n !== before[t]) throw new AppError(`اكتُشف تغيير غير معروض في الجدول ${t} (كان ${before[t]} وصار ${n}). أُلغيت الاستعادة بالكامل ولم يُغيَّر شيء.`, 409); }
  return { plan, report };
}
