// Every API route registered in the server source must refuse an ANONYMOUS request (401/403), except a short documented public list.
// Routes are read from server/*.ts + server.ts (same pattern as tools/dev/compare-surface.mjs), so a new unprotected route fails this test the day it is added.
// node test-route-auth.mjs <base-url>
import fs from 'node:fs';
import path from 'node:path';
const BASE = process.argv[2]; const root = new URL('../../', import.meta.url).pathname;
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 500)}` : ''}`); };
const files = []; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.(ts|mts)$/.test(e.name)) files.push(p); } }; walk(path.join(root, 'server')); files.push(path.join(root, 'server.ts'));
const re = /\b[a-zA-Z]+\.(get|post|put|patch|delete)\(\s*['"`](\/api[^'"`]*)/g; const routes = new Set();
for (const f of files) { const t = fs.readFileSync(f, 'utf8'); let m; while ((m = re.exec(t))) routes.add(`${m[1].toUpperCase()} ${m[2]}`); }
// Reachable without signing in ON PURPOSE (sign-in flow, citizen self-registration portal, health/identity discovery). Anything else must answer 401/403.
// Each entry: the status an empty anonymous request gets today (so a change in behaviour is noticed too).
const PUBLIC = {
  'GET /api/health': 200, 'GET /api/system/identity': 200, 'GET /api/auth/bootstrap-status': 200,
  'POST /api/auth/login': 400, 'POST /api/auth/logout': 200, 'POST /api/auth/session': 200, 'POST /api/auth/forgot-password': 400, 'POST /api/auth/recover-with-key': 400, 'POST /api/auth/setup-admin': 409,
  'GET /api/public/check-nid/:nid': 200, 'GET /api/public/districts': 200, 'POST /api/public/districts': 400, 'POST /api/public/register': 400,
};
const reachable = {}; const server5xx = []; let probed = 0;
for (const r of [...routes].sort()) {
  const [m, p] = r.split(' '); if (/\$\{/.test(p)) continue; // run-time templates are covered by the permission suites
  const url = BASE + p.replace(/:[A-Za-z]+\??/g, 'x');
  for (const withHeader of [true, false]) {
    let st; try { st = (await fetch(url, { method: m, headers: { ...(withHeader ? { 'X-Requested-With': 'XMLHttpRequest' } : {}), ...(m !== 'GET' ? { 'Content-Type': 'application/json' } : {}) }, body: m === 'GET' || m === 'DELETE' ? undefined : '{}', redirect: 'manual' })).status; } catch { st = 'ERR'; }
    probed++; if (st >= 500 || st === 'ERR') server5xx.push(`${r} -> ${st}`);
    if (withHeader && ![401, 403].includes(st)) reachable[r] = st;
    if (!withHeader && !(r in PUBLIC) && ![401, 403].includes(st)) reachable[`${r} (no CSRF header)`] = st;
  }
}
const unexpected = Object.keys(reachable).filter((r) => !(r in PUBLIC)); const gone = Object.keys(PUBLIC).filter((r) => !(r in reachable));
check(`found a realistic number of API routes in the source (${routes.size}; ${probed} anonymous probes)`, routes.size >= 250, routes.size);
check('no route answers an anonymous request with a server error', server5xx.length === 0, server5xx.slice(0, 5));
check('every route outside the documented public list refuses anonymous requests with 401/403 (with and without the CSRF header)', unexpected.length === 0, unexpected.slice(0, 8).map((r) => `${r} -> ${reachable[r]}`));
check('every documented public route is still there (the list is not stale)', gone.length === 0, gone);
check('public routes answer exactly as documented (no new behaviour hidden behind them)', Object.entries(PUBLIC).every(([r, st]) => reachable[r] === st), Object.entries(PUBLIC).filter(([r, st]) => reachable[r] !== st).map(([r, st]) => `${r}: expected ${st}, got ${reachable[r]}`));
const id = await (await fetch(BASE + '/api/system/identity')).json();
check('the public identity exposes no secrets or personal data (only product, office name, ids, version, channel, certificate fingerprint, time)', Object.keys(id).every((k) => ['product', 'office', 'serverId', 'version', 'minClient', 'channel', 'caSha256', 'time'].includes(k)), Object.keys(id));
const health = await fetch(BASE + '/api/health'); const hb = await health.text();
check('/api/health is public and exposes no secrets', health.status === 200 && !/password|secret|token/i.test(hb), hb.slice(0, 200));
const pass = results.filter(Boolean).length; console.log(`\n${pass}/${results.length} passed`); process.exit(pass === results.length ? 0 : 1);
