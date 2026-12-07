// Sizes of the built client (dist/) as the server would send them: raw, gzip level 9 (what staticCompress uses), Brotli quality 6 (what staticCompress uses) and quality 11 (the best a build step could do).
// Read-only: it only reads dist/ and runs node:zlib in memory. usage: node tools/ui/brotli-sizes.mjs [dist-dir=dist] [out.json]
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
const DIST = path.resolve(process.argv[2] ?? 'dist'); const OUT = process.argv[3];
const COMPRESSIBLE = /\.(js|mjs|css|html|svg|json|webmanifest|txt)$/i; const MIN = 1024;   // the same rule as server/staticCompress.ts
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const br = (b, q) => zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: q, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: b.length } }).length;
const rows = []; let other = 0;
for (const f of walk(DIST)) { const b = fs.readFileSync(f); const rel = path.relative(DIST, f);
  if (!COMPRESSIBLE.test(f) || b.length < MIN) { other += b.length; continue; }
  const t0 = process.hrtime.bigint(); const q6 = br(b, 6); const ms6 = Number(process.hrtime.bigint() - t0) / 1e6; rows.push({ file: rel, raw: b.length, gzip9: zlib.gzipSync(b, { level: 9 }).length, br6: q6, br11: br(b, 11), br6ms: Math.round(ms6) }); }
rows.sort((a, b) => b.raw - a.raw); const sum = (k) => rows.reduce((n, r) => n + r[k], 0); const kb = (n) => (n / 1024).toFixed(1);
console.log('| الملف | خام kB | gzip-9 kB | Brotli-6 kB (الخادم) | Brotli-11 kB | زمن ضغط Br-6 (مرة واحدة) |\n|---|---|---|---|---|---|');
for (const r of rows.slice(0, 12)) console.log(`| ${r.file} | ${kb(r.raw)} | ${kb(r.gzip9)} | ${kb(r.br6)} | ${kb(r.br11)} | ${r.br6ms} ms |`);
console.log(`| **المجموع (${rows.length} ملفًا نصيًا)** | **${kb(sum('raw'))}** | **${kb(sum('gzip9'))}** | **${kb(sum('br6'))}** | **${kb(sum('br11'))}** | |`);
console.log(`\nملفات غير نصية أو أصغر من 1 kB (تُرسل كما هي: صور/خطوط/أيقونات): ${kb(other)} kB`);
console.log(`المنقول لأول زيارة بلا ذاكرة مؤقتة (نصوص مضغوطة + غير النصوص): خام ${kb(sum('raw') + other)} → gzip ${kb(sum('gzip9') + other)} → Brotli-6 ${kb(sum('br6') + other)} kB`);
if (OUT) fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), dist: DIST, otherBytes: other, rows }, null, 1));
