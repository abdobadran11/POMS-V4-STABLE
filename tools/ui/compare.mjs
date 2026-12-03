// Pixel comparison of two screenshot folders produced by tools/ui/capture.mjs (same file names). Chrome does the decoding; nothing leaves the machine.
// usage: node tools/ui/compare.mjs <before-dir> <after-dir> [out.json]    prints per-file differing-pixel ratio (a channel moves by more than 8/255) and writes diff PNGs to <after-dir>/diff/
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright-core');
const [A, B, OUT] = process.argv.slice(2);
if (!A || !B) { console.error('usage: compare.mjs <before-dir> <after-dir> [out.json]'); process.exit(2); }
const files = fs.readdirSync(A).filter((f) => f.endsWith('.png')).sort();
fs.mkdirSync(path.join(B, 'diff'), { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true }); const page = await browser.newPage();
const url = (f) => 'data:image/png;base64,' + fs.readFileSync(f).toString('base64');
const rows = [];
for (const f of files) {
  if (!fs.existsSync(path.join(B, f))) { rows.push({ file: f, missing: true }); continue; }
  const r = await page.evaluate(async ([a, b]) => {
    const load = (s) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = s; });
    const [x, y] = await Promise.all([load(a), load(b)]);
    const w = Math.max(x.width, y.width), h = Math.max(x.height, y.height);
    const px = (img) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0); return g.getImageData(0, 0, w, h); };
    const d1 = px(x), d2 = px(y); const out = new ImageData(w, h); let n = 0;
    for (let i = 0; i < d1.data.length; i += 4) { const diff = Math.abs(d1.data[i] - d2.data[i]) > 8 || Math.abs(d1.data[i + 1] - d2.data[i + 1]) > 8 || Math.abs(d1.data[i + 2] - d2.data[i + 2]) > 8; if (diff) { n++; out.data[i] = 255; out.data[i + 3] = 255; } else { out.data[i] = out.data[i + 1] = out.data[i + 2] = 255; out.data[i + 3] = 40; } }
    const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').putImageData(out, 0, 0);
    return { ratio: n / (w * h), sizeChanged: x.width !== y.width || x.height !== y.height, diffPng: n ? c.toDataURL('image/png').split(',')[1] : null };
  }, [url(path.join(A, f)), url(path.join(B, f))]);
  if (r.diffPng) fs.writeFileSync(path.join(B, 'diff', f), Buffer.from(r.diffPng, 'base64'));
  rows.push({ file: f, ratio: Math.round(r.ratio * 1e5) / 1e5, sizeChanged: r.sizeChanged });
}
await browser.close();
const changed = rows.filter((r) => r.missing || r.sizeChanged || r.ratio > 0.002);
for (const r of rows.sort((p, q) => (q.ratio ?? 1) - (p.ratio ?? 1)).slice(0, 15)) console.log(`${String((r.ratio ?? 'missing')).padEnd(9)} ${r.file}${r.sizeChanged ? '  (size changed)' : ''}`);
console.log(`compared ${rows.length}; identical(0%): ${rows.filter((r) => r.ratio === 0).length}; under 0.2%: ${rows.filter((r) => r.ratio > 0 && r.ratio <= 0.002).length}; over 0.2%: ${changed.length}`);
if (OUT) fs.writeFileSync(OUT, JSON.stringify(rows, null, 1));
