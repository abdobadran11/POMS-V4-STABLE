// Scans EVERY blob reachable from any ref for secrets and personal data (patterns only; prints path + short masked context, never the whole secret).
// usage: node tools/legal/history-scan.mjs        -> exit 0 always; read the findings and decide. Read-only.
import { execSync, spawnSync } from 'node:child_process';
const list = execSync('git rev-list --all --objects', { encoding: 'utf8', maxBuffer: 1e9 }).split('\n').filter(Boolean);
const pathOf = new Map(); for (const l of list) { const i = l.indexOf(' '); if (i > 0) pathOf.set(l.slice(0, i), l.slice(i + 1)); else pathOf.set(l, ''); }
const ids = [...pathOf.keys()];
const meta = spawnSync('git', ['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'], { input: ids.join('\n') + '\n', encoding: 'utf8', maxBuffer: 1e9 }).stdout.split('\n').filter(Boolean).map((l) => l.split(' '));
const blobs = meta.filter(([, t]) => t === 'blob'); const text = blobs.filter(([, , s]) => Number(s) <= 3_000_000);
const PAT = {
  'private-key': /-----BEGIN (RSA |EC |OPENSSH |DSA |)PRIVATE KEY-----/,
  'google-api-key': /AIza[0-9A-Za-z_-]{35}/, 'aws-key': /AKIA[0-9A-Z]{16}/, 'github-token': /gh[pousr]_[A-Za-z0-9]{30,}/, 'slack-token': /xox[baprs]-[A-Za-z0-9-]{10,}/, 'openai-style-key': /sk-[A-Za-z0-9]{32,}/,
  'jwt': /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  'hardcoded-password': /(?:password|passwd|secret|api[_-]?key)["']?\s*[:=]\s*["'][^"'\s${}<>()]{8,}["']/i,
  'db-url-with-password': /postgres(?:ql)?:\/\/[^:\s/@]+:[^@\s/${}]{4,}@/,
  'email': /[A-Za-z0-9._%+-]+@(?!example\.|localhost|poms\.|test\.|noreply|users\.noreply)[A-Za-z0-9.-]+\.[a-z]{2,}/,
  'egypt-mobile': /(?<![\d.])01[0125]\d{8}(?!\d)/, 'national-id-14': /(?<![\d.])[23]\d{13}(?!\d)/,
};
const hits = {};
for (let i = 0; i < text.length; i += 400) {
  const chunk = text.slice(i, i + 400); const input = chunk.map((b) => b[0]).join('\n') + '\n';
  const out = spawnSync('git', ['cat-file', '--batch'], { input, maxBuffer: 1e9 }).stdout;
  let pos = 0;
  while (pos < out.length) {
    const nl = out.indexOf(10, pos); const [id, , size] = out.slice(pos, nl).toString().split(' '); const n = Number(size); const body = out.slice(nl + 1, nl + 1 + n); pos = nl + 1 + n + 1;
    if (body.includes(0)) continue; const t = body.toString('utf8');
    for (const [name, re] of Object.entries(PAT)) { const m = re.exec(t); if (m) { const k = `${name}`; (hits[k] ??= []).push({ path: pathOf.get(id), sample: m[0].replace(/(.{3}).*(.{2})$/s, '$1…$2').slice(0, 40) }); } }
  }
}
console.log(`refs: ${execSync('git for-each-ref | wc -l', { encoding: 'utf8' }).trim()} · commits: ${execSync('git rev-list --all | wc -l', { encoding: 'utf8' }).trim()} · blobs scanned: ${text.length}/${blobs.length} (skipped >3 MB or binary)`);
for (const [k, v] of Object.entries(hits)) { const byPath = {}; for (const h of v) (byPath[h.path] ??= h.sample); console.log(`\n[${k}] ${v.length} blob(s), ${Object.keys(byPath).length} path(s)`); for (const [p, s] of Object.entries(byPath).slice(0, 12)) console.log('   ', p, '→', s); }
const big = blobs.filter(([, , s]) => Number(s) > 1_000_000).map(([id, , s]) => `${(Number(s) / 1048576).toFixed(1)} MB ${pathOf.get(id)}`); console.log('\nblobs > 1 MB in history:', big.length); for (const b of big.slice(0, 15)) console.log('   ', b);
