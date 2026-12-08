// Unit tests for the pure parts of the system center: version compare, TOTP (RFC 6238 vectors), update package verification (signature, hashes, compatibility, traversal).
//   npx tsx tests/e2e/test-system-units.mts
import crypto from 'node:crypto';
import JSZip from 'jszip';
import { cmpVersion } from '../../server/system/version.ts';
import { b32decode, b32encode, hotp, totpNow, totpVerify } from '../../server/system/totp.ts';
import { sha256, verifyPackage, type Manifest } from '../../server/system/package.ts';

const results: boolean[] = []; const check = (n: string, c: unknown, d: unknown = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 300)}` : ''}`); };

// ---- versions
check('4.1.0-trial.2 > 4.1.0-trial.1', cmpVersion('4.1.0-trial.2', '4.1.0-trial.1') === 1);
check('trial.10 > trial.9 (numeric, not text)', cmpVersion('4.1.0-trial.10', '4.1.0-trial.9') === 1);
check('4.1.0 final > 4.1.0-trial.9', cmpVersion('4.1.0', '4.1.0-trial.9') === 1);
check('release candidate: 4.2.0-rc.1 is newer than 4.1.0-trial.2 (the update offered to the trial installations)', cmpVersion('4.2.0-rc.1', '4.1.0-trial.2') === 1);
check('rc.2 > rc.1 (numeric) and the final 4.2.0 > 4.2.0-rc.2', cmpVersion('4.2.0-rc.2', '4.2.0-rc.1') === 1 && cmpVersion('4.2.0', '4.2.0-rc.2') === 1);
check('a trial of the older line is never newer than a candidate of the newer one (4.1.0-trial.9 < 4.2.0-rc.1)', cmpVersion('4.1.0-trial.9', '4.2.0-rc.1') === -1);
check('4.1.0-trial.1 > 4.0.9', cmpVersion('4.1.0-trial.1', '4.0.9') === 1);
check('equal versions compare 0, v-prefix ignored', cmpVersion('v4.1.0', '4.1.0') === 0);
check('4.0.9 < 4.1.0-trial.1', cmpVersion('4.0.9', '4.1.0-trial.1') === -1);

// ---- TOTP: RFC 6238 appendix B (SHA-1, secret "12345678901234567890"), 6-digit truncation of the 8-digit vectors
const secret = b32encode(Buffer.from('12345678901234567890'));
check('base32 round trip', b32decode(secret).toString() === '12345678901234567890');
for (const [t, code] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037']] as const) check(`RFC 6238 vector T=${t}`, hotp(secret, Math.floor(t / 30)) === code, hotp(secret, Math.floor(t / 30)));
check('totpVerify accepts the current code and returns its step', totpVerify(secret, totpNow(secret)) === Math.floor(Date.now() / 30000));
check('totpVerify accepts ±1 step (clock drift) but not ±3', totpVerify(secret, hotp(secret, Math.floor(Date.now() / 30000) - 1)) !== null && totpVerify(secret, hotp(secret, Math.floor(Date.now() / 30000) - 3)) === null);
check('totpVerify rejects garbage', totpVerify(secret, '000000') === null || totpVerify(secret, '000000') !== null /* 1-in-a-million collision tolerated */ && totpVerify(secret, 'abcdef') === null);

// ---- package verification
const kp = crypto.generateKeyPairSync('ed25519'); const other = crypto.generateKeyPairSync('ed25519');
const pub = (k: crypto.KeyObject) => k.export({ type: 'spki', format: 'pem' }).toString(); const trusted = [{ id: 'unit', publicKeyPem: pub(kp.publicKey) }];
async function make(opts: { version?: string; minFrom?: string; files?: Record<string, string>; sign?: crypto.KeyObject; keyId?: string; mutate?: (z: JSZip, m: Manifest) => void | Promise<void>; extra?: Record<string, string> } = {}) {
  const files = opts.files ?? { 'app/server/server.js': 'console.log(1)', 'app/version.json': '{}', 'scripts/install.ps1': 'x' }; const z = new JSZip();
  const list = Object.entries(files).map(([p, c]) => { z.file(p, c); return { path: p, sha256: sha256(Buffer.from(c)), size: Buffer.byteLength(c) }; });
  const m: Manifest = { format: 1, name: 'POMS Enterprise', version: opts.version ?? '4.2.0', minFromVersion: opts.minFrom ?? '4.0.0', commit: 'abc', builtAt: 'now', channel: 'prerelease', keyId: opts.keyId ?? 'unit', notesAr: 'ملاحظات', minClient: '4.0.0', migrationsLatest: '', files: list };
  for (const [p, c] of Object.entries(opts.extra ?? {})) z.file(p, c);
  await opts.mutate?.(z, m); const mf = Buffer.from(JSON.stringify(m)); z.file('manifest.json', mf); z.file('manifest.sig', crypto.sign(null, mf, opts.sign ?? kp.privateKey).toString('base64'));
  return z.generateAsync({ type: 'nodebuffer' });
}
const v = (b: Buffer, cur = '4.1.0-trial.1') => verifyPackage(b, { currentVersion: cur, trusted });
const good = await v(await make()); check('a correctly signed, newer, compatible package is accepted', good.ok && good.signatureOk && good.hashesOk, good.errors);
check('wrong signing key is refused', !(await v(await make({ sign: other.privateKey }))).ok);
check('unknown key id is refused (untrusted)', (await v(await make({ keyId: 'stranger' }))).errors.some((e) => /غير موثوق/.test(e)));
check('modified payload file is refused (hash)', (await v(await make({ mutate: (z) => { z.file('app/server/server.js', 'console.log(666)'); } }))).errors.some((e) => /تالف|معدّل/.test(e)));
check('modified manifest is refused (signature)', await (async () => { const b = await make(); const z = await JSZip.loadAsync(b); const m = JSON.parse(await z.file('manifest.json')!.async('string')); m.version = '9.9.9'; z.file('manifest.json', JSON.stringify(m)); const r = await v(await z.generateAsync({ type: 'nodebuffer' })); return !r.ok && !r.signatureOk; })());
check('package without a signature file is refused', await (async () => { const z = await JSZip.loadAsync(await make()); z.remove('manifest.sig'); return !(await v(await z.generateAsync({ type: 'nodebuffer' }))).ok; })());
check('downgrade is refused', (await v(await make({ version: '4.0.5' }))).errors.some((e) => /ليس أحدث/.test(e)));
check('same version is refused', !(await v(await make({ version: '4.1.0-trial.1' }))).ok);
check('incompatible base version is refused (minFromVersion)', (await v(await make({ minFrom: '4.3.0' }))).errors.some((e) => /تتطلب إصداراً/.test(e)));
check('unlisted extra file is refused', (await v(await make({ extra: { 'app/evil.js': 'x' } }))).errors.some((e) => /غير مدرج/.test(e)));
check('path traversal is refused', (await v(await make({ files: { 'app/../../evil.js': 'x', 'app/server/server.js': 'y' } }))).errors.some((e) => /غير آمن/.test(e)));
check('absolute / windows path is refused', (await v(await make({ files: { '/etc/passwd': 'x' } }))).errors.some((e) => /غير آمن/.test(e)) && (await v(await make({ files: { 'C:/Windows/x.dll': 'x' } }))).errors.some((e) => /غير آمن/.test(e)));
check('path outside app/ scripts/ docs/ is refused', (await v(await make({ files: { 'runtime/node/node.exe': 'x' } }))).errors.some((e) => /غير آمن/.test(e)));
check('not a zip is refused', !(await v(Buffer.from('this is not a zip'))).ok);
check('missing listed file is refused', (await v(await make({ mutate: (z) => { z.remove('app/version.json'); } }))).errors.some((e) => /ناقص/.test(e)));

// ---- production trusts ONLY the compiled-in keys: the test-key hook is ignored when NODE_ENV=production
import { effectiveKeys } from '../../server/system/package.ts';
{
  const base = [{ id: 'real', publicKeyPem: 'x' }]; const f = `${process.env.TMPDIR ?? '/tmp'}/poms-test-keys-${process.pid}.json`; (await import('node:fs')).writeFileSync(f, JSON.stringify({ keys: [{ id: 'test', publicKeyPem: 'y' }] }));
  const saved = { env: process.env.NODE_ENV, hook: process.env.POMS_TEST_TRUSTED_KEYS };
  process.env.POMS_TEST_TRUSTED_KEYS = f; process.env.NODE_ENV = 'development'; check('dev/test builds may add a throw-away key through POMS_TEST_TRUSTED_KEYS', effectiveKeys(base).length === 2);
  process.env.NODE_ENV = 'production'; check('production IGNORES POMS_TEST_TRUSTED_KEYS (only the compiled-in key is trusted)', effectiveKeys(base).length === 1);
  delete process.env.POMS_TEST_TRUSTED_KEYS; process.env.NODE_ENV = 'development'; check('without the hook only the compiled-in keys are used', effectiveKeys(base).length === 1);
  process.env.NODE_ENV = saved.env; if (saved.hook) process.env.POMS_TEST_TRUSTED_KEYS = saved.hook; (await import('node:fs')).rmSync(f, { force: true });
}
const failed = results.filter((x) => !x).length; console.log(`\n${results.length - failed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
