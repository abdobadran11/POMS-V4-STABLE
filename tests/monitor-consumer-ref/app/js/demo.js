// وحدة التجربة الصناعية (لا تُشحن مع الإنتاج): محاكي «ناشر + لوحة تسجيل» داخل المتصفح بمفاتيح اختبار علنية (TEST ONLY).
// يتيح تجربة المراسم كاملة بلا اتصال: طلب → حزمة → بصمة → إثبات حيازة → لقطات مشفّرة لكل جهاز، وسيناريوهات الرفض/الانتهاء.
// كل لقطة تمر بعد ذلك عبر مسار التحقق الحقيقي نفسه (envelope.js)، والمحاكي لا يعدّل شيئًا في المسار.
import * as b64u from './b64u.js';
import { canonicalize } from './jcs.js';
import { parseStrict } from './strict-json.js';
import { signingBytes, headerBytes, ENVELOPE_SCHEMA } from './envelope.js';
import { SUITE_ID, sealTo, sha256, utf8, concat, NUL, wrapInfo, getSuite } from './hpke-suite.js';
import { groupFp, fingerprintOf, bundleBody, parseBundle, dkidOf } from './device.js';

export const DEMO_OFFICE = 'synthetic-office';
export const DEMO_SOURCE = './fixtures/live/snapshot.json';
export const isSynthetic = (office) => typeof office === 'string' && office.startsWith('synthetic-');
const EPOCH = async () => (await sha256(utf8('poms-monitor-v2-TEST-ONLY/demo-epoch'))).slice(0, 16);
const SEED = async () => sha256(utf8('poms-monitor-v2-TEST-ONLY/ed/sign-v1'));
const ts = (ms) => new Date(ms).toISOString().slice(0, 19) + 'Z';
const rand = (n) => crypto.getRandomValues(new Uint8Array(n));
let lastSeq = 0; // رقم تصاعدي لكل لقطة صناعية (بالثواني، ويزيد دائمًا ولو تتابعت اللقطات في الثانية نفسها)
const nextSeq = (now) => (lastSeq = Math.max(Math.floor(now / 1000), lastSeq + 1));

let nobleP = null;
const noble = () => (nobleP ??= import('../vendor/noble-ed25519.js').then((ed) => { ed.hashes.sha512Async = async (m) => new Uint8Array(await crypto.subtle.digest('SHA-512', m)); return ed; }));
const signKey = async () => { const ed = await noble(); const seed = await SEED(); return { seed, pub: await ed.getPublicKeyAsync(seed), ed }; };

/** «لوحة الناشر»: تستقبل نص الطلب وتصدر حزمة التسجيل مع البصمة ورمز التأكيد المتوقع لمقارنتهما يدويًا. */
export async function issueBundle(requestText, { now = Date.now() } = {}) {
  const req = parseStrict(requestText);
  if (!req || req.schema !== 'poms.monitor.enroll-req.v2' || Object.keys(req).length !== 3) throw new Error('طلب غير صالح');
  const dpk = b64u.decode(req.dpk);
  const dkid = await dkidOf(dpk), digest = await sha256(utf8(canonicalize(req)));
  const { pub } = await signKey();
  const rid = rand(16), epoch = await EPOCH();
  const body = {
    schema: 'poms.monitor.enroll.v2', bundle_id: b64u.encode(rand(16)), gen: Math.floor(now / 1000), issued_at: ts(now), not_after: ts(now + 10 * 60_000),
    office: DEMO_OFFICE, epoch: b64u.encode(epoch), min_seq: 0, ksv: 1,
    sign_keys: [{ kid: 'sign-v1', pub: b64u.encode(pub), not_before: ts(now - 3 * 86_400_000), not_after: ts(now + 365 * 86_400_000) }],
    revoked_kids: [], rid: b64u.encode(rid), dkid: b64u.encode(dkid), req_digest: b64u.encode(digest), source_url: DEMO_SOURCE,
  };
  const chId = rand(16), secret = rand(32);
  const info = concat(utf8('poms.monitor.v2.enroll'), NUL, chId, dkid, digest, epoch, await sha256(utf8(canonicalize(body))));
  const { enc, ct } = await sealTo(dpk, secret, info);
  const bundle = { ...body, challenge: { ch_id: b64u.encode(chId), enc: b64u.encode(enc), ct: b64u.encode(ct) } };
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
    concat(utf8('poms.monitor.v2.pop'), NUL, dkid, chId, digest))).slice(0, 16);
  const code = String(new DataView(mac.buffer).getUint32(0, false) % 100_000_000).padStart(8, '0');
  return { text: JSON.stringify(bundle), fingerprint: await fingerprintOf(bundleBody(parseBundle(JSON.stringify(bundle)))), deviceFingerprint: groupFp(dkid.slice(0, 16)), expectedCode: code };
}

async function buildEnvelope(record, o = {}) {
  const { seed, ed } = await signKey();
  const now = o.now ?? Date.now();
  const issued = o.issued ?? now - 60_000;
  const myRid = b64u.decode(record.rid);
  const suite = getSuite();
  const others = [];
  for (let i = 0; i < 2; i++) { const kp = await suite.GenerateKeyPair(false); others.push({ rid: rand(16), dpk: await suite.SerializePublicKey(kp.publicKey) }); }
  let list = o.terminal ? [{ rid: rand(16), dpk: await suite.SerializePublicKey((await suite.GenerateKeyPair(false)).publicKey), sink: true }]
    : [...(o.excludeMe ? [] : [{ rid: myRid, dpk: b64u.decode(record.dpk) }]), ...others];
  list = list.map((r) => ({ ...r, ridKey: b64u.encode(r.rid) }));
  // الترتيب بالبايتات (لا بالنص) كما يشترط العقد
  list.sort((a, b) => { for (let i = 0; i < 16; i++) if (a.rid[i] !== b.rid[i]) return a.rid[i] - b.rid[i]; return 0; });
  const env = {
    schema: ENVELOPE_SCHEMA, suite: SUITE_ID, office: o.office ?? record.office, epoch: o.epoch ?? record.epoch, seq: o.seq ?? nextSeq(now),
    issued_at: ts(issued), expires_at: ts(issued + 24 * 3600_000), kid: 'sign-v1', ksv: record.ksv, nonce: b64u.encode(rand(12)),
    rcpt: list.map((r) => ({ rid: r.ridKey, enc: '', wrap: '' })),
  };
  const hdr = headerBytes(env), hh = await sha256(hdr), cek = rand(32);
  const payload = JSON.stringify(o.payload ?? DEMO_PAYLOAD(issued));
  const plain = new Uint8Array(1024).fill(0x20); plain.set(utf8(payload));
  const key = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  env.ct = b64u.encode(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: b64u.decode(env.nonce), additionalData: hdr, tagLength: 128 }, key, plain)));
  for (const [i, r] of list.entries()) {
    const dk = r.sink || r.ridKey !== record.rid ? await dkidOf(r.dpk) : b64u.decode(record.dkid);
    const w = await sealTo(r.dpk, cek, wrapInfo(r.rid, dk, hh));
    env.rcpt[i].enc = b64u.encode(w.enc); env.rcpt[i].wrap = b64u.encode(w.ct);
  }
  env.signature = b64u.encode(await ed.signAsync(signingBytes(env), seed));
  if (o.after) o.after(env);
  return env;
}

const DEMO_PAYLOAD = (issuedMs) => {
  const day = new Date(issuedMs - 86_400_000).toISOString().slice(0, 10), next = new Date(issuedMs).toISOString().slice(0, 10);
  return { schema: 'poms.monitor.metrics.v1', window: { from: day, to_exclusive: next, timezone: 'Africa/Cairo', granularity: 'day' },
    totals: { requests_received: 120, requests_closed: 80, missions_completed: 12, active_minutes: 2400, idle_minutes: 100 }, suppressed: [] };
};
const SUPPRESSED = (issuedMs) => { const p = DEMO_PAYLOAD(issuedMs); p.totals.active_minutes = null; p.totals.idle_minutes = null; p.suppressed = ['active_minutes', 'idle_minutes']; return p; };
const flip = (s) => { const b = b64u.decode(s); b[b.length - 1] ^= 1; return b64u.encode(b); };

/** سيناريوهات التجربة: كل واحد يُنتج لقطة (بايتات) تمر عبر مسار التحقق الحقيقي. */
export const SCENARIOS = [
  { name: 'normal', title: 'لقطة عادية محدّثة', expect: 'ok', make: (r) => buildEnvelope(r) },
  { name: 'suppressed', title: 'مجاميع صغيرة مخفية', expect: 'ok', make: (r, n) => buildEnvelope(r, { payload: SUPPRESSED(n - 60_000) }) },
  { name: 'stale', title: 'لقطة قديمة (عمرها 40 دقيقة)', expect: 'ok (قديمة)', make: (r, n) => buildEnvelope(r, { issued: n - 40 * 60_000 }) },
  { name: 'tampered', title: 'عبث بالنص المشفّر', expect: 'BAD_SIGNATURE', make: (r) => buildEnvelope(r, { after: (e) => { e.ct = flip(e.ct); } }) },
  { name: 'replay', title: 'لقطة أقدم (إعادة إرسال)', expect: 'REPLAY', make: (r, n) => buildEnvelope(r, { seq: Math.floor(n / 1000) - 3600 }) },
  { name: 'wrong-office', title: 'لقطة لمكتب آخر', expect: 'WRONG_OFFICE', make: (r) => buildEnvelope(r, { office: 'other-office-01' }) },
  { name: 'wrong-epoch', title: 'جيل نشر مختلف', expect: 'EPOCH_MISMATCH', make: (r) => buildEnvelope(r, { epoch: b64u.encode(rand(16)) }) },
  { name: 'expired', title: 'منتهية الصلاحية (عمرها 25 ساعة)', expect: 'EXPIRED', make: (r, n) => buildEnvelope(r, { issued: n - 25 * 3600_000 }) },
  { name: 'hold-expired', title: 'ظرف منتهٍ بلا هذا الجهاز (حجز لا إنهاء)', expect: 'HOLD (بلا مسح المفتاح)', make: (r, n) => buildEnvelope(r, { excludeMe: true, issued: n - 25 * 3600_000 }) },
  { name: 'revoke-me', title: 'إبطال هذا الجهاز (لا رجعة فيه)', expect: 'ENDED', make: (r) => buildEnvelope(r, { excludeMe: true }) },
  { name: 'terminal', title: 'ظرف ختامي (إبطال آخر جهاز)', expect: 'ENDED', make: (r) => buildEnvelope(r, { terminal: true, payload: { ...DEMO_PAYLOAD(Date.now()), totals: { requests_received: null, requests_closed: null, missions_completed: null, active_minutes: null, idle_minutes: null }, suppressed: ['active_minutes', 'idle_minutes', 'missions_completed', 'requests_closed', 'requests_received'] } }) },
];

export const scenarioBytes = async (record, name, now = Date.now()) => {
  const s = SCENARIOS.find((x) => x.name === name) ?? SCENARIOS[0];
  return utf8(JSON.stringify(await s.make(record, now)));
};
