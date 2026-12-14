// Organised electronic archive — shared machinery: root folders, folder mapping, versioned automatic documents, links that show one document in several folders,
// and the archive_items state (pending / archived / failed / suspended with attempts and a back-off) that makes every step idempotent and retryable.
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import fs from 'node:fs';
import path from 'node:path';
import type { PoolClient } from 'pg';
import { appendAuditPg } from '../pgStore.ts';
import { kickQueue } from '../dms/jobs.ts';
import { ARCHIVE_ROOTS, OWNER_ONLY_ROOTS, createDocument, createFolder, getFolder, mimeOf, normalizeArabic, putBlob, q, tmpDir, tx, type FolderRow } from '../dms/store.ts';

export const SYSTEM_ACTOR = { uid: 'system', username: 'system', fullName: 'النظام (الأرشيف المنظّم)' };
export type Actor = { uid: string; username?: string; fullName: string };
export type ItemStatus = 'pending' | 'archived' | 'failed' | 'suspended';
export interface Item {
  kind: string; ref: string; folder_id: string | null; document_id: string | null; fingerprint: string; sha256: string; version: number;
  status: ItemStatus; attempts: number; last_error: string; next_attempt_at: Date;
}
const MAX_BACKOFF_MS = 15 * 60_000;

export const archiveEnabled = () => process.env.POMS_DISABLE_ARCHIVE_STRUCTURE !== 'true';
export const sha256 = (b: Buffer | string) => crypto.createHash('sha256').update(b).digest('hex');
export const fingerprintOf = (...parts: unknown[]) => sha256(JSON.stringify(parts));

/** Test-only fault injection (never in production): the file named by POMS_TEST_ARCHIVE_FAIL_FILE holds the step that must fail (e.g. citizen-card, request-log, daily, eform). */
export function injectedFault(step: string) {
  const file = process.env.POMS_TEST_ARCHIVE_FAIL_FILE;
  if (!file || process.env.NODE_ENV === 'production') return;
  let want = '';
  try { want = fs.readFileSync(file, 'utf8').trim(); } catch { return; }
  if (want === step) throw new Error(`تعطل مقصود للاختبار في خطوة ${step}`);
}

// ------------------------------------------------------------------------------------------------ archive_items
export const getItem = async (kind: string, ref: string, client?: PoolClient) => (await q<Item>('SELECT * FROM archive_items WHERE kind = $1 AND ref = $2', [kind, ref], client))[0];
export async function ensureItem(kind: string, ref: string, client?: PoolClient): Promise<Item> {
  await q('INSERT INTO archive_items (kind, ref) VALUES ($1,$2) ON CONFLICT (kind, ref) DO NOTHING', [kind, ref], client);
  return (await getItem(kind, ref, client))!;
}
export async function markArchived(kind: string, ref: string, patch: { folderId?: string | null; documentId?: string | null; fingerprint?: string; sha?: string; version?: number } = {}, client?: PoolClient) {
  await q(`UPDATE archive_items SET status = 'archived', last_error = '', updated_at = now(), archived_at = COALESCE(archived_at, now()),
      folder_id = COALESCE($3::uuid, folder_id), document_id = COALESCE($4::uuid, document_id), fingerprint = COALESCE($5, fingerprint), sha256 = COALESCE($6, sha256), version = COALESCE($7, version)
    WHERE kind = $1 AND ref = $2`, [kind, ref, patch.folderId ?? null, patch.documentId ?? null, patch.fingerprint ?? null, patch.sha ?? null, patch.version ?? null], client);
}
export async function markFailed(kind: string, ref: string, e: unknown) {
  const message = String((e as Error)?.message ?? e).slice(0, 300);
  console.warn(`[Archive structure] will retry ${kind} ${ref}:`, message);
  await q(`INSERT INTO archive_items (kind, ref) VALUES ($1,$2) ON CONFLICT (kind, ref) DO NOTHING`, [kind, ref]).catch(() => undefined);
  await q(`UPDATE archive_items SET status = 'failed', attempts = attempts + 1, last_error = $3, updated_at = now(),
      next_attempt_at = now() + (LEAST($4::bigint, 5000::bigint * power(2, LEAST(attempts, 10))::bigint) || ' milliseconds')::interval WHERE kind = $1 AND ref = $2`, [kind, ref, message, MAX_BACKOFF_MS]).catch(() => undefined);
  return message;
}
/** Runs one unit of work; a failure is recorded on the item (and retried by the worker) instead of being thrown, so a business action is never undone by the archive. */
export async function guarded<T>(kind: string, ref: string, fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  try { await ensureItem(kind, ref); return { ok: true, value: await fn() }; }
  catch (e) { return { ok: false, error: await markFailed(kind, ref, e) }; }
}
export const audit = (action: string, targetType: string, targetId: string, details: string, actor: Actor = SYSTEM_ACTOR) =>
  appendAuditPg({ actorUid: actor.uid, actorUsername: actor.username, actorName: actor.fullName, action, module: 'archive', targetType, targetId, details }).catch(() => undefined);

// ------------------------------------------------------------------------------------------------ folders
let rootsMade = new Map<string, string>();
/** A root folder of the organised archive (system folder, fixed Arabic name). The two owner-only roots also get an explicit ACL (role office_owner / super_admin) next to the server-side rule. */
export async function ensureRoot(name: string): Promise<FolderRow> {
  const cached = rootsMade.get(name);
  if (cached) { const f = await getFolder(cached); if (f) return f; }
  const f = await createFolder(null, name, 'system');
  await q('UPDATE dms_folders SET is_system = true WHERE id = $1 AND NOT is_system', [f.id]);
  if (OWNER_ONLY_ROOTS.includes(name) && !(await q('SELECT 1 FROM dms_acl WHERE folder_id = $1 LIMIT 1', [f.id])).length) {
    for (const role of ['office_owner', 'super_admin']) await q(`INSERT INTO dms_acl (id, folder_id, subject_type, subject, level) VALUES ($1,$2,'role',$3,'view')`, [crypto.randomUUID(), f.id, role]);
  }
  rootsMade.set(name, f.id);
  return f;
}
export const resetRootCache = () => { rootsMade = new Map(); };
export async function ensureAllRoots() { for (const n of Object.values(ARCHIVE_ROOTS)) await ensureRoot(n); }
export async function sub(parent: FolderRow, name: string): Promise<FolderRow> {
  const f = await createFolder(parent.id, name, 'system');
  await q('UPDATE dms_folders SET is_system = true WHERE id = $1 AND NOT is_system', [f.id]);
  return f;
}
/** The folder that belongs to one record (citizen, ministry, request...). It is found by the mapping, so a rename of the record renames the folder instead of making a second one. */
export async function mappedFolder(kind: string, ref: string, parent: FolderRow, name: string): Promise<FolderRow> {
  const item = await ensureItem(kind, ref);
  const clean = name.trim() || ref;
  let f = item.folder_id ? await getFolder(item.folder_id) : null;
  if (f && f.parent_id !== parent.id) f = null; // moved or re-parented by hand: the mapping follows the record's real place
  if (!f) { f = await createFolder(parent.id, clean, 'system'); await q('UPDATE dms_folders SET is_system = true WHERE id = $1 AND NOT is_system', [f.id]); }
  else if (f.name !== clean) {
    try { await q('UPDATE dms_folders SET name = $2, updated_at = now() WHERE id = $1', [f.id, clean]); f = { ...f, name: clean }; }
    catch (e: any) { if (e.code !== '23505') throw e; /* a different folder already has that name: keep the old one */ }
  }
  if (item.folder_id !== f.id) await q('UPDATE archive_items SET folder_id = $3, updated_at = now() WHERE kind = $1 AND ref = $2', [kind, ref, f.id]);
  return f;
}

// ------------------------------------------------------------------------------------------------ documents
export interface AutoDoc {
  kind: string; ref: string; folder: FolderRow; name: string; title: string; pdf: Buffer; fingerprint: string; docType: string; category: string;
  ministryId?: string | null; confidentiality?: number; actor?: Actor; note?: string; mime?: string;
}
/** Stores one automatic document: first call creates it (final, locked); a later call with a different fingerprint adds a NEW VERSION (the old versions stay, nobody can edit them); the same fingerprint changes nothing. */
export async function storeAutoDoc(d: AutoDoc): Promise<{ documentId: string; archiveNo: string; version: number; created: boolean; changed: boolean }> {
  const actor = d.actor ?? SYSTEM_ACTOR;
  const item = await ensureItem(d.kind, d.ref);
  const existing = item.document_id ? (await q<{ id: string; archive_no: string; version: number; deleted_at: Date | null }>('SELECT id, archive_no, version, deleted_at FROM dms_documents WHERE id = $1', [item.document_id]))[0] : undefined;
  if (existing && item.fingerprint === d.fingerprint) { if (item.status !== 'archived') await markArchived(d.kind, d.ref, {}); return { documentId: existing.id, archiveNo: existing.archive_no, version: existing.version, created: false, changed: false }; }
  const sha = sha256(d.pdf);
  const tmp = path.join(tmpDir(), `auto-${crypto.randomUUID()}`);
  try { await fsp.writeFile(tmp, d.pdf); await putBlob(tmp, sha, d.pdf.length, d.mime ?? 'application/pdf'); } finally { await fsp.rm(tmp, { force: true }); }
  const pageTexts: string[] = (d.pdf as Buffer & { pageTexts?: string[] }).pageTexts ?? [];
  /** The text of an automatic document is known: index it directly (searchable at once, no OCR queue, no CPU burnt re-reading what the system wrote). */
  const indexNow = async (docId: string, client: PoolClient) => {
    if (!pageTexts.length) return;
    await q('DELETE FROM dms_pages WHERE document_id = $1', [docId], client);
    for (const [i, t] of pageTexts.entries()) await q(`INSERT INTO dms_pages (document_id, page_no, label, text, norm, source) VALUES ($1,$2,'',$3,$4,'system')`, [docId, i + 1, t, normalizeArabic(t)], client);
    await q(`UPDATE dms_documents SET index_status = 'done', index_error = '' WHERE id = $1`, [docId], client);
    await q(`DELETE FROM dms_jobs WHERE document_id = $1 AND kind = 'extract' AND status = 'queued'`, [docId], client);
  };
  const out = await tx(async (client) => {
    const locked = (await q<Item>('SELECT * FROM archive_items WHERE kind = $1 AND ref = $2 FOR UPDATE', [d.kind, d.ref], client))[0];
    const cur = locked.document_id ? (await q<{ id: string; archive_no: string; version: number }>('SELECT id, archive_no, version FROM dms_documents WHERE id = $1', [locked.document_id], client))[0] : undefined;
    if (cur) {
      if (locked.fingerprint === d.fingerprint) { await markArchived(d.kind, d.ref, {}, client); return { documentId: cur.id, archiveNo: cur.archive_no, version: cur.version, created: false, changed: false }; }
      const v = cur.version + 1;
      await q(`INSERT INTO dms_versions (id, document_id, version, sha256, size, name, note, created_by_uid, created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [crypto.randomUUID(), cur.id, v, sha, d.pdf.length, d.name, d.note ?? '', actor.uid, actor.fullName], client);
      await q(`UPDATE dms_documents SET version = $2, sha256 = $3, size = $4, index_status = 'pending', updated_at = now() WHERE id = $1`, [cur.id, v, sha, d.pdf.length], client);
      await q(`INSERT INTO dms_jobs (id, kind, document_id) VALUES ($1,'extract',$2)`, [crypto.randomUUID(), cur.id], client);
      await indexNow(cur.id, client);
      await markArchived(d.kind, d.ref, { folderId: d.folder.id, fingerprint: d.fingerprint, sha, version: v }, client);
      return { documentId: cur.id, archiveNo: cur.archive_no, version: v, created: false, changed: true };
    }
    const doc = await createDocument({
      folderId: d.folder.id, name: d.name, sha256: sha, size: d.pdf.length, emp: actor, source: 'system', status: 'final', locked: true, confidentiality: d.confidentiality ?? 1,
      title: d.title, docType: d.docType, category: d.category, ministryId: d.ministryId ?? null,
    }, client);
    await indexNow(doc.id, client);
    await markArchived(d.kind, d.ref, { folderId: d.folder.id, documentId: doc.id, fingerprint: d.fingerprint, sha, version: 1 }, client);
    return { documentId: doc.id, archiveNo: doc.archiveNo, version: 1, created: true, changed: true };
  });
  if (out.changed) kickQueue();
  return out;
}

/** Shows an existing document inside a folder by a link (no copy: one stored file, many places). Idempotent. */
export async function linkIntoFolder(documentId: string | null | undefined, ...folders: (FolderRow | null | undefined)[]) {
  if (!documentId) return;
  for (const f of folders) {
    if (!f) continue;
    await q(`INSERT INTO dms_links (id, document_id, target_type, target_id, label, created_by_uid) VALUES ($1,$2,'folder',$3,$4,'system') ON CONFLICT DO NOTHING`, [crypto.randomUUID(), documentId, f.id, f.name]);
  }
}
/** Links a document to a record of another section (citizen, request, ministry) the way the rest of the archive does. */
export async function linkToRecord(documentId: string, targetType: string, targetId: string, label: string) {
  if (documentId && targetId) await q('INSERT INTO dms_links (id, document_id, target_type, target_id, label, created_by_uid) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING', [crypto.randomUUID(), documentId, targetType, targetId, label, 'system']);
}
export { mimeOf };

/** Hides a record's whole folder tree (folder, sub-folders, documents) in one transaction, stamping everything with the same moment so showTree can bring back exactly what was hidden (never a document an administrator deleted earlier). */
export async function hideTree(kind: string, ref: string): Promise<boolean> {
  const item = await getItem(kind, ref);
  if (!item?.folder_id) return false;
  const f = (await q<{ path: string }>('SELECT path FROM dms_folders WHERE id = $1', [item.folder_id]))[0];
  if (!f) return false;
  await tx(async (c) => {
    const ts = (await q<{ ts: string }>('SELECT now()::text AS ts', [], c))[0].ts;
    await q(`UPDATE dms_folders SET deleted_at = now() WHERE path LIKE $1 AND deleted_at IS NULL`, [`${f.path}%`], c);
    await q(`UPDATE dms_documents SET deleted_at = now(), deleted_from_folder_id = folder_id WHERE folder_path LIKE $1 AND deleted_at IS NULL`, [`${f.path}%`], c);
    await q(`UPDATE archive_items SET status = 'suspended', fingerprint = $3, updated_at = now() WHERE kind = $1 AND ref = $2`, [kind, ref, `suspended:${ts}`], c);
  });
  return true;
}
export async function showTree(kind: string, ref: string): Promise<boolean> {
  const item = await getItem(kind, ref);
  if (!item?.folder_id || !item.fingerprint.startsWith('suspended:')) return false;
  const ts = item.fingerprint.slice('suspended:'.length);
  const f = (await q<{ path: string }>('SELECT path FROM dms_folders WHERE id = $1', [item.folder_id]))[0];
  if (!f) return false;
  await tx(async (c) => {
    await q(`UPDATE dms_folders SET deleted_at = NULL WHERE path LIKE $1 AND deleted_at = $2::timestamptz`, [`${f.path}%`, ts], c);
    await q(`UPDATE dms_documents SET deleted_at = NULL, deleted_from_folder_id = NULL WHERE folder_path LIKE $1 AND deleted_at = $2::timestamptz`, [`${f.path}%`, ts], c);
    await q(`UPDATE archive_items SET status = 'pending', fingerprint = '', next_attempt_at = now(), updated_at = now() WHERE kind = $1 AND ref = $2`, [kind, ref], c);
  });
  return true;
}

/** Shows an existing folder as a child of another folder by a link (nothing is moved: the folder keeps its real place and the permission of that place). */
export async function linkFolder(child: FolderRow, into: FolderRow) {
  await q(`INSERT INTO dms_links (id, document_id, target_type, target_id, label, created_by_uid) VALUES ($1,$2,'folder-link',$3,$4,'system') ON CONFLICT DO NOTHING`, [crypto.randomUUID(), child.id, into.id, child.name]);
}
