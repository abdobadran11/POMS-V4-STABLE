// Test harness that drives the REAL consumer code (POMS Monitor, tested source 7c1e4c2) against the publisher's output.
// Default: the pinned snapshot in tests/monitor-consumer-ref (hashes in its SHA256SUMS, so CI needs no access to the private consumer repository).
// POMS_MONITOR_CONSUMER=/path/to/POMS-Monitor/app/js overrides it (e.g. ~/POMS-MONITOR-REF/app/js), `sameAsReference()` tells whether the two are byte-identical.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SNAPSHOT_ROOT = path.resolve(HERE, '../../monitor-consumer-ref');
export const CONSUMER_JS = path.resolve(process.env.POMS_MONITOR_CONSUMER || path.join(SNAPSHOT_ROOT, 'app/js'));
const load = (f) => import(pathToFileURL(path.join(CONSUMER_JS, f)).href);
export const C = {
  envelope: await load('envelope.js'), device: await load('device.js'), suite: await load('hpke-suite.js'), b64u: await load('b64u.js'),
  codes: await load('codes.js'), flow: await load('flow.js'), store: await load('store.js'), enrollClock: await load('enroll-clock.js'),
};

/** The pinned snapshot still matches its recorded hashes (nobody edited the reference). */
export function snapshotIntact() {
  const bad = [];
  for (const line of fs.readFileSync(path.join(SNAPSHOT_ROOT, 'SHA256SUMS'), 'utf8').split('\n').filter(Boolean)) {
    const [h, f] = line.trim().split(/\s+/);
    const got = crypto.createHash('sha256').update(fs.readFileSync(path.join(SNAPSHOT_ROOT, f))).digest('hex');
    if (got !== h) bad.push(f);
  }
  return bad;
}
/** When a real checkout of the consumer repository is at hand: is the snapshot byte-identical to it? (null = no checkout) */
export function sameAsReference(refRoot = path.join(process.env.HOME || '', 'POMS-MONITOR-REF')) {
  const dir = path.join(refRoot, 'app/js'); if (!fs.existsSync(dir)) return null;
  return fs.readdirSync(path.join(SNAPSHOT_ROOT, 'app/js')).every((f) => fs.existsSync(path.join(dir, f)) && fs.readFileSync(path.join(dir, f)).equals(fs.readFileSync(path.join(SNAPSHOT_ROOT, 'app/js', f))));
}

/** A synthetic "phone": an HPKE key pair and a pending enrollment request, all in memory. */
/** @returns {Promise<any>} */
export async function newPhone() {
  const key = await C.device.createDeviceKey();   // private key is extractable here only because it never leaves memory
  const req = await C.device.buildRequest(key.dpk);
  return { key, dpk: key.dpk, dkid: key.dkid, request: req.request, requestText: req.text, requestDigest: req.digest, pending: { dkid: key.dkid, digest: req.digest }, pair: null, record: null, state: 'NEW' };
}
const b64 = C.b64u;
/** Device side of the ceremony: parse + check the bundle, prove possession, build the ENROLLING record and the consumer's trust. Returns the 8-digit code the administrator types. */
/** @returns {Promise<any>} */
export async function acceptBundle(phone, bundleText, { now = Date.now(), storedGen = 0, storedOffice = null } = {}) {
  const b = C.device.parseBundle(bundleText);
  C.device.checkBundleAgainst(b, phone.pending, { now, storedGen, storedOffice });
  const fingerprint = await C.device.fingerprintOf(C.device.bundleBody(b));
  const pop = await C.device.provePossession(b, phone.key.privateKey);
  const record = await C.device.buildDeviceRecord(b, { kdf: {}, key: {} }, { dpk: phone.dpk, pop, now });
  phone.record = record; phone.bundle = b; phone.state = 'ENROLLING';
  return { fingerprint, code: pop.code, pop: pop.pop, record, bundle: b };
}
/** Trust object the consumer's processEnvelope needs (key pair attached: some browsers cannot derive the public half of a non-extractable key). */
/** @returns {Promise<any>} */
export async function trustOf(phone, state = phone.record.state) {
  const t = await C.device.publicTrust({ ...phone.record, state });
  t.device.key = { privateKey: phone.key.privateKey, publicKey: await C.suite.getSuite().DeserializePublicKey(phone.dpk) };
  return t;
}
/** Run bytes through the consumer pipeline; returns {kind,payload,meta} or {code} for a rejection. */
/** @returns {Promise<any>} */
export async function consume(bytes, trust, ctx) {
  try { const r = await C.envelope.processEnvelope(new Uint8Array(bytes), trust, ctx); return r; } catch (e) { return { code: e.code ?? String(e), detail: e.detail }; }
}

/** Give the phone the consumer's own in-memory storage (the real checkpoint / hold / tombstone logic) after acceptBundle. */
/** @returns {Promise<any>} */
export async function arm(phone) {
  phone.store = C.store.memoryStore(); await phone.store.putDevice(phone.record); phone.trust = await trustOf(phone);
  return phone;
}
/** One refresh exactly as the app does it (flow.js): process → apply to storage. Returns {action, kind, payload?, meta?} or {code} for a rejection. */
/** @returns {Promise<any>} */
export async function step(phone, bytes, now) {
  const raw = new Uint8Array(bytes);
  try {
    const record = await phone.store.getDevice(); phone.trust.device.state = record.state;
    const r = await C.flow.acceptBytes({ store: phone.store, trust: phone.trust, raw, now });
    const a = await C.flow.applyResult({ store: phone.store, record, trust: phone.trust, r, raw, now });
    return { action: a.action, kind: r.kind, payload: r.payload, meta: r.meta };
  } catch (e) { return { code: e.code ?? String(e), detail: e.detail }; }
}
/** @param {any} phone */
export const stateOf = async (phone) => (await phone.store.getDevice())?.state ?? null;
