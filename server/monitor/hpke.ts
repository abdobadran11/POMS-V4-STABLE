// The ONE cipher suite of contract V2: HPKE RFC 9180, mode Base, DHKEM(P-256, HKDF-SHA256) 0x0010 / HKDF-SHA256 0x0001 / AES-256-GCM 0x0002.
// The implementation is the vendored panva/hpke 1.1.10 (vendor/monitor/hpke-1.1.10.js, SHA-256 pinned in vendor/SHA256SUMS and checked by the static gate): nothing is hand-rolled here.
// All context is passed through `info` with an empty AAD, exactly like the consumer (the Python reference library does not take an AAD in single-shot mode).
import { CipherSuite, KEM_DHKEM_P256_HKDF_SHA256, KDF_HKDF_SHA256, AEAD_AES_256_GCM } from '../../vendor/monitor/hpke-1.1.10.js';
import { concat, utf8, NUL, sha256 } from './codec.ts';

export const SUITE_ID = 'hpke-p256-hkdf256-a256gcm';
let suite: CipherSuite | null = null;
export const getSuite = () => (suite ??= new CipherSuite(KEM_DHKEM_P256_HKDF_SHA256, KDF_HKDF_SHA256, AEAD_AES_256_GCM));

/** info of the per-device CEK wrap: "poms.monitor.v2.wrap" 0x00 rid(16) dkid(32) SHA-256(H). */
export const wrapInfo = (rid: Uint8Array, dkid: Uint8Array, headerHash: Uint8Array) => concat(utf8('poms.monitor.v2.wrap'), NUL, rid, dkid, headerHash);
/** info of the enrollment challenge: "poms.monitor.v2.enroll" 0x00 ch_id dkid req_digest epoch SHA-256(JCS(bundle without challenge)). */
export const enrollInfo = (chId: Uint8Array, dkid: Uint8Array, reqDigest: Uint8Array, epoch: Uint8Array, bundleBodyHash: Uint8Array) => concat(utf8('poms.monitor.v2.enroll'), NUL, chId, dkid, reqDigest, epoch, bundleBodyHash);
/** dkid = SHA-256 of the 65-byte uncompressed device public key. */
export const dkidOf = (dpk: Uint8Array) => sha256(dpk);

export async function sealTo(publicKeyBytes: Uint8Array, plaintext: Uint8Array, info: Uint8Array) {
  const s = getSuite();
  const r = await s.Seal(await s.DeserializePublicKey(publicKeyBytes), plaintext, { info });
  return { enc: new Uint8Array(r.encapsulatedSecret), ct: new Uint8Array(r.ciphertext) };
}
/** true only for a valid uncompressed P-256 point (the same check the library applies before sealing). */
export async function validDevicePublicKey(bytes: Uint8Array): Promise<boolean> {
  if (bytes.length !== 65 || bytes[0] !== 4) return false;
  try { await getSuite().DeserializePublicKey(bytes); return true; } catch { return false; }
}
/** A fresh P-256 public key whose private half is non-extractable and never referenced again: the "sink recipient" of the terminal envelope (§8.6). Nobody can ever open what is sealed to it. */
export async function sinkRecipientKey(): Promise<Uint8Array> {
  const s = getSuite();
  const kp = await s.GenerateKeyPair(false);
  return new Uint8Array(await s.SerializePublicKey(kp.publicKey));
}
