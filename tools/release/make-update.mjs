// Builds a signed update package from an assembled install tree (windows/staging): app/ scripts/ docs/.
// node tools/release/make-update.mjs --stage <dir> --version <v> --out <zip> --key <private.pem> --key-id <id> [--min-from 4.0.0] [--commit <sha>] [--notes-file notes.txt] [--channel prerelease]
import crypto from 'node:crypto'; import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const JSZip = require('jszip');
const a = Object.fromEntries(process.argv.slice(2).reduce((acc, v, i, arr) => (v.startsWith('--') ? [...acc, [v.slice(2), arr[i + 1]]] : acc), []));
for (const k of ['stage', 'version', 'out', 'key', 'key-id']) if (!a[k]) { console.error(`missing --${k}`); process.exit(2); }
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex'); const files = []; const zip = new JSZip();
const walk = (root, rel) => { const dir = path.join(root, rel); if (!fs.existsSync(dir)) return; for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const r = `${rel}/${e.name}`; if (e.isDirectory()) walk(root, r); else if (e.isFile()) { const b = fs.readFileSync(path.join(root, r)); files.push({ path: r, sha256: sha(b), size: b.length }); zip.file(r, b, { compression: 'DEFLATE', compressionOptions: { level: 6 } }); } } };
for (const r of ['app', 'scripts', 'docs']) walk(a.stage, r);
if (!files.some((f) => f.path === 'app/server/server.js')) { console.error('stage has no app/server/server.js'); process.exit(2); }
const notes = a['notes-file'] && fs.existsSync(a['notes-file']) ? fs.readFileSync(a['notes-file'], 'utf8') : '';
const manifest = { format: 1, name: 'POMS Enterprise', version: a.version, minFromVersion: a['min-from'] || '4.0.0', commit: a.commit || '', builtAt: new Date().toISOString(), channel: a.channel || 'prerelease', keyId: a['key-id'], notesAr: notes, minClient: a['min-client'] || '4.0.0', migrationsLatest: a.migrations || '', files };
const mfBytes = Buffer.from(JSON.stringify(manifest, null, 1), 'utf8'); const sig = crypto.sign(null, mfBytes, crypto.createPrivateKey(fs.readFileSync(a.key)));
zip.file('manifest.json', mfBytes); zip.file('manifest.sig', sig.toString('base64'));
const out = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } }); fs.mkdirSync(path.dirname(a.out), { recursive: true }); fs.writeFileSync(a.out, out);
fs.writeFileSync(`${a.out}.sha256`, `${sha(out)}  ${path.basename(a.out)}\n`);
console.log(`${a.out}: ${files.length} files, ${(out.length / 1e6).toFixed(1)} MB, sha256 ${sha(out)}`);
