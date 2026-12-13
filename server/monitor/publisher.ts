// The publisher: ONE writer, a durable reservation before any output, and the same signed bytes on every retry.
//
// How a snapshot is made (contract §8.5/§8.6, task T06):
//   1. take the writer lock (pg advisory lock; a second writer is refused, never queued behind a publication in progress);
//   2. verify the state against the database registry AND against the anchor file kept next to the signing key (a counter that went backwards, a corrupt counter, a restored old registry ⇒ HALT, nothing is signed);
//   3. RESERVE in one transaction: read the active devices under the state row lock, build + sign the envelope, check the recipient SET against the registry (the whole set, not a count), then persist the sequence number
//      and the exact signed bytes. Nothing has been written to the output yet;
//   4. write the file (atomic rename); 5. mark it delivered. A crash or a failed write between 3 and 5 is repaired by writing the SAME bytes again, after checking that the registry is still the one they were made for.
// The sink is a local file; there is no network code here. "Live availability" (upload) stays disabled by construction.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Pool, PoolClient } from 'pg';
import { b64u, canonicalize, hex, randomBytes, sha256, utf8 } from './codec.ts';
import { buildEnvelope, MAX_RECIPIENTS, type BuiltEnvelope } from './envelope.ts';
import { sinkRecipientKey } from './hpke.ts';
import { CYCLE_MS, PENDING_BURN_MS, SETTLE_MS, TERMINAL_EVERY_MS, TERMINAL_LAST_INDEX, monitorKeyDir, outDir as defaultOutDir, profile } from './config.ts';
import { verifyRaw, type SigningKeyStore } from './keys.ts';
import { allHiddenPayload, payloadFor, readRawDay, targetWindow, type RawDay } from './metrics.ts';
import { activeDevices, getDevice, insertState, listDevices, logEvent, patchState, readState, registryDigest, touchRegistry, withTx, type DeviceRow, type PendingEnvelope, type PublisherStatus, type StateRow } from './store.ts';
import { expireSessionsTx } from './enroll.ts';

export class MonitorBusyError extends Error { code = 'BUSY'; constructor() { super('another publication is in progress'); } }
export class MonitorHaltError extends Error { code = 'HALTED'; constructor(public reason: string) { super('publisher halted: ' + reason); } }
class HaltSignal extends Error { constructor(public reason: string, public detail: Record<string, unknown> = {}) { super(reason); } }   // thrown inside a transaction; the halt itself is recorded AFTER the rollback (the row lock would otherwise block it)
export class MonitorRefusal extends Error { constructor(public code: string, message: string, public status = 409) { super(message); } }

export interface Sink { write(bytes: Uint8Array, meta: { seq: number; digest: string; kind: 'normal' | 'terminal' }): Promise<void> }
/** snapshot.json in the export folder, replaced atomically (temp file in the same folder + fsync + rename). */
export class LocalFileSink implements Sink {
  constructor(private dir: () => string = defaultOutDir) {}
  async write(bytes: Uint8Array) {
    const dir = this.dir(); fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, `snapshot.json.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
    const fd = fs.openSync(tmp, 'w', 0o644);
    try { fs.writeSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, path.join(dir, 'snapshot.json'));
  }
}
export interface Hooks { afterLock?(): Promise<void> | void; beforeSign?(kind: string): Promise<void> | void; afterReserve?(seq: number): Promise<void> | void; beforeDeliver?(seq: number): Promise<void> | void }
export interface PublisherDeps { pool: Pool; keys: SigningKeyStore; sink?: Sink; now?: () => number; anchorPath?: string; outDir?: () => string; metrics?: (day: string) => Promise<RawDay>; hooks?: Hooks }
export type CycleOutcome = { outcome: 'published' | 'resent' | 'not-due' | 'disabled' | 'idle' | 'halted' | 'delivery-failed'; seq?: number; kind?: 'normal' | 'terminal'; reason?: string };

const LOCK_NAME = 'poms.monitor.publisher.writer';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sameSet = (a: string[], b: string[]) => a.length === b.length && new Set(a).size === a.length && new Set(b).size === b.length && a.every((x) => new Set(b).has(x));
export interface Ctx { c: PoolClient; now: number }

export class Publisher {
  readonly pool: Pool; readonly keys: SigningKeyStore; readonly sink: Sink; private clock: () => number; readonly anchorPath: string; readonly outDir: () => string; hooks: Hooks;
  private metrics: (day: string) => Promise<RawDay>;
  constructor(d: PublisherDeps) {
    this.pool = d.pool; this.keys = d.keys; this.clock = d.now ?? Date.now; this.outDir = d.outDir ?? defaultOutDir; this.sink = d.sink ?? new LocalFileSink(this.outDir);
    this.anchorPath = d.anchorPath ?? path.join(monitorKeyDir(), 'monitor-anchor.json'); this.hooks = d.hooks ?? {};
    this.metrics = d.metrics ?? ((day) => readRawDay(this.pool, day));
  }
  now() { return this.clock(); }

  // ---------------------------------------------------------------- writer lock
  async exclusive<T>(wait: boolean, fn: (x: Ctx) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    let held = false;
    try {
      const deadline = Date.now() + 20_000;
      for (;;) {
        const ok = (await c.query('SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS ok', [LOCK_NAME])).rows[0].ok as boolean;
        if (ok) { held = true; break; }
        if (!wait || Date.now() > deadline) throw new MonitorBusyError();
        await sleep(40);
      }
      await this.hooks.afterLock?.();
      return await fn({ c, now: this.now() });
    } finally {
      if (held) { try { await c.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [LOCK_NAME]); } catch { /* connection gone: the lock goes with it */ } }
      c.release();
    }
  }

  // ---------------------------------------------------------------- initialisation
  /** Creates the state row, the signing key and the anchor on first use. Idempotent. */
  async init(): Promise<StateRow> {
    const now = this.now();
    let s = await readState(this.pool);
    if (!s) {
      const office = (profile() === 'synthetic' ? 'synthetic-' : '') + b64u.encode(randomBytes(12));
      await insertState(this.pool, { office, epoch: b64u.encode(randomBytes(16)), gen: 0 });
      s = (await readState(this.pool))!;
      await logEvent(this.pool, 'init', { office_prefix: office.slice(0, 10) });
    }
    if (!(s.keyset as { keys?: unknown[] }).keys?.length) {
      const k = (await this.keys.active()) ?? (await this.keys.create(now));
      await patchState(this.pool, { keyset: { ksv: 1, keys: [{ kid: k.kid, pub: k.pub, not_before: k.not_before, not_after: k.not_after }], revoked_kids: [], protection: this.keys.protection }, ksv: 1 });
      await logEvent(this.pool, 'key-created', { kid: k.kid, protection: this.keys.protection });
      s = (await readState(this.pool))!;
    }
    if (!fs.existsSync(this.anchorPath) && s.last_reserved_seq === 0 && s.registry_version === 0) await this.anchorSync();
    this.writePublicKeys(s);
    return s;
  }
  /** the public key set (sign_keys, ksv, revoked kids) for the owner / the enrolment bundles: public values only. */
  writePublicKeys(s: StateRow) {
    const ks = s.keyset as { ksv: number; keys: unknown[]; revoked_kids: string[] };
    const dir = path.join(this.outDir(), 'keys'); fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'public-keys.json'), JSON.stringify({ schema: 'poms.monitor.public-keys.v1', office: s.office, ksv: ks.ksv, sign_keys: ks.keys, revoked_kids: ks.revoked_kids ?? [] }, null, 2));
  }

  // ---------------------------------------------------------------- anchor (a second, independent copy of the counters, signed with the signing key)
  private anchorBody(s: StateRow, kid: string) {
    return { schema: 'poms.monitor.anchor.v1', office: s.office, epoch: s.epoch, last_reserved_seq: s.last_reserved_seq, registry_version: s.registry_version, gen: s.gen, kid, updated_at: new Date(this.now()).toISOString() };
  }
  async anchorSync(): Promise<void> {
    const s = (await readState(this.pool))!, k = await this.keys.active(); if (!k) return;
    const body = this.anchorBody(s, k.kid);
    const sig = b64u.encode(await this.keys.signRaw(utf8('poms.monitor.anchor.v1\n' + canonicalize(body))));
    fs.mkdirSync(path.dirname(this.anchorPath), { recursive: true, mode: 0o700 });
    const tmp = this.anchorPath + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify({ ...body, sig }), { mode: 0o600 }); fs.renameSync(tmp, this.anchorPath);
  }
  private async checkAnchor(s: StateRow): Promise<string | null> {
    if (!fs.existsSync(this.anchorPath)) return s.last_reserved_seq > 0 || s.registry_version > 0 ? 'ANCHOR_MISSING' : null;
    let a: Record<string, unknown>;
    try { a = JSON.parse(fs.readFileSync(this.anchorPath, 'utf8')); } catch { return 'ANCHOR_CORRUPT'; }
    const { sig, ...body } = a; const k = await this.keys.active();
    if (!k || typeof sig !== 'string' || body.schema !== 'poms.monitor.anchor.v1' || !verifyRaw(k.pub, utf8('poms.monitor.anchor.v1\n' + canonicalize(body)), b64u.decode(sig))) return 'ANCHOR_CORRUPT';
    if (body.office !== s.office || body.epoch !== s.epoch) return 'ANCHOR_EPOCH_MISMATCH';
    if (!Number.isSafeInteger(body.last_reserved_seq) || (body.last_reserved_seq as number) > s.last_reserved_seq) return 'STATE_ROLLED_BACK';
    if ((body.registry_version as number) > s.registry_version) return 'REGISTRY_ROLLED_BACK';
    if ((body.gen as number) > s.gen) return 'STATE_ROLLED_BACK';
    return null;
  }

  // ---------------------------------------------------------------- integrity: any disagreement halts publication
  async halt(reason: string, detail: Record<string, unknown> = {}): Promise<never> {
    await this.pool.query(`UPDATE monitor_publisher_state SET status = 'HALTED', halt_reason = $1, alert = $2::jsonb, updated_at = now() WHERE id = 1 AND status <> 'HALTED'`,
      [reason, JSON.stringify({ code: 'HALTED', message: haltMessage(reason), since_ms: this.now() })]);
    await logEvent(this.pool, 'halt', { reason, ...detail });
    throw new MonitorHaltError(reason);
  }
  /** Reads and verifies the state. Returns it (also when it is already HALTED); throws MonitorHaltError after halting on a new disagreement. */
  async verified(q: Pick<Pool, 'query'> = this.pool, now = this.now()): Promise<StateRow> {
    const s = await readState(q); if (!s) throw new MonitorRefusal('NOT_INITIALISED', 'publisher not initialised');
    if (s.status === 'HALTED') return s;
    const badNum = [s.last_reserved_seq, s.last_published_seq, s.gen, s.registry_version].some((n) => !Number.isSafeInteger(n) || n < 0);
    if (badNum || s.last_published_seq > s.last_reserved_seq) return this.halt('COUNTER_CORRUPT');
    if (s.pending && (!Number.isSafeInteger(s.pending.seq) || s.pending.seq > s.last_reserved_seq || typeof s.pending.bytes !== 'string')) return this.halt('COUNTER_CORRUPT', { why: 'pending' });
    const anchor = await this.checkAnchor(s); if (anchor) return this.halt(anchor);
    if ((await registryDigest(q)) !== s.registry_digest && (s.registry_digest !== '' || s.registry_version > 0)) return this.halt('REGISTRY_CHANGED_OUTSIDE');
    const k = await this.keys.active(); const ks = s.keyset as { keys?: { kid: string; pub: string }[] };
    if (!k || !ks.keys?.some((x) => x.kid === k.kid && x.pub === k.pub)) return this.halt('KEY_MISMATCH');
    if (s.pending && s.pending.issued_at_ms > now + 5 * 60_000) return this.halt('CLOCK_BEHIND');
    return s;
  }

  // ---------------------------------------------------------------- one cycle (also: manual "publish now", and the retry tick)
  async cycle(o: { reason: 'scheduled' | 'manual' | 'activation' | 'revocation'; force?: boolean; wait?: boolean } = { reason: 'scheduled' }): Promise<CycleOutcome> {
    return this.exclusive(o.wait ?? false, (x) => this.cycleLocked(x, o));
  }
  async cycleLocked(x: Ctx, o: { reason: string; force?: boolean }): Promise<CycleOutcome> {
    let s: StateRow;
    try { await this.maintain(x.now); s = await this.verified(this.pool, x.now); } catch (e) { if (e instanceof MonitorHaltError) return { outcome: 'halted', reason: e.reason }; throw e; }
    if (s.status === 'HALTED') return { outcome: 'halted', reason: s.halt_reason };
    if (!s.enabled && o.reason === 'scheduled') return { outcome: 'disabled' };
    await patchState(this.pool, { last_cycle_at: new Date(x.now) });
    try {
      if (s.status === 'NORMAL') return await this.normalCycle(x, s, !!o.force);
      if (s.status === 'TERMINAL_REISSUE') return await this.terminalCycle(x, s);
      return { outcome: 'idle' };
    } catch (e) { if (e instanceof MonitorHaltError) return { outcome: 'halted', reason: e.reason }; throw e; }
  }

  private async normalCycle(x: Ctx, s: StateRow, force: boolean): Promise<CycleOutcome> {
    const active = await activeDevices(this.pool), p = s.pending;
    if (p && p.kind === 'normal') {
      const valid = this.pendingValid(s, p, active.map((d) => d.rid), x.now);
      if (!p.delivered) {
        if (valid && !force && x.now < p.next_due_ms) return this.deliver(p, 'resent');            // same bytes, again
        await logEvent(this.pool, 'abandoned', { seq: p.seq, why: valid ? 'next-due' : 'registry-changed' });
      } else if (valid && !force && x.now < p.issued_at_ms + CYCLE_MS) return { outcome: 'not-due' };
    }
    if (!active.length) return this.halt('NO_RECIPIENTS_IN_NORMAL');
    return this.issue(x, s, 'normal');
  }

  private async terminalCycle(x: Ctx, s: StateRow): Promise<CycleOutcome> {
    const t = s.terminal!, p = s.pending;
    if ((await activeDevices(this.pool)).length) return this.toNormalFromTerminal(s, 'active device found');   // never a terminal envelope while a device is active
    const due = Math.min(TERMINAL_LAST_INDEX, Math.floor((x.now - t.t0_ms) / TERMINAL_EVERY_MS));
    if (due > t.index) return this.issue(x, s, 'terminal', due);
    if (p && p.kind === 'terminal' && !p.delivered && this.pendingValid(s, p, [], x.now)) return this.deliver(p, 'resent');
    if (t.index >= TERMINAL_LAST_INDEX && ((p?.delivered ?? false) || x.now >= t.t0_ms + TERMINAL_LAST_INDEX * TERMINAL_EVERY_MS + TERMINAL_EVERY_MS)) {
      await patchState(this.pool, { status: 'IDLE_NO_RECIPIENTS', terminal: null, pending: null });
      await logEvent(this.pool, 'terminal-finished', { issued: t.index + 1 });
      return { outcome: 'idle' };
    }
    return { outcome: 'not-due', kind: 'terminal' };
  }
  private async toNormalFromTerminal(s: StateRow, why: string): Promise<CycleOutcome> {
    await patchState(this.pool, { status: 'NORMAL', terminal: null, pending: s.pending?.kind === 'terminal' ? null : s.pending });
    await logEvent(this.pool, 'terminal-cancelled', { why });
    return { outcome: 'idle', reason: 'terminal-cancelled' };
  }

  /** Is a reserved-but-unconfirmed envelope still a correct thing to put on the wire? (whole recipient SET, epoch, key, expiry, mode) */
  pendingValid(s: StateRow, p: PendingEnvelope, activeRids: string[], now: number): boolean {
    if (p.epoch !== s.epoch || p.ksv !== s.ksv || now >= p.expires_at_ms) return false;
    const ks = s.keyset as { keys?: { kid: string }[]; revoked_kids?: string[] };
    if (!ks.keys?.some((k) => k.kid === p.kid) || ks.revoked_kids?.includes(p.kid)) return false;
    if (p.kind === 'normal') return s.status === 'NORMAL' && sameSet(p.rids, activeRids);
    return s.status === 'TERMINAL_REISSUE' && activeRids.length === 0 && p.terminal_index === s.terminal?.index;
  }

  // ---------------------------------------------------------------- reserve → write → confirm
  private async frozenPayload(s: StateRow, now: number): Promise<{ payload: unknown; window: { from: string; to_exclusive: string } }> {
    const target = targetWindow(now, SETTLE_MS), f = s.window_frozen;
    if (f && f.from >= target.from) return { payload: f.payload, window: { from: f.from, to_exclusive: f.to_exclusive } };   // a window is cut once; a clock that went back never re-cuts an older day
    const payload = payloadFor(target, await this.metrics(target.from));
    await patchState(this.pool, { window_frozen: { from: target.from, to_exclusive: target.to_exclusive, payload, frozen_at_ms: now } });
    await logEvent(this.pool, 'window-cut', { from: target.from, suppressed: payload.suppressed.length });
    return { payload, window: target };
  }

  private async issue(x: Ctx, s0: StateRow, kind: 'normal' | 'terminal', terminalIndex?: number): Promise<CycleOutcome> {
    const { payload, window } = kind === 'normal' ? await this.frozenPayload(s0, x.now) : { payload: null, window: targetWindow(x.now, SETTLE_MS) };
    const signer = await this.keys.signer(s0.ksv);
    let built: BuiltEnvelope | null = null; let pending: PendingEnvelope | null = null; let aborted: CycleOutcome | null = null;
    try { await withTx(this.pool, async (tx) => {
      const s = (await readState(tx, true))!;
      if (s.status !== s0.status || s.last_reserved_seq !== s0.last_reserved_seq || s.epoch !== s0.epoch || s.registry_version !== s0.registry_version) throw new HaltSignal('STATE_CHANGED_UNDER_LOCK');
      const active = await activeDevices(tx);
      if (kind === 'terminal' && active.length) { aborted = { outcome: 'idle', reason: 'active-device-before-signing' }; return; }     // §8.6: checked under the lock, before any signature
      if (kind === 'normal' && (!active.length || active.length > MAX_RECIPIENTS)) throw new HaltSignal('RECIPIENT_COUNT');
      const seq = s.last_reserved_seq + 1;
      const recipients = kind === 'normal' ? active.map((d) => ({ rid: b64u.decode(d.rid), dpk: b64u.decode(d.dpk) })) : [{ rid: randomBytes(16), dpk: await sinkRecipientKey() }];
      await this.hooks.beforeSign?.(kind);
      built = await buildEnvelope({ office: s.office, epoch: b64u.decode(s.epoch), seq, issuedAtMs: x.now, recipients, payload: kind === 'normal' ? payload : allHiddenPayload(window), signer });
      if (kind === 'normal') {
        // the recipient set that was signed must equal the registry as the database sees it NOW, inside this very transaction (the whole set, not its size)
        const again = (await activeDevices(tx)).map((d) => d.rid);
        if (!sameSet(built.rids, again)) throw new HaltSignal('RECIPIENT_SET_MISMATCH', { signed: built.rids.length, registry: again.length });
      }
      const prev = s.pending, t = s.terminal;
      const nextDue = kind === 'normal' ? x.now + CYCLE_MS : (t ? t.t0_ms + Math.min(TERMINAL_LAST_INDEX + 1, (terminalIndex ?? 0) + 1) * TERMINAL_EVERY_MS : x.now + TERMINAL_EVERY_MS);
      pending = { seq, bytes: b64u.encode(built.bytes), digest: built.digest, rids: built.rids, kind, epoch: s.epoch, kid: signer.kid, ksv: s.ksv, issued_at_ms: Math.floor(x.now / 1000) * 1000,
        expires_at_ms: Date.parse(built.expiresAt), next_due_ms: nextDue, delivered: false, attempts: 0, ...(kind === 'terminal' ? { terminal_index: terminalIndex } : {}) };
      const patch: Partial<Record<keyof StateRow, unknown>> = { last_reserved_seq: seq, pending };
      if (kind === 'terminal' && t) { patch.terminal = { ...t, index: terminalIndex!, consecutive_undelivered: prev && prev.kind === 'terminal' && !prev.delivered ? t.consecutive_undelivered + 1 : 0 }; patch.enroll_guard = { ...s.enroll_guard, min_seq: seq + 1 }; }   // a bundle issued from now on refuses every terminal envelope (§8.6)
      await patchState(tx, patch);
      await logEvent(tx, 'reserved', { seq, kind, recipients: built.rids.length, ...(terminalIndex !== undefined ? { terminal_index: terminalIndex } : {}) });
    }); } catch (e) { if (e instanceof HaltSignal) await this.halt(e.reason, e.detail); throw e; }
    if (aborted) { await this.toNormalFromTerminal((await readState(this.pool))!, 'active device before signing'); return aborted; }
    await this.anchorSync();                                       // after the commit: the anchor may trail the database, never lead it
    const p = pending as PendingEnvelope | null; if (!p) throw new Error('reservation produced nothing');
    await this.hooks.afterReserve?.(p.seq);
    return this.deliver(p, 'published');
  }
  /** Writes the reserved bytes and confirms. The bytes come from the database, never from a rebuild: a retry can only ever send what was signed. */
  private async deliver(p: PendingEnvelope, success: 'published' | 'resent'): Promise<CycleOutcome> {
    const bytes = b64u.decode(p.bytes);
    try {
      await this.hooks.beforeDeliver?.(p.seq);
      await this.sink.write(bytes, { seq: p.seq, digest: p.digest, kind: p.kind });
    } catch (e) {
      await withTx(this.pool, async (tx) => {
        const s = (await readState(tx, true))!;
        const patch: Partial<Record<keyof StateRow, unknown>> = { upload_failures: s.upload_failures + 1, pending: s.pending && s.pending.seq === p.seq ? { ...s.pending, attempts: s.pending.attempts + 1 } : s.pending };
        const t = s.terminal;
        if (p.kind === 'terminal' && t && t.consecutive_undelivered >= 1) patch.alert = { code: 'TERMINAL_UPLOAD_FAILED_TWICE', message: 'تعذّر نشر إصدارين ختاميين متتاليين: قد لا يرى الهاتف الغائب ظرف الإبطال حتى ينجح النشر.', since_ms: this.now() };
        else if (s.upload_failures + 1 >= 3) patch.alert = { code: 'PUBLISH_FAILING', message: 'تعذّر كتابة اللقطة عدة مرات متتالية.', since_ms: this.now() };
        await patchState(tx, patch); await logEvent(tx, 'delivery-failed', { seq: p.seq, kind: p.kind, error: String((e as Error).message).slice(0, 120) });
      });
      return { outcome: 'delivery-failed', seq: p.seq, kind: p.kind };
    }
    await withTx(this.pool, async (tx) => {
      const s = (await readState(tx, true))!;
      if (!s.pending || s.pending.seq !== p.seq) return;           // superseded while we wrote (cannot happen under the writer lock; harmless if it does)
      const patch: Partial<Record<keyof StateRow, unknown>> = { pending: { ...s.pending, delivered: true, delivered_at_ms: this.now() }, last_published_seq: Math.max(s.last_published_seq, p.seq), last_published_at: new Date(this.now()), last_published_digest: p.digest, upload_failures: 0 };
      if (s.terminal && p.kind === 'terminal') patch.terminal = { ...s.terminal, consecutive_undelivered: 0 };
      if (s.alert && (s.alert.code === 'PUBLISH_FAILING' || s.alert.code === 'TERMINAL_UPLOAD_FAILED_TWICE')) patch.alert = null;
      await patchState(tx, patch); await logEvent(tx, success === 'resent' ? 'resent' : 'published', { seq: p.seq, kind: p.kind, digest: p.digest.slice(0, 12) });
    });
    return { outcome: success, seq: p.seq, kind: p.kind };
  }

  // ---------------------------------------------------------------- registry maintenance
  /** Burns devices that were never activated (rid never reused) and closes sessions that ran out. Holds the state lock for the duration. */
  async maintain(now: number): Promise<void> {
    await withTx(this.pool, async (tx) => {
      const s = await readState(tx, true); if (!s) return;
      let changed = await expireSessionsTx(tx, now);
      const stale = await tx.query(`SELECT rid FROM monitor_devices WHERE state = 'pending' AND bundle_issued_at IS NOT NULL AND bundle_issued_at <= $1`, [new Date(now - PENDING_BURN_MS)]);
      for (const r of stale.rows) { await tx.query(`UPDATE monitor_devices SET state = 'expired', ended_at = $2, end_reason = 'not-activated-24h' WHERE rid = $1 AND state = 'pending'`, [r.rid, new Date(now)]); await logEvent(tx, 'rid-burned', { rid: (r.rid as string).slice(0, 6) }); changed = true; }
      if (changed) await touchRegistry(tx, s);
    });
  }

  // ---------------------------------------------------------------- owner operations (all under the writer lock)
  async setEnabled(enabled: boolean) { await this.exclusive(true, async () => { await this.init(); await patchState(this.pool, { enabled }); await logEvent(this.pool, enabled ? 'enabled' : 'disabled'); }); }

  /** Activation of an approved device, called by enroll.ts INSIDE its transaction (state row already locked): the publisher goes to NORMAL atomically, a terminal series stops and its waiting bytes are deleted. */
  async activateInTx(tx: PoolClient, s: StateRow, rid: string, now: number, by: string) {
    await tx.query(`UPDATE monitor_devices SET state = 'active', activated_at = $2 WHERE rid = $1 AND state = 'pending'`, [rid, new Date(now)]);
    const patch: Partial<Record<keyof StateRow, unknown>> = { status: 'NORMAL', terminal: null, enroll_guard: { locked_streak: 0, blocked: false } };
    if (s.pending && s.pending.kind === 'terminal') patch.pending = null;
    if (s.alert?.code === 'TERMINAL_UPLOAD_FAILED_TWICE') patch.alert = null;
    await patchState(tx, patch);
    await touchRegistry(tx, s);
    await logEvent(tx, 'device-activated', { rid: rid.slice(0, 6), from: s.status }, by);
  }

  /** Revokes a device and publishes WITHOUT it before anything else can be published (holding the writer lock throughout). The last active device needs an explicit confirmation and starts the terminal series. */
  async revokeDevice(rid: string, o: { by: string; confirmLast?: boolean; reason?: string }): Promise<{ outcome: CycleOutcome; terminal: boolean }> {
    return this.exclusive(true, async (x) => {
      const s0 = await this.verified(this.pool, x.now);
      if (s0.status === 'HALTED') throw new MonitorRefusal('HALTED', 'النشر متوقف: ' + haltMessage(s0.halt_reason));
      let last = false;
      await withTx(this.pool, async (tx) => {
        const s = (await readState(tx, true))!; const d = await getDevice(tx, rid);
        if (!d) throw new MonitorRefusal('NOT_FOUND', 'الجهاز غير موجود.', 404);
        if (d.state !== 'active' && d.state !== 'pending') throw new MonitorRefusal('NOT_ACTIVE', 'الجهاز ليس فعّالًا.');
        const act = await activeDevices(tx);
        last = d.state === 'active' && act.length === 1;
        if (last && !o.confirmLast) throw new MonitorRefusal('LAST_DEVICE_CONFIRM', 'هذا آخر جهاز فعّال: سيتوقف العرض على كل الأجهزة. أكّد صراحةً لإتمام الإبطال.');
        await tx.query(`UPDATE monitor_devices SET state = $2, ended_at = $3, ended_by_uid = $4, end_reason = $5 WHERE rid = $1`, [rid, d.state === 'active' ? 'revoked' : 'rejected', new Date(x.now), o.by, o.reason ?? 'owner']);
        const patch: Partial<Record<keyof StateRow, unknown>> = {};
        if (last) { patch.status = 'TERMINAL_REISSUE'; patch.terminal = { t0_ms: x.now, index: -1, consecutive_undelivered: 0 }; patch.pending = null; }
        await patchState(tx, patch); await touchRegistry(tx, s);
        await logEvent(tx, 'device-revoked', { rid: rid.slice(0, 6), last, was: d.state }, o.by);
      });
      await this.anchorSync();
      if (!last && (await getDevice(this.pool, rid))?.state !== 'rejected') {
        const s = await this.verified(this.pool, x.now);
        return { outcome: await this.normalCycle(x, s, true), terminal: false };       // off-cycle publication, before any other
      }
      if (last) { const s = await this.verified(this.pool, x.now); return { outcome: await this.issue(x, s, 'terminal', 0), terminal: true }; }
      return { outcome: { outcome: 'idle' } as CycleOutcome, terminal: false };
    });
  }
  /** After a confirmed activation: publish the first/next normal envelope that includes the new device (seq+1), still inside the writer lock. */
  async publishAfterActivation(x: Ctx): Promise<CycleOutcome> {
    const s = await this.verified(this.pool, x.now);
    if (s.status !== 'NORMAL') return { outcome: 'idle' };
    return this.normalCycle(x, s, true);
  }

  /** The owner's ceremony after a HALT (§9.4): a NEW random epoch, every device ended (they must enrol again), counters restart at 1, the old output removed. Needs the exact confirmation text. */
  async reconcile(o: { by: string; confirm: string }): Promise<void> {
    if (o.confirm !== 'NEW-EPOCH') throw new MonitorRefusal('CONFIRM_REQUIRED', 'اكتب NEW-EPOCH للتأكيد.', 400);
    await this.exclusive(true, async (x) => {
      let anchorGen = 0, anchorVer = 0;
      try { const a = JSON.parse(fs.readFileSync(this.anchorPath, 'utf8')); anchorGen = Number(a.gen) || 0; anchorVer = Number(a.registry_version) || 0; } catch { /* missing / corrupt anchor: the state's own numbers are used */ }
      await withTx(this.pool, async (tx) => {
        const s = (await readState(tx, true))!;
        await tx.query(`UPDATE monitor_devices SET state = 'revoked', ended_at = $1, ended_by_uid = $2, end_reason = 'reconcile' WHERE state = 'active'`, [new Date(x.now), o.by]);
        await tx.query(`UPDATE monitor_devices SET state = 'expired', ended_at = $1, ended_by_uid = $2, end_reason = 'reconcile' WHERE state = 'pending'`, [new Date(x.now), o.by]);
        await tx.query(`UPDATE monitor_enroll_sessions SET state = 'cancelled', ended_at = now() WHERE state = 'open'`);
        s.registry_version = Math.max(s.registry_version, anchorVer);
        await patchState(tx, { status: 'INIT', epoch: b64u.encode(randomBytes(16)), last_reserved_seq: 0, last_published_seq: 0, pending: null, terminal: null, window_frozen: null, halt_reason: '', alert: null, upload_failures: 0,
          enroll_guard: { locked_streak: 0, blocked: false }, gen: Math.max(s.gen, anchorGen, Math.floor(x.now / 1000)) });
        await touchRegistry(tx, s);
        await logEvent(tx, 'reconciled', { note: 'new epoch; all devices must enrol again' }, o.by);
      });
      try { fs.unlinkSync(path.join(this.outDir(), 'snapshot.json')); } catch { /* nothing published yet */ }
      await this.anchorSync();
    });
  }

  // ---------------------------------------------------------------- read model for the owner's panel
  async status(): Promise<Record<string, unknown>> {
    const s = await readState(this.pool); if (!s) return { initialised: false, status: 'INIT', enabled: false, liveUpload: false, devices: [], profile: profile(), outDir: this.outDir() };
    const devices = await listDevices(this.pool), now = this.now();
    const k = (s.keyset as { keys?: { kid: string; not_after: string }[]; ksv?: number });
    return {
      initialised: true, status: s.status, enabled: s.enabled, haltReason: s.halt_reason, haltMessage: s.halt_reason ? haltMessage(s.halt_reason) : '', alert: s.alert,
      office: s.office, epochFingerprint: hex(sha256(b64u.decode(s.epoch))).slice(0, 8), seq: { reserved: s.last_reserved_seq, published: s.last_published_seq }, lastPublishedAt: s.last_published_at, lastCycleAt: s.last_cycle_at,
      pending: s.pending ? { seq: s.pending.seq, kind: s.pending.kind, delivered: s.pending.delivered, attempts: s.pending.attempts, issuedAt: new Date(s.pending.issued_at_ms).toISOString(), expiresAt: new Date(s.pending.expires_at_ms).toISOString(), recipients: s.pending.rids.length } : null,
      terminal: s.terminal ? { startedAt: new Date(s.terminal.t0_ms).toISOString(), issued: s.terminal.index + 1, of: TERMINAL_LAST_INDEX + 1, nextAt: new Date(s.terminal.t0_ms + Math.min(TERMINAL_LAST_INDEX, s.terminal.index + 1) * TERMINAL_EVERY_MS).toISOString(), endsAt: new Date(s.terminal.t0_ms + TERMINAL_LAST_INDEX * TERMINAL_EVERY_MS).toISOString() } : null,
      window: s.window_frozen ? { from: s.window_frozen.from, toExclusive: s.window_frozen.to_exclusive, frozenAt: new Date(s.window_frozen.frozen_at_ms).toISOString() } : null,
      keys: { kid: k.keys?.[0]?.kid ?? '', ksv: k.ksv ?? s.ksv, protection: (s.keyset as { protection?: string }).protection ?? '', notAfter: k.keys?.[0]?.not_after ?? '' },
      enrollBlocked: s.enroll_guard.blocked, lockedStreak: s.enroll_guard.locked_streak, outDir: this.outDir(), liveUpload: false, profile: profile(), now: new Date(now).toISOString(),
      devices: devices.map((d) => deviceView(d)),
    };
  }
}
export const deviceView = (d: DeviceRow) => ({ id: d.rid, state: d.state, label: d.label, fingerprint: groupDkid(d.dkid), createdAt: d.created_at, approvedAt: d.approved_at, activatedAt: d.activated_at, endedAt: d.ended_at, endReason: d.end_reason });
const groupDkid = (dkid: string) => hex(b64u.decode(dkid).slice(0, 16)).match(/.{4}/g)!.join(' ');
export function haltMessage(reason: string): string {
  const m: Record<string, string> = {
    COUNTER_CORRUPT: 'عدّاد النشر تالف أو غير منطقي.', ANCHOR_MISSING: 'ملف المرساة (نسخة العدّاد المستقلة) مفقود بينما للناشر تاريخ.', ANCHOR_CORRUPT: 'ملف المرساة تالف أو غير موقّع بمفتاح الناشر.',
    ANCHOR_EPOCH_MISMATCH: 'جيل المرساة لا يطابق جيل الناشر.', STATE_ROLLED_BACK: 'عدّاد الناشر أقدم من المرساة: يبدو أن قاعدة البيانات استُعيدت من نسخة قديمة.',
    REGISTRY_ROLLED_BACK: 'سجل الأجهزة أقدم من المرساة: يبدو أنه استُعيد من نسخة قديمة.', REGISTRY_CHANGED_OUTSIDE: 'سجل الأجهزة تغيّر خارج مسار الناشر.', KEY_MISMATCH: 'مفتاح التوقيع المحفوظ لا يطابق مجموعة المفاتيح المسجّلة.',
    CLOCK_BEHIND: 'ساعة الجهاز متأخرة عن آخر لقطة صدرت.', NO_RECIPIENTS_IN_NORMAL: 'لا أجهزة فعّالة في حالة عادية.', RECIPIENT_SET_MISMATCH: 'قائمة المستلمين الموقّعة لا تطابق السجل.', RECIPIENT_COUNT: 'عدد المستلمين خارج الحد المسموح.',
    STATE_CHANGED_UNDER_LOCK: 'تغيّرت الحالة أثناء الحجز.',
  };
  return m[reason] ?? reason;
}
