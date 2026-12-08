// Remote-manager origin rules (Tailscale), WITHOUT Tailscale: `tailscale serve` is replaced by direct connections to the dedicated loopback-only remote port, with the headers a real proxy would add - or fail to add.
// Regression for: a tagged device carries no Tailscale-User-Login header, so header-only classification made its request look "local" and skipped the second factor and device approval.
//   node test-remote-origin.mjs <main-base> <state.json> <work-dir>      (POMS_REMOTE_PORT = the remote port; the fake tailscale of run-system.sh is POMS_TAILSCALE_EXE)
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const WebSocket = require('ws');
const [BASE, STATE, WORK] = process.argv.slice(2); const MAIN = Number(new URL(BASE).port); const REMOTE = Number(process.env.POMS_REMOTE_PORT);
const { user: BOSS, pass: BOSSPW } = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 300)}` : ''}`); };
const ID = { 'Tailscale-User-Login': 'manager@example.com', 'Tailscale-User-Name': 'Manager' };
function req(port, method, p, { headers = {}, json, token } = {}) {
  return new Promise((resolve, reject) => {
    const body = json === undefined ? undefined : JSON.stringify(json);
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers } }, (res) => {
      let t = ''; res.on('data', (c) => (t += c)); res.on('end', () => { let d = t; try { d = JSON.parse(t); } catch { /* text */ } resolve({ status: res.statusCode, data: d, cookies: res.headers['set-cookie'] ?? [] }); });
    });
    r.on('error', reject); if (body) r.write(body); r.end();
  });
}
const pw = () => crypto.randomBytes(8).toString('hex'); const PW = { ra: pw(), rb: pw() };
const ts = () => fs.readFileSync(path.join(WORK, 'ts.log'), 'utf8');

console.log('--- setup (administrator on the normal port; the remote port is loopback-only and separate)');
check('the remote port is a different port from the main one', Number.isInteger(REMOTE) && REMOTE !== MAIN, [REMOTE, MAIN]);
const bossTok = (await req(MAIN, 'POST', '/api/auth/login', { json: { username: BOSS, password: BOSSPW } })).data.token; const A = { token: bossTok };
for (const u of ['ra', 'rb']) await req(MAIN, 'POST', '/api/employees', { ...A, json: { username: u, password: PW[u], fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role: 'employee', permissions: u === 'ra' ? ['citizens.view', 'remote.access'] : ['citizens.view'], status: 'active' } });
const en = await req(MAIN, 'PUT', '/api/remote/settings', { ...A, json: { enabled: true } });
check('administrator enables remote access (fake tailscale)', en.status === 200, en.data);
check('the publication targets the DEDICATED remote port, never the main port', new RegExp(`serve --bg --https=443 http://127\\.0\\.0\\.1:${REMOTE}\\b`).test(ts()) && !new RegExp(`http://127\\.0\\.0\\.1:${MAIN}\\b`).test(ts()), ts().split('\n').filter((l) => /serve/.test(l)));
const st = (await req(MAIN, 'GET', '/api/remote/status', A)).data;
check('status says the publication points at the right port', st.tailscale?.serveTargetOk === true, st.tailscale);

console.log('--- a tagged device / missing identity (no Tailscale-User-Login) is refused by default');
const noId = [['GET', '/api/health'], ['GET', '/api/system/identity'], ['GET', '/api/auth/bootstrap-status'], ['GET', '/'], ['GET', '/api/citizens']];
for (const [m, p] of noId) { const r = await req(REMOTE, m, p); check(`remote port, no identity: ${m} ${p} -> 403 remote_identity_missing`, r.status === 403 && r.data?.code === 'remote_identity_missing', [r.status, r.data]); }
const lg = await req(REMOTE, 'POST', '/api/auth/login', { json: { username: 'ra', password: PW.ra } });
check('a correct password without identity does not sign in (no token, no session cookie)', lg.status === 403 && lg.data?.code === 'remote_identity_missing' && !lg.data?.token && !lg.cookies.some((c) => /session|token/i.test(c)), [lg.status, lg.data, lg.cookies.length]);
const lgBoss = await req(REMOTE, 'POST', '/api/auth/login', { json: { username: BOSS, password: BOSSPW } });
check('not even the administrator can sign in through the remote port without identity', lgBoss.status === 403 && !lgBoss.data?.token, [lgBoss.status, lgBoss.data]);

console.log('--- forged or malformed identity headers');
const bad = { empty: '', blank: '   ', 'no at-sign': 'nobody', 'two at-signs': 'x@y@z', space: 'a b@c.d', markup: '<script>@a.b', quote: 'x"@a.b', 'too long': `${'x'.repeat(150)}@a.b` };
for (const [name, v] of Object.entries(bad)) { const r = await req(REMOTE, 'GET', '/api/health', { headers: { 'Tailscale-User-Login': v } }); check(`remote port, identity "${name}" -> refused`, r.status === 403 && r.data?.code === 'remote_identity_missing', [r.status, r.data]); }
const other = await req(REMOTE, 'GET', '/api/health', { headers: { 'X-Forwarded-For': '10.0.0.5', 'X-Forwarded-Proto': 'https', 'Tailscale-App-Capabilities': '{}' } });
check('other proxy-looking headers (X-Forwarded-*, capabilities) are NOT an identity', other.status === 403 && other.data?.code === 'remote_identity_missing', [other.status, other.data]);

console.log('--- a valid identity on the remote port gets the full remote rules (second factor, device approval, permission)');
const okId = await req(REMOTE, 'GET', '/api/health', { headers: ID }); check('valid identity reaches the application (health answers)', okId.status === 200 && okId.data?.status === 'ok', [okId.status, okId.data]);
const rb = await req(REMOTE, 'POST', '/api/auth/login', { headers: ID, json: { username: 'rb', password: PW.rb } });
check('an employee without the remote.access permission is refused from outside', rb.status === 403 && rb.data?.code === 'remote_not_allowed', [rb.status, rb.data]);
const ra = await req(REMOTE, 'POST', '/api/auth/login', { headers: ID, json: { username: 'ra', password: PW.ra } });
check('an employee who may go remote but has no second factor yet is stopped (never signed in on the password alone)', ra.status === 403 && ra.data?.code === 'totp_not_enrolled' && !ra.data?.token, [ra.status, ra.data]);

console.log('--- sessions are bound to where they were created');
const localMe = await req(MAIN, 'GET', '/api/auth/me', A); check('control: the administrator session works on the normal port (no header = local, nothing changed for the office)', localMe.status === 200, localMe.status);
const viaRemoteId = await req(REMOTE, 'GET', '/api/auth/me', { ...A, headers: ID }); check('a local session is refused on the remote port even with a valid identity', viaRemoteId.status === 401, [viaRemoteId.status, viaRemoteId.data]);
const viaRemoteNoId = await req(REMOTE, 'GET', '/api/auth/me', A); check('and without identity it is refused before anything else', viaRemoteNoId.status === 403 && viaRemoteNoId.data?.code === 'remote_identity_missing', [viaRemoteNoId.status, viaRemoteNoId.data]);

console.log('--- the old header-only path can only get STRICTER');
const legacyOk = await req(MAIN, 'GET', '/api/health', { headers: ID }); check('main port + valid identity header is still treated as remote (rules applied, never looser)', legacyOk.status === 200, legacyOk.status);
const legacyMe = await req(MAIN, 'GET', '/api/auth/me', { ...A, headers: ID }); check('a local session sent with an identity header on the main port is refused (remote origin)', legacyMe.status === 401, [legacyMe.status]);
const legacyBad = await req(MAIN, 'GET', '/api/health', { headers: { 'Tailscale-User-Login': 'garbage' } }); check('main port + malformed identity header is refused, not waved through as local', legacyBad.status === 403 && legacyBad.data?.code === 'remote_identity_missing', [legacyBad.status, legacyBad.data]);

console.log('--- WebSocket (chat) obeys the same rules');
const wsTry = (port, headers, token) => new Promise((resolve) => {
  const w = new WebSocket(`ws://127.0.0.1:${port}/api/chat/ws`, { headers: { Origin: `http://127.0.0.1:${port}`, ...headers } }); const got = []; const done = (x) => { try { w.terminate(); } catch { /* closed */ } resolve(x ?? got); };
  w.on('open', () => w.send(JSON.stringify({ type: 'auth', token }))); w.on('message', (m) => { try { got.push(JSON.parse(String(m)).type); } catch { /* ignore */ } if (got.includes('ready') || got.includes('auth_error')) done(); }); w.on('close', () => done()); w.on('error', () => done()); setTimeout(() => done(), 8000);
});
const wsLocal = await wsTry(MAIN, {}, bossTok); check('control: the administrator connects on the normal port', wsLocal.includes('ready'), wsLocal);
const wsNoId = await wsTry(REMOTE, {}, bossTok); check('remote port without identity: the socket is not authenticated', !wsNoId.includes('ready'), wsNoId);
const wsId = await wsTry(REMOTE, ID, bossTok); check('remote port with identity but a local session: not authenticated', !wsId.includes('ready'), wsId);

console.log('--- an old publication (still pointing at the main port) is reported');
fs.writeFileSync(path.join(WORK, 'legacy-serve'), '1');
const dg = (await req(MAIN, 'GET', '/api/system/diagnostics', A)).data; const vpn = dg.items?.find((i) => i.id === 'vpn');
check('diagnostics fail with an instruction to disable and re-enable remote access', vpn?.status === 'fail' && /المنفذ الرئيسي/.test(vpn.detail), vpn);
check('remote status flags the wrong target', (await req(MAIN, 'GET', '/api/remote/status', A)).data.tailscale?.serveTargetOk === false);
fs.rmSync(path.join(WORK, 'legacy-serve'));
const dg2 = (await req(MAIN, 'GET', '/api/system/diagnostics', A)).data; check('and it clears once the publication is correct', dg2.items?.find((i) => i.id === 'vpn')?.status === 'ok', dg2.items?.find((i) => i.id === 'vpn'));

console.log('--- switching remote access off');
const dis = await req(MAIN, 'PUT', '/api/remote/settings', { ...A, json: { enabled: false } }); check('administrator disables remote access', dis.status === 200, dis.data);
const offId = await req(REMOTE, 'GET', '/api/health', { headers: ID }); check('valid identity while remote access is off -> remote_disabled', offId.status === 403 && offId.data?.code === 'remote_disabled', [offId.status, offId.data]);
const offNo = await req(REMOTE, 'GET', '/api/health'); check('no identity while it is off -> still refused', offNo.status === 403, offNo.status);
check('NEVER Funnel / public internet', !/funnel/i.test(ts()));
const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
