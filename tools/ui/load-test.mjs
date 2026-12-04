// Phase 3.5: several office users at once against ONE server (synthetic database only).
// Each virtual user signs in and then does what the app does when it opens (the old way: one /api/data with everything; the new way: core + counts + dashboard + first
// pages of citizens/requests) followed by a few searches and sorts. Reports the time every user waited, p50/p95/max, bytes and server errors.
// usage: node tools/ui/load-test.mjs <local-base-url> <out.json> <old|new> [users=5] [rounds=3] [records=3000]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const [BASE, OUT, MODE, USERS = '5', ROUNDS = '3', N = '3000'] = process.argv.slice(2);
if (!BASE || !OUT || !['old', 'new'].includes(MODE) || !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) { console.error('usage: load-test.mjs <local-base-url> <out.json> <old|new> [users] [rounds] [records]'); process.exit(2); }
const [user, pass] = fs.readFileSync(path.join(os.homedir(), 'POMS-Dev/ui-preview/credentials.txt'), 'utf8').split('\n')[0].split(' / ');
const mid = Math.floor(Number(N) / 2) + 1;
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0; };

async function oneUser() {
  const t0 = performance.now(); let bytes = 0, errors = 0;
  const lr = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ username: user, password: pass }) });
  const H = { Authorization: 'Bearer ' + (await lr.json()).token, 'Accept-Encoding': 'br, gzip' };
  const get = async (u) => { const r = await fetch(BASE + u, { headers: H }); const b = await r.arrayBuffer(); bytes += b.byteLength; if (!r.ok) errors++; return r; };
  const tLogin = performance.now() - t0;
  const open = MODE === 'old'
    ? ['/api/data', '/api/dashboard']
    : ['/api/data?scope=core', '/api/lists/counts', '/api/dashboard', '/api/lists/citizens?page=1&pageSize=50', '/api/lists/requests?page=1&pageSize=50'];
  const t1 = performance.now(); await Promise.all(open.map(get)); const tOpen = performance.now() - t1;
  // what a user does next (the old build does it in the browser, so only the new build calls the server)
  const t2 = performance.now();
  if (MODE === 'new') {
    const nid = '29000000' + String(mid).padStart(6, '0');
    for (const u of [`/api/lists/citizens?page=1&pageSize=50&q=${nid}`, `/api/lists/requests?page=1&pageSize=50&q=REQ-SYN-${mid}`, '/api/lists/requests?page=1&pageSize=50&sort=citizen&dir=asc', '/api/lists/citizens?page=2&pageSize=50&sort=name&dir=asc', '/api/lists/ministries?page=1&pageSize=50']) await get(u);
  }
  const tNext = performance.now() - t2;
  return { tLogin, tOpen, tNext, total: performance.now() - t0, bytes, errors };
}

const rounds = [];
for (let i = 0; i < Number(ROUNDS); i++) {
  const t = performance.now(); const res = await Promise.all(Array.from({ length: Number(USERS) }, () => oneUser().catch((e) => ({ failed: String(e).slice(0, 80) }))));
  const ok = res.filter((r) => !r.failed); rounds.push({ wallMs: Math.round(performance.now() - t), users: res.length, failed: res.length - ok.length, openMs: ok.map((r) => Math.round(r.tOpen)), nextMs: ok.map((r) => Math.round(r.tNext)), totalMs: ok.map((r) => Math.round(r.total)), MB: ok.map((r) => Math.round(r.bytes / 1048576 * 10) / 10), errors: ok.reduce((a, r) => a + r.errors, 0) });
  console.log(MODE, 'round', i + 1, JSON.stringify(rounds[i]));
}
const all = (k) => rounds.flatMap((r) => r[k]);
const sum = { mode: MODE, users: Number(USERS), rounds: Number(ROUNDS), records: Number(N), openP50: pct(all('openMs'), 0.5), openP95: pct(all('openMs'), 0.95), openMax: Math.max(...all('openMs')), nextP50: pct(all('nextMs'), 0.5), nextP95: pct(all('nextMs'), 0.95), totalP50: pct(all('totalMs'), 0.5), totalP95: pct(all('totalMs'), 0.95), MBperUser: all('MB')[0], failed: rounds.reduce((a, r) => a + r.failed, 0), httpErrors: rounds.reduce((a, r) => a + r.errors, 0) };
console.log(MODE, 'SUMMARY', JSON.stringify(sum));
fs.writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), base: BASE, summary: sum, rounds }, null, 1));
