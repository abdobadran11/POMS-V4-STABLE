// Encryption keys of the POMS encrypted backups, kept APART from the backup files.
//
// Before: the key lived in `<office>/.system_db/.backup_key`, next to `.system_db/encrypted_backups/` — whoever copies the backup folder (USB, cloud sync, a technician's laptop) takes the key with it.
// Now the key is resolved from a key ring:
//   1. BACKUP_ENCRYPTION_KEY (environment; the Windows installer already puts it in the service configuration, outside the data folder) — highest priority, never written anywhere by POMS;
//   2. a per-USER key directory OUTSIDE the office data folder: POMS_KEY_DIR, or by default `$XDG_DATA_HOME/poms/keys` = `~/.local/share/poms/keys` of the account that runs POMS (mode 0700, key files 0600).
//      New keys are created there. (Production settings are not changed by this default: the Windows installer keeps using BACKUP_ENCRYPTION_KEY from its service configuration.)
//   3. the LEGACY file `<office>/.system_db/.backup_key`: read only, so every backup made before this change still opens. It is never created, moved, rewritten or deleted by this code.
// New backups are written with envelope `POMSV4K2 + keyId + iv + tag + ciphertext` (keyId = first 8 hex of sha256 of the AES key: it names the key, it does not reveal it). The older envelope
// `POMSV4BK + iv + tag + ciphertext` (no key id) is opened by trying every key of the ring until GCM authentication succeeds.
// If creating the key directory fails (read-only parent, …) the backup must not be lost: the legacy location is used, a warning is logged and the result says the key is NOT separated.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppError } from './pgStore.ts';
import { OFFICE_BASE_DIR } from './storage.ts';

export interface BackupKey { id: string; key: Buffer; source: 'env' | 'key-dir' | 'legacy-file'; file?: string }
export const MAGIC_V1 = 'POMSV4BK'; export const MAGIC_K2 = 'POMSV4K2';
const KEY_FILE = /^backup-([0-9a-f]{8})\.key$/;
const legacyFile = () => path.join(OFFICE_BASE_DIR, '.system_db', '.backup_key');
const aesKeyOf = (raw: string) => crypto.createHash('sha256').update(raw, 'utf-8').digest();   // same derivation as the legacy code, so legacy envelopes still open
const idOf = (aes: Buffer) => crypto.createHash('sha256').update(aes).digest('hex').slice(0, 8);

export const keyDir = () => path.resolve(process.env.POMS_KEY_DIR?.trim() || path.join(process.env.XDG_DATA_HOME?.trim() || path.join(os.homedir(), '.local', 'share'), 'poms', 'keys'));
const envSecret = () => { const v = (process.env.BACKUP_ENCRYPTION_KEY || '').trim(); return v.length >= 16 ? v : ''; };
/** True when the key file is not under the office data folder's `.system_db` (where the backups are). */
/** Separated = the key is not stored anywhere under the office data folder (where the backups, their mirrors and the legacy key file are). */
export const isSeparated = (k: BackupKey) => k.source === 'env' || (k.source === 'key-dir' && !path.resolve(k.file!).startsWith(path.resolve(OFFICE_BASE_DIR) + path.sep));

function readKeyDir(): BackupKey[] {
  const dir = keyDir(); if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => KEY_FILE.test(f)).map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t).flatMap(({ f }) => {
    try { const raw = fs.readFileSync(path.join(dir, f), 'utf-8').trim(); if (raw.length < 32) return []; const aes = aesKeyOf(raw); return [{ id: idOf(aes), key: aes, source: 'key-dir' as const, file: path.join(dir, f) }]; } catch { return []; }
  });
}
function readLegacy(): BackupKey | null {
  try { const raw = fs.readFileSync(legacyFile(), 'utf-8').trim(); if (raw.length < 32) return null; const aes = aesKeyOf(raw); return { id: idOf(aes), key: aes, source: 'legacy-file', file: legacyFile() }; } catch { return null; }
}
/** Every key that may open a backup on this machine, most preferred first. */
export function keyRing(): BackupKey[] {
  const ring: BackupKey[] = []; const e = envSecret(); if (e) { const aes = aesKeyOf(e); ring.push({ id: idOf(aes), key: aes, source: 'env' }); }
  ring.push(...readKeyDir()); const l = readLegacy(); if (l) ring.push(l);
  return ring.filter((k, i) => ring.findIndex((x) => x.id === k.id) === i);
}

export interface ActiveKey extends BackupKey { separated: boolean }
/** The key that encrypts NEW backups: environment key, else the newest key of the key directory (created on first use), else — only if the key directory is unusable — the legacy location. */
export function activeKey(): ActiveKey {
  const e = envSecret(); if (e) { const aes = aesKeyOf(e); const k: BackupKey = { id: idOf(aes), key: aes, source: 'env' }; return { ...k, separated: true }; }
  const existing = readKeyDir()[0]; if (existing) return { ...existing, separated: isSeparated(existing) };
  const dir = keyDir();
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); try { fs.chmodSync(dir, 0o700); } catch { /* not supported on this file system */ }
    const raw = crypto.randomBytes(32).toString('hex'); const aes = aesKeyOf(raw); const id = idOf(aes); const file = path.join(dir, `backup-${id}.key`);
    fs.writeFileSync(file, raw, { encoding: 'utf-8', mode: 0o600, flag: 'wx' });
    const k: BackupKey = { id, key: aes, source: 'key-dir', file }; return { ...k, separated: isSeparated(k) };
  } catch (err) {
    console.warn(`[POMS-Backup] key directory ${dir} is not usable (${String((err as Error)?.message ?? err).slice(0, 80)}): the legacy key location is used, so the key is NOT separated from the backups.`);
    const legacy = readLegacy() ?? (() => { const raw = crypto.randomBytes(32).toString('hex'); fs.mkdirSync(path.dirname(legacyFile()), { recursive: true }); fs.writeFileSync(legacyFile(), raw, { encoding: 'utf-8', mode: 0o600 }); const aes = aesKeyOf(raw); return { id: idOf(aes), key: aes, source: 'legacy-file' as const, file: legacyFile() }; })();
    return { ...legacy, separated: false };
  }
}

export function encryptWithKey(compressed: Buffer, k: BackupKey): Buffer {
  const iv = crypto.randomBytes(12); const cipher = crypto.createCipheriv('aes-256-gcm', k.key, iv);
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
  return Buffer.concat([Buffer.from(MAGIC_K2, 'ascii'), Buffer.from(k.id, 'ascii'), iv, cipher.getAuthTag(), encrypted]);
}

/** Opens either envelope. Returns the compressed payload and the key that opened it. */
export function decryptWithRing(cipherBuffer: Buffer): { compressed: Buffer; key: BackupKey } {
  const magic = cipherBuffer.subarray(0, 8).toString('ascii'); const ring = keyRing();
  const open = (k: BackupKey, iv: Buffer, tag: Buffer, ct: Buffer) => { const d = crypto.createDecipheriv('aes-256-gcm', k.key, iv); d.setAuthTag(tag); return Buffer.concat([d.update(ct), d.final()]); };
  if (magic === MAGIC_K2 && cipherBuffer.length >= 44) {
    const id = cipherBuffer.subarray(8, 16).toString('ascii'); const k = ring.find((x) => x.id === id);
    if (!k) throw new AppError(`مفتاح تشفير هذه النسخة (${id}) غير متوفر على هذا الجهاز. ضع ملف المفتاح backup-${id}.key في مجلد المفاتيح (${keyDir()}) أو اضبط BACKUP_ENCRYPTION_KEY بقيمته الأصلية.`, 409);
    try { return { compressed: open(k, cipherBuffer.subarray(16, 28), cipherBuffer.subarray(28, 44), cipherBuffer.subarray(44)), key: k }; }
    catch { throw new AppError('تعذر فك تشفير النسخة الاحتياطية — الملف تالف أو معدَّل.', 400); }
  }
  if (magic === MAGIC_V1 && cipherBuffer.length >= 36) {
    for (const k of ring) { try { return { compressed: open(k, cipherBuffer.subarray(8, 20), cipherBuffer.subarray(20, 36), cipherBuffer.subarray(36)), key: k }; } catch { /* try the next key */ } }
    throw new AppError('تعذر فك تشفير النسخة الاحتياطية — لا يوجد على هذا الجهاز مفتاح يفتحها (المفتاح القديم مختلف أو الملف تالف).', 400);
  }
  throw new AppError('ملف النسخة الاحتياطية تالف أو غير صالح.', 400);
}

/** What the screens / API tell the administrator about where the key of NEW backups lives. Never contains the key. */
export function describeKeyStatus(): { source: ActiveKey['source']; keyId: string; separatedFromBackups: boolean; directory: string | null } {
  const k = activeKey(); return { source: k.source, keyId: k.id, separatedFromBackups: k.separated, directory: k.source === 'key-dir' ? path.dirname(k.file!) : null };
}
