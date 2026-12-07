// Side-by-side before/after page from two capture folders (same file names). usage: node tools/ui/pairs.mjs <before-dir> <after-dir> <out.html> [name-filter-regex]
import fs from 'node:fs';
import path from 'node:path';
const [A, B, OUT, FILTER] = process.argv.slice(2);
if (!A || !B || !OUT) { console.error('usage: pairs.mjs <before-dir> <after-dir> <out.html> [regex]'); process.exit(2); }
const re = FILTER ? new RegExp(FILTER) : null; const rel = (from, to) => path.relative(path.dirname(from), to);
const files = fs.readdirSync(B).filter((f) => f.endsWith('.png') && (!re || re.test(f))).sort();
const row = (f) => { const hasA = fs.existsSync(path.join(A, f)); return `<section><h3>${f.replace('.png', '').replace(/__/g, ' · ')}</h3><div class="p"><figure><figcaption>قبل</figcaption>${hasA ? `<img loading="lazy" src="${rel(OUT, path.join(A, f))}">` : '<p>— (حالة جديدة)</p>'}</figure><figure><figcaption>بعد</figcaption><img loading="lazy" src="${rel(OUT, path.join(B, f))}"></figure></div></section>`; };
fs.writeFileSync(OUT, `<!doctype html><meta charset=utf-8><title>قبل / بعد</title><style>body{font:14px system-ui;margin:16px;background:#111;color:#eee}.p{display:flex;gap:12px;flex-wrap:wrap}figure{margin:0;flex:1 1 420px}img{width:100%;border:1px solid #444}h3{margin:20px 0 6px}figcaption{color:#9ab;margin-bottom:4px}</style><h1>مقارنة قبل / بعد (${files.length})</h1>${files.map(row).join('')}`);
console.log('wrote', OUT, files.length, 'pairs');
