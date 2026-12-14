// Start-up budget for the production bundle: builds the client into a temporary folder with source maps and checks what the browser must download to open the system.
// - the entry chunk (and the chunks index.html preloads) must not contain the heavy on-demand libraries (Excel, Word, charts, QR, PowerPoint/PDF preview)
// - those libraries must still exist as separate chunks (so they load when needed)
// - size budgets for the entry chunk; the design-system preview page must not ship
// node tests/e2e/test-bundle-budget.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const APP = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'poms-budget-'));
const BUDGET = { entryRawKB: 650, entryGzipKB: 190, initialRawKB: 720 };
const HEAVY = { editor: /vendor\/tiptap\//, excel: /node_modules\/xlsx\//, word: /node_modules\/docx\//, charts: /node_modules\/(recharts|victory-vendor|d3-[a-z-]+|es-toolkit|decimal\.js-light)\//, qr: /node_modules\/qrcode\//, pptx: /node_modules\/pptx-preview\//, pdf: /node_modules\/pdfjs-dist\// };
let fails = 0, total = 0; const check = (n, c, d = '') => { total++; if (!c) fails++; console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 300)}` : ''}`); };
try {
  execFileSync('npx', ['vite', 'build', '--sourcemap', '--outDir', OUT], { cwd: APP, stdio: 'pipe' });
  const html = fs.readFileSync(path.join(OUT, 'index.html'), 'utf8');
  const entry = /<script[^>]*type="module"[^>]*src="\/(assets\/[^"]+\.js)"/.exec(html)?.[1];
  const preloads = [...html.matchAll(/<link[^>]*rel="modulepreload"[^>]*href="\/(assets\/[^"]+\.js)"/g)].map((m) => m[1]);
  check('index.html has one entry script', !!entry, html.slice(0, 200));
  const initial = [entry, ...preloads].filter(Boolean);
  const sources = (f) => JSON.parse(fs.readFileSync(path.join(OUT, f + '.map'), 'utf8')).sources;
  for (const f of initial) { const src = sources(f); for (const [name, re] of Object.entries(HEAVY)) check(`start-up chunk ${path.basename(f)} has no ${name} library`, !src.some((s) => re.test(s)), src.filter((s) => re.test(s)).slice(0, 2)); }
  const all = fs.readdirSync(path.join(OUT, 'assets')).filter((f) => f.endsWith('.js')).map((f) => 'assets/' + f);
  for (const [name, re] of Object.entries(HEAVY).filter(([n]) => n !== 'pdf')) check(`${name} library is its own on-demand chunk`, all.some((f) => !initial.includes(f) && sources(f).some((s) => re.test(s))));
  const raw = (f) => fs.statSync(path.join(OUT, f)).size / 1024; const gz = (f) => zlib.gzipSync(fs.readFileSync(path.join(OUT, f))).length / 1024;
  const initialRaw = initial.reduce((a, f) => a + raw(f), 0);
  console.log(`entry ${raw(entry).toFixed(0)} kB (gzip ${gz(entry).toFixed(0)}), start-up total ${initialRaw.toFixed(0)} kB in ${initial.length} chunk(s); ${all.length} JS chunks overall`);
  check(`entry chunk ≤ ${BUDGET.entryRawKB} kB`, raw(entry) <= BUDGET.entryRawKB, raw(entry)); check(`entry chunk ≤ ${BUDGET.entryGzipKB} kB gzip`, gz(entry) <= BUDGET.entryGzipKB, gz(entry)); check(`everything loaded at start-up ≤ ${BUDGET.initialRawKB} kB`, initialRaw <= BUDGET.initialRawKB, initialRaw);
  const editorChunk = all.find((f) => sources(f).some((s) => /vendor\/tiptap\//.test(s))); // print centre: the A4 editor loads only when a document is opened; its size is documented in docs/PRINT-CENTER-AR.md
  if (editorChunk) { console.log(`print editor chunk ${path.basename(editorChunk)}: ${raw(editorChunk).toFixed(0)} kB (gzip ${gz(editorChunk).toFixed(0)})`); check('the print editor chunk stays under 520 kB (160 kB gzip)', raw(editorChunk) <= 520 && gz(editorChunk) <= 160, [raw(editorChunk), gz(editorChunk)]); }
  check('the design-system preview page (#ui-kit) is not shipped', !all.some((f) => /UiKit/i.test(f)) && !all.some((f) => sources(f).some((s) => /src\/ui\/UiKit/.test(s))));
} catch (e) { fails++; console.log('FAIL exception ' + String(e.stderr ?? e).slice(0, 500)); }
fs.rmSync(OUT, { recursive: true, force: true });
console.log(`${total - fails}/${total} passed`); process.exit(fails ? 1 : 0);
