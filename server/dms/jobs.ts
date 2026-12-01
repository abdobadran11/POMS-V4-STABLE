// Background work for the Smart Archive: indexing queue (throttled, one job at a time), folder import from disk,
// watch-folder inbox, integrity verification and storage migration.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { analyze } from './classify.ts';
import { extractText, kindOf, stopOcr } from './extract.ts';
import {
  blobPath, createDocument, createFolder, ensureChain, extOf, getFolder, getSettings, hashFile, mimeOf, normalizeArabic, putBlob, q, safeParts, sanitizeName,
  previewDir, storageRoot, tmpDir, type Emp,
} from './store.ts';

// ------------------------------------------------------------------------------------------------ indexing queue
const JOB_TIMEOUT_MS = 180_000;
let running = false; let timer: NodeJS.Timeout | null = null;
const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error('انتهت مهلة المعالجة')), ms).unref())]);

export async function processDocument(docId: string) {
  const doc = (await q<any>('SELECT id, name, ext, sha256, folder_path FROM dms_documents WHERE id = $1', [docId]))[0];
  if (!doc) return;
  const settings = await getSettings();
  await q(`UPDATE dms_documents SET index_status = 'processing', index_error = '' WHERE id = $1`, [docId]);
  const file = blobPath(doc.sha256);
  try {
    if (!fs.existsSync(file)) throw new Error('الملف الفعلي مفقود من التخزين');
    const res = await withTimeout(extractText(file, doc.ext, { ocr: settings.ocr_enabled, pauseMs: settings.index_pause_ms }), doc.ext === 'pdf' ? JOB_TIMEOUT_MS * 20 : JOB_TIMEOUT_MS);
    await q('DELETE FROM dms_pages WHERE document_id = $1', [docId]);
    let n = 0;
    for (const p of res.pages) {
      if (!p.text.trim()) continue;
      n++; // PDFs keep their real page numbers (blank pages leave gaps) so results can point at the right page
      await q(`INSERT INTO dms_pages (document_id, page_no, label, text, norm, source) VALUES ($1,$2,$3,$4,$5,$6)`, [docId, p.no ?? n, p.label, p.text.slice(0, 2_000_000), normalizeArabic(p.text.slice(0, 2_000_000)), p.source ?? res.method]);
    }
    if (res.searchablePdf) fs.writeFileSync(path.join(previewDir(), `${doc.sha256}.searchable.pdf`), res.searchablePdf);
    const full = res.pages.map((p) => p.text).join('\n');
    await q(`UPDATE dms_documents SET index_status = $2, index_error = $3, updated_at = now() WHERE id = $1`, [docId, n || res.pages.length ? 'done' : 'empty', res.note ?? '']);
    if (full.trim().length > 20) {
      const { s, confidence } = await analyze(doc.name, full);
      await q(`UPDATE dms_documents SET summary = $2 WHERE id = $1`, [docId, s.summary]);
      await q(`INSERT INTO dms_classifications (document_id, suggestion, confidence) VALUES ($1,$2,$3)
               ON CONFLICT (document_id) DO UPDATE SET suggestion = EXCLUDED.suggestion, confidence = EXCLUDED.confidence WHERE dms_classifications.status = 'pending'`, [docId, JSON.stringify(s), confidence]);
    }
  } catch (e: any) {
    if (e?.unsupported) await q(`UPDATE dms_documents SET index_status = 'unsupported', index_error = 'استخراج النص غير متاح لهذه الصيغة' WHERE id = $1`, [docId]);
    else await q(`UPDATE dms_documents SET index_status = 'failed', index_error = $2 WHERE id = $1`, [docId, String(e?.message ?? e).slice(0, 300)]);
  }
}

async function tick() {
  if (running) return; running = true;
  try {
    for (;;) {
      const job = (await q<any>(`UPDATE dms_jobs SET status = 'running', started_at = now(), attempts = attempts + 1 WHERE id = (
          SELECT j.id FROM dms_jobs j JOIN dms_documents d ON d.id = j.document_id WHERE j.status = 'queued'
          ORDER BY (d.source IN ('import','watch','copy')), j.created_at LIMIT 1 FOR UPDATE OF j SKIP LOCKED) RETURNING id, kind, document_id`))[0]; // single uploads and scans jump ahead of bulk imports
      if (!job) break;
      try { await processDocument(job.document_id); await q(`UPDATE dms_jobs SET status = 'done', finished_at = now() WHERE id = $1`, [job.id]); }
      catch (e: any) { await q(`UPDATE dms_jobs SET status = 'failed', error = $2, finished_at = now() WHERE id = $1`, [job.id, String(e?.message ?? e).slice(0, 300)]); }
      const pause = (await getSettings()).index_pause_ms;
      await new Promise((r) => setTimeout(r, Math.max(0, pause))); // leave CPU for the staff
    }
  } finally { running = false; }
}
export const kickQueue = () => { setImmediate(() => { void tick().catch(() => undefined); }); };
export async function enqueueReindex(where = `d.deleted_at IS NULL`, params: unknown[] = []) {
  const rows = await q(`INSERT INTO dms_jobs (id, kind, document_id) SELECT gen_random_uuid(), 'extract', d.id FROM dms_documents d WHERE ${where} AND NOT EXISTS
      (SELECT 1 FROM dms_jobs j WHERE j.document_id = d.id AND j.status IN ('queued','running')) RETURNING 1`, params);
  kickQueue(); return rows.length;
}
export async function startDmsWorker() {
  await getSettings(true);
  await q(`UPDATE dms_jobs SET status = 'queued' WHERE status = 'running'`); // crash recovery
  timer = setInterval(() => { void tick().catch(() => undefined); void watchTick().catch(() => undefined); }, 15_000);
  timer.unref(); kickQueue();
}
export async function stopDmsWorker() { if (timer) clearInterval(timer); await stopOcr(); }

// ------------------------------------------------------------------------------------------------ import from disk
export interface ImportReport { folders: number; imported: number; duplicatesStored: number; skipped: { path: string; reason: string }[]; failed: { path: string; error: string }[]; documentIds: string[] }
/** Copies a directory tree into the archive (originals untouched): structure, empty folders, names and modification times are kept;
 *  symlinks are never followed; identical content is stored once but still appears in every folder it came from. Safe to re-run (resumable). */
export async function importFromDisk(root: string, targetFolderId: string | null, emp: Pick<Emp, 'uid' | 'fullName'>, opts: { source?: string; skipFile?: (rel: string, st: fs.Stats) => boolean; onFile?: (rel: string, st: fs.Stats, ok: boolean) => void } = {}): Promise<ImportReport> {
  const rep: ImportReport = { folders: 0, imported: 0, duplicatesStored: 0, skipped: [], failed: [], documentIds: [] };
  const settings = await getSettings();
  const rootReal = fs.realpathSync(root);
  const folderCache = new Map<string, string | null>([['', targetFolderId]]);
  const walk = async (abs: string, rel: string, parentId: string | null) => {
    for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
      const childAbs = path.join(abs, ent.name); const childRel = rel ? `${rel}/${ent.name}` : ent.name;
      let st: fs.Stats;
      try { st = fs.lstatSync(childAbs); } catch (e: any) { rep.failed.push({ path: childRel, error: e.message }); continue; }
      if (st.isSymbolicLink()) { rep.skipped.push({ path: childRel, reason: 'رابط رمزي (لا يُتبع)' }); continue; }
      if (st.isDirectory()) {
        const real = fs.realpathSync(childAbs);
        if (!real.startsWith(rootReal + path.sep)) { rep.skipped.push({ path: childRel, reason: 'خارج المجلد المختار' }); continue; }
        const f = await createFolder(parentId, sanitizeName(ent.name), emp.uid, st.mtime); rep.folders++;
        await walk(childAbs, childRel, f.id);
      } else if (st.isFile()) {
        if (opts.skipFile?.(childRel, st)) continue;
        const ext = extOf(ent.name);
        if (settings.blocked_extensions.includes(ext)) { rep.skipped.push({ path: childRel, reason: `نوع ممنوع (.${ext})` }); opts.onFile?.(childRel, st, false); continue; }
        if (st.size > settings.max_file_mb * 1024 * 1024) { rep.skipped.push({ path: childRel, reason: 'أكبر من الحد المسموح' }); opts.onFile?.(childRel, st, false); continue; }
        try {
          const tmp = path.join(tmpDir(), `imp-${crypto.randomUUID()}`);
          fs.copyFileSync(childAbs, tmp);
          const { sha, size } = await hashFile(tmp);
          const dupBlob = await putBlob(tmp, sha, size, mimeOf(ext));
          const same = (await q(`SELECT 1 FROM dms_documents WHERE deleted_at IS NULL AND folder_id IS NOT DISTINCT FROM $1::uuid AND sha256 = $2 AND lower(name) = lower($3)`, [parentId, sha, sanitizeName(ent.name)]))[0];
          if (same) { rep.skipped.push({ path: childRel, reason: 'موجود مسبقاً بنفس المحتوى' }); opts.onFile?.(childRel, st, true); continue; }
          if (dupBlob) rep.duplicatesStored++;
          const d = await createDocument({ folderId: parentId, name: ent.name, sha256: sha, size, emp, source: opts.source ?? 'import', mtime: st.mtime });
          rep.imported++; rep.documentIds.push(d.id); opts.onFile?.(childRel, st, true);
        } catch (e: any) { rep.failed.push({ path: childRel, error: String(e?.message ?? e) }); opts.onFile?.(childRel, st, false); }
      }
    }
  };
  await walk(rootReal, '', targetFolderId);
  void folderCache; kickQueue();
  return rep;
}

// ------------------------------------------------------------------------------------------------ watch folder (inbox)
let watching = false;
export async function watchTick() {
  const s = await getSettings(true);
  if (!s.watch_enabled || !s.watch_dir || watching) return;
  watching = true;
  try {
    if (!fs.existsSync(s.watch_dir)) return;
    const mp = path.join(s.watch_dir, '.poms-imported.json');
    const seen: Record<string, number> = fs.existsSync(mp) ? JSON.parse(fs.readFileSync(mp, 'utf8')) : {};
    const sys = { uid: 'system', fullName: 'مراقب المجلد' };
    const stable = (st: fs.Stats) => Date.now() - st.mtimeMs > 5000; // ignore files still being written
    const rep = await importFromDisk(s.watch_dir, s.watch_folder_id, sys, { source: 'watch', skipFile: (rel, st) => rel === '.poms-imported.json' || seen[rel] === st.mtimeMs || !stable(st),
      onFile: (rel, st, ok) => { if (ok) seen[rel] = st.mtimeMs; } });
    if (rep.imported || Object.keys(seen).length) fs.writeFileSync(mp, JSON.stringify(seen));
  } finally { watching = false; }
}

// ------------------------------------------------------------------------------------------------ integrity & storage move
export async function checkIntegrity(deep = true) {
  const blobs = await q<{ sha256: string; size: string }>('SELECT sha256, size FROM dms_blobs');
  const missing: string[] = []; const corrupt: string[] = [];
  for (const b of blobs) {
    const f = blobPath(b.sha256);
    if (!fs.existsSync(f)) { missing.push(b.sha256); continue; }
    if (fs.statSync(f).size !== Number(b.size)) { corrupt.push(b.sha256); continue; }
    if (deep && (await hashFile(f)).sha !== b.sha256) corrupt.push(b.sha256);
  }
  const affected = async (list: string[]) => (list.length ? q<{ id: string; name: string; archive_no: string }>(`SELECT id, name, archive_no FROM dms_documents WHERE sha256 = ANY($1) AND deleted_at IS NULL`, [list]) : []);
  return { checked: blobs.length, missing, corrupt, missingDocs: await affected(missing), corruptDocs: await affected(corrupt) };
}
/** Copies every blob to a new directory, verifying SHA-256 after each copy, and only then switches the setting. The old copy is left in place. */
export async function migrateStorage(targetDir: string) {
  const target = path.resolve(targetDir);
  if (target === storageRoot()) throw new Error('نفس مكان التخزين الحالي');
  fs.mkdirSync(target, { recursive: true });
  const probe = path.join(target, `.w-${crypto.randomUUID()}`); fs.writeFileSync(probe, 'x'); fs.rmSync(probe);
  const blobs = await q<{ sha256: string }>('SELECT sha256 FROM dms_blobs'); let copied = 0;
  for (const b of blobs) {
    const src = blobPath(b.sha256); const dst = blobPath(b.sha256, target);
    if (!fs.existsSync(src)) throw new Error(`ملف مفقود في المصدر: ${b.sha256}`);
    if (!fs.existsSync(dst)) { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); }
    if ((await hashFile(dst)).sha !== b.sha256) { fs.rmSync(dst, { force: true }); throw new Error(`فشل التحقق من سلامة النسخة: ${b.sha256}`); }
    copied++;
  }
  await q(`UPDATE dms_settings SET storage_dir = $1, updated_at = now() WHERE id = 1`, [target]); await getSettings(true);
  return { copied, target };
}
export { kindOf, ensureChain, getFolder, safeParts };
