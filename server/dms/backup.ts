// Smart Archive in the encrypted POMS backup: metadata (folders, documents, versions, ACL, links, ...) travels inside the encrypted snapshot,
// while the original files are mirrored incrementally (content-addressed, SHA-256 verified) into a separate folder, because archives can be
// far larger than what fits in one in-memory snapshot. Text indexes are not backed up: they are rebuilt automatically after a restore.
import fs from 'node:fs';
import path from 'node:path';
import { OFFICE_BASE_DIR } from '../storage.ts';
import { enqueueReindex } from './jobs.ts';
import { blobPath, hashFile, q, storageRoot, tx } from './store.ts';

const BACKED_UP = ['dms_blobs', 'dms_folders', 'dms_documents', 'dms_versions', 'dms_favorites', 'dms_recent', 'dms_acl', 'dms_links', 'dms_classifications'] as const;
const ALSO_CLEARED = ['dms_pages', 'dms_jobs', 'dms_import_items', 'dms_import_sessions'];
export interface DmsSnapshot { tables: Record<string, unknown[]>; blobManifest: { sha256: string; size: number }[]; takenAt: string }
export const mirrorDir = () => process.env.DMS_BACKUP_DIR ? path.resolve(process.env.DMS_BACKUP_DIR) : path.join(OFFICE_BASE_DIR, '.system_db', 'dms_blob_backup');

export async function snapshotDms(): Promise<DmsSnapshot> {
  const tables: Record<string, unknown[]> = {};
  for (const t of BACKED_UP) tables[t] = (await q<{ rows: unknown[] }>(`SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::jsonb) AS rows FROM ${t} t`))[0].rows;
  const mirror = mirrorDir(); const manifest: DmsSnapshot['blobManifest'] = [];
  for (const b of tables.dms_blobs as { sha256: string; size: string | number }[]) {
    const src = blobPath(b.sha256); const dst = blobPath(b.sha256, mirror);
    if (!fs.existsSync(dst)) {
      if (!fs.existsSync(src)) continue; // a file already missing from storage is reported by the integrity check, it must not block the backup
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      const part = `${dst}.part`; fs.copyFileSync(src, part);
      if ((await hashFile(part)).sha !== b.sha256) { fs.rmSync(part, { force: true }); continue; }
      fs.renameSync(part, dst);
    }
    manifest.push({ sha256: b.sha256, size: Number(b.size) });
  }
  return { tables, blobManifest: manifest, takenAt: new Date().toISOString() };
}

/** Checks that every listed file exists in the mirror with the right size (deep=true re-hashes them). */
export async function verifyMirror(snap: DmsSnapshot, deep = false) {
  const mirror = mirrorDir(); const missing: string[] = []; const corrupt: string[] = [];
  for (const b of snap.blobManifest) {
    const f = blobPath(b.sha256, mirror);
    if (!fs.existsSync(f)) { missing.push(b.sha256); continue; }
    if (fs.statSync(f).size !== b.size || (deep && (await hashFile(f)).sha !== b.sha256)) corrupt.push(b.sha256);
  }
  return { listed: snap.blobManifest.length, missing, corrupt };
}

export async function restoreDms(snap: DmsSnapshot) {
  await tx(async (c) => {
    for (const t of [...BACKED_UP, ...ALSO_CLEARED]) await c.query(`DELETE FROM ${t}`);
    for (const t of BACKED_UP) {
      const rows = snap.tables[t] ?? [];
      if (rows.length) await c.query(`INSERT INTO ${t} SELECT * FROM jsonb_populate_recordset(NULL::${t}, $1::jsonb)`, [JSON.stringify(rows)]);
    }
    await c.query(`SELECT setval('dms_archive_no_seq', GREATEST(COALESCE((SELECT max(substring(archive_no from '[0-9]+$')::bigint) FROM dms_documents), 0), (SELECT last_value FROM dms_archive_no_seq)))`);
  });
  // Bring back any original file that is absent or damaged in the live storage, verifying each one against its SHA-256.
  const mirror = mirrorDir(); const restored: string[] = []; const unrecoverable: string[] = [];
  for (const b of snap.blobManifest) {
    const live = blobPath(b.sha256);
    const ok = fs.existsSync(live) && fs.statSync(live).size === b.size && (b.size > 64 * 1024 * 1024 || (await hashFile(live)).sha === b.sha256);
    if (ok) continue;
    const src = blobPath(b.sha256, mirror);
    if (!fs.existsSync(src) || (await hashFile(src)).sha !== b.sha256) { unrecoverable.push(b.sha256); continue; }
    fs.mkdirSync(path.dirname(live), { recursive: true }); fs.copyFileSync(src, live); restored.push(b.sha256);
  }
  const reindex = await enqueueReindex();
  return { documents: snap.tables.dms_documents.length, folders: snap.tables.dms_folders.length, filesRestored: restored.length, unrecoverable, reindexQueued: reindex, storage: storageRoot() };
}
