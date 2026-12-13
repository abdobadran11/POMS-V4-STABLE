// المجموعة الوحيدة المعتمدة (V2): HPKE RFC 9180 — DHKEM(P-256, HKDF-SHA256) 0x0010 / HKDF-SHA256 0x0001 / AES-256-GCM 0x0002، وضع Base.
// المكتبة panva/hpke 1.1.10 مضمّنة في vendor ببصمة SHA-256 يتحقق منها اختبار. لا نبني بروتوكول ECDH/HKDF يدويًا.
// ملاحظة: نُمرّر السياق كله عبر info (وAAD فارغ)؛ مكتبة Python المرجعية لا تدعم aad في الوضع المفرد، والربط عبر info بنفس القوة (يدخل في key schedule).
import * as H from '../vendor/hpke.js';
import { MonitorError } from './codes.js';

export const SUITE_ID = 'hpke-p256-hkdf256-a256gcm';
const te = new TextEncoder();
let suite = null;
export const getSuite = () => (suite ??= new H.CipherSuite(H.KEM_DHKEM_P256_HKDF_SHA256, H.KDF_HKDF_SHA256, H.AEAD_AES_256_GCM));

export const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
export const sha256 = async (bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
export const utf8 = (s) => te.encode(s);
export const NUL = new Uint8Array([0]);

export const wrapInfo = (ridBytes, dkidBytes, headerHash) => concat(utf8('poms.monitor.v2.wrap'), NUL, ridBytes, dkidBytes, headerHash);

/** تغليف CEK لمستلم (يُستعمل في أدوات الاختبار/المحاكي الصناعي فقط؛ التطبيق يفتح ولا يغلّف). */
export async function sealTo(publicKeyBytes, plaintext, info) {
  const s = getSuite();
  const pk = await s.DeserializePublicKey(publicKeyBytes);
  const r = await s.Seal(pk, plaintext, { info });
  return { enc: r.encapsulatedSecret, ct: r.ciphertext };
}

/** فتح تغليف. أي خطأ ⇒ DECRYPT_FAILED واحد (لا تمييز يخدم oracle). */
export async function openWith(privateKey, enc, ct, info) {
  try { return new Uint8Array(await getSuite().Open(privateKey, enc, ct, { info })); } catch { throw new MonitorError('DECRYPT_FAILED'); }
}

/** نقطة غير صالحة على المنحنى ⇒ DECRYPT_FAILED (نفس السلوك). */
export async function validatePublicKey(bytes) {
  try { await getSuite().DeserializePublicKey(bytes); return true; } catch { return false; }
}
