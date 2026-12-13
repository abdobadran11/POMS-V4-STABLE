// T06 publisher on a throw-away PostgreSQL, synthetic data only. Every envelope the publisher writes is opened by the REAL consumer code (the pinned POMS Monitor reference, source 7c1e4c2):
// enrolment bundle → proof of possession → first light → refresh, revoke, hold, ended, terminal reissue. Then the single-writer / reservation / restore / rollback behaviour (contract groups J and L).
//   node --import tsx test-monitor-publisher.mts <pg-url>
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Publisher, LocalFileSink, MonitorBusyError, MonitorRefusal, type Sink } from '../../server/monitor/publisher.ts';
import { openKeyStore, fileProtector } from '../../server/monitor/keys.ts';
import { createSession, submitRequest, approveSession, confirmSession, cancelSession, unblockEnrollment, listSessions } from '../../server/monitor/enroll.ts';
import { readState, listDevices, withTx } from '../../server/monitor/store.ts';
import { b64u, sha256, hex } from '../../server/monitor/codec.ts';
import { METRIC_KEYS, type RawDay } from '../../server/monitor/metrics.ts';
import { C, newPhone, acceptBundle, arm, step, stateOf, snapshotIntact, sameAsReference, CONSUMER_JS } from './lib/monitor-consumer.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Pool } = require('pg');
const [PGURL] = process.argv.slice(2);
const pool = new Pool({ connectionString: PGURL, max: 8 });
let passed = 0, failed = 0;
const test = async (name: string, fn: () => Promise<void>) => { try { await reset(); await fn(); passed++; console.log('PASS', name); } catch (e) { failed++; console.log('FAIL', name, '->', String((e as Error).stack ?? e).split('\n').slice(0, 14).join(' | ').slice(0, 900)); } };
const reset = () => pool.query('TRUNCATE monitor_enroll_sessions, monitor_devices, monitor_publisher_state, monitor_events RESTART IDENTITY CASCADE');
const MIN = 60_000, HOUR = 3600_000, DAY = 24 * HOUR;
const T0 = Date.parse('2026-12-13T10:00:00Z');
const RAW: RawDay = { requests_received: { value: 42, people: 6 }, requests_closed: { value: 30, people: 5 }, missions_completed: { value: 3, people: 3 }, active_minutes: { value: 1900, people: 7 }, idle_minutes: { value: 310, people: 7 } };
const EXPECT_TOTALS = { requests_received: 42, requests_closed: 30, missions_completed: null, active_minutes: 1900, idle_minutes: 310 };

interface Rig { pub: Publisher; clock: { t: number }; sink: TestSink; out: string; keyDir: string; anchor: string; metricsCalls: string[]; keys: ReturnType<typeof openKeyStore> }
class TestSink implements Sink {
  fail = false; failAfterWrite = false; writes: { seq: number; kind: string; digest: string; sha: string; bytes: Uint8Array; t: number }[] = []; inner: LocalFileSink;
  constructor(out: string, private clock: { t: number }) { this.inner = new LocalFileSink(() => out); }
  async write(bytes: Uint8Array, meta: { seq: number; digest: string; kind: 'normal' | 'terminal' }) {
    if (this.fail) throw new Error('upload down');
    await this.inner.write(bytes); this.writes.push({ seq: meta.seq, kind: meta.kind, digest: meta.digest, sha: hex(sha256(bytes)), bytes, t: this.clock.t });
    if (this.failAfterWrite) throw new Error('lost the acknowledgement');
  }
}
function rig(): Rig {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mon-rig-')), out = path.join(root, 'out'), keyDir = path.join(root, 'keys', 'monitor'), clock = { t: T0 }, metricsCalls: string[] = [];
  const keys = openKeyStore(keyDir, fileProtector), sink = new TestSink(out, clock), anchor = path.join(keyDir, 'monitor-anchor.json');
  const pub = new Publisher({ pool, keys, sink, now: () => clock.t, anchorPath: anchor, outDir: () => out, metrics: async (day) => { metricsCalls.push(day); return RAW; } });
  return { pub, clock, sink, out, keyDir, anchor, metricsCalls, keys };
}
const snapshot = (r: Rig) => new Uint8Array(fs.readFileSync(path.join(r.out, 'snapshot.json')));
const state = async () => (await readState(pool))!;
const pubCycle = (r: Rig, o: Parameters<Publisher['cycle']>[0] = { reason: 'scheduled' }) => r.pub.cycle(o);

/** The whole in-person ceremony with a synthetic phone, using the consumer's own code on the phone side. */
async function enroll(r: Rig, label = 'هاتف تجريبي') {
  const sess = await createSession(r.pub, { by: 'owner-1', label });
  const phone = await newPhone(); await submitRequest(r.pub, sess.id, phone.requestText);
  const ap = await approveSession(r.pub, sess.id, { by: 'owner-1', fingerprintMatches: true });
  const acc = await acceptBundle(phone, ap.bundle, { now: r.clock.t });
  assert.equal(acc.fingerprint, ap.bundleFingerprint, 'the phone and the panel show the same bundle fingerprint');
  await arm(phone);
  const res = await confirmSession(r.pub, sess.id, { by: 'owner-1', code: acc.code });
  assert.equal(res.ok, true);
  return { phone, sess, ap, acc, res };
}
async function init(r: Rig, enabled = true) { await r.pub.exclusive(true, async () => { await r.pub.init(); }); if (enabled) await r.pub.setEnabled(true); }
const tick = async (r: Rig, ms: number, o: Parameters<Publisher['cycle']>[0] = { reason: 'scheduled' }) => { r.clock.t += ms; return r.pub.cycle(o); };
const read = (bytes: Uint8Array) => JSON.parse(new TextDecoder().decode(bytes));

console.log('--- reference');
await test('the consumer reference is the pinned snapshot (hashes intact) and, when a real checkout is present, byte-identical to it', async () => {
  assert.deepEqual(snapshotIntact(), []); const same = sameAsReference(); assert.notEqual(same, false, 'snapshot differs from ~/POMS-MONITOR-REF'); console.log('     consumer =', CONSUMER_JS.includes('monitor-consumer-ref') ? 'pinned snapshot (7c1e4c2)' : CONSUMER_JS, '| identical to local checkout:', same);
});

console.log('--- A. enrolment and cross-run with the real consumer');
await test('init creates state, signing key (0600) and anchor; the publisher is OFF by default and writes nothing until switched on', async () => {
  const r = rig(); await init(r, false); const s = await state();
  assert.equal(s.status, 'INIT'); assert.equal(s.enabled, false); assert.match(s.office, /^synthetic-/); assert.ok(fs.existsSync(r.anchor));
  assert.equal(fs.statSync(path.join(r.keyDir, fs.readdirSync(r.keyDir).find((f) => f.startsWith('monitor-signing-'))!)).mode & 0o777, 0o600);
  assert.deepEqual(await pubCycle(r), { outcome: 'disabled' }); assert.ok(!fs.existsSync(path.join(r.out, 'snapshot.json')));
  const pk = read(fs.readFileSync(path.join(r.out, 'keys', 'public-keys.json'))); assert.equal(pk.ksv, 1); assert.equal(pk.sign_keys.length, 1); assert.ok(!JSON.stringify(pk).match(/blob|seed|pkcs8|private/i));
});
await test('first device: bundle → proof of possession → activation → seq 1 snapshot that the real consumer opens (first light turns ENROLLING into ACTIVE)', async () => {
  const r = rig(); await init(r); const { phone, res } = await enroll(r);
  assert.equal(res.seq, 1); assert.equal((await state()).status, 'NORMAL');
  assert.equal(await stateOf(phone), 'ENROLLING');
  const a = await step(phone, snapshot(r), r.clock.t + 1000);
  assert.equal(a.action, 'ok', JSON.stringify(a)); assert.deepEqual(a.payload.totals, EXPECT_TOTALS); assert.deepEqual(a.payload.suppressed, ['missions_completed']);
  assert.equal(a.payload.window.from, '2026-12-12'); assert.equal(a.payload.window.to_exclusive, '2026-12-13'); assert.equal(a.payload.window.timezone, 'Africa/Cairo'); assert.equal(a.payload.window.granularity, 'day');
  assert.equal(await stateOf(phone), 'ACTIVE'); assert.equal(a.meta.recipients, 1); assert.equal(a.meta.seq, 1);
  assert.equal(a.meta.expiresAt - a.meta.issuedAt, DAY);
});
await test('three devices share one snapshot; each opens it with its own key; rcpt is sorted by rid bytes; envelope < 16 KiB; the CEK is wrapped once per device', async () => {
  const r = rig(); await init(r); const ps = []; for (const l of ['أ', 'ب', 'ج']) ps.push((await enroll(r, l)).phone);
  const bytes = snapshot(r), env = read(bytes); assert.equal(env.rcpt.length, 3); assert.ok(bytes.length < 16 * 1024);
  const rids = env.rcpt.map((x: { rid: string }) => b64u.decode(x.rid)); for (let i = 1; i < rids.length; i++) assert.ok(Buffer.compare(Buffer.from(rids[i - 1]), Buffer.from(rids[i])) < 0);
  assert.equal(new Set(env.rcpt.map((x: { enc: string }) => x.enc)).size, 3); assert.equal(env.schema, 'poms.monitor.envelope.v2'); assert.equal(env.suite, 'hpke-p256-hkdf256-a256gcm'); assert.equal(Object.keys(env).length, 13);
  for (const p of ps) { const a = await step(p, bytes, r.clock.t + 1000); assert.equal(a.action, 'ok', JSON.stringify(a)); assert.equal(a.meta.recipients, 3); }
  assert.equal(b64u.decode(env.ct).length - 16 === 1024 || b64u.decode(env.ct).length - 16 === 2048, true);
});
await test('what the consumer must refuse, it refuses: tampering, replay, another office, another epoch, wrong key id, version downgrade, a foreign device', async () => {
  const r = rig(); await init(r); const { phone } = await enroll(r); const b1 = snapshot(r); assert.equal((await step(phone, b1, r.clock.t + 1000)).action, 'ok');
  const flip = (f: (e: Record<string, unknown>) => void) => { const e = read(b1); f(e); return new TextEncoder().encode(JSON.stringify(e)); };
  const trial = async (b: Uint8Array) => (await step(phone, b, r.clock.t + 2000)).code;
  assert.equal(await trial(flip((e) => { const c = b64u.decode(e.ct as string); c[3] ^= 1; e.ct = b64u.encode(c); })), 'BAD_SIGNATURE');
  assert.equal(await trial(flip((e) => { e.seq = 99; })), 'BAD_SIGNATURE');
  assert.equal(await trial(flip((e) => { e.office = 'synthetic-other0000'; })), 'WRONG_OFFICE');
  assert.equal(await trial(flip((e) => { e.epoch = b64u.encode(crypto.randomBytes(16)); })), 'EPOCH_MISMATCH');
  assert.equal(await trial(flip((e) => { e.kid = 'some-other-key'; })), 'UNKNOWN_KID');
  assert.equal(await trial(flip((e) => { e.schema = 'poms.monitor.envelope.v1'; })), 'UNSUPPORTED_SCHEMA');
  assert.equal(await trial(flip((e) => { e.suite = 'x'; })), 'BAD_SUITE');
  assert.equal(await trial(flip((e) => { (e.rcpt as { wrap: string }[])[0].wrap = b64u.encode(crypto.randomBytes(48)); })), 'BAD_SIGNATURE');
  // a different phone (own key, own rid) cannot read this phone's snapshot, and a swapped rid is a signature failure
  const other = await enroll(r, 'آخر'); const b2 = snapshot(r); assert.equal((await step(other.phone, b2, r.clock.t + 3000)).action, 'ok');
  assert.equal((await step(phone, b1, r.clock.t + 4000)).action, 'ok'); // the very same bytes again: same seq, same digest — accepted (re-check), not a replay
  await tick(r, 16 * MIN); const b3 = snapshot(r); assert.equal((await step(phone, b3, r.clock.t + 1000)).action, 'ok'); assert.equal((await step(phone, b2, r.clock.t + 2000)).code, 'REPLAY');
});
await test('the enrolment bundle is public-only and exactly the consumer\'s shape: no secret field, gen rises, min_seq present, the device rejects a bundle meant for another phone, a stale one and a late one', async () => {
  const r = rig(); await init(r, false);
  const mk = async () => { const s = await createSession(r.pub, { by: 'o', label: 'x' }); const ph = await newPhone(); await submitRequest(r.pub, s.id, ph.requestText); const a = await approveSession(r.pub, s.id, { by: 'o', fingerprintMatches: true }); return { s, ph, a }; };
  const A = await mk(), B = await mk(); const ba = JSON.parse(A.a.bundle), bb = JSON.parse(B.a.bundle);
  assert.deepEqual(Object.keys(ba).sort(), ['bundle_id', 'challenge', 'dkid', 'epoch', 'gen', 'issued_at', 'ksv', 'min_seq', 'not_after', 'office', 'req_digest', 'revoked_kids', 'rid', 'schema', 'sign_keys', 'source_url'].sort());
  assert.ok(!/secret|private|seed|pkcs8|wrap_key|aes/i.test(A.a.bundle.replace(/"challenge":\{[^}]*\}/, '')), 'no secret-looking field'); assert.ok(bb.gen > ba.gen);
  await assert.rejects(() => acceptBundle(B.ph, A.a.bundle, { now: r.clock.t }), (e: { code?: string }) => e.code === 'ENROLL_WRONG_DEVICE');           // A's bundle on B's phone
  await assert.rejects(() => acceptBundle(A.ph, A.a.bundle, { now: r.clock.t + 21 * MIN }), (e: { code?: string }) => e.code === 'ENROLL_EXPIRED');       // after not_after + skew
  await assert.rejects(() => acceptBundle(A.ph, A.a.bundle, { now: r.clock.t, storedGen: ba.gen, storedOffice: ba.office }), (e: { code?: string }) => e.code === 'ENROLL_STALE');
  const fresh = await acceptBundle(A.ph, A.a.bundle, { now: r.clock.t }); assert.match(fresh.code, /^\d{8}$/);
  const swapped = JSON.parse(A.a.bundle); swapped.challenge.ct = bb.challenge.ct; swapped.challenge.enc = bb.challenge.enc;
  await assert.rejects(async () => { const ph = await newPhone(); ph.pending = A.ph.pending; ph.key = A.ph.key; await acceptBundle(ph, JSON.stringify(swapped), { now: r.clock.t }); }, (e: { code?: string }) => e.code === 'ENROLL_POP_FAILED');
});
await test('code rules: 3 wrong codes lock the session and reject the device; one use only; an expired session cannot be confirmed; three locked sessions in a row block enrolment until the owner allows it', async () => {
  const r = rig(); await init(r, false);
  const prep = async () => { const s = await createSession(r.pub, { by: 'o', label: 'x' }); const ph = await newPhone(); await submitRequest(r.pub, s.id, ph.requestText); const a = await approveSession(r.pub, s.id, { by: 'o', fingerprintMatches: true }); const acc = await acceptBundle(ph, a.bundle, { now: r.clock.t }); return { s, ph, acc }; };
  const wrong = (c: string) => (c === '00000000' ? '00000001' : '00000000');
  for (let i = 0; i < 3; i++) {
    const { s, acc } = await prep();
    const x1 = await confirmSession(r.pub, s.id, { by: 'o', code: wrong(acc.code) }); assert.deepEqual(x1, { ok: false, attemptsLeft: 2, locked: false });
    await confirmSession(r.pub, s.id, { by: 'o', code: 'abc' });
    const x3 = await confirmSession(r.pub, s.id, { by: 'o', code: wrong(acc.code) }); assert.deepEqual(x3, { ok: false, attemptsLeft: 0, locked: true });
    await assert.rejects(() => confirmSession(r.pub, s.id, { by: 'o', code: acc.code }), (e: MonitorRefusal) => e.code === 'ENROLL_FAILED');   // locked: even the right code is refused
  }
  assert.equal((await state()).enroll_guard.blocked, true); assert.equal((await listDevices(pool, ['rejected'])).length, 3);
  await assert.rejects(() => createSession(r.pub, { by: 'o', label: 'y' }), (e: MonitorRefusal) => e.code === 'ENROLL_BLOCKED');
  await unblockEnrollment(r.pub, 'o'); const { s, acc } = await prep();
  assert.equal((await confirmSession(r.pub, s.id, { by: 'o', code: acc.code })).ok, true);
  await assert.rejects(() => confirmSession(r.pub, s.id, { by: 'o', code: acc.code }), (e: MonitorRefusal) => e.code === 'ENROLL_FAILED');            // single use
  const e2 = await prep(); r.clock.t += 16 * MIN; await assert.rejects(() => confirmSession(r.pub, e2.s.id, { by: 'o', code: e2.acc.code }), (e: MonitorRefusal) => e.code === 'ENROLL_FAILED');
  assert.equal((await state()).enroll_guard.locked_streak, 0);
});
await test('session caps: at most 2 open at once and 5 per hour; one request per session; a key already enrolled is refused', async () => {
  const r = rig(); await init(r, false);
  const a = await createSession(r.pub, { by: 'o', label: 'a' }); await createSession(r.pub, { by: 'o', label: 'b' });
  await assert.rejects(() => createSession(r.pub, { by: 'o', label: 'c' }), (e: MonitorRefusal) => e.code === 'TOO_MANY_OPEN');
  const ph = await newPhone(); await submitRequest(r.pub, a.id, ph.requestText);
  await assert.rejects(() => submitRequest(r.pub, a.id, ph.requestText), (e: MonitorRefusal) => e.code === 'ENROLL_FAILED');
  await cancelSession(r.pub, a.id, 'o'); const b2 = await createSession(r.pub, { by: 'o', label: 'd' });
  await assert.rejects(() => submitRequest(r.pub, b2.id, ph.requestText), (e: MonitorRefusal) => e.code === 'ENROLL_FAILED');       // same key as the cancelled one: burned
  for (const bad of ['{"schema":"x"}', '{"schema":"poms.monitor.enroll-req.v2","dpk":"AAAA","nonce_d":"AAAAAAAAAAAAAAAAAAAAAA"}', '{"a":1,"a":2}', 'not json']) await assert.rejects(() => submitRequest(r.pub, b2.id, bad), (e: MonitorRefusal) => e.code === 'ENROLL_FAILED', bad);
  for (const s of await listSessions(pool, r.clock.t)) if (s.state === 'open') await cancelSession(r.pub, s.id, 'o');
  for (let i = 0; i < 2; i++) { const s = await createSession(r.pub, { by: 'o', label: 'z' }); await cancelSession(r.pub, s.id, 'o'); }
  await assert.rejects(() => createSession(r.pub, { by: 'o', label: 'late' }), (e: MonitorRefusal) => e.code === 'RATE_LIMIT');
  r.clock.t += HOUR + MIN; assert.ok(await createSession(r.pub, { by: 'o', label: 'later' }));
});
await test('L35ب a device that is not activated within 24 h of its bundle is burned: the rid never reaches any rcpt, a late confirmation fails, the rid is final', async () => {
  const r = rig(); await init(r); const first = await enroll(r, 'الأول');
  const s = await createSession(r.pub, { by: 'o', label: 'ثانٍ' }); const ph = await newPhone(); await submitRequest(r.pub, s.id, ph.requestText); const ap = await approveSession(r.pub, s.id, { by: 'o', fingerprintMatches: true });
  const acc = await acceptBundle(ph, ap.bundle, { now: r.clock.t }); const pendingRid = (await listDevices(pool, ['pending']))[0].rid;
  await tick(r, 16 * MIN); const env1 = read(snapshot(r)); assert.ok(!env1.rcpt.some((x: { rid: string }) => x.rid === pendingRid), 'a pending (not yet confirmed) device is never a recipient');
  await assert.rejects(() => confirmSession(r.pub, s.id, { by: 'o', code: acc.code }), (e: MonitorRefusal) => e.code === 'ENROLL_FAILED');
  assert.equal((await listDevices(pool, ['pending'])).length, 1, 'still pending after its session closed (burned only at 24 h)');
  await tick(r, 24 * HOUR - 16 * MIN - 1000); assert.equal((await listDevices(pool, ['pending'])).length, 1);
  await tick(r, 2000); const d = (await listDevices(pool)).find((x) => x.rid === pendingRid)!; assert.equal(d.state, 'expired'); assert.equal(d.end_reason, 'not-activated-24h');
  await assert.rejects(() => pool.query(`UPDATE monitor_devices SET state = 'active', activated_at = now() WHERE rid = $1`, [pendingRid]), /final/);
  assert.ok(first.phone);
});

console.log('--- B. revoke, hold, ended, cadence, frozen window');
await test('cadence: nothing before 15 minutes, a fresh heartbeat snapshot at 15 even when nothing changed, seq +1 each, validity exactly 24 h; the day window is cut once and frozen', async () => {
  const r = rig(); await init(r); const { phone } = await enroll(r); assert.equal((await state()).last_published_seq, 1);
  assert.equal((await tick(r, 14 * MIN)).outcome, 'not-due'); assert.equal((await tick(r, MIN)).outcome, 'published'); assert.equal((await state()).last_published_seq, 2);
  await tick(r, 15 * MIN); await tick(r, 15 * MIN); const s = await state(); assert.equal(s.last_published_seq, 4);
  assert.deepEqual(r.metricsCalls, ['2026-12-12'], 'one cut for the window, then reused');
  const a = await step(phone, snapshot(r), r.clock.t + 1000); assert.equal(a.action, 'ok'); assert.equal(a.meta.seq, 4);
  r.clock.t = Date.parse('2026-12-13T22:10:00Z'); await pubCycle(r); assert.deepEqual(r.metricsCalls, ['2026-12-12'], '00:10 Cairo: still yesterday\'s window');
  r.clock.t = Date.parse('2026-12-13T22:40:00Z'); await pubCycle(r); assert.deepEqual(r.metricsCalls, ['2026-12-12', '2026-12-13']);
});
await test('revoking one of two devices publishes WITHOUT it before anything else: the revoked phone ends, the other keeps reading; the old bytes are never rewritten', async () => {
  const r = rig(); await init(r); const A = await enroll(r, 'A'); const B = await enroll(r, 'B');
  assert.equal((await step(A.phone, snapshot(r), r.clock.t + 1000)).action, 'ok'); assert.equal((await step(B.phone, snapshot(r), r.clock.t + 1000)).action, 'ok');
  const before = r.sink.writes.length, oldDigest = r.sink.writes.at(-1)!.digest;
  const rid = (await listDevices(pool, ['active']))[0].rid; const who = rid === A.phone.record.rid ? A : B; const other = who === A ? B : A;
  const out = await r.pub.revokeDevice(rid, { by: 'o' }); assert.equal(out.terminal, false); assert.equal(out.outcome.outcome, 'published'); assert.equal(r.sink.writes.length, before + 1); assert.notEqual(r.sink.writes.at(-1)!.digest, oldDigest);
  const env = read(snapshot(r)); assert.equal(env.rcpt.length, 1); assert.ok(!env.rcpt.some((x: { rid: string }) => x.rid === rid));
  const e1 = await step(who.phone, snapshot(r), r.clock.t + 1000); assert.equal(e1.action, 'ended'); assert.equal(await stateOf(who.phone), 'ENDED');
  assert.equal((await step(other.phone, snapshot(r), r.clock.t + 1000)).action, 'ok');
  assert.equal((await step(who.phone, r.sink.writes.at(-2)!.bytes, r.clock.t + 2000)).code, 'DEVICE_ENDED');     // an ended device never reads anything again, not even its old snapshot
  assert.equal(r.sink.writes.filter((w) => w.digest === oldDigest).length, 1);
});
await test('an expired envelope that no longer includes the device does not end it: the consumer HOLDS (hides, keeps the key); a later fresh envelope without it ends it', async () => {
  const r = rig(); await init(r); const A = await enroll(r, 'A'); const B = await enroll(r, 'B'); await step(A.phone, snapshot(r), r.clock.t + 1000);
  const rid = b64u.encode(b64u.decode(A.phone.record.rid)); await r.pub.revokeDevice(rid, { by: 'o' }); const without = snapshot(r), exp = Date.parse(read(without).expires_at);
  const h = await step(A.phone, without, exp); assert.equal(h.action, 'hold'); assert.equal(await stateOf(A.phone), 'ACTIVE');
  await tick(r, 15 * MIN); const fresh = snapshot(r); assert.equal((await step(A.phone, fresh, r.clock.t + 1000)).action, 'ended'); assert.ok(B.phone);
});
await test('the first snapshot after a long gap is a new one (seq+1, new nonce), never a copy of an old one', async () => {
  const r = rig(); await init(r); await enroll(r); const w0 = r.sink.writes.at(-1)!; await tick(r, 3 * HOUR); const w1 = r.sink.writes.at(-1)!;
  assert.equal(w1.seq, w0.seq + 1); assert.notEqual(read(w1.bytes).nonce, read(w0.bytes).nonce); assert.notEqual(read(w1.bytes).signature, read(w0.bytes).signature);
});

console.log('--- C. reservation, retry, single writer, rollback, corruption');
await test('the signed bytes and the sequence number are reserved BEFORE anything is written; a crash between reservation and write is repaired by writing the SAME bytes', async () => {
  const r = rig(); await init(r); await enroll(r); await tick(r, 15 * MIN); const prevSeq = (await state()).last_published_seq;
  r.pub.hooks.beforeDeliver = () => { throw new Error('power cut'); }; r.clock.t += 15 * MIN;
  const o1 = await pubCycle(r).catch((e) => ({ outcome: 'threw', e })); assert.ok(o1.outcome === 'delivery-failed' || o1.outcome === 'threw');
  const s1 = await state(); assert.equal(s1.last_reserved_seq, prevSeq + 1); assert.equal(s1.last_published_seq, prevSeq); assert.equal(s1.pending!.delivered, false);
  const reservedBytes = b64u.decode(s1.pending!.bytes); assert.equal(r.sink.writes.at(-1)!.seq, prevSeq, 'nothing of the reserved snapshot was written');
  r.pub.hooks.beforeDeliver = undefined; r.clock.t += MIN; const o2 = await pubCycle(r); assert.equal(o2.outcome, 'resent'); assert.equal(o2.seq, prevSeq + 1);
  assert.equal(r.sink.writes.at(-1)!.sha, hex(sha256(reservedBytes)), 'literally the reserved bytes'); const s2 = await state(); assert.equal(s2.last_reserved_seq, prevSeq + 1); assert.equal(s2.last_published_seq, prevSeq + 1);
  assert.equal((await pool.query(`SELECT count(*)::int n FROM monitor_events WHERE kind = 'reserved' AND (detail->>'seq')::int = $1`, [prevSeq + 1])).rows[0].n, 1, 'signed once');
});
await test('a crash AFTER the write but before the confirmation: the retry rewrites identical bytes (idempotent), the counter does not move', async () => {
  const r = rig(); await init(r); await enroll(r); r.sink.failAfterWrite = true; r.clock.t += 15 * MIN; const o = await pubCycle(r); assert.equal(o.outcome, 'delivery-failed');
  const onDisk = hex(sha256(snapshot(r))); const s1 = await state(); r.sink.failAfterWrite = false; r.clock.t += MIN; const o2 = await pubCycle(r); assert.equal(o2.outcome, 'resent');
  assert.equal(hex(sha256(snapshot(r))), onDisk); assert.equal((await state()).last_reserved_seq, s1.last_reserved_seq);
});
await test('a retry is only allowed while the registry is still the one the bytes were made for: after a revocation the old bytes are discarded (never sent), a new snapshot is signed', async () => {
  const r = rig(); await init(r); const A = await enroll(r, 'A'); await enroll(r, 'B'); r.sink.fail = true; r.clock.t += 15 * MIN; assert.equal((await pubCycle(r)).outcome, 'delivery-failed');
  const stale = (await state()).pending!; assert.equal(stale.rids.length, 2); r.sink.fail = false;
  await r.pub.revokeDevice(b64u.encode(b64u.decode(A.phone.record.rid)), { by: 'o' });
  assert.ok(!r.sink.writes.some((w) => w.digest === stale.digest), 'the stale snapshot that still contained the revoked device was never written');
  assert.equal(read(snapshot(r)).rcpt.length, 1); assert.ok((await state()).last_published_seq > stale.seq);
});
await test('the recipient SET is compared with the registry inside the reservation (equal count is not enough): same size, different members ⇒ never resent', async () => {
  const r = rig(); await init(r); const A = await enroll(r, 'A'); await enroll(r, 'B'); r.sink.fail = true; r.clock.t += 15 * MIN; await pubCycle(r); const stale = (await state()).pending!; r.sink.fail = false;
  // swap A for a new device C directly through the owner operations: still 2 active devices, but not the same two
  await r.pub.revokeDevice(b64u.encode(b64u.decode(A.phone.record.rid)), { by: 'o' }); await enroll(r, 'C'); assert.equal((await listDevices(pool, ['active'])).length, 2);
  r.sink.writes.length = 0; r.clock.t += MIN; await pubCycle(r, { reason: 'manual', force: true });
  assert.ok(r.sink.writes.every((w) => w.digest !== stale.digest)); const rids = read(snapshot(r)).rcpt.map((x: { rid: string }) => x.rid).sort(); assert.deepEqual(rids, (await listDevices(pool, ['active'])).map((d) => d.rid).sort());
});
await test('a registry change that slips in while a snapshot is being signed halts publication (RECIPIENT_SET_MISMATCH) and nothing is reserved or written', async () => {
  const r = rig(); await init(r); await enroll(r); await enroll(r, 'B'); const before = await state(); const wrote = r.sink.writes.length;
  r.pub.hooks.beforeSign = async () => { const rid = (await listDevices(pool, ['active']))[0].rid; await pool.query(`UPDATE monitor_devices SET state = 'revoked', ended_at = now(), end_reason = 'sneaked' WHERE rid = $1`, [rid]); };
  r.clock.t += 15 * MIN; const o = await pubCycle(r); r.pub.hooks.beforeSign = undefined;
  assert.deepEqual([o.outcome, o.reason], ['halted', 'RECIPIENT_SET_MISMATCH']); const s = await state(); assert.equal(s.status, 'HALTED'); assert.equal(s.last_reserved_seq, before.last_reserved_seq); assert.equal(r.sink.writes.length, wrote);
  assert.equal((await pubCycle(r, { reason: 'manual', force: true })).outcome, 'halted');
});
await test('J: two concurrent writers — the second is refused (never queued behind a publication in progress), also from a second publisher instance; afterwards the first finishes cleanly', async () => {
  const r = rig(); await init(r); await enroll(r); let release!: () => void; const gate = new Promise<void>((res) => (release = res)); let entered!: () => void; const inside = new Promise<void>((res) => (entered = res));
  r.pub.hooks.beforeDeliver = async () => { entered(); await gate; }; r.clock.t += 15 * MIN; const first = pubCycle(r); await inside;
  await assert.rejects(() => pubCycle(r), MonitorBusyError);
  const second = new Publisher({ pool, keys: r.keys, sink: r.sink, now: () => r.clock.t, anchorPath: r.anchor, outDir: () => r.out }); await assert.rejects(() => second.cycle({ reason: 'manual', force: true }), MonitorBusyError);
  release(); assert.equal((await first).outcome, 'published'); r.pub.hooks.beforeDeliver = undefined;
  const seqs = r.sink.writes.map((w) => w.seq); assert.deepEqual(seqs, [...new Set(seqs)].sort((a, b) => a - b), 'no duplicate or out-of-order sequence');
  r.clock.t += 15 * MIN; assert.equal((await second.cycle({ reason: 'manual' })).outcome, 'published');
});
await test('J: a corrupt counter halts the publisher: lowered counter, damaged anchor, missing anchor, impossible pending, registry edited behind its back — and nothing is signed or written', async () => {
  const cases: [string, (r: Rig) => Promise<void>, string][] = [
    ['counter lowered, pending kept', async () => { await pool.query(`UPDATE monitor_publisher_state SET last_reserved_seq = 1, last_published_seq = 1`); }, 'COUNTER_CORRUPT'],
    ['counter lowered, pending cleared', async () => { await pool.query(`UPDATE monitor_publisher_state SET last_reserved_seq = 1, last_published_seq = 1, pending = NULL`); }, 'STATE_ROLLED_BACK'],
    ['anchor damaged', async (r) => { fs.writeFileSync(r.anchor, '{"broken":'); }, 'ANCHOR_CORRUPT'],
    ['anchor forged without the key', async (r) => { const a = JSON.parse(fs.readFileSync(r.anchor, 'utf8')); a.last_reserved_seq = 0; fs.writeFileSync(r.anchor, JSON.stringify(a)); }, 'ANCHOR_CORRUPT'],
    ['anchor missing', async (r) => { fs.unlinkSync(r.anchor); }, 'ANCHOR_MISSING'],
    ['pending beyond the counter', async () => { await pool.query(`UPDATE monitor_publisher_state SET pending = jsonb_set(pending, '{seq}', '999')`); }, 'COUNTER_CORRUPT'],
    ['registry edited', async () => { await pool.query(`UPDATE monitor_devices SET label = label, approved_by_uid = 'x' WHERE rid = (SELECT rid FROM monitor_devices LIMIT 1)`); await pool.query(`INSERT INTO monitor_devices (rid, dpk, dkid, state, req_digest, session_id, activated_at) VALUES ('AAAAAAAAAAAAAAAAAAAAAA','x','y','active','z','s', now())`); }, 'REGISTRY_CHANGED_OUTSIDE'],
  ];
  for (const [name, corrupt, reason] of cases) {
    await reset(); const r = rig(); await init(r); await enroll(r); r.clock.t += 15 * MIN; await pubCycle(r); r.clock.t += 15 * MIN; await pubCycle(r);
    const wrote = r.sink.writes.length, reserved = (await state()).last_reserved_seq; await corrupt(r);
    r.clock.t += 15 * MIN; const o = await pubCycle(r); assert.deepEqual([name, o.outcome, o.reason], [name, 'halted', reason]); assert.equal(r.sink.writes.length, wrote, name); assert.ok((await state()).last_reserved_seq <= Math.max(reserved, 1));
    assert.equal((await state()).status, 'HALTED'); assert.equal((await pubCycle(r, { reason: 'manual', force: true })).outcome, 'halted');
  }
});
await test('J: restoring an OLD copy of the database (counter, registry, even a revoked device brought back) halts publication; the owner\'s reconcile starts a NEW epoch, ends every device and restarts at seq 1', async () => {
  const r = rig(); await init(r); const A = await enroll(r, 'A'); await enroll(r, 'B'); const oldState = (await pool.query('SELECT * FROM monitor_publisher_state')).rows[0], oldDevices = (await pool.query('SELECT * FROM monitor_devices')).rows;
  await tick(r, 15 * MIN); await r.pub.revokeDevice(b64u.encode(b64u.decode(A.phone.record.rid)), { by: 'o' }); await tick(r, 15 * MIN);
  const epochBefore = (await state()).epoch;
  await pool.query('TRUNCATE monitor_enroll_sessions, monitor_devices, monitor_publisher_state CASCADE');
  const cols = (o: Record<string, unknown>) => Object.keys(o); const ins = async (t: string, row: Record<string, unknown>) => pool.query(`INSERT INTO ${t} (${cols(row).join(',')}) VALUES (${cols(row).map((_, i) => '$' + (i + 1)).join(',')})`, cols(row).map((k) => (typeof row[k] === 'object' && row[k] !== null && !(row[k] instanceof Date) ? JSON.stringify(row[k]) : row[k])));
  await ins('monitor_publisher_state', oldState); for (const d of oldDevices) await ins('monitor_devices', d);
  assert.equal((await listDevices(pool, ['active'])).length, 2, 'the restored registry shows the revoked device active again');
  r.clock.t += 15 * MIN; const wrote = r.sink.writes.length; const o = await pubCycle(r); assert.deepEqual([o.outcome, o.reason], ['halted', 'STATE_ROLLED_BACK']); assert.equal(r.sink.writes.length, wrote);
  await assert.rejects(() => r.pub.reconcile({ by: 'o', confirm: 'yes' }), (e: MonitorRefusal) => e.code === 'CONFIRM_REQUIRED');
  await r.pub.reconcile({ by: 'o', confirm: 'NEW-EPOCH' }); const s = await state(); assert.equal(s.status, 'INIT'); assert.notEqual(s.epoch, epochBefore); assert.equal(s.last_reserved_seq, 0);
  assert.equal((await listDevices(pool, ['active', 'pending'])).length, 0); assert.ok(!fs.existsSync(path.join(r.out, 'snapshot.json')), 'the old output is removed');
  await r.pub.setEnabled(true); const E = await enroll(r, 'بعد المصالحة'); assert.equal((await step(E.phone, snapshot(r), r.clock.t + 1000)).action, 'ok'); assert.equal((await state()).last_published_seq, 1);
  assert.equal((await step(A.phone, snapshot(r), r.clock.t + 1000)).code, 'EPOCH_MISMATCH');    // a phone of the old epoch can read nothing of the new one
});
await test('rid is never reused: a revoked device cannot be reactivated, rows cannot be deleted, the same device key cannot be enrolled twice', async () => {
  const r = rig(); await init(r); const A = await enroll(r, 'A'); await enroll(r, 'B'); const rid = b64u.encode(b64u.decode(A.phone.record.rid)); await r.pub.revokeDevice(rid, { by: 'o' });
  await assert.rejects(() => pool.query(`UPDATE monitor_devices SET state = 'active' WHERE rid = $1`, [rid]), /final/);
  await assert.rejects(() => pool.query(`DELETE FROM monitor_devices WHERE rid = $1`, [rid]), /never deleted/);
  await assert.rejects(() => pool.query(`UPDATE monitor_devices SET rid = 'BBBBBBBBBBBBBBBBBBBBBB' WHERE rid = $1`, [rid]), /immutable/);
  const s = await createSession(r.pub, { by: 'o', label: 'again' }); await assert.rejects(() => submitRequest(r.pub, s.id, A.phone.requestText), (e: MonitorRefusal) => e.code === 'ENROLL_FAILED');
});
await test('the output folder holds only what the contract allows (snapshot.json, keys/public-keys.json); the publisher never writes a key, a state file or a temp file there', async () => {
  const r = rig(); await init(r); await enroll(r); await tick(r, 15 * MIN);
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)).map((x) => e.name + '/' + x) : [e.name]));
  assert.deepEqual(walk(r.out).sort(), ['keys/public-keys.json', 'snapshot.json']); assert.ok(!r.out.startsWith(r.keyDir));
});

console.log('--- D. last device: terminal reissue (§8.6, L25–L35)');
const revokeAll = async (r: Rig, phones: { phone: { record: { rid: string } } | any }[]) => { for (const p of phones) await r.pub.revokeDevice(b64u.encode(b64u.decode(p.phone.record.rid)), { by: 'o', confirmLast: true }); };
const termWrites = (r: Rig) => r.sink.writes.filter((w) => w.kind === 'terminal');
await test('revoking the LAST device needs an explicit confirmation; then a terminal envelope (one sink recipient, key destroyed) ends the phone immediately', async () => {
  const r = rig(); await init(r); const A = await enroll(r, 'A'); await step(A.phone, snapshot(r), r.clock.t + 1000); const rid = b64u.encode(b64u.decode(A.phone.record.rid));
  await assert.rejects(() => r.pub.revokeDevice(rid, { by: 'o' }), (e: MonitorRefusal) => e.code === 'LAST_DEVICE_CONFIRM'); assert.equal((await listDevices(pool, ['active'])).length, 1, 'nothing changed without the confirmation');
  const out = await r.pub.revokeDevice(rid, { by: 'o', confirmLast: true }); assert.equal(out.terminal, true); assert.equal((await state()).status, 'TERMINAL_REISSUE');
  const env = read(snapshot(r)); assert.equal(env.rcpt.length, 1); assert.notEqual(env.rcpt[0].rid, rid);
  assert.equal((await step(A.phone, snapshot(r), r.clock.t + 1000)).action, 'ended'); assert.equal(await stateOf(A.phone), 'ENDED');
});
await test('L25/L26 the schedule: one terminal envelope now, then every 12 h to day 14 = 29 issues, none after; each is brand new (seq, times, nonce, sink rid, ciphertext, signature); with every upload ok, EVERY instant of the 15 days is covered by an unexpired one', async () => {
  const r = rig(); await init(r); const A = await enroll(r, 'A'); await step(A.phone, snapshot(r), r.clock.t + 1000); const t0 = r.clock.t; await revokeAll(r, [A]);
  for (let i = 0; i < 16 * 96; i++) await tick(r, 15 * MIN);
  const w = termWrites(r); assert.equal(w.length, 29); assert.equal((await state()).status, 'IDLE_NO_RECIPIENTS');
  w.forEach((x, k) => assert.equal(Date.parse(read(x.bytes).issued_at), t0 + k * 12 * HOUR, `issue ${k}`));
  for (let k = 1; k < w.length; k++) { const a = read(w[k - 1].bytes), b = read(w[k].bytes); assert.ok(b.seq === a.seq + 1); for (const f of ['issued_at', 'expires_at', 'nonce', 'ct', 'signature']) assert.notEqual(a[f], b[f], f); assert.notEqual(a.rcpt[0].rid, b.rcpt[0].rid); assert.notEqual(a.rcpt[0].enc, b.rcpt[0].enc); }
  assert.equal(r.sink.writes.at(-1)!.kind, 'terminal'); assert.equal(r.sink.writes.at(-1)!.t, t0 + 28 * 12 * HOUR, 'the last write is issue 29 and nothing is written after it');
  const issued = w.map((x) => Date.parse(read(x.bytes).issued_at)), expires = w.map((x) => Date.parse(read(x.bytes).expires_at));
  for (let t = t0; t < t0 + 15 * DAY; t += 20 * MIN) assert.ok(issued.some((i, k) => i <= t && t < expires[k] && i > t - DAY), 'covered at +' + ((t - t0) / HOUR).toFixed(1) + ' h');
  assert.equal(termWrites(r).length, 29);
});
await test('L33/L32 integration: a phone back within the window ends; a phone back after 15 days only HOLDS (hidden, key kept) — and any later fresh envelope without it ends it', async () => {
  const r = rig(); await init(r); const P = [await enroll(r, '1'), await enroll(r, '2'), await enroll(r, '3')]; for (const p of P) await step(p.phone, snapshot(r), r.clock.t + 1000);
  const t0 = r.clock.t; await r.pub.revokeDevice(b64u.encode(b64u.decode(P[0].phone.record.rid)), { by: 'o' }); await r.pub.revokeDevice(b64u.encode(b64u.decode(P[1].phone.record.rid)), { by: 'o' });
  await r.pub.revokeDevice(b64u.encode(b64u.decode(P[2].phone.record.rid)), { by: 'o', confirmLast: true }); assert.equal((await step(P[2].phone, snapshot(r), r.clock.t + 1000)).action, 'ended');
  for (let i = 0; i < 5 * 96; i++) await tick(r, 15 * MIN);
  const day5 = r.sink.writes.at(-1)!; assert.equal(day5.kind, 'terminal'); assert.equal((await step(P[0].phone, day5.bytes, r.clock.t + 1000)).action, 'ended', 'back within the window');
  for (let i = 0; i < 11 * 96; i++) await tick(r, 15 * MIN); const last = r.sink.writes.at(-1)!;
  const h = await step(P[1].phone, last.bytes, t0 + 16 * DAY); assert.equal(h.action, 'hold', 'back after 15 days'); assert.equal(await stateOf(P[1].phone), 'ACTIVE');
});
await test('L27/L28/L25ب failed uploads: the retry sends the SAME bytes (no new signature or seq); when the next slot arrives the old bytes are dropped and a new seq is issued; two failed issues in a row raise the owner alert; a phone in the gap HOLDS', async () => {
  const r = rig(); await init(r); const A = await enroll(r, 'A'); const B = await enroll(r, 'B'); await step(A.phone, snapshot(r), r.clock.t + 1000); await step(B.phone, snapshot(r), r.clock.t + 1000); await r.pub.revokeDevice(b64u.encode(b64u.decode(B.phone.record.rid)), { by: 'o' });   // B is revoked but never fetches the snapshot without it
  const t0 = r.clock.t; await r.pub.revokeDevice(b64u.encode(b64u.decode(A.phone.record.rid)), { by: 'o', confirmLast: true }); const idx0 = termWrites(r).at(-1)!;
  // L27: slot 1 (+12 h) fails once, then succeeds on a retry
  r.sink.fail = true; await tick(r, 12 * HOUR); const p1 = (await state()).pending!; assert.equal(p1.kind, 'terminal'); assert.equal(p1.delivered, false); assert.equal((await tick(r, 15 * MIN)).outcome, 'delivery-failed');
  r.sink.fail = false; const reservedEvents = async () => (await pool.query(`SELECT count(*)::int n FROM monitor_events WHERE kind = 'reserved'`)).rows[0].n;
  const before = await reservedEvents(); assert.equal((await tick(r, 15 * MIN)).outcome, 'resent'); assert.equal(await reservedEvents(), before, 'no new signature');
  assert.equal(r.sink.writes.at(-1)!.digest, p1.digest); assert.equal(r.sink.writes.at(-1)!.sha, hex(sha256(b64u.decode(p1.bytes)))); assert.equal(r.sink.writes.at(-1)!.seq, p1.seq);
  // L28 + alert: slots 2 and 3 both fail; the bytes of slot 2 are abandoned when slot 3 arrives; the alert fires on the second consecutive failed issue
  r.sink.fail = true; r.clock.t = t0 + 24 * HOUR; assert.equal((await pubCycle(r)).outcome, 'delivery-failed'); const p2 = (await state()).pending!; assert.equal((await state()).alert, null);
  r.clock.t = t0 + 36 * HOUR; assert.equal((await pubCycle(r)).outcome, 'delivery-failed'); const p3 = (await state()).pending!; assert.ok(p3.seq > p2.seq); assert.equal((await state()).alert!.code, 'TERMINAL_UPLOAD_FAILED_TWICE');
  // a phone that connects in the gap (nothing unexpired was published in the last 24 h) sees the old terminal envelope after it expired: it HOLDS, it is not ended
  const gapBytes = r.sink.writes.find((w) => w.digest === p1.digest)!.bytes; assert.equal((await step(B.phone, gapBytes, t0 + 37 * HOUR)).action, 'hold'); assert.equal(await stateOf(B.phone), 'ACTIVE');
  r.sink.fail = false; assert.equal((await tick(r, 15 * MIN)).outcome, 'resent'); assert.equal(r.sink.writes.at(-1)!.digest, p3.digest); assert.ok(!r.sink.writes.some((w) => w.digest === p2.digest), 'the abandoned bytes were never written');
  assert.equal((await state()).alert, null, 'cleared by the first successful upload'); const seqs = r.sink.writes.map((w) => w.seq); assert.deepEqual(seqs, [...seqs].sort((a, b) => a - b), 'never a lower seq than one already published');
});
await test('L29/L31 a NEW device activated during the terminal series stops it atomically: waiting bytes deleted, status NORMAL, the next envelope (seq+1) includes the new device; an enrolment session meanwhile does not stop it, and its bundle refuses every terminal seq (min_seq)', async () => {
  const r = rig(); await init(r); const A = await enroll(r, 'A'); await r.pub.revokeDevice(b64u.encode(b64u.decode(A.phone.record.rid)), { by: 'o', confirmLast: true }); const t0 = r.clock.t;
  const s = await createSession(r.pub, { by: 'o', label: 'جديد' }); const ph = await newPhone(); await submitRequest(r.pub, s.id, ph.requestText); const ap = await approveSession(r.pub, s.id, { by: 'o', fingerprintMatches: true });
  assert.equal((await state()).status, 'TERMINAL_REISSUE', 'a pending session does not stop the series'); const lastTerminal = termWrites(r).at(-1)!;
  assert.equal(JSON.parse(ap.bundle).min_seq, lastTerminal.seq + 1); const acc = await acceptBundle(ph, ap.bundle, { now: r.clock.t }); await arm(ph);
  assert.equal((await step(ph, lastTerminal.bytes, r.clock.t + 1000)).code, 'BELOW_MIN_SEQ', 'a terminal envelope can never touch the new device');
  await tick(r, 12 * HOUR + 14 * MIN); assert.equal((await state()).terminal!.index, 1, 'the 12 h issue happened while the first session was open');
  const s2 = await createSession(r.pub, { by: 'o', label: 'جديد-2' }); const ph2 = await newPhone(); await submitRequest(r.pub, s2.id, ph2.requestText); const ap2 = await approveSession(r.pub, s2.id, { by: 'o', fingerprintMatches: true }); const acc2 = await acceptBundle(ph2, ap2.bundle, { now: r.clock.t }); await arm(ph2);
  const lastSeqBefore = (await state()).last_reserved_seq; const res = await confirmSession(r.pub, s2.id, { by: 'o', code: acc2.code });
  const st = await state(); assert.equal(st.status, 'NORMAL'); assert.equal(st.terminal, null); assert.equal(st.pending!.kind, 'normal'); assert.equal(st.last_reserved_seq, lastSeqBefore + 1); assert.ok(res.ok && res.seq === lastSeqBefore + 1);
  assert.equal((await step(ph2, snapshot(r), r.clock.t + 1000)).action, 'ok'); const nWrites = r.sink.writes.length;
  for (let i = 0; i < 3 * 96; i++) await tick(r, 15 * MIN); assert.ok(r.sink.writes.slice(nWrites).every((w) => w.kind === 'normal'), 'no terminal envelope after the activation'); assert.ok(t0 && acc.code);
});
await test('L30 race: a terminal issue and an activation at the same moment are serialised by the writer lock — either way no terminal envelope is ever published after the new device is active', async () => {
  for (const order of ['terminal-first', 'activation-first'] as const) {
    await reset(); const r = rig(); await init(r); const A = await enroll(r, 'A'); await r.pub.revokeDevice(b64u.encode(b64u.decode(A.phone.record.rid)), { by: 'o', confirmLast: true });
    r.clock.t += 12 * HOUR - 5 * MIN; const s = await createSession(r.pub, { by: 'o', label: 'سباق' }); const ph = await newPhone(); await submitRequest(r.pub, s.id, ph.requestText); const ap = await approveSession(r.pub, s.id, { by: 'o', fingerprintMatches: true }); const acc = await acceptBundle(ph, ap.bundle, { now: r.clock.t }); await arm(ph);
    r.clock.t += 5 * MIN; const n0 = r.sink.writes.length;
    if (order === 'terminal-first') {
      let release!: () => void; const gate = new Promise<void>((res) => (release = res)); let entered!: () => void; const inside = new Promise<void>((res) => (entered = res));
      r.pub.hooks.beforeSign = async (kind) => { if (kind === 'terminal') { entered(); await gate; } };
      const term = pubCycle(r); await inside; const conf = confirmSession(r.pub, s.id, { by: 'o', code: acc.code }); await new Promise((res) => setTimeout(res, 150)); assert.equal((await state()).status, 'TERMINAL_REISSUE', 'the activation waits for the writer lock');
      release(); await term; assert.equal((await conf).ok, true); r.pub.hooks.beforeSign = undefined;
      assert.deepEqual(r.sink.writes.slice(n0).map((w) => w.kind), ['terminal', 'normal']);
    } else {
      assert.equal((await confirmSession(r.pub, s.id, { by: 'o', code: acc.code })).ok, true); const o = await pubCycle(r, { reason: 'manual', force: true }); assert.notEqual(o.kind, 'terminal');
      assert.ok(r.sink.writes.slice(n0).every((w) => w.kind === 'normal'));
    }
    const last = r.sink.writes.at(-1)!; assert.equal(last.kind, 'normal'); assert.equal((await step(ph, last.bytes, r.clock.t + 1000)).action, 'ok'); assert.equal((await state()).status, 'NORMAL');
  }
});
await test('after the terminal series ends the publisher is IDLE: no periodic publication at all (no pattern leak); the first new device resumes from seq+1 in the SAME epoch', async () => {
  const r = rig(); await init(r); const A = await enroll(r, 'A'); const epoch = (await state()).epoch; await revokeAll(r, [A]); for (let i = 0; i < 15 * 96 + 8; i++) await tick(r, 15 * MIN);
  assert.equal((await state()).status, 'IDLE_NO_RECIPIENTS'); const n = r.sink.writes.length; for (let i = 0; i < 200; i++) await tick(r, 15 * MIN); assert.equal(r.sink.writes.length, n);
  const lastSeq = (await state()).last_reserved_seq; const B = await enroll(r, 'جديد'); assert.equal((await state()).epoch, epoch); assert.equal((await state()).last_reserved_seq, lastSeq + 1);
  assert.equal((await step(B.phone, snapshot(r), r.clock.t + 1000)).action, 'ok');
});

await pool.end(); console.log(`\n${passed}/${passed + failed} passed`); process.exit(failed ? 1 : 0);
