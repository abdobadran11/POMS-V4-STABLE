// Smart Archive (DMS) storage layer: content-addressed blobs (one physical copy per SHA-256), folder tree,
// document rows, archive numbers and server-side access scope. Plain SQL over the shared pg pool.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Pool, PoolClient } from 'pg';
import { createPool } from '../../src/db/index.ts';
import { hasPermission } from '../rbac.ts';
import { OFFICE_BASE_DIR } from '../storage.ts';
import { sectionPerm } from '../eforms/model.ts';

export const pool = (): Pool => createPool();
export const q = async <T = any>(text: string, params: unknown[] = [], client?: PoolClient): Promise<T[]> =>
  (await (client ?? pool()).query(text, params as any[])).rows as T[];

export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool().connect();
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK').catch(() => undefined); throw e; }
  finally { c.release(); }
}

export interface Emp { uid: string; username: string; fullName: string; role: string; permissions: string[]; status: string }

export const CONFIDENTIALITY = ['عام', 'داخلي', 'سري', 'سري للغاية'] as const;
export interface DmsSettings {
  max_file_mb: number; blocked_extensions: string[]; watch_enabled: boolean; watch_dir: string; watch_folder_id: string | null;
  watermark_min_level: number; index_pause_ms: number; ocr_enabled: boolean; storage_dir: string; scan_dir: string;
}
let settingsCache: DmsSettings | null = null;
export async function getSettings(force = false): Promise<DmsSettings> {
  if (!settingsCache || force) settingsCache = (await q<DmsSettings>('SELECT * FROM dms_settings WHERE id = 1'))[0];
  return settingsCache;
}
export const storageRoot = () => (settingsCache?.storage_dir ? path.resolve(settingsCache.storage_dir) : path.join(OFFICE_BASE_DIR, '.system_db_dms'));
export const blobPath = (sha: string, root = storageRoot()) => path.join(root, 'blobs', sha.slice(0, 2), sha.slice(2, 4), sha);
export const tmpDir = () => { const d = path.join(storageRoot(), 'tmp'); fs.mkdirSync(d, { recursive: true }); return d; };
export const previewDir = () => { const d = path.join(storageRoot(), 'previews'); fs.mkdirSync(d, { recursive: true }); return d; };

// ------------------------------------------------------------------------------------------------ names & text
/** Arabic-aware normalisation used for both indexing and searching (diacritics, tatweel, alef/yaa/taa-marbuta variants, digits). */
export function normalizeArabic(input: string): string {
  return input
    .normalize('NFKC')
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[ؤ]/g, 'و').replace(/[ئ]/g, 'ي')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0))
    .toLowerCase().replace(/\s+/g, ' ').trim();
}
const BAD_NAME = /[\u0000-\u001f<>:"/\\|?*‪-‮]/g;
export function sanitizeName(raw: string, fallback = 'بدون_اسم'): string {
  let n = String(raw ?? '').replace(BAD_NAME, '_').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').replace(/[. ]+$/, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(n)) n = `_${n}`;
  while (Buffer.byteLength(n) > 220) n = n.slice(0, -1);
  return n || fallback;
}
/** Splits a relative path from the client/disk into safe components; rejects traversal, absolute and drive paths. */
export function safeParts(rel: string): string[] {
  if (/^([a-zA-Z]:|[\\/])/.test(rel) || rel.includes('\0')) throw new Error('مسار غير آمن');
  const parts = rel.split(/[\\/]+/).filter((p) => p !== '' && p !== '.');
  if (parts.some((p) => p === '..')) throw new Error('مسار غير آمن');
  return parts.map((p) => sanitizeName(p));
}
export const extOf = (name: string) => (path.extname(name).slice(1) || '').toLowerCase();
const MIME: Record<string, string> = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff',
  txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', rtf: 'application/rtf', json: 'application/json',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet', odp: 'application/vnd.oasis.opendocument.presentation',
  eml: 'message/rfc822', msg: 'application/vnd.ms-outlook', zip: 'application/zip', rar: 'application/vnd.rar', '7z': 'application/x-7z-compressed',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', mp4: 'video/mp4', webm: 'video/webm', avi: 'video/x-msvideo', mkv: 'video/x-matroska',
};
export const mimeOf = (ext: string) => MIME[ext] || 'application/octet-stream';

// ------------------------------------------------------------------------------------------------ blobs
export async function hashFile(file: string): Promise<{ sha: string; size: number }> {
  const h = crypto.createHash('sha256');
  let size = 0;
  await pipeline(fs.createReadStream(file), async function* (src) { for await (const c of src) { h.update(c as Buffer); size += (c as Buffer).length; yield c; } }, async (s) => { for await (const _ of s) { /* drain */ } });
  return { sha: h.digest('hex'), size };
}
/** Moves a finished temp file into the blob store. Returns true when the content was already stored (physical de-duplication). */
export async function putBlob(tmpFile: string, sha: string, size: number, mime: string): Promise<boolean> {
  const exists = (await q('SELECT 1 FROM dms_blobs WHERE sha256 = $1', [sha])).length > 0 && fs.existsSync(blobPath(sha));
  if (exists) { fs.rmSync(tmpFile, { force: true }); return true; }
  const dest = blobPath(sha);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try { fs.renameSync(tmpFile, dest); } catch { fs.copyFileSync(tmpFile, dest); fs.rmSync(tmpFile, { force: true }); }
  await q(`INSERT INTO dms_blobs (sha256, size, storage_path, mime) VALUES ($1,$2,$3,$4)
           ON CONFLICT (sha256) DO UPDATE SET storage_path = EXCLUDED.storage_path`, [sha, size, path.relative(storageRoot(), dest), mime]);
  return false;
}

// ------------------------------------------------------------------------------------------------ folders
export interface FolderRow { id: string; parent_id: string | null; name: string; path: string }
export async function getFolder(id: string | null, client?: PoolClient): Promise<FolderRow | null> {
  if (!id) return null;
  return (await q<FolderRow>('SELECT id, parent_id, name, path FROM dms_folders WHERE id = $1 AND deleted_at IS NULL', [id], client))[0] ?? null;
}
export async function createFolder(parentId: string | null, name: string, uid: string, mtime?: Date | null): Promise<FolderRow> {
  const parent = await getFolder(parentId);
  if (parentId && !parent) throw new Error('المجلد الأب غير موجود');
  const clean = sanitizeName(name);
  const existing = (await q<FolderRow>(`SELECT id, parent_id, name, path FROM dms_folders WHERE deleted_at IS NULL AND lower(name) = lower($2)
      AND COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE($1::uuid, '00000000-0000-0000-0000-000000000000'::uuid)`, [parentId, clean]))[0];
  if (existing) return existing;
  const id = crypto.randomUUID();
  const p = `${parent?.path ?? '/'}${id}/`;
  try {
    await q(`INSERT INTO dms_folders (id, parent_id, name, path, created_by_uid, source_modified_at) VALUES ($1,$2,$3,$4,$5,$6)`, [id, parentId, clean, p, uid, mtime ?? null]);
  } catch (e: any) {
    if (e.code === '23505') return (await createFolder(parentId, clean, uid, mtime)); // lost a race: the other writer's folder is returned
    throw e;
  }
  return { id, parent_id: parentId, name: clean, path: p };
}
/** Creates every missing folder of `parts` below `rootId` (empty folders included) and returns the deepest one. */
export async function ensureChain(rootId: string | null, parts: string[], uid: string, mtimes?: (Date | null)[]): Promise<FolderRow | null> {
  let cur: FolderRow | null = await getFolder(rootId);
  for (let i = 0; i < parts.length; i++) cur = await createFolder(cur?.id ?? null, parts[i], uid, mtimes?.[i]);
  return cur;
}
export async function uniqueDocName(folderId: string | null, name: string, client?: PoolClient): Promise<string> {
  const taken = new Set((await q<{ name: string }>(`SELECT lower(name) AS name FROM dms_documents WHERE deleted_at IS NULL AND folder_id IS NOT DISTINCT FROM $1::uuid`, [folderId], client)).map((r) => r.name));
  if (!taken.has(name.toLowerCase())) return name;
  const ext = path.extname(name); const base = name.slice(0, name.length - ext.length);
  for (let i = 2; ; i++) { const c = `${base} (${i})${ext}`; if (!taken.has(c.toLowerCase())) return c; }
}

// ------------------------------------------------------------------------------------------------ documents
export interface NewDoc {
  folderId: string | null; name: string; sha256: string; size: number; emp: Pick<Emp, 'uid' | 'fullName'>; source?: string;
  mtime?: Date | null; title?: string; confidentiality?: number; status?: string; locked?: boolean; category?: string; docType?: string; ministryId?: string | null;
}
export async function createDocument(d: NewDoc, client?: PoolClient): Promise<{ id: string; archiveNo: string; name: string }> {
  const folder = await getFolder(d.folderId, client);
  const name = await uniqueDocName(d.folderId, sanitizeName(d.name), client);
  const ext = extOf(name);
  const id = crypto.randomUUID();
  const no = (await q<{ n: string }>(`SELECT nextval('dms_archive_no_seq')::text AS n`, [], client))[0].n;
  const archiveNo = `ARC-${new Date().getFullYear()}-${no.padStart(6, '0')}`;
  await q(`INSERT INTO dms_documents (id, archive_no, folder_id, folder_path, name, ext, mime, size, sha256, title, source, confidentiality, status, locked,
              category, doc_type, ministry_id, owner_uid, owner_name, source_modified_at, index_status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,'pending')`,
    [id, archiveNo, d.folderId, folder?.path ?? '/', name, ext, mimeOf(ext), d.size, d.sha256, d.title ?? '', d.source ?? 'upload', d.confidentiality ?? 0,
      d.status ?? 'draft', d.locked ?? false, d.category ?? '', d.docType ?? '', d.ministryId ?? null, d.emp.uid, d.emp.fullName, d.mtime ?? null], client);
  await q(`INSERT INTO dms_versions (id, document_id, version, sha256, size, name, created_by_uid, created_by_name) VALUES ($1,$2,1,$3,$4,$5,$6,$7)`,
    [crypto.randomUUID(), id, d.sha256, d.size, name, d.emp.uid, d.emp.fullName], client);
  await q(`INSERT INTO dms_jobs (id, kind, document_id) VALUES ($1,'extract',$2)`, [crypto.randomUUID(), id], client);
  return { id, archiveNo, name };
}

// ------------------------------------------------------------------------------------------------ access scope (server-side ACL)
/** hiddenPaths: folders nobody without the right role may open, not even an archive administrator (staff movement, security log, and the organised-archive roots whose permission the account lacks). */
export interface Scope { admin: boolean; maxConf: number; deniedPaths: string[]; deniedDocs: string[]; readOnlyPaths: string[]; hiddenPaths: string[] }
const matches = (e: Emp) => (a: { subject_type: string; subject: string }) => (a.subject_type === 'role' ? a.subject === e.role : a.subject === e.uid);
/** System folders of the automatic archive: the request copies live under SYSTEM_ARCHIVE_FOLDER / REQUEST_ARCHIVE_FOLDER and follow the permission to see requests. */
export const SYSTEM_ARCHIVE_FOLDER = 'المستندات الآلية';
export const REQUEST_ARCHIVE_FOLDER = 'سجل الطلبات';
/** Root folders of the organised electronic archive and who may open each of them (the server decides; everybody else gets 404). */
export const ARCHIVE_ROOTS = {
  citizens: 'المواطنون', ministries: 'الوزارات والجهات', outgoing: 'الصادر', incoming: 'الوارد', eforms: 'الاستمارات الإلكترونية',
  daily: 'التقارير اليومية', staff: 'حركة الموظفين', security: 'السجل الأمني',
} as const;
export const OWNER_ONLY_ROOTS: readonly string[] = [ARCHIVE_ROOTS.staff, ARCHIVE_ROOTS.security];
export const isOwnerOrSystemAdmin = (e: Pick<Emp, 'role'>) => e.role === 'office_owner' || e.role === 'super_admin';
const ROOT_RULE: Record<string, (e: Emp) => boolean> = {
  [ARCHIVE_ROOTS.citizens]: (e) => hasPermission(e, 'citizens.view') || hasPermission(e, 'c360.view'),
  [ARCHIVE_ROOTS.ministries]: (e) => hasPermission(e, 'ministries.view') || hasPermission(e, 'requests.view'),
  [ARCHIVE_ROOTS.outgoing]: (e) => hasPermission(e, 'requests.view'),
  [ARCHIVE_ROOTS.incoming]: (e) => hasPermission(e, 'requests.view'),
  [ARCHIVE_ROOTS.eforms]: (e) => ['graduates', 'complaints', 'memberships', 'custom'].some((s) => hasPermission(e, `eforms.${s}.view`)),
  [ARCHIVE_ROOTS.daily]: (e) => hasPermission(e, 'reports.view'),
  [ARCHIVE_ROOTS.staff]: isOwnerOrSystemAdmin,
  [ARCHIVE_ROOTS.security]: isOwnerOrSystemAdmin,
};
async function hiddenRootPaths(emp: Emp): Promise<string[]> {
  const roots = await q<{ name: string; path: string }>(`SELECT name, path FROM dms_folders WHERE parent_id IS NULL AND is_system AND deleted_at IS NULL AND name = ANY($1::text[])`, [Object.keys(ROOT_RULE)]);
  const hidden = roots.filter((r) => !ROOT_RULE[r.name](emp)).map((r) => r.path);
  // each e-form folder follows the permission of its own section (a reviewer of graduates never sees complaints)
  const forms = await q<{ path: string; section: string }>(`SELECT f.path, t.section FROM archive_items i JOIN dms_folders f ON f.id = i.folder_id AND f.deleted_at IS NULL JOIN ef_forms ef ON ef.id = i.ref JOIN ef_types t ON t.id = ef.type_id WHERE i.kind = 'eform-folder'`);
  for (const f of forms) if (!hasPermission(emp, sectionPerm(f.section, 'view'))) hidden.push(f.path);
  return hidden;
}
export async function scopeFor(emp: Emp): Promise<Scope> {
  const admin = hasPermission(emp, 'archive.admin');
  const maxConf = hasPermission(emp, 'archive.confidential') ? 3 : 1;
  const hiddenPaths = await hiddenRootPaths(emp);
  if (admin) return { admin, maxConf: 3, deniedPaths: [], deniedDocs: [], readOnlyPaths: [], hiddenPaths };
  // without requests.view the copies of requests are as hidden (404) as any other folder the account may not open
  const hiddenRequests = hasPermission(emp, 'requests.view') ? [] : (await q<{ path: string }>(
    `SELECT f.path FROM dms_folders f JOIN dms_folders p ON p.id = f.parent_id WHERE p.parent_id IS NULL AND p.name = $1 AND f.name = $2`, [SYSTEM_ARCHIVE_FOLDER, REQUEST_ARCHIVE_FOLDER])).map((r) => r.path);
  const rows = await q<{ folder_id: string | null; document_id: string | null; subject_type: string; subject: string; level: string; path: string | null }>(
    `SELECT a.folder_id, a.document_id, a.subject_type, a.subject, a.level, f.path FROM dms_acl a LEFT JOIN dms_folders f ON f.id = a.folder_id`);
  const mine = matches(emp);
  const byFolder = new Map<string, typeof rows>(); const byDoc = new Map<string, typeof rows>();
  for (const r of rows) {
    const m = r.folder_id ? byFolder : byDoc; const k = (r.folder_id ?? r.document_id)!;
    m.set(k, [...(m.get(k) ?? []), r]);
  }
  const deniedPaths: string[] = [...hiddenRequests]; const readOnlyPaths: string[] = []; const deniedDocs: string[] = [];
  for (const [, list] of byFolder) {
    const p = list[0].path; if (!p) continue;
    const my = list.filter(mine);
    if (!my.length) deniedPaths.push(p); else if (!my.some((r) => r.level === 'edit')) readOnlyPaths.push(p);
  }
  for (const [id, list] of byDoc) if (!list.some(mine)) deniedDocs.push(id);
  return { admin, maxConf, deniedPaths, deniedDocs, readOnlyPaths, hiddenPaths };
}
/** SQL condition (and params appended to `params`) hiding documents the user may not see, used by listing, search and statistics alike. */
export function docScopeSql(s: Scope, params: unknown[], a = 'd'): string {
  const c = [`${a}.deleted_at IS NULL`];
  if (s.hiddenPaths.length) { params.push(s.hiddenPaths.map((p) => `${p}%`)); c.push(`NOT (${a}.folder_path LIKE ANY($${params.length}::text[]))`); }
  if (!s.admin) {
    params.push(s.maxConf); c.push(`${a}.confidentiality <= $${params.length}`);
    if (s.deniedPaths.length) { params.push(s.deniedPaths.map((p) => `${p}%`)); c.push(`NOT (${a}.folder_path LIKE ANY($${params.length}::text[]))`); }
    if (s.deniedDocs.length) { params.push(s.deniedDocs); c.push(`NOT (${a}.id = ANY($${params.length}::uuid[]))`); }
  }
  return c.join(' AND ');
}
export const folderAllowed = (s: Scope, folderPath: string) => !s.hiddenPaths.some((p) => folderPath.startsWith(p)) && (s.admin || !s.deniedPaths.some((p) => folderPath.startsWith(p)));
export const folderWritable = (s: Scope, folderPath: string) => folderAllowed(s, folderPath) && (s.admin || !s.readOnlyPaths.some((p) => folderPath.startsWith(p)));
export function docAllowed(s: Scope, d: { id: string; folder_path: string; confidentiality: number }) {
  return folderAllowed(s, d.folder_path) && (s.admin || (d.confidentiality <= s.maxConf && !s.deniedDocs.includes(d.id)));
}
