// In-person enrolment of a device (contract §8.2 / §8.2-ب). The bundle that leaves here is PUBLIC ONLY: no secret travels in it. Trust comes from the owner standing next to the phone and comparing two fingerprints by eye;
// possession of the device key is proved by a code that only a device that can open the HPKE-sealed challenge can compute.
//   session: open → used | expired | cancelled | locked   (one use; 15 minutes; 3 wrong codes burn it; at most 2 open and 5 per hour; 3 locked in a row block enrolment until the owner allows it again)
// Every function that writes runs under the publisher's writer lock and the state row lock, and every registry change bumps the registry version + digest.
import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { b64u, canonicalize, equalBytes, groupFingerprint, isoSeconds, randomBytes, sha256, utf8, concat, NUL } from './codec.ts';
import { ENROLL_SESSION_MS, MAX_ACTIVE_DEVICES, MAX_CODE_ATTEMPTS, MAX_LOCKED_STREAK, MAX_OPEN_SESSIONS, MAX_SESSIONS_PER_HOUR, profile, sourceUrl } from './config.ts';
import { dkidOf, enrollInfo, sealTo, validDevicePublicKey } from './hpke.ts';
import { activeDevices, getDevice, logEvent, patchState, readState, touchRegistry, withTx, listDevices } from './store.ts';
import { parseStrict } from './strictJson.ts';
import { MonitorHaltError, MonitorRefusal, type Publisher } from './publisher.ts';

export const REQUEST_SCHEMA = 'poms.monitor.enroll-req.v2', BUNDLE_SCHEMA = 'poms.monitor.enroll.v2';
const ref = (s: string) => new MonitorRefusal('ENROLL_FAILED', s);
export const cleanLabel = (v: unknown) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

export interface SessionRow { id: string; ch_id: string; state: 'open' | 'used' | 'expired' | 'cancelled' | 'locked'; phase: 'created' | 'requested' | 'approved'; label: string; expires_at: Date; request_text: string | null; req_digest: string | null; device_rid: string | null; pop_expected: string | null; attempts: number; bundle_fp: string | null; device_fp: string | null; created_by_uid: string; created_at: Date; ended_at: Date | null }
const loadSession = async (tx: Pick<PoolClient, 'query'>, id: string, lock = true): Promise<SessionRow | null> => ((await tx.query(`SELECT * FROM monitor_enroll_sessions WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id])).rows[0] as SessionRow) ?? null;
export const sessionView = (s: SessionRow, now: number) => ({ id: s.id, state: s.state, phase: s.phase, label: s.label, expiresAt: s.expires_at, secondsLeft: s.state === 'open' ? Math.max(0, Math.floor((+s.expires_at - now) / 1000)) : 0, attemptsLeft: Math.max(0, MAX_CODE_ATTEMPTS - s.attempts), deviceFingerprint: s.device_fp, bundleFingerprint: s.bundle_fp, createdAt: s.created_at });
export const listSessions = async (pool: Pool, now: number) => (await pool.query(`SELECT * FROM monitor_enroll_sessions ORDER BY created_at DESC LIMIT 20`)).rows.map((r) => sessionView(r as SessionRow, now));

/** Closes sessions whose time ran out. A device that never got a bundle is burned at once; one that did stays `pending` until the 24-hour burn (§8.3). Returns whether the registry changed. */
export async function expireSessionsTx(tx: PoolClient, now: number): Promise<boolean> {
  const r = await tx.query(`UPDATE monitor_enroll_sessions SET state = 'expired', ended_at = now() WHERE state = 'open' AND expires_at <= $1 RETURNING device_rid, phase`, [new Date(now)]);
  let changed = false;
  for (const row of r.rows as { device_rid: string | null; phase: string }[]) {
    if (row.device_rid && row.phase !== 'approved') { await tx.query(`UPDATE monitor_devices SET state = 'expired', ended_at = $2, end_reason = 'session-expired' WHERE rid = $1 AND state = 'pending'`, [row.device_rid, new Date(now)]); changed = true; }
  }
  return changed;
}

const guard = (s: { status: string; halt_reason?: string }) => { if (s.status === 'HALTED') throw new MonitorRefusal('HALTED', 'النشر متوقف وبحاجة إلى مصالحة المالك قبل أي تسجيل جديد.'); };

export async function createSession(pub: Publisher, o: { by: string; label: unknown }) {
  return pub.exclusive(true, async (x) => {
    await pub.init(); const s0 = await pub.verified(pub.pool, x.now).catch((e) => { if (e instanceof MonitorHaltError) throw new MonitorRefusal('HALTED', 'النشر متوقف: ' + e.reason); throw e; });
    guard(s0);
    if (!sourceUrl()) throw new MonitorRefusal('SOURCE_NOT_CONFIGURED', 'مصدر القراءة غير مضبوط (POMS_MONITOR_SOURCE_URL): لا تسجيل في الوضع الفعلي قبل ضبطه.');
    return withTx(pub.pool, async (tx) => {
      const s = (await readState(tx, true))!;
      await expireSessionsTx(tx, x.now);
      if (s.enroll_guard.blocked) throw new MonitorRefusal('ENROLL_BLOCKED', 'التسجيل موقوف بعد ثلاث جلسات مقفلة متتالية. يلزم السماح الصريح من المالك.');
      const open = Number((await tx.query(`SELECT count(*) FROM monitor_enroll_sessions WHERE state = 'open'`)).rows[0].count);
      if (open >= MAX_OPEN_SESSIONS) throw new MonitorRefusal('TOO_MANY_OPEN', `يوجد ${open} جلسات مفتوحة؛ أنهِ إحداها أو انتظر انتهاءها.`);
      const hour = Number((await tx.query(`SELECT count(*) FROM monitor_enroll_sessions WHERE created_at > $1`, [new Date(x.now - 3600_000)])).rows[0].count);
      if (hour >= MAX_SESSIONS_PER_HOUR) throw new MonitorRefusal('RATE_LIMIT', 'تجاوزت الحد (5 جلسات في الساعة).');
      if ((await activeDevices(tx)).length + Number((await tx.query(`SELECT count(*) FROM monitor_devices WHERE state = 'pending'`)).rows[0].count) >= MAX_ACTIVE_DEVICES) throw new MonitorRefusal('DEVICE_LIMIT', 'بلغ عدد الأجهزة الحد الأقصى (10).');
      const id = crypto.randomUUID(), chId = b64u.encode(randomBytes(16));
      await tx.query(`INSERT INTO monitor_enroll_sessions (id, ch_id, label, expires_at, created_by_uid, created_at) VALUES ($1,$2,$3,$4,$5,$6)`, [id, chId, cleanLabel(o.label), new Date(x.now + ENROLL_SESSION_MS), o.by, new Date(x.now)]);
      await logEvent(tx, 'session-created', { id: id.slice(0, 8) }, o.by);
      return sessionView((await loadSession(tx, id))!, x.now);
    });
  });
}

/** Step 3: the administrator pastes the phone's request. Nothing is trusted yet; the owner compares the device fingerprint on both screens. */
export async function submitRequest(pub: Publisher, id: string, requestText: unknown) {
  return pub.exclusive(true, async (x) => withTx(pub.pool, async (tx) => {
    const s = (await readState(tx, true))!; guard(s);
    const sess = await loadSession(tx, id); if (!sess) throw new MonitorRefusal('NOT_FOUND', 'الجلسة غير موجودة.', 404);
    await expireSessionsTx(tx, x.now); const cur = (await loadSession(tx, id))!;
    if (cur.state !== 'open') throw ref('انتهت الجلسة أو أُغلقت.');
    if (cur.phase !== 'created') throw ref('استُلم طلب لهذه الجلسة من قبل.');
    if (typeof requestText !== 'string' || requestText.length > 2048) throw ref('طلب التسجيل غير صالح.');
    let req: Record<string, unknown>;
    try { req = parseStrict(requestText) as Record<string, unknown>; } catch { throw ref('طلب التسجيل غير صالح.'); }
    if (!req || typeof req !== 'object' || Array.isArray(req) || Object.keys(req).length !== 3 || req.schema !== REQUEST_SCHEMA || typeof req.dpk !== 'string' || typeof req.nonce_d !== 'string') throw ref('طلب التسجيل غير صالح.');
    let dpk: Uint8Array, nonce: Uint8Array;
    try { dpk = b64u.decode(req.dpk); nonce = b64u.decode(req.nonce_d); } catch { throw ref('طلب التسجيل غير صالح.'); }
    if (nonce.length !== 16 || !(await validDevicePublicKey(dpk))) throw ref('مفتاح الجهاز غير صالح.');
    const dkid = b64u.encode(dkidOf(dpk)), reqDigest = b64u.encode(sha256(utf8(canonicalize(req))));
    if ((await tx.query(`SELECT 1 FROM monitor_devices WHERE dkid = $1`, [dkid])).rowCount) throw ref('هذا المفتاح سُجّل من قبل؛ يلزم طلب جديد بمفتاح جديد.');
    const rid = b64u.encode(randomBytes(16));
    await tx.query(`INSERT INTO monitor_devices (rid, dpk, dkid, state, label, req_digest, session_id, created_at) VALUES ($1,$2,$3,'pending',$4,$5,$6,$7)`, [rid, b64u.encode(dpk), dkid, cur.label, reqDigest, cur.id, new Date(x.now)]);
    const fp = groupFingerprint(dkidOf(dpk));
    await tx.query(`UPDATE monitor_enroll_sessions SET phase = 'requested', request_text = $2, req_digest = $3, device_rid = $4, device_fp = $5 WHERE id = $1`, [cur.id, canonicalize(req), reqDigest, rid, fp]);
    await touchRegistry(tx, s); await logEvent(tx, 'request-received', { id: cur.id.slice(0, 8), rid: rid.slice(0, 6) });
    return sessionView((await loadSession(tx, id))!, x.now);
  }));
}

/** Step 3→4: the owner has compared the device fingerprint and approves. The public bundle (with the sealed challenge) is issued; its own fingerprint and the expected code stay on this side. */
export async function approveSession(pub: Publisher, id: string, o: { by: string; fingerprintMatches: unknown }) {
  if (o.fingerprintMatches !== true) throw new MonitorRefusal('CONFIRM_REQUIRED', 'يجب تأكيد تطابق بصمة الجهاز مع شاشة الهاتف.', 400);
  return pub.exclusive(true, async (x) => withTx(pub.pool, async (tx) => {
    const s = (await readState(tx, true))!; guard(s);
    await expireSessionsTx(tx, x.now);
    const sess = await loadSession(tx, id); if (!sess) throw new MonitorRefusal('NOT_FOUND', 'الجلسة غير موجودة.', 404);
    if (sess.state !== 'open' || sess.phase !== 'requested' || !sess.device_rid) throw ref('الجلسة ليست بانتظار الموافقة.');
    const notAfterMs = Math.min(+sess.expires_at, x.now + ENROLL_SESSION_MS);
    if (notAfterMs - x.now < 60_000) throw ref('الوقت المتبقي للجلسة أقل من دقيقة؛ ابدأ جلسة جديدة.');
    const dev = (await getDevice(tx, sess.device_rid))!;
    const ks = s.keyset as { ksv: number; keys: { kid: string; pub: string; not_before: string; not_after: string }[]; revoked_kids: string[] };
    const gen = Math.max(s.gen + 1, Math.floor(x.now / 1000));
    const body = {
      schema: BUNDLE_SCHEMA, bundle_id: b64u.encode(randomBytes(16)), gen, issued_at: isoSeconds(x.now), not_after: isoSeconds(notAfterMs), office: s.office, epoch: s.epoch,
      min_seq: Number((s.enroll_guard as { min_seq?: number }).min_seq ?? 0), ksv: ks.ksv, sign_keys: ks.keys.map((k) => ({ kid: k.kid, pub: k.pub, not_before: k.not_before, not_after: k.not_after })), revoked_kids: ks.revoked_kids ?? [],
      rid: dev.rid, dkid: dev.dkid, req_digest: dev.req_digest, source_url: sourceUrl(),
    };
    const dkid = b64u.decode(dev.dkid), chId = b64u.decode(sess.ch_id), reqDigest = b64u.decode(dev.req_digest), epoch = b64u.decode(s.epoch);
    const secret = randomBytes(32);
    const sealed = await sealTo(b64u.decode(dev.dpk), secret, enrollInfo(chId, dkid, reqDigest, epoch, sha256(utf8(canonicalize(body)))));
    const bundle = { ...body, challenge: { ch_id: sess.ch_id, enc: b64u.encode(sealed.enc), ct: b64u.encode(sealed.ct) } };
    const mac = crypto.createHmac('sha256', secret).update(concat(utf8('poms.monitor.v2.pop'), NUL, dkid, chId, reqDigest)).digest().subarray(0, 16);
    secret.fill(0);
    const text = JSON.stringify(bundle), fp = groupFingerprint(sha256(utf8(canonicalize(bundle))));
    await tx.query(`UPDATE monitor_enroll_sessions SET phase = 'approved', pop_expected = $2, bundle_fp = $3 WHERE id = $1`, [sess.id, b64u.encode(mac), fp]);
    await tx.query(`UPDATE monitor_devices SET bundle_gen = $2, bundle_issued_at = $3, approved_by_uid = $4, approved_at = $3 WHERE rid = $1`, [dev.rid, gen, new Date(x.now), o.by]);
    await patchState(tx, { gen }); await touchRegistry(tx, s);
    await logEvent(tx, 'bundle-issued', { id: sess.id.slice(0, 8), rid: dev.rid.slice(0, 6), gen }, o.by);
    return { session: sessionView((await loadSession(tx, id))!, x.now), bundle: text, bundleFingerprint: fp, deviceFingerprint: sess.device_fp, notAfter: isoSeconds(notAfterMs) };
  }));
}

export const codeOf = (pop: Uint8Array) => String(new DataView(pop.buffer, pop.byteOffset, 4).getUint32(0, false) % 100_000_000).padStart(8, '0');

/** Step 6: the administrator types the 8-digit code the phone shows (or an automated channel returns the full proof). Constant-time compare, three tries per session, one use. */
export async function confirmSession(pub: Publisher, id: string, o: { by: string; code?: unknown; pop?: unknown }): Promise<{ ok: true; devicesActive: number; seq: number | null } | { ok: false; attemptsLeft: number; locked: boolean }> {
  return pub.exclusive(true, async (x) => {
    const r = await withTx(pub.pool, async (tx) => {
      const s = (await readState(tx, true))!; guard(s);
      await expireSessionsTx(tx, x.now);
      const sess = await loadSession(tx, id); if (!sess) throw new MonitorRefusal('NOT_FOUND', 'الجلسة غير موجودة.', 404);
      if (sess.state !== 'open' || sess.phase !== 'approved' || !sess.pop_expected || !sess.device_rid) throw ref('الجلسة منتهية أو مستعملة أو غير جاهزة للتأكيد.');
      const expected = b64u.decode(sess.pop_expected);
      let given: Uint8Array | null = null;
      if (typeof o.pop === 'string') { try { given = b64u.decode(o.pop); } catch { given = null; } }
      let match = false;
      if (given && given.length === 16) match = equalBytes(given, expected);
      else if (typeof o.code === 'string' && /^\d{8}$/.test(o.code)) match = equalBytes(utf8(o.code), utf8(codeOf(expected)));
      if (!match) {
        const attempts = sess.attempts + 1, locked = attempts >= MAX_CODE_ATTEMPTS;
        await tx.query(`UPDATE monitor_enroll_sessions SET attempts = $2, state = $3, ended_at = $4 WHERE id = $1`, [sess.id, attempts, locked ? 'locked' : 'open', locked ? new Date(x.now) : null]);
        if (locked) {
          await tx.query(`UPDATE monitor_devices SET state = 'rejected', ended_at = $2, end_reason = 'locked-session' WHERE rid = $1 AND state = 'pending'`, [sess.device_rid, new Date(x.now)]);
          const streak = s.enroll_guard.locked_streak + 1;
          await patchState(tx, { enroll_guard: { ...s.enroll_guard, locked_streak: streak, blocked: streak >= MAX_LOCKED_STREAK } });
          await touchRegistry(tx, s);
        }
        await logEvent(tx, locked ? 'session-locked' : 'code-wrong', { id: sess.id.slice(0, 8), attempts }, o.by);
        return { ok: false as const, attemptsLeft: Math.max(0, MAX_CODE_ATTEMPTS - attempts), locked };
      }
      if ((await activeDevices(tx)).length >= MAX_ACTIVE_DEVICES) throw new MonitorRefusal('DEVICE_LIMIT', 'بلغ عدد الأجهزة الفعّالة الحد الأقصى (10).');
      await pub.activateInTx(tx, s, sess.device_rid, x.now, o.by);
      await tx.query(`UPDATE monitor_enroll_sessions SET state = 'used', ended_at = $2 WHERE id = $1`, [sess.id, new Date(x.now)]);
      return { ok: true as const };
    });
    if (!r.ok) return r;
    await pub.anchorSync();
    const out = await pub.publishAfterActivation(x);            // the new device is in the very next envelope (seq+1), published before anything else can be
    return { ok: true as const, devicesActive: (await activeDevices(pub.pool)).length, seq: out.seq ?? null };
  });
}

export async function cancelSession(pub: Publisher, id: string, by: string) {
  return pub.exclusive(true, async (x) => withTx(pub.pool, async (tx) => {
    const s = (await readState(tx, true))!;
    const sess = await loadSession(tx, id); if (!sess) throw new MonitorRefusal('NOT_FOUND', 'الجلسة غير موجودة.', 404);
    if (sess.state !== 'open') throw ref('الجلسة ليست مفتوحة.');
    await tx.query(`UPDATE monitor_enroll_sessions SET state = 'cancelled', ended_at = $2 WHERE id = $1`, [sess.id, new Date(x.now)]);
    if (sess.device_rid) { await tx.query(`UPDATE monitor_devices SET state = 'expired', ended_at = $2, ended_by_uid = $3, end_reason = 'cancelled' WHERE rid = $1 AND state = 'pending'`, [sess.device_rid, new Date(x.now), by]); await touchRegistry(tx, s); }
    await logEvent(tx, 'session-cancelled', { id: sess.id.slice(0, 8) }, by);
    return sessionView((await loadSession(tx, id))!, x.now);
  }));
}

/** The owner's explicit "allow enrolment again" after three locked sessions in a row. */
export async function unblockEnrollment(pub: Publisher, by: string) {
  return pub.exclusive(true, async () => withTx(pub.pool, async (tx) => {
    const s = (await readState(tx, true))!;
    await patchState(tx, { enroll_guard: { ...s.enroll_guard, locked_streak: 0, blocked: false } }); await logEvent(tx, 'enroll-unblocked', {}, by);
  }));
}
export { listDevices };
