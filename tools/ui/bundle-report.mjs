// What is inside each JS chunk of a build made with `vite build --sourcemap [--outDir X]`: bytes of generated code per package / source folder (decoded from the source map, no extra dependency).
// usage: node tools/ui/bundle-report.mjs <dist-dir> [top=14] [chunk-regex]
import fs from 'node:fs';
import path from 'node:path';

const [DIR, TOP = '14', ONLY] = process.argv.slice(2);
if (!DIR) { console.error('usage: bundle-report.mjs <dist-dir> [top] [chunk-regex]'); process.exit(2); }
const B64 = Object.fromEntries([...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'].map((c, i) => [c, i]));
const vlq = (s) => { const out = []; let shift = 0, val = 0; for (const ch of s) { const d = B64[ch]; val += (d & 31) << shift; if (d & 32) shift += 5; else { out.push(val & 1 ? -(val >> 1) : val >> 1); shift = 0; val = 0; } } return out; };
const group = (src) => { const m = /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(src); if (m) return m[1]; const p = src.replace(/^(\.\.\/)+/, '').replace(/^.*?\/(src\/|server\/)/, '$1'); return p.startsWith('src/') ? p.split('/').slice(0, p.startsWith('src/components/') ? 4 : 2).join('/') : p.split('/').slice(0, 2).join('/'); };
const assets = path.join(DIR, 'assets');
for (const f of fs.readdirSync(assets).filter((n) => n.endsWith('.js') && (!ONLY || new RegExp(ONLY).test(n)))) {
  const mapFile = path.join(assets, f + '.map'); if (!fs.existsSync(mapFile)) continue;
  const code = fs.readFileSync(path.join(assets, f), 'utf8').split('\n'); const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
  const bytes = {}; let src = 0;
  map.mappings.split(';').forEach((line, li) => {
    if (!line) return; let col = 0; const segs = line.split(',').map(vlq); const len = (code[li] ?? '').length;
    segs.forEach((s, i) => { col += s[0]; if (s.length > 1) src += s[1]; const next = i + 1 < segs.length ? col + segs[i + 1][0] : len; if (s.length > 1) { const g = group(map.sources[src] ?? '?'); bytes[g] = (bytes[g] ?? 0) + Math.max(0, next - col); } });
  });
  const total = Object.values(bytes).reduce((a, b) => a + b, 0); const size = fs.statSync(path.join(assets, f)).size;
  if (size < 20000) continue;
  console.log(`\n${f}  ${(size / 1024).toFixed(0)} kB (mapped ${(total / 1024).toFixed(0)} kB)`);
  for (const [g, n] of Object.entries(bytes).sort((a, b) => b[1] - a[1]).slice(0, Number(TOP))) console.log(`  ${String((n / 1024).toFixed(1)).padStart(7)} kB  ${g}`);
}
