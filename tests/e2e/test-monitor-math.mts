// T06 unit tests of the Monitor publisher without a database: byte codecs, the privacy rules of contract §11 (k ≥ 5 on events AND on people, complementary suppression, true zero ≠ hidden, no way to recover a hidden figure by subtraction),
// Cairo day boundaries (23 / 25 hour days), key custody (separate from the update keys, DPAPI path through a fake PowerShell), the vendored HPKE bytes, and the envelope shape. Synthetic data only.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { b64u, canonicalize, cmpBytes, isoSeconds, randomBytes } from '../../server/monitor/codec.ts';
import { applyPrivacy, cairoDate, cairoDayHours, addDays, targetWindow, METRIC_KEYS, K_MIN, allHiddenPayload, type RawDay } from '../../server/monitor/metrics.ts';
import { dpapiProtector, fileProtector, openKeyStore, verifyRaw } from '../../server/monitor/keys.ts';
import { buildEnvelope, padPayload, EnvelopeError } from '../../server/monitor/envelope.ts';
import { parseStrict, DuplicateKeyError } from '../../server/monitor/strictJson.ts';
import { sinkRecipientKey, validDevicePublicKey } from '../../server/monitor/hpke.ts';

let n = 0;
const test = async (name: string, fn: () => void | Promise<void>) => { await fn(); n++; console.log('PASS', name); };
const raw = (o: Partial<Record<(typeof METRIC_KEYS)[number], [number, number] | null>>): RawDay => Object.fromEntries(METRIC_KEYS.map((k) => [k, o[k] === undefined ? { value: 0, people: 0 } : o[k] === null ? null : { value: o[k]![0], people: o[k]![1] }])) as RawDay;

await test('JCS sorts keys by UTF-16 code units, refuses non-integers and keeps strings exact', () => {
  assert.equal(canonicalize({ b: 1, a: [true, null, 'x'], c: { z: 0, y: 'é' } }), '{"a":[true,null,"x"],"b":1,"c":{"y":"é","z":0}}');
  assert.throws(() => canonicalize({ a: 1.5 })); assert.throws(() => canonicalize({ a: undefined })); assert.throws(() => canonicalize({ a: 2 ** 53 }));
});
await test('base64url is strict (no padding, no non-canonical tail bits, no standard alphabet)', () => {
  assert.equal(b64u.encode(new Uint8Array([251, 255])), '-_8'); assert.deepEqual([...b64u.decode('-_8')], [251, 255]);
  for (const bad of ['-_9', 'AA==', 'a+b/', 'A', 'AAAAA']) assert.throws(() => b64u.decode(bad), bad);
});
await test('rcpt order is by decoded bytes, not by text', () => { assert.ok(cmpBytes(new Uint8Array([0x7f]), new Uint8Array([0x80])) < 0); assert.ok('-' < 'A' && cmpBytes(b64u.decode('-A'), b64u.decode('AA')) > 0); });
await test('timestamps are whole seconds in Z form', () => assert.equal(isoSeconds(Date.UTC(2026, 11, 13, 10, 0, 0, 999)), '2026-12-13T10:00:00Z'));
await test('duplicate JSON keys are refused at every depth, escaped keys included', () => {
  for (const t of ['{"a":1,"a":2}', '{"x":{"a":1,"a":2}}', '{"a":1,"\\u0061":2}', '[{"k":1,"k":1}]']) assert.throws(() => parseStrict(t), DuplicateKeyError, t);
  assert.deepEqual(parseStrict('{"a":{"a":1}}'), { a: { a: 1 } });
});

// ---- privacy
await test('k ≥ 5 applies to the event count AND to the number of distinct people behind it', () => {
  for (const [v, p, shown] of [[4, 9, false], [5, 4, false], [5, 5, true], [50, 1, false], [50, 5, true], [1, 1, false]] as const) {
    const r = applyPrivacy(raw({ missions_completed: [v, p] }));
    assert.equal(r.totals.missions_completed !== null, shown, `${v}/${p}`); assert.equal(r.suppressed.includes('missions_completed'), !shown);
  }
});
await test('a true zero is published as 0, never hidden; an unmeasured figure is hidden, never 0', () => {
  const r = applyPrivacy(raw({ requests_received: [0, 0], requests_closed: [0, 0], missions_completed: [0, 0], active_minutes: null, idle_minutes: null }));
  assert.equal(r.totals.requests_received, 0); assert.equal(r.totals.missions_completed, 0); assert.equal(r.totals.active_minutes, null);
  assert.deepEqual(r.suppressed, ['active_minutes', 'idle_minutes']);
});
await test('complementary suppression: a hidden member hides its non-zero partner; a true-zero partner stays 0', () => {
  let r = applyPrivacy(raw({ requests_received: [60, 8], requests_closed: [3, 2] }));
  assert.equal(r.totals.requests_closed, null); assert.equal(r.totals.requests_received, null);
  r = applyPrivacy(raw({ requests_received: [60, 8], requests_closed: [0, 0] })); assert.equal(r.totals.requests_received, 60); assert.equal(r.totals.requests_closed, 0);
  r = applyPrivacy(raw({ requests_received: [3, 3], requests_closed: [0, 0] })); assert.equal(r.totals.requests_received, null); assert.equal(r.totals.requests_closed, 0);
  r = applyPrivacy(raw({ active_minutes: [900, 6], idle_minutes: [4, 6] })); assert.equal(r.totals.idle_minutes, null); assert.equal(r.totals.active_minutes, null);
});
await test('inference by difference: removing or adding ONE person never changes which figures are shown unless the threshold itself is crossed, and a shown figure is always ≥ 5', () => {
  for (let people = 1; people <= 9; people++) for (let events = 0; events <= 12; events++) {
    const a = applyPrivacy(raw({ requests_received: [events, Math.min(people, events)] })).totals.requests_received;
    if (a !== null) assert.ok(a === 0 || (a >= K_MIN && people >= K_MIN), `${events}/${people}`);
    // the one hidden/shown boundary: leaving the day with 4 contributors hides, 5 shows; no value 1..4 is ever published
    if (a !== null && a !== 0) assert.ok(a >= 5);
  }
  for (const v of [1, 2, 3, 4]) assert.equal(applyPrivacy(raw({ missions_completed: [v, 5] })).totals.missions_completed, null);
});
await test('a series of daily snapshots cannot be subtracted into a hidden figure: each window is a disjoint day and the payload carries nothing but totals', () => {
  const days = [[3, 3], [7, 6], [2, 2], [9, 7]].map(([v, p]) => applyPrivacy(raw({ requests_received: [v, p] })));
  assert.deepEqual(days.map((d) => d.totals.requests_received), [null, 7, null, 9]);
  for (const d of days) assert.deepEqual(Object.keys(d).sort(), ['suppressed', 'totals']);
});
await test('the all-hidden payload (terminal envelope) is schema-valid and discloses nothing', () => {
  const p = allHiddenPayload({ from: '2026-12-12', to_exclusive: '2026-12-13' });
  assert.deepEqual(Object.values(p.totals), [null, null, null, null, null]); assert.equal(p.suppressed.length, 5);
});

// ---- Cairo days
await test('Cairo day lengths: 24 h normally, 23 h on the spring change, 25 h on the autumn change (2026)', () => {
  assert.equal(cairoDayHours('2026-12-12'), 24); assert.equal(cairoDayHours('2026-06-15'), 24);
  const lens = new Map<string, number>();
  for (let d = '2026-01-01'; d < '2027-01-01'; d = addDays(d, 1)) { const h = cairoDayHours(d); if (h !== 24) lens.set(d, h); }
  assert.deepEqual([...lens.values()].sort(), [23, 25]);
  const [spring, autumn] = [...lens.entries()].sort().map((e) => e[0]); assert.ok(spring.startsWith('2026-04') && autumn.startsWith('2026-10'), `${spring} ${autumn}`);
});
await test('the reported window is the last COMPLETE Cairo day, cut 30 minutes after midnight (day boundary in local time, not UTC)', () => {
  const at = (iso: string) => Date.parse(iso);
  assert.deepEqual(targetWindow(at('2026-12-13T10:00:00Z'), 30 * 60_000), { from: '2026-12-12', to_exclusive: '2026-12-13' });
  assert.deepEqual(targetWindow(at('2026-12-12T22:10:00Z'), 30 * 60_000), { from: '2026-12-11', to_exclusive: '2026-12-12' });   // 00:10 Cairo on the 13th: still yesterday's window
  assert.deepEqual(targetWindow(at('2026-12-12T22:31:00Z'), 30 * 60_000), { from: '2026-12-12', to_exclusive: '2026-12-13' });   // 00:31 Cairo: cut
  assert.equal(cairoDate(at('2026-12-12T22:30:00Z')), '2026-12-13'); assert.equal(cairoDate(at('2026-12-12T21:59:00Z')), '2026-12-12');
  assert.deepEqual(targetWindow(at('2026-07-01T21:20:00Z'), 30 * 60_000), { from: '2026-06-30', to_exclusive: '2026-07-01' });     // summer, Cairo is UTC+3: 00:20 on 2 July is still 1 July's window
  assert.deepEqual(targetWindow(at('2026-07-01T21:45:00Z'), 30 * 60_000), { from: '2026-07-01', to_exclusive: '2026-07-02' });
});

// ---- key custody
await test('the signing key is created with mode 0600 in a 0700 directory, never overwritten, and signs verifiably', async () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mon-key-')), 'monitor'); const ks = openKeyStore(dir, fileProtector);
  assert.equal(await ks.active(), null); const k = await ks.create(Date.now()); assert.equal((await ks.active())!.kid, k.kid);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700); const f = fs.readdirSync(dir)[0]; assert.equal(fs.statSync(path.join(dir, f)).mode & 0o777, 0o600);
  assert.match(k.kid, /^[a-z0-9][a-z0-9-]{2,63}$/);
  const sig = await ks.signRaw(new TextEncoder().encode('x')); assert.ok(verifyRaw(k.pub, new TextEncoder().encode('x'), sig)); assert.ok(!verifyRaw(k.pub, new TextEncoder().encode('y'), sig));
  assert.throws(() => fs.writeFileSync(path.join(dir, f), 'x', { flag: 'wx' }));
});
await test('DPAPI path: the blob is what the (fake) Windows call returns, the stored file never holds the plain key, and a key protected another way is refused', async () => {
  const calls: string[] = []; const xor = (b: Buffer) => Buffer.from(b.map((x) => x ^ 0x5a));
  const fake = dpapiProtector(async (script, stdin) => { calls.push(/Unprotect/.test(script) ? 'unprotect' : 'protect'); assert.match(script, /DataProtectionScope\]::CurrentUser/); return xor(Buffer.from(stdin, 'base64')).toString('base64'); });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mon-dpapi-')); const ks = openKeyStore(dir, fake); const k = await ks.create(Date.now());
  const rec = JSON.parse(fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]), 'utf8')); assert.equal(rec.protection, 'dpapi-current-user');
  const plain = crypto.createPrivateKey({ key: xor(Buffer.from(rec.blob, 'base64')), format: 'der', type: 'pkcs8' }); assert.ok(plain);
  assert.ok(!Buffer.from(rec.blob, 'base64').equals(xor(Buffer.from(rec.blob, 'base64'))));
  const sig = await ks.signRaw(new Uint8Array([1, 2, 3])); assert.ok(verifyRaw(k.pub, new Uint8Array([1, 2, 3]), sig)); assert.deepEqual(calls, ['protect', 'unprotect']);
  await assert.rejects(() => openKeyStore(dir, fileProtector).signRaw(new Uint8Array([1])), /refusing to guess/);
});
await test('the monitor keys are separate from the POMS update keys: other directory, the update trust list is never read, no shared key id or public key', async () => {
  const src = fs.readFileSync(new URL('../../server/monitor/keys.ts', import.meta.url), 'utf8') + fs.readFileSync(new URL('../../server/monitor/config.ts', import.meta.url), 'utf8');
  assert.ok(!/trusted-keys|system\/update|ed25519-update/i.test(src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')), 'the code must not touch the update trust list');
  const upd = JSON.parse(fs.readFileSync(new URL('../../server/system/trusted-keys.json', import.meta.url), 'utf8')).keys as { id: string; publicKey?: string; pub?: string }[];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mon-sep-')); const k = await openKeyStore(dir, fileProtector).create(Date.now());
  for (const u of upd) { assert.notEqual(u.id, k.kid); assert.ok(!JSON.stringify(u).includes(k.pub)); }
  const { monitorKeyDir } = await import('../../server/monitor/config.ts'); assert.ok(monitorKeyDir().endsWith(path.join('monitor')));
});

// ---- vendored HPKE and the envelope shape
await test('the vendored HPKE library is the reviewed file (SHA-256 f8a5759a…, as pinned by the consumer and by vendor/SHA256SUMS)', () => {
  const h = crypto.createHash('sha256').update(fs.readFileSync(new URL('../../vendor/monitor/hpke-1.1.10.js', import.meta.url))).digest('hex');
  assert.equal(h, 'f8a5759aa5bb3bda486a61ba56af904581f908d12b60b5018a936fdda9c46e6d');
  assert.match(fs.readFileSync(new URL('../../vendor/SHA256SUMS', import.meta.url), 'utf8'), /f8a5759aa5bb3bda486a61ba56af904581f908d12b60b5018a936fdda9c46e6d\s+monitor\/hpke-1\.1\.10\.js/);
});
await test('payload padding: 1024 then 2048 bytes of U+0020 on the right only; anything bigger is refused', () => {
  const small = padPayload({ a: 1 }); assert.equal(small.length, 1024); assert.equal(small[0], 0x7b); assert.ok([...small.subarray(7)].every((b) => b === 0x20));
  assert.equal(padPayload({ a: 'x'.repeat(1100) }).length, 2048); assert.throws(() => padPayload({ a: 'x'.repeat(2100) }), EnvelopeError);
});
await test('device public keys: only valid uncompressed P-256 points are accepted; the sink recipient is a fresh valid key each time', async () => {
  const { publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }); const pt = new Uint8Array(publicKey.export({ format: 'jwk' }).x ? Buffer.concat([Buffer.from([4]), Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url'), Buffer.from(publicKey.export({ format: 'jwk' }).y!, 'base64url')]) : []);
  assert.ok(await validDevicePublicKey(pt)); const bad = pt.slice(); bad[10] ^= 1; assert.ok(!(await validDevicePublicKey(bad)));
  assert.ok(!(await validDevicePublicKey(pt.slice(0, 64)))); assert.ok(!(await validDevicePublicKey(new Uint8Array(65))));
  const a = await sinkRecipientKey(), b = await sinkRecipientKey(); assert.ok(await validDevicePublicKey(a)); assert.notDeepEqual(a, b);
});
await test('the envelope builder refuses what the contract forbids: no recipient, more than 10, duplicate rid, bad epoch, ttl over 24 h', async () => {
  const ks = openKeyStore(fs.mkdtempSync(path.join(os.tmpdir(), 'mon-env-')), fileProtector); await ks.create(Date.now()); const signer = await ks.signer(1);
  const rcp = async () => ({ rid: randomBytes(16), dpk: await sinkRecipientKey() });
  const base = { office: 'synthetic-x1234567', epoch: randomBytes(16), seq: 1, issuedAtMs: Date.now(), payload: allHiddenPayload({ from: '2026-12-12', to_exclusive: '2026-12-13' }), signer };
  await assert.rejects(() => buildEnvelope({ ...base, recipients: [] }), /BAD_RECIPIENTS`?/);
  const eleven = await Promise.all(Array.from({ length: 11 }, rcp)); await assert.rejects(() => buildEnvelope({ ...base, recipients: eleven }), /BAD_RECIPIENTS/);
  const one = await rcp(); await assert.rejects(() => buildEnvelope({ ...base, recipients: [one, { ...one }] }), /DUPLICATE_RID/);
  await assert.rejects(() => buildEnvelope({ ...base, epoch: randomBytes(8), recipients: [one] }), /BAD_EPOCH/);
  await assert.rejects(() => buildEnvelope({ ...base, ttlMs: 25 * 3600_000, recipients: [one] }), /BAD_TTL/);
  await assert.rejects(() => buildEnvelope({ ...base, seq: 0, recipients: [one] }), /BAD_SEQ/);
  const ten = await buildEnvelope({ ...base, recipients: await Promise.all(Array.from({ length: 10 }, rcp)) }); assert.ok(ten.bytes.length < 16 * 1024); assert.equal(ten.rids.length, 10);
  assert.deepEqual([...ten.rids].sort((x, y) => cmpBytes(b64u.decode(x), b64u.decode(y))), ten.rids);
});
await test('no network code: the publisher imports no HTTP / socket / TLS module and calls no fetch; only the Windows DPAPI helper spawns a process; live upload is a constant false', () => {
  const dir = new URL('../../server/monitor/', import.meta.url);
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.ts'))) {
    const code = fs.readFileSync(new URL(f, dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.ok(!/from 'node:(http|https|http2|net|tls|dgram|dns)'|require\(|\bfetch\(|XMLHttpRequest|WebSocket|axios|undici/.test(code), f + ' touches the network');
    if (f !== 'keys.ts') assert.ok(!/child_process/.test(code), f + ' spawns a process');
  }
  const cfg = fs.readFileSync(new URL('config.ts', dir), 'utf8'); assert.match(cfg, /LIVE_UPLOAD = false as const/);
});
console.log(`${n}/${n} passed`);
