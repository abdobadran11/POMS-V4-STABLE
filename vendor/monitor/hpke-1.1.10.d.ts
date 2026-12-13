// Minimal typings for the vendored panva/hpke 1.1.10 bundle (vendor/monitor/hpke-1.1.10.js, SHA-256 in vendor/SHA256SUMS). Only the surface the publisher uses.
export declare const KEM_DHKEM_P256_HKDF_SHA256: unknown;
export declare const KDF_HKDF_SHA256: unknown;
export declare const AEAD_AES_256_GCM: unknown;
export declare class CipherSuite {
  constructor(kem: unknown, kdf: unknown, aead: unknown);
  GenerateKeyPair(extractable?: boolean): Promise<{ publicKey: CryptoKey; privateKey: CryptoKey }>;
  SerializePublicKey(key: CryptoKey): Promise<Uint8Array>;
  DeserializePublicKey(bytes: Uint8Array): Promise<CryptoKey>;
  Seal(publicKey: CryptoKey, plaintext: Uint8Array, options?: { info?: Uint8Array; aad?: Uint8Array }): Promise<{ encapsulatedSecret: Uint8Array; ciphertext: Uint8Array }>;
  Open(privateKey: CryptoKey, enc: Uint8Array, ciphertext: Uint8Array, options?: { info?: Uint8Array; aad?: Uint8Array }): Promise<Uint8Array>;
}
