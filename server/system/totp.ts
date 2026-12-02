// RFC 6238 time-based one-time passwords (HMAC-SHA1, 30 s, 6 digits) — compatible with Google Authenticator, Microsoft Authenticator, Authy…
import crypto from 'node:crypto';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const b32encode = (buf: Buffer) => { let bits = 0, v = 0, out = ''; for (const b of buf) { v = (v << 8) | b; bits += 8; while (bits >= 5) { out += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } } if (bits > 0) out += B32[(v << (5 - bits)) & 31]; return out; };
export const b32decode = (s: string) => { let bits = 0, v = 0; const out: number[] = []; for (const c of s.toUpperCase().replace(/=+$/, '')) { const i = B32.indexOf(c); if (i < 0) continue; v = (v << 5) | i; bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out); };
export const newTotpSecret = () => b32encode(crypto.randomBytes(20));
export function hotp(secretB32: string, counter: number, digits = 6): string {
  const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(counter)); const h = crypto.createHmac('sha1', b32decode(secretB32)).update(buf).digest(); const o = h[h.length - 1] & 15;
  return String(((h[o] & 0x7f) << 24 | h[o + 1] << 16 | h[o + 2] << 8 | h[o + 3]) % 10 ** digits).padStart(digits, '0');
}
export const totpNow = (secretB32: string, at = Date.now()) => hotp(secretB32, Math.floor(at / 30000));
/** Returns the matching time-step counter (so the caller can refuse a replay of the same step) or null. `window` = accepted steps either side (clock drift). */
export function totpVerify(secretB32: string, code: string, at = Date.now(), window = 1): number | null {
  const c = Math.floor(at / 30000); const given = Buffer.from(code);
  for (let d = -window; d <= window; d++) { const exp = Buffer.from(hotp(secretB32, c + d)); if (exp.length === given.length && crypto.timingSafeEqual(exp, given)) return c + d; }
  return null;
}
export const otpauthUri = (secretB32: string, account: string, issuer = 'POMS Enterprise') => `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secretB32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
