// Custody of the Monitor SIGNING key (Ed25519), kept completely apart from the POMS update-signing keys (those are verified through server/system/trusted-keys.json; this module never reads them).
// The key is created on this machine, never leaves it, and is never in Git, a log or a backup:
//   · Windows: protected with DPAPI in the CurrentUser scope, i.e. only the Windows account that runs the POMS service can unprotect the file (PowerShell + System.Security, no native module);
//   · Linux / development: a file with mode 0600 in a 0700 directory OUTSIDE the repository (`file-mode-0600`; no encryption at rest, development only: the stored record says so).
// Both go through the same small interface so the publisher does not care which one it has. A copy of the key file on another account / machine is useless under DPAPI (that is the point), so an off-line, owner-held
// recovery copy is a separate decision (docs/T06-PUBLISHER-AR.md §residual): losing the key means a new key and a new epoch with every device enrolled again (contract §9.4), never a silent fallback.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { b64u, sha256 } from './codec.ts';
import { KEY_VALIDITY_MS, monitorKeyDir } from './config.ts';
import type { Signer } from './envelope.ts';

export interface PublicKeyInfo { kid: string; pub: string; not_before: string; not_after: string }
export interface Protector { readonly name: 'dpapi-current-user' | 'file-mode-0600'; protect(plain: Buffer): Promise<Buffer>; unprotect(blob: Buffer): Promise<Buffer> }
const ENTROPY = 'poms.monitor.signing.v1';   // DPAPI optional entropy: not a secret, it only separates this use from any other DPAPI blob of the account

export const fileProtector: Protector = { name: 'file-mode-0600', protect: async (p) => Buffer.from(p), unprotect: async (b) => Buffer.from(b) };

type Runner = (script: string, stdin: string) => Promise<string>;
const powershell: Runner = (script, stdin) => new Promise((resolve, reject) => {
  const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let out = '', err = '';
  ps.stdout.on('data', (d) => (out += d)); ps.stderr.on('data', (d) => (err += d));
  ps.on('error', reject);
  ps.on('close', (code) => (code === 0 ? resolve(out.trim()) : reject(new Error('DPAPI call failed' + (err ? ': ' + err.split('\n')[0].slice(0, 120) : '')))));
  ps.stdin.end(stdin);
});
/** DPAPI, CurrentUser scope. `run` is injectable for tests; the real run needs Windows (see docs/T06 for what was and was not exercised). */
export function dpapiProtector(run: Runner = powershell): Protector {
  const common = `Add-Type -AssemblyName System.Security; $in=[Convert]::FromBase64String(([Console]::In.ReadToEnd()).Trim()); $e=[Text.Encoding]::UTF8.GetBytes('${ENTROPY}'); `;
  return {
    name: 'dpapi-current-user',
    protect: async (plain) => Buffer.from(await run(common + `[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($in,$e,[Security.Cryptography.DataProtectionScope]::CurrentUser))`, plain.toString('base64')), 'base64'),
    unprotect: async (blob) => Buffer.from(await run(common + `[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect($in,$e,[Security.Cryptography.DataProtectionScope]::CurrentUser))`, blob.toString('base64')), 'base64'),
  };
}
export const defaultProtector = (): Protector => (process.platform === 'win32' && process.env.POMS_MONITOR_KEY_PROTECTION !== 'file' ? dpapiProtector() : fileProtector);

interface KeyRecord { v: 1; protection: Protector['name']; kid: string; pub: string; not_before: string; not_after: string; blob: string }
const FILE = /^monitor-signing-([a-z0-9-]+)\.json$/;

export interface SigningKeyStore {
  readonly protection: Protector['name'];
  /** the active public key, or null when none was ever created here */
  active(): Promise<PublicKeyInfo | null>;
  create(nowMs: number): Promise<PublicKeyInfo>;
  signer(ksv: number): Promise<Signer>;
  /** the anchor of the publisher state is signed with the same key so a copy cannot be forged without it */
  signRaw(bytes: Uint8Array): Promise<Uint8Array>;
}
const iso = (ms: number) => new Date(Math.floor(ms / 1000) * 1000).toISOString().slice(0, 19) + 'Z';

export function openKeyStore(dir = monitorKeyDir(), protector: Protector = defaultProtector()): SigningKeyStore {
  const files = () => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => FILE.test(f)).sort() : []);
  const read = (f: string): KeyRecord => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as KeyRecord;
  const latest = (): KeyRecord | null => { const f = files(); return f.length ? read(f[f.length - 1]) : null; };
  const priv = async (rec: KeyRecord) => {
    if (rec.protection !== protector.name) throw new Error(`the signing key was protected with ${rec.protection} but this machine uses ${protector.name}: refusing to guess`);
    return crypto.createPrivateKey({ key: await protector.unprotect(Buffer.from(rec.blob, 'base64')), format: 'der', type: 'pkcs8' });
  };
  const info = (r: KeyRecord): PublicKeyInfo => ({ kid: r.kid, pub: r.pub, not_before: r.not_before, not_after: r.not_after });
  return {
    protection: protector.name,
    async active() { const r = latest(); return r ? info(r) : null; },
    async create(nowMs) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); try { fs.chmodSync(dir, 0o700); } catch { /* Windows: ACL of the profile */ }
      const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
      const pub = new Uint8Array(publicKey.export({ format: 'der', type: 'spki' })).slice(-32);
      const kid = 'monitor-sign-' + Buffer.from(sha256(pub)).toString('hex').slice(0, 10);
      const rec: KeyRecord = { v: 1, protection: protector.name, kid, pub: b64u.encode(pub), not_before: iso(nowMs - 5 * 60_000), not_after: iso(nowMs + KEY_VALIDITY_MS),
        blob: (await protector.protect(Buffer.from(privateKey.export({ format: 'der', type: 'pkcs8' })))).toString('base64') };
      const file = path.join(dir, `monitor-signing-${kid}.json`);
      fs.writeFileSync(file, JSON.stringify(rec, null, 2), { mode: 0o600, flag: 'wx' });   // wx: an existing key is never overwritten
      return info(rec);
    },
    async signer(ksv) {
      const rec = latest(); if (!rec) throw new Error('no signing key');
      const key = await priv(rec);
      return { kid: rec.kid, ksv, sign: (bytes) => new Uint8Array(crypto.sign(null, bytes, key)) };
    },
    async signRaw(bytes) { const rec = latest(); if (!rec) throw new Error('no signing key'); return new Uint8Array(crypto.sign(null, bytes, await priv(rec))); },
  };
}
export function verifyRaw(pubB64: string, bytes: Uint8Array, sig: Uint8Array): boolean {
  try {
    const raw = b64u.decode(pubB64);
    const key = crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(raw)]), format: 'der', type: 'spki' });
    return crypto.verify(null, bytes, key, sig);
  } catch { return false; }
}
