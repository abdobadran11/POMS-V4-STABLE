// Master keys of the e-forms vault (they seal the Google service-account keys stored in ef_credentials), kept APART from the data they protect.
//
// Before: the key lived in `<office>/.system_db/.eforms_key` — inside the office data folder, next to the backups and the database mirrors.
// Now the key ring is, most preferred first:
//   1. EFORMS_VAULT_KEY (environment; set in the service configuration, outside the data folder) — never written anywhere by POMS;
//   2. a per-user key directory OUTSIDE the office data folder (same directory as the backup keys: POMS_KEY_DIR, or ~/.local/share/poms/keys; mode 0700, key files 0600). New installations create their key there;
//   3. the LEGACY file `<office>/.system_db/.eforms_key`: it keeps working so every credential sealed before this change still opens. It is NEVER moved, rewritten or deleted by this code, and while it
//      is the only key that exists it also stays the key of NEW seals (no second key is created behind an existing installation's back).
// New seals are `v2.<keyId>.<iv>.<tag>.<ciphertext>` (keyId = first 8 hex of sha256 of the AES key: it names the key, it does not reveal it); `v1.<iv>.<tag>.<ciphertext>` (no key id) is opened by trying
// every key of the ring until GCM authentication succeeds. Same scrypt derivation as before, so legacy blobs open unchanged.
// If the key directory cannot be created the vault must keep working: the legacy location is used, a warning is logged and the status says the key is NOT separated.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { keyDir } from '../backupKeys.ts';
import { OFFICE_BASE_DIR } from '../storage.ts';

export interface VaultKey { id: string; key: Buffer; source: 'env' | 'key-dir' | 'legacy-file'; file?: string }
const KEY_FILE = /^eforms-([0-9a-f]{8})\.key$/;
const legacyFile = () => path.join(OFFICE_BASE_DIR, '.system_db', '.eforms_key');
const aesOf = (raw: string) => crypto.scryptSync(raw, 'poms-eforms-vault-v1', 32);   // unchanged derivation: legacy blobs must keep opening
const idOf = (aes: Buffer) => crypto.createHash('sha256').update(aes).digest('hex').slice(0, 8);
const envSecret = () => { const v = (process.env.EFORMS_VAULT_KEY || '').trim(); return v.length >= 16 ? v : ''; };
const mk = (raw: string, source: VaultKey['source'], file?: string): VaultKey => { const key = aesOf(raw); return { id: idOf(key), key, source, file }; };
/** Separated = the key is not stored anywhere under the office data folder (where the backups, mirrors and the legacy key file are). */
export const isSeparated = (k: VaultKey) => k.source === 'env' || (k.source === 'key-dir' && !path.resolve(k.file!).startsWith(path.resolve(OFFICE_BASE_DIR) + path.sep));

// scrypt is deliberately slow: derived keys are cached by (file path, mtime, size) so the ring is cheap to rebuild on every call.
const cache = new Map<string, VaultKey>();
function fromFile(file: string, source: 'key-dir' | 'legacy-file'): VaultKey | null {
  try {
    const st = fs.statSync(file); const tag = `${file}|${st.mtimeMs}|${st.size}`; const hit = cache.get(tag); if (hit) return hit;
    const raw = fs.readFileSync(file, 'utf-8').trim(); if (raw.length < 32) return null;
    const k = mk(raw, source, file); cache.set(tag, k); return k;
  } catch { return null; }
}
function readKeyDir(): VaultKey[] {
  const dir = keyDir(); if (!fs.existsSync(dir)) return [];
  try { return fs.readdirSync(dir).filter((f) => KEY_FILE.test(f)).map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t).flatMap(({ f }) => { const k = fromFile(path.join(dir, f), 'key-dir'); return k ? [k] : []; }); }
  catch { return []; }
}
const readLegacy = () => fromFile(legacyFile(), 'legacy-file');
let envCache: { raw: string; key: VaultKey } | null = null;
const envKey = (): VaultKey | null => { const e = envSecret(); if (!e) return null; if (envCache?.raw !== e) envCache = { raw: e, key: mk(e, 'env') }; return envCache.key; };

/** Every key that may open a sealed credential on this machine, most preferred first. */
export function vaultKeyRing(): VaultKey[] {
  const ring: VaultKey[] = []; const e = envKey(); if (e) ring.push(e); ring.push(...readKeyDir()); const l = readLegacy(); if (l) ring.push(l);
  return ring.filter((k, i) => ring.findIndex((x) => x.id === k.id) === i);
}
export interface ActiveVaultKey extends VaultKey { separated: boolean }
/** The key that seals NEW credentials: environment key; else the newest key of the key directory; else an already existing legacy key (kept in use, nothing new is created beside it);
 *  else (a fresh installation) a new key in the key directory — and only if that directory is unusable, the legacy location. */
export function activeVaultKey(): ActiveVaultKey {
  const e = envKey(); if (e) return { ...e, separated: true };
  const dirKey = readKeyDir()[0]; if (dirKey) return { ...dirKey, separated: isSeparated(dirKey) };
  const legacy = readLegacy(); if (legacy) return { ...legacy, separated: false };
  const dir = keyDir();
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); try { fs.chmodSync(dir, 0o700); } catch { /* not supported on this file system */ }
    const raw = crypto.randomBytes(32).toString('hex'); const k = mk(raw, 'key-dir', path.join(dir, `eforms-${idOf(aesOf(raw))}.key`));
    fs.writeFileSync(k.file!, raw, { encoding: 'utf-8', mode: 0o600, flag: 'wx' }); return { ...k, separated: isSeparated(k) };
  } catch (err) {
    console.warn(`[POMS-Eforms] key directory ${dir} is not usable (${String((err as Error)?.message ?? err).slice(0, 80)}): the vault key is created in the office data folder, so it is NOT separated from the data.`);
    const f = legacyFile(); fs.mkdirSync(path.dirname(f), { recursive: true }); const raw = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(f, raw, { encoding: 'utf-8', mode: 0o600, flag: 'wx' });
    return { ...mk(raw, 'legacy-file', f), separated: false };
  }
}
/** Where the vault key lives (never the key itself): for the readiness check and the screens. */
export function describeVaultKey(): { source: VaultKey['source']; keyId: string; separatedFromData: boolean; directory: string | null; ringSize: number } {
  const k = activeVaultKey(); return { source: k.source, keyId: k.id, separatedFromData: k.separated, directory: k.source === 'key-dir' ? path.dirname(k.file!) : null, ringSize: vaultKeyRing().length };
}
