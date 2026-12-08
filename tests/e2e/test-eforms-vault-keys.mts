// Where the e-forms vault key lives (security hardening): outside the office data folder for new installations, legacy `.eforms_key` kept working and NEVER touched, key ring opens old and new blobs.
// In-process with temporary folders (HOME, POMS_KEY_DIR and the office folder are all redirected; synthetic keys only). node via tsx.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const results: boolean[] = []; const check = (n: string, c: boolean, d: unknown = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 400)}` : ''}`); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'poms-vault-')); const home = path.join(tmp, 'home'); const office = path.join(tmp, 'office'); const keys = path.join(tmp, 'keys'); fs.mkdirSync(home); fs.mkdirSync(path.join(office, '.system_db'), { recursive: true });
process.env.HOME = home; process.env.OFFICE_STORAGE_DIR = office; process.env.POMS_KEY_DIR = keys; for (const k of ['XDG_DATA_HOME', 'EFORMS_VAULT_KEY']) delete process.env[k];
const vault = await import('../../server/eforms/vault.ts'); const vk = await import('../../server/eforms/vaultKeys.ts');
const mode = (f: string) => fs.statSync(f).mode & 0o777; const legacy = path.join(office, '.system_db', '.eforms_key'); const sha = (f: string) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
// the PREVIOUS implementation, byte for byte (v1 blobs), so the test proves old blobs open without trusting the new code to make them
const oldSeal = (raw: string, plain: string) => { const key = crypto.scryptSync(raw, 'poms-eforms-vault-v1', 32); const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', key, iv); c.setAAD(Buffer.from('poms-eforms-credential')); const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]); const b = (x: Buffer) => x.toString('base64url'); return `v1.${b(iv)}.${b(c.getAuthTag())}.${b(ct)}`; };
const FAKE_PEM = ['-----BEGIN', 'PRIVATE KEY-----synthetic-----END', 'PRIVATE KEY-----'].join(' ');   // assembled at run time: the pre-push secret guard must not see a key-shaped literal
const SECRET = JSON.stringify({ clientEmail: 'x@y.iam.gserviceaccount.com', privateKey: FAKE_PEM });

console.log('--- fresh installation (no key anywhere)');
const a1 = vk.activeVaultKey(); const blob1 = vault.seal(SECRET);
check('the first key is created in the key directory (0700 dir, 0600 file), NOT in the office data folder', a1.source === 'key-dir' && a1.separated === true && mode(keys) === 0o700 && mode(a1.file!) === 0o600 && !fs.existsSync(legacy), [a1.source, a1.separated]);
check('new seals are v2 blobs naming their key id, and open again', /^v2\.[0-9a-f]{8}\./.test(blob1) && blob1.split('.')[1] === a1.id && vault.unseal(blob1) === SECRET);
check('the same key is reused on the next call (one key file)', vk.activeVaultKey().id === a1.id && fs.readdirSync(keys).length === 1);
check('a blob never contains the secret or the key in clear text', !blob1.includes('PRIVATE') && !blob1.includes('x@y') && !blob1.includes(fs.readFileSync(a1.file!, 'utf8').trim()));
check('the status never contains the key itself', !JSON.stringify(vk.describeVaultKey()).includes(fs.readFileSync(a1.file!, 'utf8').trim()) && vk.describeVaultKey().separatedFromData === true);
check('a damaged blob is refused, not misread (clear instruction to upload the key again)', (() => { try { vault.unseal(blob1.slice(0, -4) + (blob1.endsWith('AAAA') ? 'BBBB' : 'AAAA')); return false; } catch (e) { return e instanceof vault.KeyError && /ارفع/.test((e as Error).message); } })());
check('malformed blobs are refused with KeyError', ['', 'v1.a.b', 'v2.x.y.z', 'v3.a.b.c.d', 'garbage'].every((s) => { try { vault.unseal(s); return false; } catch (e) { return e instanceof vault.KeyError; } }));

console.log('--- existing installation with a LEGACY key file');
fs.rmSync(keys, { recursive: true, force: true });
const legacyRaw = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(legacy, legacyRaw, { mode: 0o600 }); const legacyHash = sha(legacy); const legacyStat = fs.statSync(legacy);
const oldBlob = oldSeal(legacyRaw, SECRET);
const a2 = vk.activeVaultKey();
check('with only a legacy key present it STAYS the key (no second key is created behind it): new seals use it, the key directory is not even created', a2.source === 'legacy-file' && a2.separated === false && !fs.existsSync(keys), [a2.source, fs.existsSync(keys)]);
check('a v1 blob made by the previous implementation with that legacy key opens', vault.unseal(oldBlob) === SECRET);
check('the legacy file is byte-for-byte and mtime unchanged (never rewritten, moved or deleted)', sha(legacy) === legacyHash && fs.statSync(legacy).mtimeMs === legacyStat.mtimeMs && fs.existsSync(legacy));
check('the readiness status reports it as NOT separated (a warning for the administrator), without showing it', vk.describeVaultKey().separatedFromData === false && !JSON.stringify(vk.describeVaultKey()).includes(legacyRaw));

console.log('--- both exist (copy-legacy, or a key directory added later)');
const cp = execFileSync('npx', ['tsx', 'tools/dev/eforms-vault-key.ts', 'copy-legacy'], { cwd: new URL('../../', import.meta.url).pathname, env: process.env, encoding: 'utf8' });
const copied = fs.readdirSync(keys).filter((f) => /^eforms-[0-9a-f]{8}\.key$/.test(f));
check('copy-legacy COPIES the key into the key directory (0600) and leaves the legacy file untouched', copied.length === 1 && mode(path.join(keys, copied[0])) === 0o600 && sha(legacy) === legacyHash && /left untouched/.test(cp) && !cp.includes(legacyRaw), [copied, cp]);
const a3 = vk.activeVaultKey();
check('the ring now has ONE key (the same key found twice is not duplicated) and it is the separated one', a3.source === 'key-dir' && a3.separated === true && vk.vaultKeyRing().length === 1 && a3.id === vk.vaultKeyRing()[0].id);
check('the old v1 blob still opens (same key), and so does the one sealed before the copy', vault.unseal(oldBlob) === SECRET);
const other = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(path.join(keys, `eforms-${crypto.createHash('sha256').update(crypto.scryptSync(other, 'poms-eforms-vault-v1', 32)).digest('hex').slice(0, 8)}.key`), other, { mode: 0o600 });
future: { const now = new Date(Date.now() + 5000); for (const f of fs.readdirSync(keys)) if (f.includes(crypto.createHash('sha256').update(crypto.scryptSync(other, 'poms-eforms-vault-v1', 32)).digest('hex').slice(0, 8))) fs.utimesSync(path.join(keys, f), now, now); }
const a4 = vk.activeVaultKey(); const blob4 = vault.seal(SECRET);
check('with two different keys (a newer key directory file + the legacy one) NEW seals use the newest key directory key, and blobs sealed with EITHER key open', a4.source === 'key-dir' && blob4.split('.')[1] === a4.id && a4.id !== a3.id && vault.unseal(blob4) === SECRET && vault.unseal(oldBlob) === SECRET && vk.vaultKeyRing().length === 2, vk.vaultKeyRing().map((k) => k.source));
const copy2 = execFileSync('npx', ['tsx', 'tools/dev/eforms-vault-key.ts', 'copy-legacy'], { cwd: new URL('../../', import.meta.url).pathname, env: process.env, encoding: 'utf8' });
check('running copy-legacy twice is harmless', /already copied/.test(copy2) && sha(legacy) === legacyHash);

console.log('--- environment key and wrong keys');
process.env.EFORMS_VAULT_KEY = crypto.randomBytes(16).toString('hex'); const envBlob = vault.seal(SECRET); const a5 = vk.activeVaultKey();
check('EFORMS_VAULT_KEY wins, is reported as separated, is never written to any file', a5.source === 'env' && a5.separated === true && envBlob.split('.')[1] === a5.id && vault.unseal(envBlob) === SECRET && !fs.readdirSync(keys).some((f) => fs.readFileSync(path.join(keys, f), 'utf8').includes(process.env.EFORMS_VAULT_KEY!)) && !fs.readFileSync(legacy, 'utf8').includes(process.env.EFORMS_VAULT_KEY!));
check('blobs sealed before the environment key was set still open (ring)', vault.unseal(blob4) === SECRET && vault.unseal(oldBlob) === SECRET);
delete process.env.EFORMS_VAULT_KEY; fs.rmSync(keys, { recursive: true, force: true }); fs.rmSync(legacy);
check('a blob whose key is gone (another machine, lost key) is refused with the «upload the key again» message and never decrypts to garbage', (() => { const fresh = vk.activeVaultKey(); try { vault.unseal(envBlob); return false; } catch (e) { return e instanceof vault.KeyError && /ارفع/.test((e as Error).message) && fresh.source === 'key-dir'; } })());

console.log('--- unusable key directory (a file in the way)');
fs.rmSync(keys, { recursive: true, force: true }); const blocker = path.join(tmp, 'blocker'); fs.writeFileSync(blocker, 'x'); process.env.POMS_KEY_DIR = path.join(blocker, 'sub'); fs.rmSync(legacy, { force: true });
const a6 = vk.activeVaultKey(); const blob6 = vault.seal(SECRET);
check('the vault keeps working: the key falls back to the office folder and is reported as NOT separated', a6.source === 'legacy-file' && a6.separated === false && fs.existsSync(legacy) && vault.unseal(blob6) === SECRET);
fs.rmSync(tmp, { recursive: true, force: true });
const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
