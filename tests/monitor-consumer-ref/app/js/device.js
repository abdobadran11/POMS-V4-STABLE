// الجهاز في V2: مفتاح HPKE خاص بالجهاز (P-256)، طلب التسجيل، حزمة التسجيل (عامة فقط، بلا أسرار)، تحدٍّ وإثبات حيازة، وحماية المفتاح بعبارة مرور (K2).
// - المفتاح يُولَّد قابلًا للتصدير مؤقتًا في الذاكرة، يُلفّ بعبارة المرور (PBKDF2-SHA256 + AES-GCM)، ثم يُستورد غير قابل للاستخراج عند الفتح.
// - لا يُحفظ أي مفتاح لطلب تسجيل لم يكتمل: الطلب المعلّق في الذاكرة فقط.
import { MonitorError } from './codes.js';
import * as b64u from './b64u.js';
import { canonicalize } from './jcs.js';
import { makeVerifier } from './ed.js';
import { parseStrict } from './strict-json.js';
import { parseTs, MAX_CLOCK_SKEW_MS } from './envelope.js';
import { getSuite, sha256, utf8, concat, NUL, openWith } from './hpke-suite.js';

export const BUNDLE_SCHEMA = 'poms.monitor.enroll.v2';
export const REQUEST_SCHEMA = 'poms.monitor.enroll-req.v2';
export const PBKDF2_ITER = 600_000;
export const MIN_PASSPHRASE = 12;
export const BUNDLE_MAX_VALIDITY_MS = 15 * 60 * 1000;
export const MAX_BAD_BUNDLES = 5;
const KID_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;
const OFFICE_RE = /^[A-Za-z0-9_-]{8,64}$/;
const bad = (d) => new MonitorError('BAD_BUNDLE', d);

// ---------- أدوات
export const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
/** بصمة قابلة للمقارنة بصريًا: 128 بتًا = 8 مجموعات من 4 خانات hex. */
export const groupFp = (bytes16) => hex(bytes16).match(/.{4}/g).join(' ');
export const fingerprintOf = async (obj) => groupFp((await sha256(utf8(canonicalize(obj)))).slice(0, 16));
export const dkidOf = (dpk) => sha256(dpk);

function validSource(u) {
  if (typeof u !== 'string' || u.length > 300) return false;
  if (/^\.{0,2}\/[A-Za-z0-9._\/-]*$/.test(u) && !u.includes('..')) return true;
  try {
    const p = new URL(u);
    return p.protocol === 'https:' && !p.username && !p.password && !p.search && !p.hash;
  } catch { return false; }
}

// ---------- مفتاح الجهاز
/** يولّد زوج HPKE للجهاز. الخاص قابل للتصدير مؤقتًا لأجل اللفّ بعبارة المرور فقط. */
export async function createDeviceKey() {
  const s = getSuite();
  const kp = await s.GenerateKeyPair(true);
  const dpk = await s.SerializePublicKey(kp.publicKey);
  return { privateKey: kp.privateKey, dpk, dkid: await dkidOf(dpk) };
}

async function deriveKek(pass, salt, iter) {
  const base = await crypto.subtle.importKey('raw', utf8(pass.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const keyAad = (office, rid) => utf8(`poms.monitor.v2.devkey|${office}|${rid}`);

/** لفّ المفتاح الخاص بعبارة المرور. لا بايتات خام على القرص. */
export async function wrapDeviceKey(privateKey, passphrase, { office, rid }, { iter = PBKDF2_ITER } = {}) {
  if (typeof passphrase !== 'string' || passphrase.length < MIN_PASSPHRASE) throw new MonitorError('WEAK_PASSPHRASE');
  const raw = await getSuite().SerializePrivateKey(privateKey);
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  try {
    const kek = await deriveKek(passphrase, salt, iter);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: keyAad(office, rid) }, kek, raw));
    return { kdf: { name: 'PBKDF2-SHA256', iter, salt: b64u.encode(salt) }, key: { iv: b64u.encode(iv), ct: b64u.encode(ct) } };
  } finally { raw.fill(0); }
}

/** فتح القفل: زوج مفاتيح في الذاكرة فقط، الخاص منه CryptoKey غير قابل للاستخراج.
 *  نُرجع الزوج (لا المفتاح الخاص وحده): مكتبة HPKE لا تستطيع اشتقاق المفتاح العام من خاص غير قابل للاستخراج في المتصفحات التي
 *  تفتقر إلى crypto.subtle.getPublicKey (مثل Chrome 152 هنا)، فيفشل الفتح. اكتُشف في اختبار المتصفح وليس في Node. */
export async function unlockDeviceKey(record, passphrase) {
  if (!record.key) throw new MonitorError('NOT_ENROLLED');
  let raw;
  try {
    const kek = await deriveKek(String(passphrase ?? ''), b64u.decode(record.kdf.salt), record.kdf.iter);
    raw = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64u.decode(record.key.iv), additionalData: keyAad(record.office, record.rid) }, kek, b64u.decode(record.key.ct)));
  } catch { throw new MonitorError('BAD_PASSPHRASE'); }
  try {
    const s = getSuite();
    return { privateKey: await s.DeserializePrivateKey(raw, false), publicKey: await s.DeserializePublicKey(b64u.decode(record.dpk)) };
  } catch { throw new MonitorError('BAD_PASSPHRASE'); } finally { raw.fill(0); }
}

// ---------- طلب التسجيل
export async function buildRequest(dpk) {
  const request = { schema: REQUEST_SCHEMA, dpk: b64u.encode(dpk), nonce_d: b64u.encode(crypto.getRandomValues(new Uint8Array(16))) };
  const text = canonicalize(request);
  return { request, text, digest: await sha256(utf8(text)) };
}

// ---------- حزمة التسجيل (عامة فقط)
const BUNDLE_KEYS = ['schema', 'bundle_id', 'gen', 'issued_at', 'not_after', 'office', 'epoch', 'min_seq', 'ksv', 'sign_keys', 'revoked_kids', 'rid', 'dkid', 'req_digest', 'source_url', 'challenge'];
export function parseBundle(text) {
  if (typeof text !== 'string' || text.length > 8192) throw bad('الحجم');
  let b;
  try { b = parseStrict(text); } catch (e) { throw bad(e && e.code === 'DUPLICATE_KEY' ? 'duplicate-key' : 'JSON'); }
  if (b === null || typeof b !== 'object' || Array.isArray(b)) throw bad('شكل');
  if (Object.keys(b).length !== BUNDLE_KEYS.length || !BUNDLE_KEYS.every((k) => k in b)) throw bad('الحقول');
  if (b.schema !== BUNDLE_SCHEMA) throw bad('schema');
  const issued = parseTs(b.issued_at), notAfter = parseTs(b.not_after);
  if (issued === null || notAfter === null || notAfter <= issued || notAfter - issued > BUNDLE_MAX_VALIDITY_MS) throw bad('تواريخ');
  if (!OFFICE_RE.test(b.office) || !validSource(b.source_url)) throw bad('office/source');
  if (!Number.isSafeInteger(b.min_seq) || b.min_seq < 0 || !Number.isSafeInteger(b.ksv) || b.ksv < 1 || !Number.isSafeInteger(b.gen) || b.gen < 1) throw bad('أعداد');
  const fixed = (s, n) => { try { return b64u.decode(s).length === n; } catch { return false; } };
  for (const [k, n] of [['bundle_id', 16], ['epoch', 16], ['rid', 16], ['dkid', 32], ['req_digest', 32]]) if (!fixed(b[k], n)) throw bad(k);
  if (!Array.isArray(b.sign_keys) || b.sign_keys.length < 1 || b.sign_keys.length > 4) throw bad('sign_keys');
  const sign_keys = b.sign_keys.map((k) => {
    if (!k || typeof k !== 'object' || Object.keys(k).length !== 4 || !KID_RE.test(k.kid) || !fixed(k.pub, 32)) throw bad('sign_key');
    const nb = parseTs(k.not_before), na = parseTs(k.not_after);
    if (nb === null || na === null || na <= nb) throw bad('نافذة المفتاح');
    return { kid: k.kid, pub: k.pub, not_before: k.not_before, not_after: k.not_after };
  });
  if (new Set(sign_keys.map((k) => k.kid)).size !== sign_keys.length) throw bad('kid مكرر');
  if (!Array.isArray(b.revoked_kids) || b.revoked_kids.length > 16 || !b.revoked_kids.every((k) => KID_RE.test(k))) throw bad('revoked_kids');
  const c = b.challenge;
  if (!c || typeof c !== 'object' || Object.keys(c).length !== 3 || !fixed(c.ch_id, 16) || !fixed(c.enc, 65) || !fixed(c.ct, 48)) throw bad('challenge');
  return { ...b, sign_keys, revoked_kids: [...new Set(b.revoked_kids)], issuedMs: issued, notAfterMs: notAfter };
}

const stripChallenge = (b) => { const { challenge: _c, issuedMs: _i, notAfterMs: _n, ...rest } = b; return rest; };
export const bundleBody = (b) => { const { issuedMs: _i, notAfterMs: _n, ...rest } = b; return rest; };

/** تحقق الجهاز من الحزمة مقابل طلبه المعلّق (لا تُقبل حزمة لطلب آخر). */
export function checkBundleAgainst(b, pending, { now, storedGen = 0, storedOffice = null }) {
  if (!pending) throw new MonitorError('BAD_REQUEST');
  if (b64u.encode(pending.dkid) !== b.dkid) throw new MonitorError('ENROLL_WRONG_DEVICE', 'dkid');
  if (b64u.encode(pending.digest) !== b.req_digest) throw new MonitorError('ENROLL_WRONG_DEVICE', 'req_digest');
  if (b.issuedMs > now + MAX_CLOCK_SKEW_MS) throw new MonitorError('BAD_TIME', 'future');
  if (now > b.notAfterMs + MAX_CLOCK_SKEW_MS) throw new MonitorError('ENROLL_EXPIRED');
  if (storedOffice === b.office && b.gen <= storedGen) throw new MonitorError('ENROLL_STALE', 'gen');
}

const challengeInfo = async (b) => concat(utf8('poms.monitor.v2.enroll'), NUL, b64u.decode(b.challenge.ch_id), b64u.decode(b.dkid), b64u.decode(b.req_digest), b64u.decode(b.epoch),
  await sha256(utf8(canonicalize(stripChallenge(b)))));

/** يفكّ التحدي بمفتاح الجهاز ويحسب إثبات الحيازة. أي فشل ⇒ ENROLL_POP_FAILED. */
export async function provePossession(b, privateKey) {
  let secret;
  try { secret = await openWith(privateKey, b64u.decode(b.challenge.enc), b64u.decode(b.challenge.ct), await challengeInfo(b)); } catch { throw new MonitorError('ENROLL_POP_FAILED'); }
  if (secret.length !== 32) throw new MonitorError('ENROLL_POP_FAILED');
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, concat(utf8('poms.monitor.v2.pop'), NUL, b64u.decode(b.dkid), b64u.decode(b.challenge.ch_id), b64u.decode(b.req_digest))));
  secret.fill(0);
  const full = mac.slice(0, 16);
  const n = new DataView(full.buffer, full.byteOffset, 4).getUint32(0, false) % 100_000_000;
  return { pop: b64u.encode(full), code: String(n).padStart(8, '0') };
}

/** سجل الجهاز المخزَّن بعد قبول الحزمة وتأكيد البصمة. */
export async function buildDeviceRecord(b, wrapped, { dpk, pop, now = Date.now() }) {
  return {
    v: 2, state: 'ENROLLING', office: b.office, source_url: b.source_url, epoch: b.epoch, ksv: b.ksv, gen: b.gen, min_seq: b.min_seq,
    rid: b.rid, dkid: b.dkid, dpk: b64u.encode(dpk), sign_keys: b.sign_keys, revoked_kids: b.revoked_kids,
    bundle_fp: await fingerprintOf(bundleBody(b)), enrolled_at: now, enroll_since: now, enroll_deadline: now + 24 * 3600_000, clock_seen: now, pop_code: pop.code, kdf: wrapped.kdf, key: wrapped.key,
  };
}

/** ثقة المستهلك من سجل الجهاز (دون المفتاح الخاص). */
export async function publicTrust(record, opts = {}) {
  const verifiers = new Map();
  for (const k of record.sign_keys) {
    const v = await makeVerifier(b64u.decode(k.pub), opts);
    verifiers.set(k.kid, { ...v, notBefore: parseTs(k.not_before), notAfter: parseTs(k.not_after) });
  }
  return {
    office: record.office, epoch: record.epoch, ksv: record.ksv, minSeq: record.min_seq, verifiers, revoked: new Set(record.revoked_kids),
    device: { state: record.state, ridBytes: b64u.decode(record.rid), dkidBytes: b64u.decode(record.dkid), key: null },
  };
}
