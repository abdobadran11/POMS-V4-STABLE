// POMS Monitor publisher (T06): byte-level helpers shared by the envelope, the enrollment bundle and the tests. Pure functions, no I/O.
// Contract: docs/T06-PUBLISHER-AR.md (poms.monitor.envelope.v2, frozen 2026-12-13). JCS here is the restricted RFC 8785 the consumer implements (null, boolean, string, safe integer, array, object).
import crypto from 'node:crypto';

export const b64u = {
  encode: (b: Uint8Array): string => Buffer.from(b).toString('base64url'),
  /** strict: no padding, url-safe alphabet, canonical encoding only (the consumer rejects anything else). */
  decode(s: string): Uint8Array {
    if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) throw new TypeError('base64url');
    const out = new Uint8Array(Buffer.from(s, 'base64url'));
    if (Buffer.from(out).toString('base64url') !== s) throw new TypeError('base64url (non canonical)');
    return out;
  },
};
export const utf8 = (s: string) => new Uint8Array(Buffer.from(s, 'utf8'));
export const concat = (...parts: Uint8Array[]): Uint8Array => new Uint8Array(Buffer.concat(parts));
export const NUL = new Uint8Array([0]);
export const sha256 = (b: Uint8Array): Uint8Array => new Uint8Array(crypto.createHash('sha256').update(b).digest());
export const randomBytes = (n: number): Uint8Array => new Uint8Array(crypto.randomBytes(n));
export const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
export const equalBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && crypto.timingSafeEqual(a, b);
/** byte-wise comparison (the contract sorts rcpt by decoded rid, never by the text form). */
export const cmpBytes = (a: Uint8Array, b: Uint8Array) => { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i]; return a.length - b.length; };

export type Json = null | boolean | string | number | Json[] | { [k: string]: Json };
export function canonicalize(v: unknown): string {
  if (v === null) return 'null';
  switch (typeof v) {
    case 'string': return JSON.stringify(v);
    case 'boolean': return v ? 'true' : 'false';
    case 'number': if (!Number.isSafeInteger(v)) throw new TypeError('JCS: only safe integers are allowed by the contract'); return String(v);
    case 'object': {
      if (Array.isArray(v)) return '[' + v.map(canonicalize).join(',') + ']';
      const o = v as Record<string, unknown>;
      return '{' + Object.keys(o).sort().map((k) => JSON.stringify(k) + ':' + canonicalize(o[k])).join(',') + '}';   // UTF-16 code unit order, as RFC 8785 requires
    }
    default: throw new TypeError('JCS: unsupported type');
  }
}

/** `2026-01-01T00:00:00Z` (whole seconds, always Z): the only timestamp form the consumer accepts. */
export const isoSeconds = (ms: number) => new Date(Math.floor(ms / 1000) * 1000).toISOString().slice(0, 19) + 'Z';

/** 4 groups of 4 hex digits: the 128-bit fingerprint the owner compares by eye. */
export const groupFingerprint = (bytes16: Uint8Array) => hex(bytes16.slice(0, 16)).match(/.{4}/g)!.join(' ');
