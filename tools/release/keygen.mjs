// Creates the Ed25519 key pair used to sign update packages. The PRIVATE key is written OUTSIDE the repository (default ~/POMS-Dev/keys/) with mode 0600 and must never be committed,
// copied into an installer or uploaded; the PUBLIC key goes to server/system/trusted-keys.json (safe to commit and to ship).
// node tools/release/keygen.mjs [key-id] [private-key-path]
import crypto from 'node:crypto'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const id = process.argv[2] || `poms-${new Date().toISOString().slice(0, 10)}`; const priv = process.argv[3] || path.join(os.homedir(), 'POMS-Dev', 'keys', `${id}.private.pem`);
if (fs.existsSync(priv)) { console.error(`refusing to overwrite ${priv}`); process.exit(1); }
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
fs.mkdirSync(path.dirname(priv), { recursive: true, mode: 0o700 }); fs.writeFileSync(priv, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
const pubFile = new URL('../../server/system/trusted-keys.json', import.meta.url); let cur = { keys: [] }; try { cur = JSON.parse(fs.readFileSync(pubFile, 'utf8')); } catch { /* new */ }
cur.keys.push({ id, publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString() }); fs.writeFileSync(pubFile, JSON.stringify(cur, null, 2) + '\n');
console.log(`key id: ${id}\nprivate key: ${priv} (keep it safe, back it up offline)\npublic key added to server/system/trusted-keys.json`);
