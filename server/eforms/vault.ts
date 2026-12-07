// Protects Google service-account keys at rest. The key file is NEVER stored in clear text and never leaves the server:
// it is sealed with AES-256-GCM using a master key that lives OUTSIDE the database (<office storage>/.system_db/.eforms_key, mode 600, or EFORMS_VAULT_KEY for tests),
// so a database dump or backup alone cannot reveal it. The browser sends the key once and keeps nothing; API answers carry only the e-mail and a fingerprint.
import crypto from 'node:crypto';
import { getOrCreateRuntimeSecret } from '../pgStore.ts';

let master: Buffer | null = null;
const masterKey = () => (master ??= crypto.scryptSync(getOrCreateRuntimeSecret('.eforms_key', process.env.EFORMS_VAULT_KEY), 'poms-eforms-vault-v1', 32));
const b64 = (b: Buffer) => b.toString('base64url');
const AAD = Buffer.from('poms-eforms-credential');

export function seal(plain: string): string {
  const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', masterKey(), iv); c.setAAD(AAD);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]); return `v1.${b64(iv)}.${b64(c.getAuthTag())}.${b64(ct)}`;
}
export function unseal(sealed: string): string {
  const [v, iv, tag, ct] = sealed.split('.'); if (v !== 'v1' || !iv || !tag || !ct) throw new KeyError('صيغة المفتاح المخزَّن غير صالحة.');
  try { const d = crypto.createDecipheriv('aes-256-gcm', masterKey(), Buffer.from(iv, 'base64url')); d.setAAD(AAD); d.setAuthTag(Buffer.from(tag, 'base64url')); return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8'); }
  catch { throw new KeyError('تعذّر فتح المفتاح المخزَّن (تغيّر مفتاح الحماية أو استُعيدت القاعدة على جهاز آخر). ارفع ملف المفتاح من جديد.'); }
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
