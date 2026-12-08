// Protects Google service-account keys at rest. The key file is NEVER stored in clear text and never leaves the server:
// it is sealed with AES-256-GCM using a master key that lives OUTSIDE the database and, for new installations, outside the office data folder too (see vaultKeys.ts: EFORMS_VAULT_KEY, the per-user key directory, or the legacy <office>/.system_db/.eforms_key),
// so a database dump or backup alone cannot reveal it. The browser sends the key once and keeps nothing; API answers carry only the e-mail and a fingerprint.
import crypto from 'node:crypto';
import { activeVaultKey, vaultKeyRing } from './vaultKeys.ts';

const b64 = (b: Buffer) => b.toString('base64url');
const AAD = Buffer.from('poms-eforms-credential');

/** `v2.<keyId>.<iv>.<tag>.<ct>`: sealed with the ACTIVE key of the key ring (see vaultKeys.ts). Older `v1.<iv>.<tag>.<ct>` blobs (no key id) still open. */
export function seal(plain: string): string {
  const k = activeVaultKey(); const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', k.key, iv); c.setAAD(AAD);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]); return `v2.${k.id}.${b64(iv)}.${b64(c.getAuthTag())}.${b64(ct)}`;
}
const open = (key: Buffer, iv: string, tag: string, ct: string) => { const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url')); d.setAAD(AAD); d.setAuthTag(Buffer.from(tag, 'base64url')); return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8'); };
export function unseal(sealed: string): string {
  const parts = String(sealed).split('.'); const v2 = parts[0] === 'v2'; const [iv, tag, ct] = v2 ? parts.slice(2) : parts.slice(1);
  if ((parts[0] !== 'v1' && !v2) || parts.length !== (v2 ? 5 : 4) || !iv || !tag || !ct) throw new KeyError('صيغة المفتاح المخزَّن غير صالحة.');
  const ring = vaultKeyRing(); const preferred = v2 ? ring.filter((k) => k.id === parts[1]) : [];   // v2 names its key; v1 is tried against every key (GCM authentication tells which one is right)
  for (const k of preferred.length ? preferred : ring) { try { return open(k.key, iv, tag, ct); } catch { /* try the next key */ } }
  throw new KeyError('تعذّر فتح المفتاح المخزَّن (تغيّر مفتاح الحماية أو استُعيدت القاعدة على جهاز آخر). ارفع ملف المفتاح من جديد.');
}

export class KeyError extends Error {}
export interface ParsedKey { clientEmail: string; projectId: string; privateKey: string; fingerprint: string }
/** Validates a Google service-account JSON key file (text). Only the fields we need are kept; `token_uri` is ignored on purpose (we never call a URL taken from the file). */
export function parseServiceAccountKey(text: string): ParsedKey {
  if (typeof text !== 'string' || text.length > 20_000) throw new KeyError('ملف المفتاح كبير أو غير صالح.');
  let j: Record<string, unknown>; try { j = JSON.parse(text); } catch { throw new KeyError('ملف المفتاح ليس JSON صالحًا.'); }
  if (j.type !== 'service_account') throw new KeyError('هذا ليس مفتاح حساب خدمة (service_account).');
  const clientEmail = String(j.client_email ?? '').trim(); const pem = String(j.private_key ?? '');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clientEmail)) throw new KeyError('بريد حساب الخدمة غير صالح في الملف.');
  let fingerprint: string; try { const pub = crypto.createPublicKey(crypto.createPrivateKey(pem)); fingerprint = crypto.createHash('sha256').update(pub.export({ type: 'spki', format: 'der' })).digest('hex').slice(0, 16); } catch { throw new KeyError('المفتاح الخاص في الملف غير صالح.'); }
  return { clientEmail, projectId: String(j.project_id ?? '').slice(0, 100), privateKey: pem, fingerprint };
}
