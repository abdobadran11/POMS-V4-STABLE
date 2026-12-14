// Smart Archive REST API (/api/dms/*). Every route re-checks permissions, folder/document ACLs and confidentiality on the server;
// listings, search results and statistics are filtered by the same scope so unauthorised names and counts never leak.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type Request, type Response } from 'express';
import { sendTrackedLetterCopy, type LetterIssue } from '../directory/letter-issues.ts';
import { appendAuditPg } from '../pgStore.ts';
import { hasPermission } from '../rbac.ts';
import type { ChatContext } from '../chat.ts';
import { MAX_ENTRY_BYTES, buildPreview, kindOf, readZip } from './extract.ts';
import { checkIntegrity, enqueueReindex, importFromDisk, kickQueue, migrateStorage } from './jobs.ts';
import { registerScannerRoutes } from './scanner.ts';
import { searchDocuments } from './searchEngine.ts';
import { streamZip } from './zipStream.ts';
import {
  CONFIDENTIALITY, blobPath, createDocument, createFolder, docAllowed, docScopeSql, extOf, folderAllowed, folderWritable, getFolder, getSettings, hashFile, mimeOf,
  normalizeArabic, putBlob, q, q as qBase, tx, safeParts, sanitizeName, scopeFor, storageRoot, tmpDir, uniqueDocName, type Emp, type Scope,
} from './store.ts';

type R = Request & { employee?: Emp };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
const DOC_COLS = `d.id, d.archive_no, d.folder_id, d.folder_path, d.name, d.ext, d.mime, d.size::float8 AS size, d.sha256, d.title, d.description, d.category, d.doc_type, d.keywords,
  d.confidentiality, d.doc_date, d.issue_no, d.ministry_id, d.status, d.locked, d.source, d.version, d.owner_uid, d.owner_name, d.index_status, d.index_error, d.summary,
  d.source_modified_at, d.created_at, d.updated_at, d.deleted_at`;
const SORTS: Record<string, string> = { name: 'lower(d.name)', date: 'd.created_at', size: 'd.size', type: 'd.ext', modified: 'COALESCE(d.source_modified_at, d.created_at)' };

export function registerDmsRoutes(app: Express, ctx: ChatContext) {
  const { requireAuth, requirePerm } = ctx;
  const ah = (fn: (req: any, res: Response) => Promise<unknown>) => ctx.asyncHandler(async (req, res) => { await fn(req, res); });
  const emp = (req: Request) => (req as R).employee!;
  const audit = (req: Request, action: string, type: string, id: string, details: string, required = false) =>
    appendAuditPg({ actorUid: emp(req).uid, actorUsername: emp(req).username, actorName: emp(req).fullName, action, module: 'archive', targetType: type, targetId: id, details,
      ipAddress: ctx.getClientIp(req), userAgent: ctx.getUserAgent(req) }, { required });
  const fail = (res: Response, code: number, msg: string) => res.status(code).json({ error: msg });
  const A = [requireAuth];
  const perm = (p: string) => [requireAuth, requirePerm(p)];

  const officialDocument = async (id: string) => (await q('SELECT 1 FROM corr_issues WHERE document_id=$1', [id])).length > 0;
  const officialSource = async (id: string, sha: string) => (await q<LetterIssue & { document_id: string }>(
    `SELECT i.id, i.letter, i.tracking_number, i.document_id FROM corr_issues i
      JOIN dms_documents original ON original.id::text=i.document_id
      WHERE original.id=$1 OR original.sha256=$2 ORDER BY (original.id=$1) DESC, i.id LIMIT 1`, [id, sha]))[0];
  const folderContainsOfficial = async (folderPath: string) => (await q(
    `SELECT 1 FROM corr_issues i JOIN dms_documents d ON d.id::text=i.document_id
     WHERE d.folder_path LIKE $1 || '%' AND d.deleted_at IS NULL LIMIT 1`, [folderPath])).length > 0;
  const officialMessage = 'الخطاب الرسمي محفوظ في سجل الصادر. استخدم إجراء إلغاء الخطاب من السجل.';

  async function docFor(req: Request, res: Response, id: string, opts: { write?: boolean; deleted?: boolean } = {}) {
    if (!isId(id)) { fail(res, 404, 'المستند غير موجود'); return null; }
    const d = (await q<any>(`SELECT ${DOC_COLS} FROM dms_documents d WHERE d.id = $1`, [id]))[0];
    if (!d || (d.deleted_at && !opts.deleted)) { fail(res, 404, 'المستند غير موجود'); return null; }
    const s = await scopeFor(emp(req));
    if (!docAllowed(s, d)) { fail(res, 404, 'المستند غير موجود'); return null; } // same answer as "missing": no existence leak
    if (opts.write && !folderWritable(s, d.folder_path)) { fail(res, 403, 'لا تملك صلاحية التعديل على هذا المجلد.'); return null; }
    if (opts.write && await officialDocument(d.id)) { fail(res, 423, officialMessage); return null; }
    if (opts.write && d.locked && !s.admin) { fail(res, 423, 'المستند معتمد ومقفل ولا يمكن تعديله.'); return null; }
    return { d, s };
  }
  async function folderFor(req: Request, res: Response, id: string, write = false) {
    const f = isId(id) ? await getFolder(id) : null;
    const s = await scopeFor(emp(req));
    if (!f || !folderAllowed(s, f.path)) { fail(res, 404, 'المجلد غير موجود'); return null; }
    if (write && !folderWritable(s, f.path)) { fail(res, 403, 'لا تملك صلاحية التعديل على هذا المجلد.'); return null; }
    return { f, s };
  }
  const rootWritable = (s: Scope) => s.admin || true;

  // ------------------------------------------------------------------------------------ browse
  app.get('/api/dms/tree', ...perm('archive.view'), ah(async (req, res) => {
    const s = await scopeFor(emp(req)); const params: unknown[] = [];
    const docWhere = docScopeSql(s, params, 'd');
    const folders = await q<any>(`SELECT f.id, f.parent_id, f.name, f.path,
        (SELECT count(*)::int FROM dms_documents d WHERE (d.folder_id = f.id OR d.id IN (SELECT l.document_id FROM dms_links l WHERE l.target_type = 'folder' AND l.target_id = f.id::text)) AND ${docWhere}) AS files FROM dms_folders f WHERE f.deleted_at IS NULL ORDER BY lower(f.name)`, params);
    res.json({ folders: folders.filter((f) => folderAllowed(s, f.path)), canWriteRoot: rootWritable(s) });
  }));

  app.get('/api/dms/browse', ...perm('archive.view'), ah(async (req, res) => {
    const s = await scopeFor(emp(req)); const view = String(req.query.view || 'folder');
    const folderId = req.query.folder && req.query.folder !== 'root' ? String(req.query.folder) : null;
    let folder: any = null; let crumbs: any[] = [];
    if (folderId) {
      const f = await folderFor(req, res, folderId); if (!f) return; folder = f.f;
      const ids = folder.path.split('/').filter(Boolean);
      crumbs = (await q<any>('SELECT id, name FROM dms_folders WHERE id = ANY($1::uuid[])', [ids])).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    }
    const params: unknown[] = [];
    let where = docScopeSql(s, params);
    let join = ''; let subFolders: any[] = [];
    if (view === 'folder') {
      // a folder shows the documents stored in it AND the documents linked into it (one stored file shown in several folders: citizen, ministry, outgoing / incoming)
      if (folderId) { params.push(folderId); const k = params.length; where += ` AND (d.folder_id = $${k}::uuid OR d.id IN (SELECT l.document_id FROM dms_links l WHERE l.target_type = 'folder' AND l.target_id = $${k}::text))`; }
      else where += ' AND d.folder_id IS NULL';
      const fp = [folderId]; const sf = await q<any>(`SELECT f.id, f.name, f.path, f.updated_at, (SELECT count(*) FROM dms_folders c WHERE c.parent_id = f.id AND c.deleted_at IS NULL)::int AS subfolders
          FROM dms_folders f WHERE f.deleted_at IS NULL AND (f.parent_id IS NOT DISTINCT FROM $1::uuid
            OR ($1::uuid IS NOT NULL AND f.id IN (SELECT l.document_id FROM dms_links l WHERE l.target_type = 'folder-link' AND l.target_id = $1::text))) ORDER BY lower(f.name)`, fp);
      for (const f of sf.filter((f) => folderAllowed(s, f.path))) {
        const p2: unknown[] = [`${f.path}%`]; const w2 = docScopeSql(s, p2);
        const agg = (await q<any>(`SELECT count(*)::int AS files, COALESCE(sum(d.size),0)::float8 AS size FROM dms_documents d WHERE (d.folder_path LIKE $1
            OR d.id IN (SELECT l.document_id FROM dms_links l JOIN dms_folders lf ON lf.id::text = l.target_id AND lf.deleted_at IS NULL WHERE l.target_type = 'folder' AND lf.path LIKE $1)) AND ${w2}`, p2))[0];
        subFolders.push({ ...f, files: agg.files, size: agg.size });
      }
    } else if (view === 'favorites') { params.push(emp(req).uid); join = `JOIN dms_favorites fv ON fv.target_type = 'document' AND fv.target_id = d.id AND fv.uid = $${params.length}`; }
    else if (view === 'recent') { params.push(emp(req).uid); join = `JOIN dms_recent rc ON rc.document_id = d.id AND rc.uid = $${params.length}`; }
    else if (view === 'trash') {
      if (!hasPermission(emp(req), 'archive.restore') && !hasPermission(emp(req), 'archive.delete')) return fail(res, 403, 'لا تملك صلاحية سلة المحذوفات.');
      where = where.replace('d.deleted_at IS NULL', 'd.deleted_at IS NOT NULL');
      const tf = await q<any>(`SELECT f.id, f.name, f.path, f.deleted_at FROM dms_folders f WHERE f.deleted_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM dms_folders p WHERE p.id = f.parent_id AND p.deleted_at IS NOT NULL) ORDER BY f.deleted_at DESC`);
      subFolders = tf.filter((f) => folderAllowed(s, f.path)).map((f) => ({ ...f, files: 0, size: 0, subfolders: 0, trashed: true }));
      where += ` AND (d.folder_id IS NULL OR NOT EXISTS (SELECT 1 FROM dms_folders f WHERE f.id = d.folder_id AND f.deleted_at IS NOT NULL))`;
    }
    const sort = SORTS[String(req.query.sort)] ?? SORTS.name; const dir = req.query.dir === 'desc' ? 'DESC' : 'ASC';
    const extra = req.query.type ? (params.push(String(req.query.type).split(',')), ` AND d.ext = ANY($${params.length}::text[])`) : '';
    // a folder can hold thousands of files: one page of them (default 300) plus the TRUE count and size of the whole folder; the explorer asks for more on demand
    const limit = Math.min(2000, Math.max(50, Math.floor(Number(req.query.limit)) || 300)); const offset = Math.max(0, Math.floor(Number(req.query.offset)) || 0);
    const fromWhere = `FROM dms_documents d ${join} WHERE ${where}${extra}`;
    const agg = (await q<any>(`SELECT count(*)::int AS n, COALESCE(sum(d.size), 0)::float8 AS s ${fromWhere}`, params))[0];
    const rows = await q<any>(`SELECT ${DOC_COLS}, EXISTS(SELECT 1 FROM dms_favorites f WHERE f.uid = '${emp(req).uid.replace(/'/g, '')}' AND f.target_type = 'document' AND f.target_id = d.id) AS favorite
        ${fromWhere} ORDER BY ${view === 'recent' ? 'rc.accessed_at DESC' : `${sort} ${dir}, d.id`} LIMIT ${limit} OFFSET ${offset}`, params);
    res.json({ folder, breadcrumbs: crumbs, folders: subFolders, documents: rows, hasMore: offset + rows.length < agg.n, offset,
      totals: { files: agg.n, folders: subFolders.length, size: agg.s },
      permissions: { canWrite: view === 'folder' && (folder ? folderWritable(s, folder.path) : true) } });
  }));

  // ------------------------------------------------------------------------------------ folders
  app.post('/api/dms/folders', ...perm('archive.folders'), ah(async (req, res) => {
    const { parentId = null, name } = req.body ?? {};
    if (typeof name !== 'string' || !name.trim()) return fail(res, 400, 'اسم المجلد مطلوب');
    if (parentId && !(await folderFor(req, res, parentId, true))) return;
    const f = await createFolder(parentId, name, emp(req).uid);
    audit(req, 'create', 'folder', f.id, f.name); res.json({ folder: f });
  }));
  app.patch('/api/dms/folders/:id', ...perm('archive.folders'), ah(async (req, res) => {
    const x = await folderFor(req, res, req.params.id, true); if (!x) return;
    const name = sanitizeName(String(req.body?.name ?? ''), '');
    if (!name) return fail(res, 400, 'اسم المجلد مطلوب');
    try { await q('UPDATE dms_folders SET name = $2, updated_at = now() WHERE id = $1', [x.f.id, name]); } catch (e: any) { if (e.code === '23505') return fail(res, 409, 'يوجد مجلد بنفس الاسم'); throw e; }
    audit(req, 'rename', 'folder', x.f.id, `${x.f.name} → ${name}`); res.json({ ok: true });
  }));
  app.post('/api/dms/folders/:id/move', ...perm('archive.move'), ah(async (req, res) => {
    const x = await folderFor(req, res, req.params.id, true); if (!x) return;
    const target = req.body?.parentId ?? null; let tp = '/';
    if (target) { const t = await folderFor(req, res, target, true); if (!t) return; tp = t.f.path; if (tp.startsWith(x.f.path)) return fail(res, 400, 'لا يمكن نقل المجلد إلى داخل نفسه'); }
    const np = `${tp}${x.f.id}/`;
    try {
      await tx(async (c) => { const q = (t: string, p?: unknown[]) => qBase(t, p, c);
      await q(`UPDATE dms_folders SET parent_id = $2, updated_at = now() WHERE id = $1`, [x.f.id, target]);
      await q(`UPDATE dms_folders SET path = $2 || substr(path, length($1) + 1) WHERE path LIKE $1 || '%'`, [x.f.path, np]);
      await q(`UPDATE dms_documents SET folder_path = $2 || substr(folder_path, length($1) + 1) WHERE folder_path LIKE $1 || '%'`, [x.f.path, np]);
      });
    } catch (e: any) { if (e.code === '23505') return fail(res, 409, 'يوجد مجلد بنفس الاسم في الوجهة'); throw e; }
    audit(req, 'move', 'folder', x.f.id, x.f.name); res.json({ ok: true });
  }));
  app.post('/api/dms/folders/:id/copy', ...perm('archive.move'), ah(async (req, res) => {
    const x = await folderFor(req, res, req.params.id); if (!x) return;
    const target = req.body?.parentId ?? null; if (target && !(await folderFor(req, res, target, true))) return;
    let n = 0;
    const copy = async (srcId: string, parent: string | null, name: string) => {
      const nf = await createFolder(parent, name, emp(req).uid);
      for (const d of await q<any>(`SELECT d.id, d.name, d.folder_path, d.sha256, d.size::float8 AS size, d.confidentiality, d.source_modified_at
        FROM dms_documents d WHERE d.folder_id = $1 AND d.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM corr_issues i JOIN dms_documents original ON original.id::text=i.document_id WHERE original.sha256=d.sha256)`, [srcId])) {
        if (!docAllowed(x.s, d)) continue;
        await createDocument({ folderId: nf.id, name: d.name, sha256: d.sha256, size: d.size, emp: emp(req), source: 'copy', mtime: d.source_modified_at, confidentiality: d.confidentiality }); n++;
      }
      for (const c of await q<any>(`SELECT id, name, path FROM dms_folders WHERE parent_id = $1 AND deleted_at IS NULL`, [srcId])) if (folderAllowed(x.s, c.path)) await copy(c.id, nf.id, c.name);
      return nf;
    };
    const nf = await copy(x.f.id, target, target === x.f.parent_id ? `${x.f.name} - نسخة` : x.f.name);
    kickQueue(); audit(req, 'copy', 'folder', x.f.id, `${n} ملف`); res.json({ folder: nf, copied: n });
  }));
  app.delete('/api/dms/folders/:id', ...perm('archive.delete'), ah(async (req, res) => {
    const x = await folderFor(req, res, req.params.id, true); if (!x) return;
    if (await folderContainsOfficial(x.f.path)) return fail(res, 423, officialMessage);
    await tx(async (c) => { const q = (t: string, p?: unknown[]) => qBase(t, p, c);
    await q(`UPDATE dms_folders SET deleted_at = now(), deleted_by_uid = $2 WHERE path LIKE $1 || '%' AND deleted_at IS NULL`, [x.f.path, emp(req).uid]);
    await q(`UPDATE dms_documents SET deleted_at = now(), deleted_by_uid = $2 WHERE folder_path LIKE $1 || '%' AND deleted_at IS NULL AND NOT locked`, [x.f.path, emp(req).uid]);
    });
    audit(req, 'delete', 'folder', x.f.id, x.f.name); res.json({ ok: true });
  }));
  app.post('/api/dms/folders/:id/restore', ...perm('archive.restore'), ah(async (req, res) => {
    const id = req.params.id; const f = isId(id) ? (await q<any>('SELECT id, parent_id, path FROM dms_folders WHERE id = $1 AND deleted_at IS NOT NULL', [id]))[0] : null;
    if (!f) return fail(res, 404, 'المجلد غير موجود في السلة');
    const s = await scopeFor(emp(req)); if (!folderAllowed(s, f.path)) return fail(res, 404, 'المجلد غير موجود في السلة');
    const parentAlive = f.parent_id ? (await q('SELECT 1 FROM dms_folders WHERE id = $1 AND deleted_at IS NULL', [f.parent_id])).length > 0 : true;
    try {
      await tx(async (c) => { const q = (t: string, p?: unknown[]) => qBase(t, p, c);
      if (!parentAlive) { await q('UPDATE dms_folders SET parent_id = NULL WHERE id = $1', [id]); await q(`UPDATE dms_folders SET path = '/' || $1 || '/' || substr(path, length($2) + 1) WHERE path LIKE $2 || '%'`, [id, f.path]); await q(`UPDATE dms_documents SET folder_path = '/' || $1 || '/' || substr(folder_path, length($2) + 1) WHERE folder_path LIKE $2 || '%'`, [id, f.path]); }
      await q(`UPDATE dms_folders SET deleted_at = NULL, deleted_by_uid = NULL WHERE (id = $1 OR path LIKE (SELECT path FROM dms_folders WHERE id = $1) || '%')`, [id]);
      await q(`UPDATE dms_documents SET deleted_at = NULL, deleted_by_uid = NULL WHERE folder_path LIKE (SELECT path FROM dms_folders WHERE id = $1) || '%'`, [id]);
      });
    } catch (e: any) { if (e.code === '23505') return fail(res, 409, 'يوجد مجلد بنفس الاسم، أعد تسمية أحدهما أولاً'); throw e; }
    audit(req, 'restore', 'folder', id, ''); res.json({ ok: true });
  }));

  // ------------------------------------------------------------------------------------ documents
  app.get('/api/dms/documents/:id', ...perm('archive.view'), ah(async (req, res) => {
    const x = await docFor(req, res, req.params.id); if (!x) return;
    const [versions, links, cls, fav] = await Promise.all([
      q('SELECT version, size::float8 AS size, name, note, created_by_name, created_at, sha256 FROM dms_versions WHERE document_id = $1 ORDER BY version DESC', [x.d.id]),
      q('SELECT id, target_type, target_id, label, created_at FROM dms_links WHERE document_id = $1 ORDER BY created_at', [x.d.id]),
      q(`SELECT suggestion, confidence, status FROM dms_classifications WHERE document_id = $1`, [x.d.id]),
      q(`SELECT 1 FROM dms_favorites WHERE uid = $1 AND target_type = 'document' AND target_id = $2`, [emp(req).uid, x.d.id]),
    ]);
    const st = await getSettings(); const folder = await getFolder(x.d.folder_id);
    const official = Boolean(await officialSource(x.d.id, x.d.sha256));
    res.json({ official, document: { ...x.d, favorite: fav.length > 0, confidentialityLabel: CONFIDENTIALITY[x.d.confidentiality] }, versions, links, classification: cls[0] ?? null,
      folderName: folder?.name ?? 'الجذر', watermark: x.d.confidentiality >= st.watermark_min_level ? `${emp(req).fullName} — ${new Date().toLocaleString('ar-EG')}` : null,
      previewKind: kindOf(x.d.ext), hasSearchable: !official && fs.existsSync(path.join(storageRoot(), 'previews', `${x.d.sha256}.searchable.pdf`)) });
  }));
  app.patch('/api/dms/documents/:id', ...perm('archive.edit'), ah(async (req, res) => {
    const x = await docFor(req, res, req.params.id, { write: true }); if (!x) return;
    const b = req.body ?? {}; const sets: string[] = []; const p: unknown[] = [x.d.id];
    const set = (col: string, v: unknown) => { p.push(v); sets.push(`${col} = $${p.length}`); };
    if (typeof b.title === 'string') set('title', b.title.slice(0, 300));
    if (typeof b.description === 'string') set('description', b.description.slice(0, 4000));
    if (typeof b.category === 'string') set('category', b.category.slice(0, 120));
    if (typeof b.docType === 'string') set('doc_type', b.docType.slice(0, 120));
    if (Array.isArray(b.keywords)) set('keywords', b.keywords.map((k: unknown) => String(k).slice(0, 60)).slice(0, 30));
    if (b.docDate === null || (typeof b.docDate === 'string' && !Number.isNaN(Date.parse(b.docDate)))) set('doc_date', b.docDate);
    if (typeof b.issueNo === 'string') set('issue_no', b.issueNo.slice(0, 60));
    if ('ministryId' in b) set('ministry_id', b.ministryId || null);
    if (Number.isInteger(b.confidentiality) && b.confidentiality >= 0 && b.confidentiality <= 3) {
      if (b.confidentiality > x.s.maxConf) return fail(res, 403, 'لا تملك صلاحية تحديد هذه الدرجة من السرية.'); set('confidentiality', b.confidentiality);
    }
    if (typeof b.name === 'string' && b.name.trim()) set('name', await uniqueDocName(x.d.folder_id, sanitizeName(b.name)));
    if (!sets.length) return fail(res, 400, 'لا توجد تعديلات');
    await q(`UPDATE dms_documents SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, p);
    audit(req, 'edit', 'document', x.d.id, Object.keys(b).join(',')); res.json({ ok: true });
  }));
  app.post('/api/dms/documents/:id/move', ...perm('archive.move'), ah(async (req, res) => {
    const x = await docFor(req, res, req.params.id, { write: true }); if (!x) return;
    const target = req.body?.folderId ?? null; let fp = '/';
    if (target) { const t = await folderFor(req, res, target, true); if (!t) return; fp = t.f.path; }
    const name = await uniqueDocName(target, x.d.name);
    await q('UPDATE dms_documents SET folder_id = $2, folder_path = $3, name = $4, updated_at = now() WHERE id = $1', [x.d.id, target, fp, name]);
    audit(req, 'move', 'document', x.d.id, x.d.name); res.json({ ok: true });
  }));
  app.post('/api/dms/documents/:id/copy', ...perm('archive.move'), ah(async (req, res) => {
    const x = await docFor(req, res, req.params.id); if (!x) return;
    const target = req.body?.folderId ?? x.d.folder_id; if (target && !(await folderFor(req, res, target, true))) return;
    if (await officialSource(x.d.id, x.d.sha256)) return fail(res, 423, 'استخدم إصدار نسخة PDF للتسليم');
    const c = await createDocument({ folderId: target, name: x.d.name, sha256: x.d.sha256, size: x.d.size, emp: emp(req), source: 'copy', confidentiality: x.d.confidentiality, mtime: x.d.source_modified_at });
    kickQueue(); audit(req, 'copy', 'document', x.d.id, c.archiveNo); res.json({ document: c });
  }));
  app.delete('/api/dms/documents/:id', ...perm('archive.delete'), ah(async (req, res) => {
    const x = await docFor(req, res, req.params.id, { write: true }); if (!x) return;
    await q('UPDATE dms_documents SET deleted_at = now(), deleted_by_uid = $2, deleted_from_folder_id = folder_id WHERE id = $1', [x.d.id, emp(req).uid]);
    audit(req, 'delete', 'document', x.d.id, x.d.name); res.json({ ok: true });
  }));
  app.post('/api/dms/documents/:id/restore', ...perm('archive.restore'), ah(async (req, res) => {
    const x = await docFor(req, res, req.params.id, { deleted: true }); if (!x) return;
    const alive = x.d.folder_id ? (await q('SELECT 1 FROM dms_folders WHERE id = $1 AND deleted_at IS NULL', [x.d.folder_id])).length > 0 : true;
    const name = await uniqueDocName(alive ? x.d.folder_id : null, x.d.name);
    if (alive) await q('UPDATE dms_documents SET deleted_at = NULL, deleted_by_uid = NULL, name = $2 WHERE id = $1', [x.d.id, name]);
    else await q(`UPDATE dms_documents SET deleted_at = NULL, deleted_by_uid = NULL, folder_id = NULL, folder_path = '/', name = $2 WHERE id = $1`, [x.d.id, name]);
    audit(req, 'restore', 'document', x.d.id, x.d.name); res.json({ ok: true });
  }));
  app.post('/api/dms/trash/purge', ...perm('archive.admin'), ah(async (req, res) => {
    const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids.filter(isId) : [];
    const docs = await q<any>(`SELECT id, sha256 FROM dms_documents WHERE deleted_at IS NOT NULL AND (${ids.length ? 'id = ANY($1::uuid[])' : 'true'}) AND NOT locked AND NOT EXISTS (SELECT 1 FROM corr_issues i WHERE i.document_id = dms_documents.id::text)`, ids.length ? [ids] : []);
    for (const d of docs) { await q('DELETE FROM dms_documents WHERE id = $1', [d.id]); for (const t of ['dms_pages', 'dms_versions', 'dms_links', 'dms_acl', 'dms_jobs', 'dms_classifications', 'dms_favorites', 'dms_recent']) await q(`DELETE FROM ${t} WHERE ${t === 'dms_favorites' ? 'target_id' : 'document_id'} = $1`, [d.id]).catch(() => undefined); }
    const orphan = await q<{ sha256: string }>(`SELECT sha256 FROM dms_blobs b WHERE NOT EXISTS (SELECT 1 FROM dms_documents d WHERE d.sha256 = b.sha256) AND NOT EXISTS (SELECT 1 FROM dms_versions v WHERE v.sha256 = b.sha256)`);
    for (const o of orphan) { fs.rmSync(blobPath(o.sha256), { force: true }); await q('DELETE FROM dms_blobs WHERE sha256 = $1', [o.sha256]); }
    audit(req, 'purge', 'trash', 'trash', `${docs.length} ملف`); res.json({ purged: docs.length, blobsRemoved: orphan.length });
  }));
  app.post('/api/dms/documents/:id/favorite', ...perm('archive.view'), ah(async (req, res) => {
    const x = await docFor(req, res, req.params.id); if (!x) return;
    const had = (await q(`DELETE FROM dms_favorites WHERE uid = $1 AND target_type = 'document' AND target_id = $2 RETURNING 1`, [emp(req).uid, x.d.id])).length;
    if (!had) await q(`INSERT INTO dms_favorites (uid, target_type, target_id) VALUES ($1,'document',$2)`, [emp(req).uid, x.d.id]);
    res.json({ favorite: !had });
  }));
  app.post('/api/dms/bulk', ...A, ah(async (req, res) => {
    const { action, ids = [], folderIds = [], target = null } = req.body ?? {};
    const need: Record<string, string> = { delete: 'archive.delete', restore: 'archive.restore', move: 'archive.move', copy: 'archive.move' };
    if (!need[action]) return fail(res, 400, 'إجراء غير معروف');
    if (!hasPermission(emp(req), need[action])) return fail(res, 403, 'لا تملك الصلاحية المطلوبة.');
    const s = await scopeFor(emp(req)); const out = { ok: 0, failed: 0 };
    let tp: string | null = '/'; if (target) { const t = await getFolder(target); if (!t || !folderWritable(s, t.path)) return fail(res, 403, 'الوجهة غير متاحة'); tp = t.path; }
    for (const id of (ids as string[]).filter(isId)) {
      const d = (await q<any>(`SELECT ${DOC_COLS} FROM dms_documents d WHERE d.id = $1`, [id]))[0];
      if (!d || !docAllowed(s, d) || !folderWritable(s, d.folder_path) || (d.locked && !s.admin && action !== 'copy')) { out.failed++; continue; }
      if ((action === 'delete' || action === 'move') && await officialDocument(id)) { out.failed++; continue; }
      if (action === 'delete') await q('UPDATE dms_documents SET deleted_at = now(), deleted_by_uid = $2, deleted_from_folder_id = folder_id WHERE id = $1', [id, emp(req).uid]);
      else if (action === 'restore') await q('UPDATE dms_documents SET deleted_at = NULL WHERE id = $1', [id]);
      else if (action === 'move') await q('UPDATE dms_documents SET folder_id = $2, folder_path = $3, name = $4 WHERE id = $1', [id, target, tp, await uniqueDocName(target, d.name)]);
      else if (await officialSource(id, d.sha256)) { out.failed++; continue; }
      else await createDocument({ folderId: target, name: d.name, sha256: d.sha256, size: d.size, emp: emp(req), source: 'copy', confidentiality: d.confidentiality });
      out.ok++;
    }
    for (const fid of (folderIds as string[]).filter(isId)) {
      const f = action === 'restore' ? (await q<any>('SELECT id, path FROM dms_folders WHERE id = $1', [fid]))[0] : await getFolder(fid);
      if (!f || !folderWritable(s, f.path)) { out.failed++; continue; }
      if (action === 'delete' && await folderContainsOfficial(f.path)) { out.failed++; continue; }
      if (action === 'delete') { await q(`UPDATE dms_folders SET deleted_at = now(), deleted_by_uid = $2 WHERE path LIKE $1 || '%' AND deleted_at IS NULL`, [f.path, emp(req).uid]); await q(`UPDATE dms_documents SET deleted_at = now(), deleted_by_uid = $2 WHERE folder_path LIKE $1 || '%' AND deleted_at IS NULL AND NOT locked`, [f.path, emp(req).uid]); out.ok++; }
      else out.failed++; // move/copy/restore of folders use their dedicated endpoints
    }
    audit(req, `bulk-${action}`, 'archive', 'bulk', `${out.ok} ok / ${out.failed} failed`); res.json(out);
  }));

  // ------------------------------------------------------------------------------------ content, preview, pages
  const sendBlob = async (req: Request, res: Response, d: any, inline: boolean, sha = d.sha256, name = d.name) => {
    const file = blobPath(sha);
    if (!fs.existsSync(file)) return fail(res, 410, 'الملف الفعلي مفقود من التخزين. أبلغ مدير النظام.');
    const safeInline = inline && ['pdf', 'jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'mp3', 'wav', 'm4a', 'mp4'].includes(d.ext);
    res.setHeader('Content-Type', safeInline ? mimeOf(d.ext) : 'application/octet-stream');
    res.setHeader('Content-Disposition', `${safeInline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    fs.createReadStream(file).pipe(res);
  };
  app.get('/api/dms/documents/:id/content', ...perm('archive.view'), ah(async (req, res) => {
    const inline = req.query.inline === '1';
    if (!inline && !hasPermission(emp(req), 'archive.download')) return fail(res, 403, 'لا تملك صلاحية تنزيل الملفات.');
    const x = await docFor(req, res, req.params.id); if (!x) return;
    const v = req.query.version ? Number(req.query.version) : null; let sha = x.d.sha256; let name = x.d.name;
    if (v) { const ver = (await q<any>('SELECT sha256, name FROM dms_versions WHERE document_id = $1 AND version = $2', [x.d.id, v]))[0]; if (!ver) return fail(res, 404, 'الإصدار غير موجود'); sha = ver.sha256; name = ver.name; }
    const official = await officialSource(x.d.id, sha);
    if (official) {
      if (official.document_id !== x.d.id && !(await docFor(req, res, official.document_id))) return;
      res.set('Cache-Control', 'private, no-store');
      if (req.method === 'HEAD') return res.sendStatus(204);
      if (req.get('X-Requested-With') !== 'XMLHttpRequest') return fail(res, 403, 'افتح الخطاب من واجهة الأرشيف');
      if (req.query.original !== '1') return sendTrackedLetterCopy(req, res, official, emp(req), inline);
      if (inline || v || !hasPermission(emp(req), 'archive.download_original')) return fail(res, 403, 'تنزيل أصل الخطاب الرسمي يتطلب صلاحية مستقلة');
      await audit(req, 'download', 'document', official.document_id, `أصل خطاب ${official.tracking_number}`, true);
      return sendBlob(req, res, x.d, false, sha, name);
    }
    if (req.query.original === '1') return fail(res, 404, 'لا يوجد أصل خطاب رسمي لهذا المستند');
    await q(`INSERT INTO dms_recent (uid, document_id) VALUES ($1,$2) ON CONFLICT (uid, document_id) DO UPDATE SET accessed_at = now()`, [emp(req).uid, x.d.id]);
    await audit(req, inline ? 'view' : 'download', 'document', x.d.id, `${x.d.archive_no} ${name}`, true);
    await sendBlob(req, res, x.d, inline, sha, name);
  }));
  app.get('/api/dms/documents/:id/preview', ...perm('archive.view'), ah(async (req, res) => {
    const x = await docFor(req, res, req.params.id); if (!x) return;
    const file = blobPath(x.d.sha256);
    if (!fs.existsSync(file)) return fail(res, 410, 'الملف الفعلي مفقود من التخزين.');
    if (x.d.size > 120 * 1024 * 1024) return res.json({ preview: { kind: 'none', reason: 'الملف كبير للمعاينة داخل البرنامج. نزّله لفتحه.' } });
    let pv: any;
    try { pv = await buildPreview(file, x.d.ext, x.d.sha256, x.d.mime); } catch (e: any) { pv = { kind: 'none', reason: `تعذرت المعاينة: ${String(e.message ?? e).slice(0, 120)}` }; }
    if (pv.kind === 'png') { res.setHeader('Content-Type', 'image/png'); res.setHeader('Cache-Control', 'private, no-store'); return void fs.createReadStream(pv.cache).pipe(res); }
    await q(`INSERT INTO dms_recent (uid, document_id) VALUES ($1,$2) ON CONFLICT (uid, document_id) DO UPDATE SET accessed_at = now()`, [emp(req).uid, x.d.id]);
    audit(req, 'view', 'document', x.d.id, `${x.d.archive_no} preview`);
    res.json({ preview: pv });
  }));
  // Searchable copy (invisible OCR text layer) of a scanned PDF. The original file stays untouched and is what normal downloads return.
  app.get('/api/dms/documents/:id/searchable', ...perm('archive.download'), ah(async (req, res) => {
    const x = await docFor(req, res, req.params.id); if (!x) return;
    const official = await officialSource(x.d.id, x.d.sha256);
    if (official) {
      if (official.document_id !== x.d.id && !(await docFor(req, res, official.document_id))) return;
      if (req.method === 'HEAD') return res.sendStatus(204);
      if (req.get('X-Requested-With') !== 'XMLHttpRequest') return fail(res, 403, 'افتح الخطاب من واجهة الأرشيف');
      return sendTrackedLetterCopy(req, res, official, emp(req));
    }
    const f = path.join(storageRoot(), 'previews', `${x.d.sha256}.searchable.pdf`);
    if (!fs.existsSync(f)) return fail(res, 404, 'لا توجد نسخة قابلة للبحث لهذا المستند.');
    await audit(req, 'download', 'document', x.d.id, `${x.d.archive_no} searchable`, true);
    res.setHeader('Content-Type', 'application/octet-stream'); res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(x.d.name.replace(/\.pdf$/i, '') + ' (قابل للبحث).pdf')}`);
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Cache-Control', 'private, no-store'); fs.createReadStream(f).pipe(res);
  }));
  app.get('/api/dms/documents/:id/pages', ...perm('archive.view'), ah(async (req, res) => {
    const x = await docFor(req, res, req.params.id); if (!x) return;
    res.json({ pages: await q('SELECT page_no, label, text, source FROM dms_pages WHERE document_id = $1 ORDER BY page_no', [x.d.id]), indexStatus: x.d.index_status, indexError: x.d.index_error });
  }));
  app.post('/api/dms/documents/:id/print-log', ...perm('archive.print'), ah(async (req, res) => {
    const x = await docFor(req, res, req.params.id); if (!x) return; await audit(req, 'print', 'document', x.d.id, x.d.archive_no, true); res.json({ ok: true });
  }));

  // ------------------------------------------------------------------------------------ versions, lock, links
  const rawBody = express.raw({ type: () => true, limit: '300mb' });
  const saveUpload = async (req: Request, res: Response, buf: Buffer, name: string) => {
    const st = await getSettings(); const ext = extOf(name);
    if (st.blocked_extensions.includes(ext)) { fail(res, 400, `نوع الملف .${ext} غير مسموح`); return null; }
    if (buf.length > st.max_file_mb * 1024 * 1024) { fail(res, 413, 'الملف أكبر من الحد المسموح'); return null; }
    const tmp = path.join(tmpDir(), `up-${crypto.randomUUID()}`); fs.writeFileSync(tmp, buf);
    const { sha, size } = await hashFile(tmp); await putBlob(tmp, sha, size, mimeOf(ext)); return { sha, size };
  };
  const nameFromReq = (req: Request) => decodeURIComponent(String(req.query.name || req.headers['x-file-name'] || 'file'));
  app.post('/api/dms/upload', ...perm('archive.upload'), rawBody, ah(async (req, res) => {
    const folderId = req.query.folder && req.query.folder !== 'root' ? String(req.query.folder) : null;
    if (folderId && !(await folderFor(req, res, folderId, true))) return;
    if (!Buffer.isBuffer(req.body) || !req.body.length) return fail(res, 400, 'لا يوجد محتوى');
    const name = nameFromReq(req); const saved = await saveUpload(req, res, req.body, name); if (!saved) return;
    const d = await createDocument({ folderId, name, sha256: saved.sha, size: saved.size, emp: emp(req), source: String(req.query.source || 'upload') });
    kickQueue(); audit(req, 'upload', 'document', d.id, `${d.archiveNo} ${d.name}`); res.json({ document: d });
  }));
  app.post('/api/dms/documents/:id/versions', ...perm('archive.edit'), rawBody, ah(async (req, res) => {
    const x = await docFor(req, res, req.params.id, { write: true }); if (!x) return;
    if (!Buffer.isBuffer(req.body) || !req.body.length) return fail(res, 400, 'لا يوجد محتوى');
    const name = nameFromReq(req); const saved = await saveUpload(req, res, req.body, name); if (!saved) return;
    const v = x.d.version + 1;
    await tx(async (c) => { const q = (t: string, p?: unknown[]) => qBase(t, p, c);
    await q(`INSERT INTO dms_versions (id, document_id, version, sha256, size, name, note, created_by_uid, created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [crypto.randomUUID(), x.d.id, v, saved.sha, saved.size, sanitizeName(name), String(req.query.note || ''), emp(req).uid, emp(req).fullName]);
    await q(`UPDATE dms_documents SET version = $2, sha256 = $3, size = $4, ext = $5, mime = $6, index_status = 'pending', updated_at = now() WHERE id = $1`, [x.d.id, v, saved.sha, saved.size, extOf(name) || x.d.ext, mimeOf(extOf(name) || x.d.ext)]);
    await q(`INSERT INTO dms_jobs (id, kind, document_id) VALUES ($1,'extract',$2)`, [crypto.randomUUID(), x.d.id]);
    }); kickQueue();
    audit(req, 'new-version', 'document', x.d.id, `v${v}`); res.json({ version: v });
  }));
  app.post('/api/dms/documents/:id/versions/:v/restore', ...perm('archive.edit'), ah(async (req, res) => {
    const x = await docFor(req, res, req.params.id, { write: true }); if (!x) return;
    const old = (await q<any>('SELECT sha256, size::float8 AS size, name FROM dms_versions WHERE document_id = $1 AND version = $2', [x.d.id, Number(req.params.v)]))[0];
    if (!old) return fail(res, 404, 'الإصدار غير موجود');
    const v = x.d.version + 1;
    await tx(async (c) => { const q = (t: string, p?: unknown[]) => qBase(t, p, c);
    await q(`INSERT INTO dms_versions (id, document_id, version, sha256, size, name, note, created_by_uid, created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [crypto.randomUUID(), x.d.id, v, old.sha256, old.size, old.name, `استعادة الإصدار ${req.params.v}`, emp(req).uid, emp(req).fullName]);
    await q(`UPDATE dms_documents SET version = $2, sha256 = $3, size = $4, index_status = 'pending', updated_at = now() WHERE id = $1`, [x.d.id, v, old.sha256, old.size]);
    await q(`INSERT INTO dms_jobs (id, kind, document_id) VALUES ($1,'extract',$2)`, [crypto.randomUUID(), x.d.id]);
    }); kickQueue();
    audit(req, 'restore-version', 'document', x.d.id, `v${req.params.v} → v${v}`); res.json({ version: v });
  }));
  app.post('/api/dms/documents/:id/lock', ...perm('archive.edit'), ah(async (req, res) => {
    const x = await docFor(req, res, req.params.id, { write: true }); if (!x) return;
    await q(`UPDATE dms_documents SET status = 'final', locked = true, updated_at = now() WHERE id = $1`, [x.d.id]); audit(req, 'finalize', 'document', x.d.id, ''); res.json({ ok: true });
  }));
  app.post('/api/dms/documents/:id/unlock', ...perm('archive.admin'), ah(async (req, res) => {
    const x = await docFor(req, res, req.params.id); if (!x) return;
    if (await officialDocument(x.d.id)) return fail(res, 423, officialMessage);
    await q(`UPDATE dms_documents SET status = 'draft', locked = false WHERE id = $1`, [x.d.id]); audit(req, 'unlock', 'document', x.d.id, ''); res.json({ ok: true });
  }));
  app.post('/api/dms/documents/:id/links', ...perm('archive.edit'), ah(async (req, res) => {
    const x = await docFor(req, res, req.params.id, { write: true }); if (!x) return;
    const { targetType, targetId, label = '' } = req.body ?? {};
    if (!['citizen', 'request', 'ministry', 'letter', 'outgoing', 'incoming', 'recommendation', 'report', 'employee', 'chat'].includes(targetType) || typeof targetId !== 'string' || !targetId) return fail(res, 400, 'ربط غير صالح');
    await q(`INSERT INTO dms_links (id, document_id, target_type, target_id, label, created_by_uid) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`, [crypto.randomUUID(), x.d.id, targetType, targetId, String(label).slice(0, 200), emp(req).uid]);
    audit(req, 'link', 'document', x.d.id, `${targetType}:${targetId}`); res.json({ ok: true });
  }));
  app.delete('/api/dms/documents/:id/links/:linkId', ...perm('archive.edit'), ah(async (req, res) => {
    const x = await docFor(req, res, req.params.id, { write: true }); if (!x) return;
    await q('DELETE FROM dms_links WHERE id = $1 AND document_id = $2', [req.params.linkId, x.d.id]); res.json({ ok: true });
  }));
  // Documents linked to one record of another section (citizen, request, ministry, ...), filtered by the caller's scope.
  app.get('/api/dms/linked/:type/:id', ...perm('archive.view'), ah(async (req, res) => {
    const s = await scopeFor(emp(req)); const p: unknown[] = []; const w = docScopeSql(s, p); p.push(req.params.type, req.params.id);
    res.json({ documents: await q(`SELECT ${DOC_COLS} FROM dms_documents d JOIN dms_links l ON l.document_id = d.id WHERE ${w} AND l.target_type = $${p.length - 1} AND l.target_id = $${p.length} ORDER BY d.created_at DESC LIMIT 200`, p) });
  }));

  // Extracts a stored ZIP into a new folder. Every entry name is validated (Zip Slip), sizes come from the central directory (Zip Bomb), nothing is ever written outside the archive store.
  app.post('/api/dms/documents/:id/extract', ...perm('archive.upload'), ah(async (req, res) => {
    const x = await docFor(req, res, req.params.id); if (!x) return;
    if (x.d.ext !== 'zip') return fail(res, 400, 'هذا الإجراء للملفات المضغوطة بصيغة ZIP فقط');
    if (!folderWritable(x.s, x.d.folder_path)) return fail(res, 403, 'لا تملك صلاحية الكتابة في هذا المجلد.');
    const file = blobPath(x.d.sha256); if (!fs.existsSync(file)) return fail(res, 410, 'الملف الفعلي مفقود من التخزين.');
    if (x.d.size > 400 * 1024 * 1024) return fail(res, 413, 'الأرشيف كبير جداً للفك داخل البرنامج.');
    let zip; try { zip = await readZip(fs.readFileSync(file)); } catch (e: any) { return fail(res, 422, `رُفض الأرشيف: ${e.message}`); }
    const base = (await createFolder(x.d.folder_id, x.d.name.replace(/\.zip$/i, '') || 'محتوى', emp(req).uid));
    const skipped: { name: string; reason: string }[] = []; let extracted = 0; let total = 0;
    for (const entry of Object.values(zip.files)) {
      // JSZip already neutralises traversal names (keeping the raw one in unsafeOriginalName); we refuse such entries outright.
      let parts: string[]; try { if (((entry as any).unsafeOriginalName ?? entry.name) !== entry.name) throw new Error('unsafe'); parts = safeParts(entry.name.replace(/\/$/, '')); } catch { skipped.push({ name: entry.name, reason: 'مسار غير آمن (Zip Slip)' }); continue; }
      if (!parts.length) continue;
      if (entry.dir) { let cur: any = base; for (const part of parts) cur = await createFolder(cur.id, part, emp(req).uid); continue; }
      const size = (entry as any)._data?.uncompressedSize ?? 0; total += size;
      if (size > MAX_ENTRY_BYTES || total > 1.5 * 1024 * 1024 * 1024) { skipped.push({ name: entry.name, reason: 'أكبر من الحد المسموح' }); continue; }
      const name = parts.pop() as string; if ((await getSettings()).blocked_extensions.includes(extOf(name))) { skipped.push({ name: entry.name, reason: 'نوع ممنوع' }); continue; }
      let cur: any = base; for (const part of parts) cur = await createFolder(cur.id, part, emp(req).uid);
      const tmp = path.join(tmpDir(), `zip-${crypto.randomUUID()}`); fs.writeFileSync(tmp, await entry.async('nodebuffer'));
      const { sha, size: real } = await hashFile(tmp); await putBlob(tmp, sha, real, mimeOf(extOf(name)));
      await createDocument({ folderId: cur.id, name, sha256: sha, size: real, emp: emp(req), source: 'zip', mtime: entry.date }); extracted++;
    }
    kickQueue(); audit(req, 'zip-extract', 'document', x.d.id, `${extracted} ملف، تجاهل ${skipped.length}`); res.json({ folderId: base.id, extracted, skipped });
  }));

  // ------------------------------------------------------------------------------------ search
  app.get('/api/dms/search', ...perm('archive.view'), ah(async (req, res) => {
    const raw = String(req.query.q || '').trim(); if (raw.length < 2) return res.json({ results: [], total: 0 });
    if (req.query.folder && req.query.scope === 'folder') { const f = await folderFor(req, res, String(req.query.folder)); if (!f) return; }
    const results = await searchDocuments(emp(req), { q: raw, folderPath: req.query.folder && req.query.scope === 'folder' ? (await getFolder(String(req.query.folder)))?.path : undefined,
      types: req.query.type ? String(req.query.type).split(',') : undefined, category: req.query.category ? String(req.query.category) : undefined,
      ministryId: req.query.ministry ? String(req.query.ministry) : undefined, from: req.query.from ? String(req.query.from) : undefined, to: req.query.to ? String(req.query.to) : undefined,
      maxConf: req.query.maxConf !== undefined ? Number(req.query.maxConf) : undefined, limit: Number(req.query.limit) || 200 });
    res.json({ total: results.length, results });
  }));

  // ------------------------------------------------------------------------------------ resumable folder import
  const sessionFor = async (req: Request, res: Response, id: string) => {
    const s = isId(id) ? (await q<any>('SELECT * FROM dms_import_sessions WHERE id = $1', [id]))[0] : null;
    if (!s || (s.owner_uid !== emp(req).uid && !hasPermission(emp(req), 'archive.admin'))) { fail(res, 404, 'جلسة الاستيراد غير موجودة'); return null; }
    return s;
  };
  const summary = async (sid: string) => {
    const rows = await q<{ status: string; n: number; bytes: number }>(`SELECT status, count(*)::int AS n, COALESCE(sum(size),0)::float8 AS bytes FROM dms_import_items WHERE session_id = $1 GROUP BY status`, [sid]);
    const by: Record<string, { n: number; bytes: number }> = {}; for (const r of rows) by[r.status] = { n: r.n, bytes: r.bytes };
    return by;
  };
  app.post('/api/dms/imports', ...perm('archive.upload'), ah(async (req, res) => {
    const { rootName = '', targetFolderId = null, dirs = [], files = [], sessionId } = req.body ?? {};
    if (targetFolderId && !(await folderFor(req, res, targetFolderId, true))) return;
    if (!Array.isArray(dirs) || !Array.isArray(files) || dirs.length + files.length > 20000) return fail(res, 400, 'القائمة كبيرة جداً. أرسلها على دفعات (حتى 20000 عنصر).');
    let sid = sessionId as string | undefined;
    if (sid) { if (!(await sessionFor(req, res, sid))) return; }
    else { sid = crypto.randomUUID(); await q(`INSERT INTO dms_import_sessions (id, owner_uid, root_name, target_folder_id) VALUES ($1,$2,$3,$4)`, [sid, emp(req).uid, String(rootName).slice(0, 200), targetFolderId]); }
    const st = await getSettings(); const base = targetFolderId ?? null;
    const rejected: { path: string; error: string }[] = []; const mapped: { path: string; id: string; status: string }[] = [];
    // Folders first, so empty folders and the exact structure exist even before any file arrives.
    for (const d of dirs as string[]) { try { let cur: any = await getFolder(base); for (const part of safeParts(d)) cur = await createFolder(cur?.id ?? null, part, emp(req).uid); } catch (e: any) { rejected.push({ path: d, error: e.message }); } }
    for (const f of files as { path: string; size: number; mtime?: number }[]) {
      try {
        const parts = safeParts(f.path); const ext = extOf(parts[parts.length - 1]); let status = 'pending'; let error = '';
        if (parts.length > 64) throw new Error('عمق المجلدات غير معتاد');
        if (st.blocked_extensions.includes(ext)) { status = 'failed'; error = `نوع ممنوع (.${ext})`; }
        else if (f.size > st.max_file_mb * 1024 * 1024) { status = 'failed'; error = 'أكبر من الحد المسموح'; }
        const existing = await q<{ id: string; status: string }>('SELECT id, status FROM dms_import_items WHERE session_id = $1 AND rel_path = $2', [sid, parts.join('/')]);
        if (existing.length) mapped.push({ path: f.path, id: existing[0].id, status: existing[0].status });
        else {
          const iid = crypto.randomUUID();
          await q(`INSERT INTO dms_import_items (id, session_id, rel_path, size, mtime, status, error) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [iid, sid, parts.join('/'), Math.max(0, Math.floor(Number(f.size) || 0)), f.mtime ? new Date(f.mtime) : null, status, error]);
          mapped.push({ path: f.path, id: iid, status });
        }
      } catch (e: any) { rejected.push({ path: f.path, error: e.message }); }
    }
    await q(`UPDATE dms_import_sessions SET total_files = (SELECT count(*) FROM dms_import_items WHERE session_id = $1), total_bytes = (SELECT COALESCE(sum(size),0) FROM dms_import_items WHERE session_id = $1), updated_at = now() WHERE id = $1`, [sid]);
    audit(req, 'import-start', 'import', sid!, `${files.length} ملف / ${dirs.length} مجلد`); res.json({ sessionId: sid, rejected, mapped, summary: await summary(sid!) });
  }));
  app.get('/api/dms/imports', ...perm('archive.upload'), ah(async (req, res) => {
    res.json({ sessions: await q(`SELECT id, root_name, status, total_files, total_bytes::float8 AS total_bytes, created_at, updated_at FROM dms_import_sessions WHERE owner_uid = $1 AND status IN ('active','paused') ORDER BY created_at DESC LIMIT 20`, [emp(req).uid]) });
  }));
  app.get('/api/dms/imports/:id', ...perm('archive.upload'), ah(async (req, res) => {
    const s = await sessionFor(req, res, req.params.id); if (!s) return;
    const status = String(req.query.items || '');
    const items = status ? await q(`SELECT i.id, i.rel_path, i.size::float8 AS size, i.status, i.error, i.mtime, COALESCE((SELECT 0), 0) AS offset FROM dms_import_items i WHERE i.session_id = $1 AND i.status = ANY($2::text[]) ORDER BY rel_path LIMIT 20000`, [s.id, status.split(',')]) : [];
    for (const it of items as any[]) { const t = path.join(tmpDir(), `imp-${it.id}`); it.offset = fs.existsSync(t) ? fs.statSync(t).size : 0; }
    res.json({ session: { id: s.id, status: s.status, rootName: s.root_name, targetFolderId: s.target_folder_id, totalFiles: s.total_files, totalBytes: Number(s.total_bytes) }, summary: await summary(s.id), items });
  }));
  app.put('/api/dms/imports/:id/items/:itemId', ...perm('archive.upload'), express.raw({ type: () => true, limit: '24mb' }), ah(async (req, res) => {
    const s = await sessionFor(req, res, req.params.id); if (!s) return;
    if (s.status !== 'active') return fail(res, 409, s.status === 'paused' ? 'الاستيراد متوقف مؤقتاً' : 'الاستيراد ملغى');
    const it = (await q<any>('SELECT * FROM dms_import_items WHERE id = $1 AND session_id = $2', [req.params.itemId, s.id]))[0];
    if (!it || !['pending', 'uploading'].includes(it.status)) return fail(res, 404, 'العنصر غير متاح للرفع');
    const tmp = path.join(tmpDir(), `imp-${it.id}`); const have = fs.existsSync(tmp) ? fs.statSync(tmp).size : 0; const offset = Number(req.query.offset ?? 0);
    if (offset !== have) return res.status(409).json({ error: 'الإزاحة غير متطابقة', offset: have });
    const chunk = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (have + chunk.length > Number(it.size)) return fail(res, 400, 'البيانات أكبر من الحجم المعلن');
    fs.appendFileSync(tmp, chunk);
    await q(`UPDATE dms_import_items SET status = 'uploading' WHERE id = $1`, [it.id]);
    res.json({ offset: have + chunk.length });
  }));
  app.post('/api/dms/imports/:id/items/:itemId/complete', ...perm('archive.upload'), ah(async (req, res) => {
    const s = await sessionFor(req, res, req.params.id); if (!s) return;
    const it = (await q<any>('SELECT * FROM dms_import_items WHERE id = $1 AND session_id = $2', [req.params.itemId, s.id]))[0];
    if (!it) return fail(res, 404, 'العنصر غير موجود');
    if (it.status === 'done' || it.status === 'duplicate') return res.json({ status: it.status, documentId: it.document_id });
    const tmp = path.join(tmpDir(), `imp-${it.id}`);
    const fileSize = fs.existsSync(tmp) ? fs.statSync(tmp).size : (Number(it.size) === 0 ? 0 : -1);
    try {
      if (fileSize !== Number(it.size)) return void res.status(422).json({ status: 'incomplete', error: `الرفع غير مكتمل (${Math.max(fileSize, 0)} من ${it.size})`, offset: Math.max(fileSize, 0) }); // stays resumable
      if (fileSize === 0 && !fs.existsSync(tmp)) fs.writeFileSync(tmp, '');
      const { sha, size } = await hashFile(tmp); const parts = it.rel_path.split('/'); const name = parts.pop() as string;
      let cur: any = await getFolder(s.target_folder_id); for (const part of parts) cur = await createFolder(cur?.id ?? null, part, emp(req).uid);
      const folderId = cur?.id ?? null; const dupBlob = await putBlob(tmp, sha, size, mimeOf(extOf(name)));
      const same = (await q<any>(`SELECT id FROM dms_documents WHERE deleted_at IS NULL AND folder_id IS NOT DISTINCT FROM $1::uuid AND sha256 = $2 AND lower(name) = lower($3)`, [folderId, sha, sanitizeName(name)]))[0];
      let status = 'done'; let docId = same?.id ?? null;
      if (!same) { const d = await createDocument({ folderId, name, sha256: sha, size, emp: emp(req), source: 'import', mtime: it.mtime }); docId = d.id; if (dupBlob) status = 'duplicate'; }
      else status = 'duplicate';
      await q(`UPDATE dms_import_items SET status = $2, document_id = $3, error = '' WHERE id = $1`, [it.id, status, docId]);
      kickQueue(); res.json({ status, documentId: docId, deduplicated: dupBlob });
    } catch (e: any) {
      await q(`UPDATE dms_import_items SET status = 'failed', error = $2 WHERE id = $1`, [it.id, String(e.message ?? e).slice(0, 300)]);
      fs.rmSync(tmp, { force: true }); res.status(422).json({ status: 'failed', error: e.message });
    }
  }));
  for (const [action, status] of [['pause', 'paused'], ['resume', 'active'], ['cancel', 'cancelled']] as const) {
    app.post(`/api/dms/imports/:id/${action}`, ...perm('archive.upload'), ah(async (req, res) => {
      const s = await sessionFor(req, res, req.params.id); if (!s) return;
      await q('UPDATE dms_import_sessions SET status = $2, updated_at = now() WHERE id = $1', [s.id, status]);
      if (action === 'cancel') for (const it of await q<any>(`SELECT id FROM dms_import_items WHERE session_id = $1 AND status IN ('pending','uploading')`, [s.id])) fs.rmSync(path.join(tmpDir(), `imp-${it.id}`), { force: true });
      res.json({ status });
    }));
  }
  app.post('/api/dms/imports/:id/retry-failed', ...perm('archive.upload'), ah(async (req, res) => {
    const s = await sessionFor(req, res, req.params.id); if (!s) return;
    const st = await getSettings();
    const rows = await q<any>(`UPDATE dms_import_items SET status = 'pending', error = '' WHERE session_id = $1 AND status = 'failed' AND size <= $2 AND error NOT LIKE 'نوع ممنوع%' RETURNING id`, [s.id, st.max_file_mb * 1024 * 1024]);
    for (const r of rows) fs.rmSync(path.join(tmpDir(), `imp-${r.id}`), { force: true });
    await q(`UPDATE dms_import_sessions SET status = 'active' WHERE id = $1`, [s.id]); res.json({ requeued: rows.length });
  }));
  app.post('/api/dms/imports/:id/finish', ...perm('archive.upload'), ah(async (req, res) => {
    const s = await sessionFor(req, res, req.params.id); if (!s) return;
    const sum = await summary(s.id); const open = (sum.pending?.n ?? 0) + (sum.uploading?.n ?? 0);
    if (!open) await q(`UPDATE dms_import_sessions SET status = 'done', updated_at = now() WHERE id = $1`, [s.id]);
    audit(req, 'import-finish', 'import', s.id, JSON.stringify(sum)); res.json({ summary: sum, done: !open });
  }));
  app.post('/api/dms/import-path', ...perm('archive.admin'), ah(async (req, res) => {
    const { path: p, folderId = null } = req.body ?? {};
    if (typeof p !== 'string' || !path.isAbsolute(p) || !fs.existsSync(p) || !fs.statSync(p).isDirectory()) return fail(res, 400, 'المسار غير صالح أو غير موجود على الخادم');
    if (folderId && !(await getFolder(folderId))) return fail(res, 404, 'المجلد غير موجود');
    const rep = await importFromDisk(p, folderId, emp(req)); audit(req, 'import-path', 'import', 'path', `${p}: ${rep.imported} ملف`); res.json(rep);
  }));

  // ------------------------------------------------------------------------------------ export
  app.get('/api/dms/export', ...perm('archive.export'), ah(async (req, res) => {
    const s = await scopeFor(emp(req)); const fid = req.query.folder && req.query.folder !== 'root' ? String(req.query.folder) : null;
    let base = '/'; let rootName = 'POMS-Archive';
    if (fid) { const f = await folderFor(req, res, fid); if (!f) return; base = f.f.path; rootName = f.f.name; }
    const folders = await q<any>(`SELECT id, name, path, parent_id FROM dms_folders WHERE deleted_at IS NULL AND path LIKE $1 ORDER BY path`, [`${base}%`]);
    const byId = new Map(folders.map((f) => [f.id, f])); const rel = (f: any): string => { const parts: string[] = []; let c = f; while (c && c.path.startsWith(base) && (fid ? c.id !== fid : true)) { parts.unshift(c.name); c = byId.get(c.parent_id); } return parts.join('/'); };
    const p: unknown[] = [`${base}%`]; const w = docScopeSql(s, p);
    const docs = await q<any>(`SELECT d.id, d.name, d.sha256, d.folder_id, d.folder_path, d.source_modified_at, d.created_at FROM dms_documents d WHERE d.folder_path LIKE $1 AND ${w}
      AND NOT EXISTS (SELECT 1 FROM corr_issues i JOIN dms_documents original ON original.id::text=i.document_id WHERE original.sha256=d.sha256)`, p);
    const entries: { name: string; file?: string; mtime?: Date }[] = []; const used = new Set<string>();
    for (const f of folders.filter((f) => folderAllowed(s, f.path))) { const r = rel(f); if (r) entries.push({ name: `${rootName}/${r}` }); }
    entries.push({ name: rootName });
    for (const d of docs) {
      const dir = d.folder_id && byId.get(d.folder_id) ? rel(byId.get(d.folder_id)) : ''; let n = `${rootName}/${dir ? `${dir}/` : ''}${d.name}`;
      for (let i = 2; used.has(n); i++) n = n.replace(/(\.[^./]+)?$/, ` (${i})$1`); used.add(n);
      const file = blobPath(d.sha256); if (fs.existsSync(file)) entries.push({ name: n, file, mtime: new Date(d.source_modified_at ?? d.created_at) });
    }
    await audit(req, 'export', 'folder', fid ?? 'root', `${entries.filter(entry => entry.file).length} ملف`, true);
    res.setHeader('Content-Type', 'application/zip'); res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(rootName)}.zip`);
    try { await streamZip(res, entries); res.end(); } catch (e: any) { res.destroy(e); }
  }));

  // ------------------------------------------------------------------------------------ ACL
  app.get('/api/dms/acl', ...perm('archive.folders'), ah(async (req, res) => {
    const f = req.query.folderId ? String(req.query.folderId) : null; const d = req.query.documentId ? String(req.query.documentId) : null;
    if (!(f ? isId(f) : d && isId(d))) return fail(res, 400, 'معرّف غير صالح');
    res.json({ entries: await q('SELECT id, subject_type, subject, level FROM dms_acl WHERE folder_id IS NOT DISTINCT FROM $1::uuid AND document_id IS NOT DISTINCT FROM $2::uuid', [f, d]) });
  }));
  app.put('/api/dms/acl', ...perm('archive.admin'), ah(async (req, res) => {
    const { folderId = null, documentId = null, entries = [] } = req.body ?? {};
    if (!(folderId ? isId(folderId) : documentId && isId(documentId)) || !Array.isArray(entries)) return fail(res, 400, 'بيانات غير صالحة');
    await tx(async (c) => { const q = (t: string, p?: unknown[]) => qBase(t, p, c);
    await q('DELETE FROM dms_acl WHERE folder_id IS NOT DISTINCT FROM $1::uuid AND document_id IS NOT DISTINCT FROM $2::uuid', [folderId, documentId]);
    for (const e of entries.slice(0, 200)) {
      if (!['role', 'user'].includes(e.subjectType) || typeof e.subject !== 'string' || !['view', 'edit'].includes(e.level)) continue;
      await q(`INSERT INTO dms_acl (id, folder_id, document_id, subject_type, subject, level) VALUES ($1,$2,$3,$4,$5,$6)`, [crypto.randomUUID(), folderId, documentId, e.subjectType, e.subject, e.level]);
    }
    }); audit(req, 'acl', folderId ? 'folder' : 'document', folderId ?? documentId, `${entries.length} قاعدة`); res.json({ ok: true });
  }));

  // ------------------------------------------------------------------------------------ settings, queue, integrity, storage
  app.get('/api/dms/settings', ...perm('archive.view'), ah(async (_req, res) => { const st = await getSettings(true); res.json({ settings: st, storageRoot: storageRoot() }); }));
  app.put('/api/dms/settings', ...perm('archive.admin'), ah(async (req, res) => {
    const b = req.body ?? {}; const sets: string[] = []; const p: unknown[] = [];
    const set = (c: string, v: unknown) => { p.push(v); sets.push(`${c} = $${p.length}`); };
    if (Number.isInteger(b.maxFileMb) && b.maxFileMb >= 1 && b.maxFileMb <= 20000) set('max_file_mb', b.maxFileMb);
    if (Array.isArray(b.blockedExtensions)) set('blocked_extensions', b.blockedExtensions.map((e: string) => String(e).replace(/^\./, '').toLowerCase()).filter(Boolean));
    if (typeof b.watchEnabled === 'boolean') set('watch_enabled', b.watchEnabled);
    if (typeof b.watchDir === 'string') { if (b.watchDir && !path.isAbsolute(b.watchDir)) return fail(res, 400, 'مسار المجلد المراقب يجب أن يكون مساراً كاملاً'); set('watch_dir', b.watchDir); }
    if ('watchFolderId' in b) set('watch_folder_id', isId(b.watchFolderId) ? b.watchFolderId : null);
    if (Number.isInteger(b.watermarkMinLevel) && b.watermarkMinLevel >= 0 && b.watermarkMinLevel <= 4) set('watermark_min_level', b.watermarkMinLevel);
    if (Number.isInteger(b.indexPauseMs) && b.indexPauseMs >= 0 && b.indexPauseMs <= 10000) set('index_pause_ms', b.indexPauseMs);
    if (typeof b.ocrEnabled === 'boolean') set('ocr_enabled', b.ocrEnabled);
    if (typeof b.scanDir === 'string') set('scan_dir', b.scanDir);
    if (!sets.length) return fail(res, 400, 'لا توجد تعديلات');
    await q(`UPDATE dms_settings SET ${sets.join(', ')}, updated_at = now() WHERE id = 1`, p); audit(req, 'settings', 'archive', 'settings', Object.keys(b).join(','));
    res.json({ settings: await getSettings(true) });
  }));
  app.get('/api/dms/queue', ...perm('archive.view'), ah(async (_req, res) => {
    res.json({ rssMb: Math.round(process.memoryUsage().rss / 1048576), jobs: await q(`SELECT status, count(*)::int AS n FROM dms_jobs GROUP BY status`), failed: await q(`SELECT d.id, d.name, d.archive_no, d.index_error FROM dms_documents d WHERE d.index_status = 'failed' AND d.deleted_at IS NULL ORDER BY d.updated_at DESC LIMIT 50`) });
  }));
  app.post('/api/dms/reindex', ...perm('archive.admin'), ah(async (req, res) => {
    const mode = req.body?.mode; const n = mode === 'failed' ? await enqueueReindex(`d.deleted_at IS NULL AND d.index_status = 'failed'`)
      : isId(req.body?.documentId) ? await enqueueReindex(`d.id = '${req.body.documentId}'`) : await enqueueReindex();
    audit(req, 'reindex', 'archive', mode ?? 'all', `${n} مستند`); res.json({ queued: n });
  }));
  let lastIntegrity: any = null;
  app.post('/api/dms/integrity', ...perm('archive.admin'), ah(async (req, res) => { lastIntegrity = { ...(await checkIntegrity(req.body?.deep !== false)), at: new Date().toISOString() }; audit(req, 'integrity', 'archive', 'check', `${lastIntegrity.missing.length} مفقود / ${lastIntegrity.corrupt.length} تالف`); res.json(lastIntegrity); }));
  app.post('/api/dms/storage/migrate', ...perm('archive.admin'), ah(async (req, res) => {
    if (typeof req.body?.targetDir !== 'string' || !path.isAbsolute(req.body.targetDir)) return fail(res, 400, 'أدخل مساراً كاملاً للمكان الجديد');
    try { const r = await migrateStorage(req.body.targetDir); audit(req, 'storage-migrate', 'archive', 'storage', `${r.copied} → ${r.target}`); res.json(r); } catch (e: any) { fail(res, 422, e.message); }
  }));

  // ------------------------------------------------------------------------------------ classification review
  app.get('/api/dms/classifications', ...perm('archive.view'), ah(async (req, res) => {
    const s = await scopeFor(emp(req)); const p: unknown[] = []; const w = docScopeSql(s, p); p.push(String(req.query.status || 'pending'));
    res.json({ items: await q(`SELECT ${DOC_COLS}, c.suggestion, c.confidence, c.status AS cls_status FROM dms_classifications c JOIN dms_documents d ON d.id = c.document_id WHERE ${w} AND c.status = $${p.length} ORDER BY c.confidence DESC, d.created_at DESC LIMIT 300`, p) });
  }));
  app.post('/api/dms/classifications/apply', ...perm('archive.edit'), ah(async (req, res) => {
    const ids: string[] = (req.body?.ids ?? []).filter(isId); const s = await scopeFor(emp(req)); let applied = 0;
    for (const id of ids) {
      const row = (await q<any>(`SELECT ${DOC_COLS}, c.suggestion FROM dms_classifications c JOIN dms_documents d ON d.id = c.document_id WHERE d.id = $1 AND c.status = 'pending'`, [id]))[0];
      if (!row || !docAllowed(s, row) || !folderWritable(s, row.folder_path) || (row.locked && !s.admin)) continue;
      const g = { ...row.suggestion, ...(req.body?.overrides?.[id] ?? {}) };
      await q(`UPDATE dms_documents SET title = $2, doc_type = $3, category = $4, keywords = $5, doc_date = $6, issue_no = $7, ministry_id = COALESCE($8, ministry_id), confidentiality = GREATEST(confidentiality, LEAST($9::int, $10::int)), updated_at = now() WHERE id = $1`,
        [id, String(g.title ?? '').slice(0, 300), String(g.docType ?? ''), String(g.category ?? ''), (g.keywords ?? []).slice(0, 30), g.docDate || null, String(g.issueNo ?? ''), g.ministryId || null, Number(g.confidentiality ?? 0), s.maxConf]);
      if (g.requestId) await q(`INSERT INTO dms_links (id, document_id, target_type, target_id, label, created_by_uid) VALUES ($1,$2,'request',$3,$4,$5) ON CONFLICT DO NOTHING`, [crypto.randomUUID(), id, g.requestId, g.requestNumber ?? '', emp(req).uid]);
      if (g.citizenId) await q(`INSERT INTO dms_links (id, document_id, target_type, target_id, label, created_by_uid) VALUES ($1,$2,'citizen',$3,$4,$5) ON CONFLICT DO NOTHING`, [crypto.randomUUID(), id, g.citizenId, g.citizenName ?? '', emp(req).uid]);
      await q(`UPDATE dms_classifications SET status = 'accepted', decided_by_uid = $2, decided_at = now() WHERE document_id = $1`, [id, emp(req).uid]); applied++;
    }
    audit(req, 'classify-apply', 'archive', 'bulk', `${applied}`); res.json({ applied });
  }));
  app.post('/api/dms/classifications/reject', ...perm('archive.edit'), ah(async (req, res) => {
    const ids: string[] = (req.body?.ids ?? []).filter(isId);
    await q(`UPDATE dms_classifications SET status = 'rejected', decided_by_uid = $2, decided_at = now() WHERE document_id = ANY($1::uuid[]) AND status = 'pending'`, [ids, emp(req).uid]); res.json({ ok: true });
  }));

  // ------------------------------------------------------------------------------------ dashboard statistics
  app.get('/api/dms/stats', ...perm('archive.view'), ah(async (req, res) => {
    const s = await scopeFor(emp(req)); const p: unknown[] = []; const w = docScopeSql(s, p);
    const folderFilter = req.query.folder && isId(req.query.folder) ? (p.push(`%/${req.query.folder}/%`), ` AND d.folder_path LIKE $${p.length}`) : '';
    const W = `${w}${folderFilter}`;
    const one = async <T,>(sql: string) => (await q<T>(sql, p))[0];
    const [tot, byType, byCat, dup, status, scanned, recent, growth, staff, folders] = await Promise.all([
      one<any>(`SELECT count(*)::int AS files, COALESCE(sum(d.size),0)::float8 AS bytes FROM dms_documents d WHERE ${W}`),
      q(`SELECT CASE WHEN d.ext = '' THEN 'other' ELSE d.ext END AS ext, count(*)::int AS n, COALESCE(sum(d.size),0)::float8 AS bytes FROM dms_documents d WHERE ${W} GROUP BY 1 ORDER BY n DESC LIMIT 20`, p),
      q(`SELECT COALESCE(NULLIF(d.category,''), 'بدون تصنيف') AS category, count(*)::int AS n FROM dms_documents d WHERE ${W} GROUP BY 1 ORDER BY n DESC LIMIT 20`, p),
      one<any>(`SELECT count(*)::int AS docs, COALESCE(sum(extra),0)::float8 AS saved FROM (SELECT d.sha256, (count(*) - 1) * max(d.size) AS extra, count(*) AS c FROM dms_documents d WHERE ${W} GROUP BY d.sha256 HAVING count(*) > 1) x`),
      q(`SELECT d.index_status AS status, count(*)::int AS n FROM dms_documents d WHERE ${W} GROUP BY 1`, p),
      one<any>(`SELECT count(*)::int AS n FROM dms_documents d WHERE ${W} AND d.source = 'scan'`),
      q(`SELECT ${DOC_COLS} FROM dms_documents d WHERE ${W} ORDER BY d.created_at DESC LIMIT 8`, p),
      q(`SELECT to_char(date_trunc('month', d.created_at), 'YYYY-MM') AS month, COALESCE(sum(d.size),0)::float8 AS bytes, count(*)::int AS n FROM dms_documents d WHERE ${W} GROUP BY 1 ORDER BY 1 DESC LIMIT 12`, p),
      q(`SELECT d.owner_name AS name, count(*)::int AS n FROM dms_documents d WHERE ${W} AND d.created_at > now() - interval '30 days' GROUP BY 1 ORDER BY n DESC LIMIT 8`, p),
      q<any>(`SELECT count(*)::int AS n FROM dms_folders WHERE deleted_at IS NULL`).then((r) => r[0]),
    ]);
    let disk: any = null;
    try { fs.mkdirSync(storageRoot(), { recursive: true }); const st = fs.statfsSync(storageRoot()); const total = st.blocks * st.bsize; const free = st.bavail * st.bsize; const pct = total ? Math.round(((total - free) / total) * 100) : 0; disk = { total, free, usedPct: pct, alert: pct >= 90 ? 'critical' : pct >= 80 ? 'warning' : null }; } catch { /* statfs unsupported */ }
    const qs = await q<any>(`SELECT status, count(*)::int AS n FROM dms_jobs GROUP BY status`);
    res.json({ totals: { files: tot.files, bytes: tot.bytes, folders: folders.n }, byType, byCategory: byCat, duplicates: dup, indexing: status, queue: qs, scanned: scanned.n, recent, growth: growth.reverse(), staff, disk, integrity: lastIntegrity, canManage: s.admin });
  }));

  registerScannerRoutes(app, ctx, { emp, audit, fail, folderFor, saveUpload });
}
