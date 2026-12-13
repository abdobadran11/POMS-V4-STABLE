// Database access of the publisher: the single state row, the device registry and the event log. Every function that CHANGES the registry or the state takes a client that already holds the state row lock
// (SELECT … FOR UPDATE) — that lock plus the advisory writer lock of publisher.ts is what makes this a single-writer system.
import type { Pool, PoolClient } from 'pg';
import crypto from 'node:crypto';

export type PublisherStatus = 'INIT' | 'NORMAL' | 'TERMINAL_REISSUE' | 'IDLE_NO_RECIPIENTS' | 'HALTED';
export type DeviceState = 'pending' | 'active' | 'revoked' | 'expired' | 'rejected';
export interface PendingEnvelope {
  seq: number; bytes: string; digest: string; rids: string[]; kind: 'normal' | 'terminal'; epoch: string; kid: string; ksv: number;
  issued_at_ms: number; expires_at_ms: number; next_due_ms: number; delivered: boolean; delivered_at_ms?: number; attempts: number; terminal_index?: number;
}
export interface TerminalState { t0_ms: number; index: number; consecutive_undelivered: number }
export interface FrozenWindow { from: string; to_exclusive: string; payload: unknown; frozen_at_ms: number }
export interface KeysetState { ksv: number; keys: { kid: string; pub: string; not_before: string; not_after: string }[]; revoked_kids: string[]; protection?: string }
export interface StateRow {
  status: PublisherStatus; enabled: boolean; office: string; epoch: string; ksv: number; keyset: KeysetState | Record<string, never>; last_reserved_seq: number; last_published_seq: number; gen: number;
  registry_version: number; registry_digest: string; pending: PendingEnvelope | null; terminal: TerminalState | null; window_frozen: FrozenWindow | null;
  enroll_guard: { locked_streak: number; blocked: boolean; min_seq?: number }; last_cycle_at: Date | null; last_published_at: Date | null; last_published_digest: string; halt_reason: string;
  alert: { code: string; message: string; since_ms: number } | null; upload_failures: number;
}
export interface DeviceRow {
  rid: string; dpk: string; dkid: string; state: DeviceState; label: string; req_digest: string; session_id: string; bundle_gen: number | null; bundle_issued_at: Date | null;
  approved_by_uid: string; approved_at: Date | null; activated_at: Date | null; ended_at: Date | null; ended_by_uid: string; end_reason: string; created_at: Date;
}
type Q = Pick<Pool | PoolClient, 'query'>;
const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const COLS = `status, enabled, office, epoch, ksv, keyset, last_reserved_seq::float8 AS last_reserved_seq, last_published_seq::float8 AS last_published_seq, gen::float8 AS gen, registry_version::float8 AS registry_version,
  registry_digest, pending, terminal, window_frozen, enroll_guard, last_cycle_at, last_published_at, last_published_digest, halt_reason, alert, upload_failures`;
const shape = (r: Record<string, unknown>): StateRow => ({ ...(r as unknown as StateRow), last_reserved_seq: num(r.last_reserved_seq), last_published_seq: num(r.last_published_seq), gen: num(r.gen), registry_version: num(r.registry_version) });

export async function readState(q: Q, lock = false): Promise<StateRow | null> {
  const r = await q.query(`SELECT ${COLS} FROM monitor_publisher_state WHERE id = 1${lock ? ' FOR UPDATE' : ''}`);
  return r.rows[0] ? shape(r.rows[0]) : null;
}
/** Patch columns of the state row. Values for jsonb columns are passed as objects and serialised here. */
export async function patchState(q: Q, patch: Partial<Record<keyof StateRow, unknown>>): Promise<void> {
  const keys = Object.keys(patch); if (!keys.length) return;
  const JSONB = new Set(['keyset', 'pending', 'terminal', 'window_frozen', 'enroll_guard', 'alert']);
  const sets = keys.map((k, i) => `${k} = $${i + 1}${JSONB.has(k) ? '::jsonb' : ''}`);
  const vals = keys.map((k) => { const v = (patch as Record<string, unknown>)[k]; return JSONB.has(k) ? (v === null ? null : JSON.stringify(v)) : v; });
  await q.query(`UPDATE monitor_publisher_state SET ${sets.join(', ')}, updated_at = now() WHERE id = 1`, vals);
}
export async function insertState(q: Q, o: { office: string; epoch: string; gen: number }) {
  await q.query(`INSERT INTO monitor_publisher_state (id, office, epoch, gen) VALUES (1, $1, $2, $3) ON CONFLICT (id) DO NOTHING`, [o.office, o.epoch, o.gen]);
}

const DEVICE_COLS = `rid, dpk, dkid, state, label, req_digest, session_id, bundle_gen::float8 AS bundle_gen, bundle_issued_at, approved_by_uid, approved_at, activated_at, ended_at, ended_by_uid, end_reason, created_at`;
export const listDevices = async (q: Q, states?: DeviceState[]): Promise<DeviceRow[]> =>
  (await q.query(`SELECT ${DEVICE_COLS} FROM monitor_devices ${states ? 'WHERE state = ANY($1)' : ''} ORDER BY created_at, rid`, states ? [states] : [])).rows as DeviceRow[];
export const getDevice = async (q: Q, rid: string): Promise<DeviceRow | null> => ((await q.query(`SELECT ${DEVICE_COLS} FROM monitor_devices WHERE rid = $1`, [rid])).rows[0] as DeviceRow) ?? null;
export const activeDevices = (q: Q) => listDevices(q, ['active']);

/** digest of the whole registry (rid:state lines, sorted): written by every legitimate mutation, recomputed before every publication; a row edited behind our back changes it. */
export async function registryDigest(q: Q): Promise<string> {
  const rows = (await q.query(`SELECT rid, state, dkid FROM monitor_devices ORDER BY rid`)).rows as { rid: string; state: string; dkid: string }[];
  return crypto.createHash('sha256').update(rows.map((r) => `${r.rid}:${r.dkid}:${r.state}`).join('\n')).digest('base64url');
}
/** the one place that bumps the registry version + digest: call it after any change to monitor_devices, inside the same transaction. */
export async function touchRegistry(q: Q, s: { registry_version: number }): Promise<number> {
  const v = s.registry_version + 1; s.registry_version = v;
  await patchState(q, { registry_version: v, registry_digest: await registryDigest(q) });
  return v;
}

export async function logEvent(q: Q, kind: string, detail: Record<string, unknown> = {}, actor = 'system') {
  await q.query(`INSERT INTO monitor_events (kind, actor, detail) VALUES ($1, $2, $3::jsonb)`, [kind, actor, JSON.stringify(detail)]);
}
export const recentEvents = async (q: Q, limit = 50) => (await q.query(`SELECT id::int, at, kind, actor, detail FROM monitor_events ORDER BY id DESC LIMIT $1`, [limit])).rows;

export async function withTx<T>(pool: Pool, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; } catch (e) { try { await c.query('ROLLBACK'); } catch { /* connection already gone */ } throw e; } finally { c.release(); }
}
