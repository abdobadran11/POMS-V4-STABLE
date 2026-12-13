// Builds poms.monitor.envelope.v2 exactly as contract §5 says: JCS, Ed25519 over "poms.monitor.envelope.v2\n" ‖ JCS(envelope without signature), one fresh CEK per snapshot sealed to every device with HPKE,
// the payload encrypted ONCE with AES-256-GCM (AAD = JCS(header)) after padding to 1024 / 2048 bytes, rcpt sorted by the decoded rid bytes. The only thing that reads this output is the consumer (tests do exactly that).
import crypto from 'node:crypto';
import { b64u, canonicalize, cmpBytes, concat, isoSeconds, randomBytes, sha256, utf8 } from './codec.ts';
import { SUITE_ID, dkidOf, sealTo, wrapInfo } from './hpke.ts';

export const ENVELOPE_SCHEMA = 'poms.monitor.envelope.v2';
export const SIGN_PREFIX = 'poms.monitor.envelope.v2\n';
export const MAX_ENVELOPE_BYTES = 16 * 1024;
export const MAX_RECIPIENTS = 10;
export const TTL_MS = 24 * 3600_000;
export const PAYLOAD_SIZES = [1024, 2048] as const;
const HEADER_FIELDS = ['schema', 'suite', 'office', 'epoch', 'seq', 'issued_at', 'expires_at', 'kid', 'ksv', 'nonce'] as const;

export interface Recipient { rid: Uint8Array; dpk: Uint8Array }
export interface Signer { kid: string; ksv: number; sign(bytes: Uint8Array): Uint8Array | Promise<Uint8Array> }
export interface BuiltEnvelope { bytes: Uint8Array; text: string; env: Record<string, unknown>; digest: string; rids: string[]; seq: number; issuedAt: string; expiresAt: string; payloadSize: number }
export class EnvelopeError extends Error { constructor(public code: string, detail = '') { super(code + (detail ? ': ' + detail : '')); } }

export const signingBytes = (env: Record<string, unknown>) => { const { signature: _s, ...rest } = env; return utf8(SIGN_PREFIX + canonicalize(rest)); };
const headerOf = (env: Record<string, unknown>, rids: string[]) => {
  const h: Record<string, unknown> = {}; for (const k of HEADER_FIELDS) h[k] = env[k]; h.rids = rids; return utf8(canonicalize(h));
};
export const digestOfEnvelope = (env: Record<string, unknown>) => b64u.encode(sha256(utf8(canonicalize(env))));

/** Pads with U+0020 on the right to the smallest approved size; the payload must already be a validated poms.monitor.metrics.v1 object. */
export function padPayload(payload: unknown): Uint8Array {
  const raw = utf8(JSON.stringify(payload));
  const size = PAYLOAD_SIZES.find((n) => raw.length <= n);
  if (!size) throw new EnvelopeError('PAYLOAD_TOO_LARGE');
  const out = new Uint8Array(size).fill(0x20); out.set(raw); return out;
}

export async function buildEnvelope(o: { office: string; epoch: Uint8Array; seq: number; issuedAtMs: number; recipients: Recipient[]; payload: unknown; signer: Signer; ttlMs?: number }): Promise<BuiltEnvelope> {
  const { recipients } = o;
  if (!Number.isSafeInteger(o.seq) || o.seq < 1) throw new EnvelopeError('BAD_SEQ');
  if (recipients.length < 1 || recipients.length > MAX_RECIPIENTS) throw new EnvelopeError('BAD_RECIPIENTS', String(recipients.length));
  if (o.epoch.length !== 16) throw new EnvelopeError('BAD_EPOCH');
  const sorted = [...recipients].sort((a, b) => cmpBytes(a.rid, b.rid));
  for (let i = 1; i < sorted.length; i++) if (cmpBytes(sorted[i - 1].rid, sorted[i].rid) === 0) throw new EnvelopeError('DUPLICATE_RID');
  for (const r of sorted) if (r.rid.length !== 16 || r.dpk.length !== 65) throw new EnvelopeError('BAD_RECIPIENT');
  const issuedMs = Math.floor(o.issuedAtMs / 1000) * 1000, ttl = o.ttlMs ?? TTL_MS;
  if (ttl <= 0 || ttl > TTL_MS) throw new EnvelopeError('BAD_TTL');
  const rids = sorted.map((r) => b64u.encode(r.rid));
  const nonce = randomBytes(12), cek = randomBytes(32);
  const env: Record<string, unknown> = {
    schema: ENVELOPE_SCHEMA, suite: SUITE_ID, office: o.office, epoch: b64u.encode(o.epoch), seq: o.seq, issued_at: isoSeconds(issuedMs), expires_at: isoSeconds(issuedMs + ttl),
    kid: o.signer.kid, ksv: o.signer.ksv, nonce: b64u.encode(nonce), rcpt: rids.map((rid) => ({ rid, enc: '', wrap: '' })), ct: '', signature: '',
  };
  const header = headerOf(env, rids), headerHash = sha256(header);
  const plain = padPayload(o.payload);
  const gcm = crypto.createCipheriv('aes-256-gcm', cek, nonce); gcm.setAAD(header);
  env.ct = b64u.encode(concat(new Uint8Array(gcm.update(plain)), new Uint8Array(gcm.final()), new Uint8Array(gcm.getAuthTag())));
  const rcpt = env.rcpt as { rid: string; enc: string; wrap: string }[];
  for (const [i, r] of sorted.entries()) {
    const w = await sealTo(r.dpk, cek, wrapInfo(r.rid, dkidOf(r.dpk), headerHash));
    rcpt[i].enc = b64u.encode(w.enc); rcpt[i].wrap = b64u.encode(w.ct);
  }
  cek.fill(0);
  env.signature = b64u.encode(await o.signer.sign(signingBytes(env)));
  const text = canonicalize(env), bytes = utf8(text);
  if (bytes.length > MAX_ENVELOPE_BYTES) throw new EnvelopeError('TOO_LARGE', String(bytes.length));
  return { bytes, text, env, digest: digestOfEnvelope(env), rids, seq: o.seq, issuedAt: env.issued_at as string, expiresAt: env.expires_at as string, payloadSize: plain.length };
}
