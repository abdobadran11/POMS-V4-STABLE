// خط معالجة اللقطة V2: الحجم → التحليل الصارم → الشكل → المكتب/الجيل/المفتاح/ksv → التوقيع → الوقت/الساعة → seq → حالة الجهاز (rid) → الانتهاء → HPKE → AES-GCM → الحشو → المخطط.
// لا HPKE ولا AES قبل نجاح التوقيع. لا معالجة جزئية: أي فشل = رفض كامل برمز ثابت.
import { MonitorError } from './codes.js';
import * as b64u from './b64u.js';
import { canonicalize, utf8 } from './jcs.js';
import { validatePayload } from './metrics.js';
import { parseStrict } from './strict-json.js';
import { SUITE_ID, sha256, wrapInfo, openWith, concat } from './hpke-suite.js';

export const ENVELOPE_SCHEMA = 'poms.monitor.envelope.v2';
export const SIGN_PREFIX = 'poms.monitor.envelope.v2\n';
export const MAX_BYTES = 16 * 1024;
export const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
export const MAX_TTL_MS = 24 * 3600 * 1000;
export const FRESH_MS = 30 * 60 * 1000;
export const MAX_RCPT = 10;
export const PAYLOAD_SIZES = [1024, 2048];

const FIELDS = ['schema', 'suite', 'office', 'epoch', 'seq', 'issued_at', 'expires_at', 'kid', 'ksv', 'nonce', 'rcpt', 'ct', 'signature'];
const HEADER_FIELDS = ['schema', 'suite', 'office', 'epoch', 'seq', 'issued_at', 'expires_at', 'kid', 'ksv', 'nonce'];
const KID_RE = /^[a-z0-9][a-z0-9-]{2,63}$/;
const OFFICE_RE = /^[A-Za-z0-9_-]{8,64}$/;
const TS_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/;

const fail = (code, d) => { throw new MonitorError(code, d); };

export function parseTs(s) {
  const m = typeof s === 'string' ? TS_RE.exec(s) : null;
  if (!m) return null;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  return new Date(t).toISOString().slice(0, 19) + 'Z' === s ? t : null;
}

const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));
const cmp = (a, b) => { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i]; return a.length - b.length; };

export const signingBytes = (env) => concat(utf8(SIGN_PREFIX), utf8(canonicalize(pick(env, FIELDS.filter((f) => f !== 'signature')))));
/** header (يشمل rids المشتقة من rcpt) — لا يعتمد على نتائج التغليف. */
export const headerObject = (env) => ({ ...pick(env, HEADER_FIELDS), rids: env.rcpt.map((r) => r.rid) });
export const headerBytes = (env) => utf8(canonicalize(headerObject(env)));
export const digestOf = async (env) => b64u.encode(await sha256(utf8(canonicalize(env))));

function shape(env) {
  if (env === null || typeof env !== 'object' || Array.isArray(env)) fail('BAD_ENVELOPE', 'ليس كائنًا');
  const keys = Object.keys(env);
  if (keys.length !== FIELDS.length || !FIELDS.every((f) => Object.prototype.hasOwnProperty.call(env, f))) fail('BAD_ENVELOPE', 'حقول غير مطابقة');
  for (const f of ['schema', 'suite', 'office', 'epoch', 'issued_at', 'expires_at', 'kid', 'nonce', 'ct', 'signature']) {
    if (typeof env[f] !== 'string') fail('BAD_ENVELOPE', f);
  }
  if (!Number.isSafeInteger(env.seq) || env.seq < 1) fail('BAD_ENVELOPE', 'seq');
  if (!Number.isSafeInteger(env.ksv) || env.ksv < 1) fail('BAD_ENVELOPE', 'ksv');
  if (!KID_RE.test(env.kid) || !OFFICE_RE.test(env.office)) fail('BAD_ENVELOPE', 'معرّفات');
  const issued = parseTs(env.issued_at), expires = parseTs(env.expires_at);
  if (issued === null || expires === null) fail('BAD_ENVELOPE', 'تاريخ');
  let nonce, ct, sig, epoch;
  try {
    nonce = b64u.decode(env.nonce); ct = b64u.decode(env.ct); sig = b64u.decode(env.signature); epoch = b64u.decode(env.epoch);
  } catch { fail('BAD_ENVELOPE', 'base64url'); }
  if (nonce.length !== 12 || sig.length !== 64 || epoch.length !== 16) fail('BAD_ENVELOPE', 'أطوال');
  if (!PAYLOAD_SIZES.some((n) => ct.length === n + 16)) fail('BAD_ENVELOPE', 'طول ct');
  if (!Array.isArray(env.rcpt) || env.rcpt.length < 1 || env.rcpt.length > MAX_RCPT) fail('BAD_RECIPIENTS', 'العدد');
  const rcpt = env.rcpt.map((r) => {
    if (r === null || typeof r !== 'object' || Array.isArray(r) || Object.keys(r).length !== 3 || !['rid', 'enc', 'wrap'].every((k) => typeof r[k] === 'string')) fail('BAD_RECIPIENTS', 'شكل');
    let rid, enc, wrap;
    try { rid = b64u.decode(r.rid); enc = b64u.decode(r.enc); wrap = b64u.decode(r.wrap); } catch { fail('BAD_RECIPIENTS', 'base64url'); }
    if (rid.length !== 16 || enc.length !== 65 || enc[0] !== 4 || wrap.length !== 48) fail('BAD_RECIPIENTS', 'أطوال');
    return { rid, enc, wrap, ridStr: r.rid };
  });
  for (let i = 1; i < rcpt.length; i++) if (cmp(rcpt[i - 1].rid, rcpt[i].rid) >= 0) fail('BAD_RECIPIENTS', 'ترتيب/تكرار');
  return { issued, expires, nonce, ct, sig, rcpt };
}

/**
 * @param {Uint8Array} raw
 * @param {object} trust { office, epoch, ksv, minSeq, verifiers: Map<kid,{verify,notBefore,notAfter}>, revoked:Set, device:{state,ridBytes,dkidBytes,key} }
 * @param {object} ctx   { now:number, last?:{seq,digest}|null, hold?:{seq}|null, tMax?:number }
 * @returns {{kind:'ok'|'pending'|'hold'|'ended', meta, digest, payload?}}
 * ترتيب العقد §6.1: توقيع ← سلامة الوقت (لا الانتهاء) ← أرضية seq ← rid ← الانتهاء ← HPKE ← GCM. الانتهاء يُفحص بعد rid عمدًا.
 */
export async function processEnvelope(raw, trust, ctx) {
  if (trust.device.state === 'ENDED') fail('DEVICE_ENDED');
  if (!(raw instanceof Uint8Array) || raw.length === 0 || raw.length > MAX_BYTES) fail('TOO_LARGE');
  let env;
  try {
    env = parseStrict(new TextDecoder('utf-8', { fatal: true }).decode(raw)); // يرفض المفاتيح المكررة قبل أي تحقق
  } catch (e) { fail('BAD_ENVELOPE', e && e.code === 'DUPLICATE_KEY' ? 'duplicate-key' : 'JSON'); }

  if (env && typeof env === 'object' && typeof env.schema === 'string' && env.schema !== ENVELOPE_SCHEMA) fail('UNSUPPORTED_SCHEMA');
  if (env && typeof env === 'object' && typeof env.suite === 'string' && env.suite !== SUITE_ID && env.schema === ENVELOPE_SCHEMA) fail('BAD_SUITE');
  const { issued, expires, nonce, ct, sig, rcpt } = shape(env);
  if (env.schema !== ENVELOPE_SCHEMA) fail('UNSUPPORTED_SCHEMA');
  if (env.suite !== SUITE_ID) fail('BAD_SUITE');
  if (env.office !== trust.office) fail('WRONG_OFFICE');
  if (env.epoch !== trust.epoch) fail('EPOCH_MISMATCH');
  if (trust.revoked.has(env.kid)) fail('REVOKED_KID');
  const verifier = trust.verifiers.get(env.kid);
  if (!verifier) fail('UNKNOWN_KID');
  if (env.ksv !== trust.ksv) fail('KEYSET_ROLLBACK', env.ksv < trust.ksv ? 'lower' : 'higher');
  if (issued < verifier.notBefore || issued > verifier.notAfter) fail('UNKNOWN_KID', 'window');

  // 1) التوقيع قبل أي شيء يخص المحتوى
  let ok = false;
  try { ok = await verifier.verify(sig, signingBytes(env)); } catch { ok = false; }
  if (!ok) fail('BAD_SIGNATURE');

  // 2) الحقول الوصفية موثّقة من هنا
  if (expires <= issued || expires - issued > MAX_TTL_MS) fail('BAD_TIME', 'ttl');
  if (issued > ctx.now + MAX_CLOCK_SKEW_MS) fail('BAD_TIME', 'future');
  if (ctx.tMax && ctx.now < ctx.tMax - MAX_CLOCK_SKEW_MS) fail('CLOCK_UNTRUSTED');
  if (env.seq < trust.minSeq) fail('BELOW_MIN_SEQ');
  const digest = await digestOf(env);
  const last = ctx.last ?? null, hold = ctx.hold ?? null;
  // الأرضية F = max(last_seq, hold.seq) عند وجود حجز: أي ظرف seq ≤ F يُرفض كاملًا ولا إعادة فحص بنفس digest لجهاز محجوز (§6.3-ب)
  if (hold) { if (env.seq <= Math.max(last?.seq ?? 0, hold.seq)) fail('REPLAY'); }
  else if (last && (env.seq < last.seq || (env.seq === last.seq && digest !== last.digest))) fail('REPLAY');

  const meta = { seq: env.seq, kid: env.kid, ksv: env.ksv, office: env.office, epoch: env.epoch, issuedAt: issued, expiresAt: expires, recipients: rcpt.length };

  // 3) حالة الجهاز: rid غائب في ظرف موقّع صالح
  const mine = rcpt.find((r) => r.rid.length === trust.device.ridBytes.length && cmp(r.rid, trust.device.ridBytes) === 0);
  if (!mine) {
    if (trust.device.state !== 'ACTIVE') return { kind: 'pending', meta, digest };
    // دليل إبطال حديث ⇒ إنهاء؛ ظرف موثوق منتهٍ ⇒ حجز بلا مسح المفتاح ولا تقديم last_seq (§6.1 11ب/11ج)
    return { kind: ctx.now >= expires ? 'hold' : 'ended', meta, digest };
  }
  if (trust.device.state !== 'ACTIVE' && trust.device.state !== 'ENROLLING') fail('DEVICE_ENDED');

  // 4) الانتهاء ثم HPKE ثم AES-GCM
  if (ctx.now >= expires) fail('EXPIRED');
  const hdr = headerBytes(env);
  const cek = await openWith(trust.device.key, mine.enc, mine.wrap, wrapInfo(trust.device.ridBytes, trust.device.dkidBytes, await sha256(hdr)));
  if (cek.length !== 32) fail('DECRYPT_FAILED');
  let plain;
  try {
    const key = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
    plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce, additionalData: hdr, tagLength: 128 }, key, ct));
  } catch { fail('DECRYPT_FAILED'); } finally { cek.fill(0); }

  // 5) الحشو: أطوال معتمدة، مسافات U+0020 يمينًا فقط، ينتهي JSON بـ}
  if (!PAYLOAD_SIZES.includes(plain.length)) fail('BAD_PAYLOAD', 'size');
  let end = plain.length;
  while (end > 0 && plain[end - 1] === 0x20) end--;
  if (end === 0 || plain[0] !== 0x7b || plain[end - 1] !== 0x7d) fail('BAD_PAYLOAD', 'padding');
  let payload;
  try {
    payload = parseStrict(new TextDecoder('utf-8', { fatal: true }).decode(plain.subarray(0, end)));
  } catch (e) { fail('BAD_PAYLOAD', e && e.code === 'DUPLICATE_KEY' ? 'duplicate-key' : 'JSON'); }
  payload = validatePayload(payload);
  return { kind: 'ok', meta, payload, digest };
}

export function freshness(meta, now) {
  if (now >= meta.expiresAt) return { state: 'expired', ageMs: now - meta.issuedAt };
  const age = Math.max(0, now - meta.issuedAt);
  return { state: age <= FRESH_MS ? 'fresh' : 'stale', ageMs: age, msToExpiry: meta.expiresAt - now };
}
