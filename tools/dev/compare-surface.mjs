// Compares the server's public surface between two revisions: API routes (method + path) and the RBAC table (permission keys and every role's default permissions).
// usage: node tools/dev/compare-surface.mjs [base=develop] [head=HEAD]    exit 1 if a route/permission present in base is missing or a role LOST a default permission in head (additions are reported, not failures)
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const [BASE = 'develop', HEAD = 'HEAD'] = process.argv.slice(2);
const sh = (c) => execSync(c, { encoding: 'utf8', maxBuffer: 1e9 });
const routes = (rev) => { const set = new Set(); const files = sh(`git ls-tree -r --name-only ${rev} server`).split('\n').filter((f) => /\.(ts|mts)$/.test(f)).concat(['server.ts']); const re = /\b[a-zA-Z]+\.(get|post|put|patch|delete)\(\s*['"`](\/api[^'"`]*)/g; for (const f of files) { let t = ''; try { t = sh(`git show ${rev}:${f}`); } catch { continue; } let m; while ((m = re.exec(t))) set.add(`${m[1].toUpperCase()} ${m[2]}`); } return set; };
const rbac = (rev) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rbac-')); const f = path.join(dir, 'rbac.ts'); fs.writeFileSync(f, sh(`git show ${rev}:server/rbac.ts`)); const out = execSync(`npx tsx -e "import('${f}').then(m=>console.log(JSON.stringify({keys:m.ALL_PERMISSION_KEYS,roles:m.ROLE_DEFAULT_PERMS,levels:m.ROLE_HIERARCHY_LEVEL})))"`, { encoding: 'utf8' }); fs.rmSync(dir, { recursive: true }); return JSON.parse(out.trim().split('\n').pop()); };
const a = routes(BASE), b = routes(HEAD); const miss = [...a].filter((x) => !b.has(x)).sort(); const added = [...b].filter((x) => !a.has(x)).sort();
console.log(`routes: base ${a.size} · head ${b.size} · removed ${miss.length} · added ${added.length}`); for (const r of miss) console.log('  REMOVED', r); for (const r of added) console.log('  added  ', r);
const A = rbac(BASE), B = rbac(HEAD); const keysLost = A.keys.filter((k) => !B.keys.includes(k)); const keysAdded = B.keys.filter((k) => !A.keys.includes(k));
console.log(`permission keys: base ${A.keys.length} · head ${B.keys.length} · removed ${keysLost.length} · added ${keysAdded.length}`); for (const k of keysLost) console.log('  REMOVED', k); for (const k of keysAdded) console.log('  added  ', k);
let lost = 0; for (const role of Object.keys(A.roles)) { const l = A.roles[role].filter((k) => !(B.roles[role] ?? []).includes(k)); const g = (B.roles[role] ?? []).filter((k) => !A.roles[role].includes(k)); if (l.length || g.length) console.log(`  role ${role}: lost [${l.join(', ')}] gained [${g.join(', ')}]`); lost += l.length; }
console.log(`role levels identical: ${JSON.stringify(A.levels) === JSON.stringify(B.levels)} · roles identical: ${JSON.stringify(A.roles) === JSON.stringify(B.roles)}`);
process.exit(miss.length || keysLost.length || lost ? 1 : 0);
