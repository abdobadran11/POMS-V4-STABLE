// Production dependency licence inventory (what a Windows package would ship), generated from node_modules — a draft aid, NOT legal advice.
// usage: node tools/legal/license-inventory.mjs [out.csv]   -> prints the licence summary and the packages that need attention; writes the CSV (default docs/legal/third-party-packages.csv)
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
const out = process.argv[2] ?? 'docs/legal/third-party-packages.csv';
let raw; try { raw = execSync('npm ls --omit=dev --all --parseable', { encoding: 'utf8', maxBuffer: 1e9, stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) { raw = e.stdout; } // npm ls exits 1 on extraneous/peer warnings but still prints the paths
const seen = new Map();
for (const p of raw.split('\n').filter(Boolean).slice(1)) { try { const pj = JSON.parse(fs.readFileSync(path.join(p, 'package.json'), 'utf8')); seen.set(p, { name: pj.name, version: pj.version }); } catch { /* not a package folder */ } }
const rows = []; const lic = {};
for (const [p, { name, version }] of seen) {
  let pj = {}; try { pj = JSON.parse(fs.readFileSync(path.join(p, 'package.json'), 'utf8')); } catch { /* keep empty */ }
  const l = typeof pj.license === 'string' ? pj.license : pj.license?.type ?? (Array.isArray(pj.licenses) ? pj.licenses.map((x) => x.type).join(' OR ') : 'UNKNOWN');
  const repo = typeof pj.repository === 'string' ? pj.repository : pj.repository?.url ?? '';
  const hasText = fs.readdirSync(p).some((f) => /^(licen[sc]e|copying|notice)/i.test(f));
  rows.push({ id: `${name}@${version}`, l, repo, hasText }); lic[l] = (lic[l] ?? 0) + 1;
}
rows.sort((a, b) => a.id.localeCompare(b.id));
fs.writeFileSync(out, 'package,license,repository\n' + rows.map((r) => `"${r.id}","${r.l}","${r.repo}"`).join('\n') + '\n');
const attention = rows.filter((r) => /GPL|AGPL|LGPL|MPL|EUPL|CC-BY|CC0|UNKNOWN|UNLICENSED|SEE LICENSE|BSD"?$/.test(r.l) && !/^MIT|^Apache/.test(r.l) || /GPL|MPL|EUPL|UNKNOWN|CC-BY|SEE LICENSE/.test(r.l));
console.log(`packages: ${rows.length}`); console.log(Object.entries(lic).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(' · '));
console.log('without a LICENSE/NOTICE file in the package folder:', rows.filter((r) => !r.hasText).length);
console.log('needs attention:'); for (const r of attention) console.log('  ', r.id, '|', r.l);
