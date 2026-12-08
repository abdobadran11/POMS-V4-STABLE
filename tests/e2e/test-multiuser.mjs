// Five employees on five different devices at the same time (LAN office scenario): sessions stay separate, permissions hold under parallel load, concurrent writes do not collide,
// the audit log names the right actor, and ending one device's session leaves the other four alone. Synthetic data only.
//   node test-multiuser.mjs <base> <pg-url> [state.json]     (state.json receives the administrator login for the Chrome suite that follows)
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const [BASE, PGURL, STATE] = process.argv.slice(2);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 400)}` : ''}`); };
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
const UA = {
  e1: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36',
  e2: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36',
  e3: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126 Mobile Safari/537.36',
  e4: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile Safari/604.1',
  e5: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126 Safari/537.36',
  boss: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36',
};
async function api(method, p, body, o = {}) {
  const h = { 'X-Requested-With': 'XMLHttpRequest', 'User-Agent': o.ua ?? 'node', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(o.token ? { Authorization: `Bearer ${o.token}` } : {}) };
  const r = await fetch(BASE + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const txt = await r.text(); let data = null; try { data = JSON.parse(txt); } catch { data = txt; } return { status: r.status, data };
}
const pw = () => crypto.randomBytes(8).toString('hex');
const PERMS = { e1: ['citizens.view', 'citizens.create'], e2: ['citizens.view', 'citizens.create'], e3: ['citizens.view'], e4: ['requests.view'], e5: ['citizens.view', 'citizens.create'] };
const P = { boss: pw(), ...Object.fromEntries(Object.keys(PERMS).map((k) => [k, pw()])) };
const NAMES = Object.keys(PERMS);

console.log('--- setup (administrator + five employees)');
await api('POST', '/api/auth/setup-admin', { username: 'boss', password: P.boss, fullName: 'المدير العام' }); if (STATE) fs.writeFileSync(STATE, JSON.stringify({ user: 'boss', pass: P.boss }));
const boss = (await api('POST', '/api/auth/login', { username: 'boss', password: P.boss }, { ua: UA.boss })).data.token; const B = { token: boss, ua: UA.boss };
for (const u of NAMES) { const r = await api('POST', '/api/employees', { username: u, password: P[u], fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role: 'employee', permissions: PERMS[u], status: 'active' }, B); if (r.status >= 300) console.log('mkUser failed', u, r.status, JSON.stringify(r.data).slice(0, 150)); }

console.log('--- five employees sign in at the same moment from five devices');
const logins = await Promise.all(NAMES.map((u) => api('POST', '/api/auth/login', { username: u, password: P[u] }, { ua: UA[u] })));
check('all five sign-ins succeed in parallel', logins.every((r) => r.status === 200 && r.data.token), logins.map((r) => r.status));
const tok = Object.fromEntries(NAMES.map((u, i) => [u, logins[i].data.token])); const T = (u) => ({ token: tok[u], ua: UA[u] });
check('five different session tokens', new Set(Object.values(tok)).size === 5);
const me = await Promise.all(NAMES.flatMap((u) => Array.from({ length: 12 }, () => api('GET', '/api/auth/me', undefined, T(u)).then((r) => [u, r]))));
check('60 parallel identity reads: every answer belongs to the caller (no cross-talk between sessions)', me.every(([u, r]) => r.status === 200 && (r.data.employee ?? r.data).username === u), me.filter(([u, r]) => r.status !== 200 || (r.data.employee ?? r.data).username !== u).slice(0, 2));

console.log('--- permissions hold under parallel load');
const matrix = [['GET', '/api/citizens', undefined, { e1: 200, e2: 200, e3: 200, e4: 403, e5: 200 }], ['GET', '/api/network/status', undefined, { e1: 200, e2: 200, e3: 200, e4: 200, e5: 200 }],
  ['GET', '/api/network/devices', undefined, Object.fromEntries(NAMES.map((u) => [u, 403]))], ['PUT', '/api/network/settings', { lanEnabled: true }, Object.fromEntries(NAMES.map((u) => [u, 403]))],
  ['POST', '/api/network/regenerate-cert', {}, Object.fromEntries(NAMES.map((u) => [u, 403]))], ['GET', '/api/audit-logs', undefined, Object.fromEntries(NAMES.map((u) => [u, 403]))],
  ['GET', '/api/system/overview', undefined, Object.fromEntries(NAMES.map((u) => [u, 403]))], ['GET', '/api/system/devices', undefined, Object.fromEntries(NAMES.map((u) => [u, 403]))]];
const wrong = [];
await Promise.all(matrix.flatMap(([m, p, b, want]) => NAMES.flatMap((u) => Array.from({ length: 5 }, async () => { const r = await api(m, p, b, T(u)); if (r.status !== want[u] && !(want[u] === 403 && r.status === 404)) wrong.push(`${u} ${m} ${p} -> ${r.status} (want ${want[u]})`); }))));
check('every employee gets exactly the access of their permissions (200 allowed / 403 or 404 refused) over 200 mixed parallel requests', wrong.length === 0, wrong.slice(0, 4));
const lanBefore = (await sql(`SELECT lan_enabled FROM network_settings WHERE id = 1`))[0]?.lan_enabled;
check('a refused employee could not switch LAN mode on (database unchanged)', lanBefore === false, lanBefore);
check('creating a citizen without the permission is refused (e3 view-only, e4 requests only)', (await api('POST', '/api/citizens', { fullName: 'اسم اختباري ثلاثي', nationalId: '29901010100001', phone: '01000000001' }, T('e3'))).status === 403 && (await api('POST', '/api/citizens', { fullName: 'اسم اختباري ثلاثي', nationalId: '29901010100002', phone: '01000000002' }, T('e4'))).status === 403);

console.log('--- parallel writes from three desks (no collisions, no lost records)');
const writers = ['e1', 'e2', 'e5']; const N = 8; let k = 0; const jobs = [];
for (const u of writers) for (let i = 0; i < N; i++) { const n = ++k; jobs.push(api('POST', '/api/citizens', { fullName: `مواطن اختباري ${u} ${n}`, nationalId: `2990101${String(n).padStart(7, '0')}`, phone: `0100000${String(n).padStart(4, '0')}`, governorate: 'القاهرة' }, T(u)).then((r) => [u, n, r])); }
const created = await Promise.all(jobs);
const failed = created.filter(([, , r]) => r.status !== 200);
check(`all ${writers.length * N} simultaneous registrations succeed (no 500 / duplicate-number errors)`, failed.length === 0, failed.slice(0, 3).map(([u, n, r]) => [u, n, r.status, JSON.stringify(r.data).slice(0, 120)]));
const regs = await sql(`SELECT registration_number, seq_number, registered_by_name FROM citizens WHERE full_name LIKE 'مواطن اختباري%'`);
check('every successful registration is stored once, with a unique sequence and registration number', regs.length === created.filter(([, , r]) => r.status === 200).length && new Set(regs.map((r) => r.registration_number)).size === regs.length && new Set(regs.map((r) => r.seq_number)).size === regs.length, regs.length);
check('each record names the employee who made it', writers.every((u) => regs.filter((r) => r.registered_by_name === `موظف ${u}`).length === created.filter(([w, , r]) => w === u && r.status === 200).length));
const counters = await sql(`SELECT username, citizens_registered_count AS n FROM employees WHERE username = ANY($1)`, [writers]);
check('per-employee counters match what each employee really registered', counters.every((c) => Number(c.n) === created.filter(([w, , r]) => w === c.username && r.status === 200).length), counters);

console.log('--- audit log names the right actor');
const audit = (await api('GET', '/api/audit-logs', undefined, B)).data.auditLogs ?? [];
const reg = audit.filter((a) => a.action === 'تسجيل مواطن جديد');
check('one audit entry per successful registration, each with the real actor', reg.length === created.filter(([, , r]) => r.status === 200).length && writers.every((u) => reg.filter((a) => a.actorUsername === u).length === created.filter(([w, , r]) => w === u && r.status === 200).length), [reg.length]);
check('no employee can read or change the audit log (read-only for administrators)', (await api('DELETE', '/api/audit-logs', undefined, T('e1'))).status !== 200 && (await api('GET', '/api/audit-logs', undefined, T('e1'))).status === 403);

console.log('--- devices and sessions (administrator view)');
const devs = (await api('GET', '/api/network/devices', undefined, B)).data.devices ?? [];
const mine = NAMES.map((u) => devs.find((d) => d.fullName === `موظف ${u}`));
check('the administrator sees all five employee sessions', mine.every(Boolean) && devs.length >= 6, devs.map((d) => d.fullName));
check('each session shows its own kind of device (Windows, Android, iPhone, Linux)', mine[0]?.deviceName === 'متصفح ويندوز' && mine[2]?.deviceName === 'جهاز أندرويد' && mine[3]?.deviceName === 'جهاز آيفون / آيباد' && mine[4]?.deviceName === 'متصفح لينكس', mine.map((d) => d?.deviceName));
check('no session list leaks a token or password', !/token|password|hash/i.test(JSON.stringify(devs)));
const rv = await api('POST', `/api/sessions/${mine[4].id}/revoke`, {}, B);
check('the administrator ends one device (e5)', rv.status === 200, [rv.status, rv.data]);
const after = await Promise.all(NAMES.map((u) => api('GET', '/api/auth/me', undefined, T(u))));
check('that device is signed out at once while the other four keep working', after[4].status === 401 && after.slice(0, 4).every((r) => r.status === 200), after.map((r) => r.status));
const audit2 = (await api('GET', '/api/audit-logs', undefined, B)).data.auditLogs ?? [];
check('ending the session is audited with the administrator as actor', audit2.some((a) => /إبطال جلسة/.test(a.details ?? '') && a.actorUsername === 'boss'), audit2.slice(0, 3).map((a) => a.action));

await pg.end();
const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
