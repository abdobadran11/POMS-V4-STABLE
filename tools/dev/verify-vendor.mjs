// Checks that every vendored tarball (vendor/*.tgz) is byte-for-byte the reviewed one (SHA-256 in vendor/SHA256SUMS), that package-lock.json pins the same bytes (sha512 integrity), and that the installed
// package is the pinned version. Pure local check: no network. Used by the static gate, the Windows runtime preparation and the build.   node tools/dev/verify-vendor.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..'); const vendor = path.join(root, 'vendor');
const bad = []; const ok = (m) => console.log(`ok    ${m}`);
const sums = Object.fromEntries(fs.readFileSync(path.join(vendor, 'SHA256SUMS'), 'utf8').split('\n').filter(Boolean).map((l) => { const [h, f] = l.trim().split(/\s+/); return [f, h]; }));
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8')); const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
for (const f of fs.readdirSync(vendor).filter((x) => x.endsWith('.tgz'))) {
  const buf = fs.readFileSync(path.join(vendor, f)); const h256 = crypto.createHash('sha256').update(buf).digest('hex'); const i512 = `sha512-${crypto.createHash('sha512').update(buf).digest('base64')}`;
  if (sums[f] !== h256) { bad.push(`${f}: SHA-256 ${h256} is not the reviewed one (${sums[f] ?? 'not listed'})`); continue; } ok(`${f} matches vendor/SHA256SUMS`);
  const name = f.replace(/-\d.*$/, ''); const ent = lock.packages?.[`node_modules/${name}`];
  if (!ent || ent.resolved !== `file:vendor/${f}` || ent.integrity !== i512) bad.push(`${f}: package-lock.json does not pin these bytes (${ent?.resolved} ${ent?.integrity})`); else ok(`package-lock.json pins ${name} to these exact bytes`);
  if (pkg.dependencies?.[name] !== `file:vendor/${f}`) bad.push(`${f}: package.json does not depend on it (${pkg.dependencies?.[name]})`); else ok(`package.json depends on vendor/${f}`);
  const inst = path.join(root, 'node_modules', name, 'package.json'); if (fs.existsSync(inst)) { const v = JSON.parse(fs.readFileSync(inst, 'utf8')).version; const want = f.match(/-(\d+\.\d+\.\d+)\.tgz$/)?.[1]; if (v !== want) bad.push(`${name}: installed ${v}, expected ${want} (run npm ci)`); else ok(`${name} ${v} is installed`); }
}
// plain files vendored as-is (e.g. monitor/hpke-1.1.10.js, the reviewed panva/hpke bundle the Monitor consumer also pins): present and byte-identical to the reviewed hash
for (const [f, h] of Object.entries(sums).filter(([f]) => !f.endsWith('.tgz'))) {
  const file = path.join(vendor, f); if (!fs.existsSync(file)) { bad.push(`${f}: listed in vendor/SHA256SUMS but missing`); continue; }
  const got = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); if (got !== h) bad.push(`${f}: SHA-256 ${got} is not the reviewed one (${h})`); else ok(`${f} matches vendor/SHA256SUMS`);
}
// vendored browser bundles must not contain eval / new Function (the app's CSP forbids them) or network calls
for (const f of Object.keys(sums).filter((x) => x.endsWith('.js') && x.startsWith('tiptap/'))) { const src = fs.readFileSync(path.join(vendor, f), 'utf8'); for (const [re, what] of [[/(?<![\w.$])eval\s*\(/, 'eval('], [/new\s+Function\s*\(/, 'new Function('], [/\bXMLHttpRequest\b|\bfetch\s*\(|\bWebSocket\b/, 'a network call']]) if (re.test(src)) bad.push(`${f}: contains ${what}`); else ok(`${f} has no ${what}`); }
if (bad.length) { for (const b of bad) console.error(`FAIL  ${b}`); process.exit(1); }
