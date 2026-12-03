// Guards the RTL rule for the new design-system code: src/ui/** may use only LOGICAL utilities (ms-/me-/ps-/pe-/start-/end-/text-start/text-end/rounded-s/e, border-s/e).
// Physical ones (ml/mr/pl/pr/left/right/text-left/text-right/rounded-l/r/border-l/r/float-left/right) break when the direction changes. Add `// rtl-ok` on a line that really needs one.
// usage: node tools/dev/check-ui-rtl.mjs   (exit 1 on a violation)
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../src/ui');
const PHYSICAL = /(?<![\w-])(?:-?(?:ml|mr|pl|pr)-(?:\d|\[|px|auto)|(?:left|right)-(?:\d|\[|px|auto|full|1\/2)|rounded-(?:l|r|tl|tr|bl|br)(?:-[\w\[\]./]+)?|border-(?:l|r)(?:-[\w\[\]./]+)?|(?:text|float|clear)-(?:left|right))(?![\w-])/g;
const files = []; (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(tsx|ts)$/.test(e.name)) files.push(p); } })(ROOT);
let bad = 0;
for (const f of files) {
  fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
    if (line.includes('rtl-ok') || /^\s*(\/\/|\*|\/\*)/.test(line)) return;
    for (const m of line.matchAll(PHYSICAL)) { bad++; console.log(`${path.relative(process.cwd(), f)}:${i + 1}  physical utility "${m[0]}" — use the logical one (ms-/me-/ps-/pe-/start-/end-/text-start/text-end)`); }
  });
}
console.log(bad ? `RTL check FAILED: ${bad} physical utilit${bad === 1 ? 'y' : 'ies'}` : `RTL check passed (${files.length} files in src/ui)`);
process.exit(bad ? 1 : 0);
