// Office FILES in the encrypted backup (scans, ID cards, attachments, letters, classic archive): what is covered, how, and what is reported when something cannot be.
//
// Scope — every regular file under the office folder is part of the backup EXCEPT:
//   · `.system_db*`        keys, backup files themselves, Smart Archive storage (the Smart Archive has its own verified file mirror, server/dms/backup.ts)       → reason `system`
//   · `*.xlsx` outside the archive   spreadsheets regenerated from the database after a restore (syncLocalOfficeMirrorFromPg)                                   → reason `regenerable`
//   · `*.part *.tmp *.lock ~$*`      half-written / lock files                                                                                                 → reason `transient`
//   · symbolic links                 never followed                                                                                                            → reason `symlink`
// Everything else MUST be covered, in one of two ways that keep memory bounded:
//   · small files travel INSIDE the encrypted .pomsbak (self-contained), up to POMS_BACKUP_INLINE_FILE_MB per file (default 8) and POMS_BACKUP_INLINE_TOTAL_MB overall (default 96);
//   · larger files are streamed (never loaded in memory) into a content-addressed MIRROR folder next to the backups (`.system_db/office_file_backup/<sha[0:2]>/<sha256>.<keyId>.enc`, override
//     POMS_FILE_BACKUP_DIR), each one ENCRYPTED with the backup key (AES-256-GCM streamed: header `POMSFIL1 + keyId + iv`, ciphertext, 16-byte tag), so a copied mirror folder reveals nothing but content hashes;
//     they are listed in the encrypted backup's manifest with size + SHA-256 + key id. Restore streams them back (decrypting, re-checking the tag and the hash) into a temp file and renames it into place.
//   · a file bigger than POMS_BACKUP_MAX_FILE_MB (default 2048), or one that cannot be read, is NOT covered: it is listed (reason `too_large` / `unreadable`) and the backup is marked INCOMPLETE
//     (status «partial»), never presented as complete.
// The mirror is append-only (unchanged files are not copied again, an index of path+size+mtime→sha avoids re-hashing); it is not pruned automatically because older backups still refer to it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { activeKey, keyRing, type BackupKey } from './backupKeys.ts';
import { OFFICE_BASE_DIR, resolveInsideOffice } from './storage.ts';

const MB = 1024 * 1024;
const envMb = (name: string, def: number) => { const v = Number(process.env[name]); return Number.isFinite(v) && v >= 0 ? v : def; };
export const fileLimits = () => ({ inlineFileBytes: envMb('POMS_BACKUP_INLINE_FILE_MB', 8) * MB, inlineTotalBytes: envMb('POMS_BACKUP_INLINE_TOTAL_MB', 96) * MB, maxFileBytes: envMb('POMS_BACKUP_MAX_FILE_MB', 2048) * MB });
export const mirrorRoot = () => path.resolve(process.env.POMS_FILE_BACKUP_DIR?.trim() || path.join(OFFICE_BASE_DIR, '.system_db', 'office_file_backup'));
const FILE_MAGIC = 'POMSFIL1'; const HEADER = 8 + 8 + 12; const TAG = 16; export const ENC_OVERHEAD = HEADER + TAG;   // size of an encrypted mirror blob = plaintext size + 44
const mirrorPath = (sha: string, keyId: string, root = mirrorRoot()) => path.join(root, sha.slice(0, 2), `${sha}.${keyId}.enc`);

export type ExcludeReason = 'too_large' | 'unreadable' | 'mirror_failed' | 'regenerable' | 'transient' | 'symlink' | 'system';
const INCOMPLETE: ReadonlySet<ExcludeReason> = new Set(['too_large', 'unreadable', 'mirror_failed']);
export interface InlineFile { relPath: string; base64: string }
export interface MirroredFile { relPath: string; size: number; sha256: string; keyId: string }
export interface FileManifest {
  mirrored: MirroredFile[];
  excluded: { relPath: string; size: number; reason: ExcludeReason }[];     // capped at 200 entries (counts below are exact)
  excludedCount: Partial<Record<ExcludeReason, number>>;
  summary: { inlineFiles: number; inlineBytes: number; mirroredFiles: number; mirroredBytes: number };
  complete: boolean;
  limits: { inlineFileMb: number; inlineTotalMb: number; maxFileMb: number };
}

const TRANSIENT = /(\.(part|tmp|lock)$)|(^~\$)/i;
async function sha256Of(file: string): Promise<string> { const h = crypto.createHash('sha256'); await pipeline(fs.createReadStream(file), h); return h.digest('hex'); }

type IndexEntry = { size: number; mtimeMs: number; sha: string; keyId: string };   // keyed by sha256(relPath): attachment NAMES never appear in the mirror folder
const relKey = (rel: string) => crypto.createHash('sha256').update(rel).digest('hex');
const indexFile = () => path.join(mirrorRoot(), 'index.json');
function loadIndex(): Record<string, IndexEntry> { try { return JSON.parse(fs.readFileSync(indexFile(), 'utf-8')); } catch { return {}; } }
function saveIndex(idx: Record<string, IndexEntry>) { fs.mkdirSync(mirrorRoot(), { recursive: true }); const tmp = `${indexFile()}.part`; fs.writeFileSync(tmp, JSON.stringify(idx)); fs.renameSync(tmp, indexFile()); }

/** Streams one file, ENCRYPTED, into the mirror (hashing the plaintext on the way) and returns its SHA-256. Unchanged files (same path, size, mtime, key) are not read again. */
async function mirrorOne(abs: string, rel: string, size: number, mtimeMs: number, idx: Record<string, IndexEntry>, key: BackupKey): Promise<string> {
  const rk = relKey(rel); const known = idx[rk];
  if (known && known.size === size && known.mtimeMs === mtimeMs && known.keyId === key.id) { const f = mirrorPath(known.sha, key.id); if (fs.existsSync(f) && fs.statSync(f).size === size + ENC_OVERHEAD) return known.sha; }
  const tmp = path.join(mirrorRoot(), `.incoming-${crypto.randomUUID()}.part`); fs.mkdirSync(mirrorRoot(), { recursive: true });
  const h = crypto.createHash('sha256'); const iv = crypto.randomBytes(12); const cipher = crypto.createCipheriv('aes-256-gcm', key.key, iv);
  try {
    await pipeline(fs.createReadStream(abs), async function* (src) {
      yield Buffer.concat([Buffer.from(FILE_MAGIC, 'ascii'), Buffer.from(key.id, 'ascii'), iv]);
      for await (const chunk of src) { h.update(chunk as Buffer); yield cipher.update(chunk as Buffer); }
      yield cipher.final(); yield cipher.getAuthTag();
    }, fs.createWriteStream(tmp, { mode: 0o600 }));
    const sha = h.digest('hex'); const dst = mirrorPath(sha, key.id);
    if (fs.existsSync(dst) && fs.statSync(dst).size === size + ENC_OVERHEAD) fs.rmSync(tmp, { force: true }); else { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.renameSync(tmp, dst); }
    idx[rk] = { size, mtimeMs, sha, keyId: key.id }; return sha;
  } finally { fs.rmSync(tmp, { force: true }); }
}

/** Streams an encrypted mirror blob back to plain bytes, verifying the GCM tag and the SHA-256; writes `dest` only when everything matches. Returns false on any mismatch. */
async function decryptMirrorBlob(src: string, dest: string, m: MirroredFile): Promise<boolean> {
  const key = keyRing().find((k) => k.id === m.keyId); if (!key) return false;
  const st = fs.statSync(src); if (st.size !== m.size + ENC_OVERHEAD) return false;
  const fd = fs.openSync(src, 'r'); const head = Buffer.alloc(HEADER); const tag = Buffer.alloc(TAG);
  try { fs.readSync(fd, head, 0, HEADER, 0); fs.readSync(fd, tag, 0, TAG, st.size - TAG); } finally { fs.closeSync(fd); }
  if (head.subarray(0, 8).toString('ascii') !== FILE_MAGIC || head.subarray(8, 16).toString('ascii') !== m.keyId) return false;
  const decipher = crypto.createDecipheriv('aes-256-gcm', key.key, head.subarray(16, 28)); decipher.setAuthTag(tag); const h = crypto.createHash('sha256'); const tmp = `${dest}.restore-${process.pid}.part`;
  try {
    await pipeline(fs.createReadStream(src, { start: HEADER, end: st.size - TAG - 1 }), async function* (s2) {
      for await (const chunk of s2) { const plain = decipher.update(chunk as Buffer); h.update(plain); yield plain; }
      const rest = decipher.final(); h.update(rest); yield rest;   // throws when the tag does not match
    }, fs.createWriteStream(tmp, { mode: 0o600 }));
    if (h.digest('hex') !== m.sha256) return false;
    fs.renameSync(tmp, dest); return true;
  } catch { return false; } finally { fs.rmSync(tmp, { force: true }); }
}

export async function collectFiles(): Promise<{ inline: InlineFile[]; manifest: FileManifest }> {
  const lim = fileLimits(); const idx = loadIndex(); let idxDirty = false; let mirrorKey: BackupKey | null = null;
  const inline: InlineFile[] = []; const mirrored: MirroredFile[] = []; const excluded: FileManifest['excluded'] = []; const excludedCount: FileManifest['excludedCount'] = {};
  let inlineBytes = 0; let mirroredBytes = 0;
  const skip = (rel: string, size: number, reason: ExcludeReason) => { excludedCount[reason] = (excludedCount[reason] ?? 0) + 1; if (excluded.length < 200 && reason !== 'system') excluded.push({ relPath: rel, size, reason }); };
  const candidates: { abs: string; rel: string; size: number; mtimeMs: number }[] = [];
  const walk = (absDir: string, relPrefix: string) => {
    if (!fs.existsSync(absDir)) return;
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(absDir, entry.name); const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.name.startsWith('.system_db')) { skip(rel, 0, 'system'); continue; }
      if (entry.isSymbolicLink()) { skip(rel, 0, 'symlink'); continue; }
      if (entry.isDirectory()) { walk(full, rel); continue; }
      if (!entry.isFile()) continue;
      let st: fs.Stats; try { st = fs.statSync(full); } catch { skip(rel, 0, 'unreadable'); continue; }
      if (entry.name.endsWith('.xlsx') && !relPrefix.includes('الأرشيف')) { skip(rel, st.size, 'regenerable'); continue; }
      if (TRANSIENT.test(entry.name)) { skip(rel, st.size, 'transient'); continue; }
      candidates.push({ abs: full, rel, size: st.size, mtimeMs: st.mtimeMs });
    }
  };
  walk(OFFICE_BASE_DIR, '');
  for (const f of candidates) {
    if (f.size > lim.maxFileBytes) { skip(f.rel, f.size, 'too_large'); continue; }
    try {
      if (f.size <= lim.inlineFileBytes && inlineBytes + f.size <= lim.inlineTotalBytes) { inline.push({ relPath: f.rel, base64: fs.readFileSync(f.abs).toString('base64') }); inlineBytes += f.size; continue; }
      mirrorKey ??= activeKey(); const before = idx[relKey(f.rel)]?.sha; const sha = await mirrorOne(f.abs, f.rel, f.size, f.mtimeMs, idx, mirrorKey); if (before !== sha) idxDirty = true;
      mirrored.push({ relPath: f.rel, size: f.size, sha256: sha, keyId: mirrorKey.id }); mirroredBytes += f.size;
    } catch (err) {
      console.warn(`[POMS-Backup] file not covered (${path.basename(f.rel)}): ${String((err as Error)?.message ?? err).slice(0, 100)}`);
      skip(f.rel, f.size, fs.existsSync(f.abs) ? 'mirror_failed' : 'unreadable');
    }
  }
  if (idxDirty) { try { saveIndex(idx); } catch { /* the index is only a speed-up */ } }
  const complete = !Object.entries(excludedCount).some(([r, n]) => n && INCOMPLETE.has(r as ExcludeReason));
  return { inline, manifest: { mirrored, excluded, excludedCount, summary: { inlineFiles: inline.length, inlineBytes, mirroredFiles: mirrored.length, mirroredBytes }, complete,
    limits: { inlineFileMb: lim.inlineFileBytes / MB, inlineTotalMb: lim.inlineTotalBytes / MB, maxFileMb: lim.maxFileBytes / MB } } };
}

/** Mirrored files that are missing / wrong size (deep: also re-hashed). */
export async function verifyMirroredFiles(manifest: FileManifest | undefined, deep = false): Promise<{ missing: string[]; corrupt: string[] }> {
  const missing: string[] = []; const corrupt: string[] = [];
  for (const m of manifest?.mirrored ?? []) {
    const f = mirrorPath(m.sha256, m.keyId);
    if (!fs.existsSync(f)) { missing.push(m.relPath); continue; }
    if (fs.statSync(f).size !== m.size + ENC_OVERHEAD) { corrupt.push(m.relPath); continue; }
    if (deep) { const tmp = path.join(mirrorRoot(), `.verify-${crypto.randomUUID()}.part`); const ok = await decryptMirrorBlob(f, tmp, m); fs.rmSync(tmp, { force: true }); if (!ok) corrupt.push(m.relPath); }
  }
  return { missing, corrupt };
}

/** How many files in the backup differ from what is on disk now (a restore overwrites them). Hashing is bounded so a dry run stays quick. */
export async function filesExposure(inline: InlineFile[], manifest: FileManifest | undefined, budgetBytes = 512 * MB): Promise<{ inBackup: number; willOverwrite: number; unknown: number }> {
  let overwrite = 0; let unknown = 0; let budget = budgetBytes; const items = [...inline.map((f) => ({ rel: f.relPath, size: Buffer.byteLength(f.base64, 'base64'), sha: undefined as string | undefined, b64: f.base64 })), ...(manifest?.mirrored ?? []).map((m) => ({ rel: m.relPath, size: m.size, sha: m.sha256, b64: undefined as string | undefined }))];
  for (const it of items) {
    let abs: string; try { abs = resolveInsideOffice(it.rel); } catch { continue; }
    if (!fs.existsSync(abs)) continue;
    if (fs.statSync(abs).size !== it.size) { overwrite++; continue; }
    if (budget < it.size) { unknown++; continue; } budget -= it.size;
    const sha = it.sha ?? crypto.createHash('sha256').update(Buffer.from(it.b64!, 'base64')).digest('hex');
    if ((await sha256Of(abs)) !== sha) overwrite++;
  }
  return { inBackup: items.length, willOverwrite: overwrite, unknown };
}

/** Puts the files back: inline ones from the payload, mirrored ones streamed from the mirror (hash re-checked, written atomically). A file that cannot be returned is reported, never faked. */
export async function restoreFiles(inline: InlineFile[], manifest: FileManifest | undefined): Promise<{ written: number; missing: string[]; failed: string[] }> {
  let written = 0; const missing: string[] = []; const failed: string[] = [];
  for (const file of inline) {   // one file that cannot be written (a folder in its place, no permission…) never stops the others: it is reported
    try { const abs = resolveInsideOffice(file.relPath); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, Buffer.from(file.base64, 'base64')); written++; } catch { failed.push(file.relPath); }
  }
  for (const m of manifest?.mirrored ?? []) {
    try {
      const src = mirrorPath(m.sha256, m.keyId); const abs = resolveInsideOffice(m.relPath);
      if (!fs.existsSync(src)) { missing.push(m.relPath); continue; }
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      if (await decryptMirrorBlob(src, abs, m)) written++; else failed.push(m.relPath);
    } catch { failed.push(m.relPath); }
  }
  return { written, missing, failed };
}
