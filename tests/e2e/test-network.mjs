// LAN mode tests: isolated by default, opt-in toggle, private-address listeners only, HTTPS with a name-constrained local CA, redirect, CA download,
// permissions, device list, audit, IP-change certificate re-issue, DB not exposed, instant shut-off.   node test-network.mjs <base> <lan-ip> <tls-dir> <https-port> <db-port>
import fs from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
const [BASE, LAN_IP, TLS, HPORT, DBPORT, STATE] = process.argv.slice(2); const PORT = new URL(BASE).port;
const results = []; const check = (n, c, d = '') => { results.push(c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 300)}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(method, p, body, token, base = BASE) { const r = await fetch(base + p, { method, redirect: 'manual', headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined }); const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; } return { status: r.status, data: d, headers: r.headers }; }
const login = async (u, p) => (await api('POST', '/api/auth/login', { username: u, password: p })).data?.token;
const up = (host, port) => new Promise((res) => { const s = net.connect({ host, port, timeout: 1000 }); s.once('connect', () => { s.destroy(); res(true); }); s.once('timeout', () => { s.destroy(); res(false); }); s.once('error', () => res(false)); });
const waitFor = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(500); } return false; };
const get = (url, ca) => new Promise((res) => { const q = https.get(url, { ca, timeout: 4000 }, (r) => { let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res({ status: r.statusCode, body: b })); }); q.on('error', (e) => res({ error: e.code || e.message })); });
const pw = () => crypto.randomBytes(8).toString('hex'); const P = { boss: pw(), clerk: pw() };
await api('POST', '/api/auth/setup-admin', { username: 'boss', password: P.boss, fullName: 'المدير العام' }); const admin = await login('boss', P.boss); if (STATE) fs.writeFileSync(STATE, JSON.stringify({ user: 'boss', pass: P.boss }));
await api('POST', '/api/employees', { username: 'clerk', password: P.clerk, fullName: 'موظف', jobTitle: 'موظف', department: 'عام', role: 'employee', permissions: [], status: 'active' }, admin); const clerk = await login('clerk', P.clerk);

// 1. default = isolated
let st = (await api('GET', '/api/network/status', undefined, admin)).data;
check('default mode is isolated (LAN off)', st.mode === 'isolated' && st.lanEnabled === false, st);
check('isolated: the LAN address does not answer', !(await up(LAN_IP, PORT)));
check('status needs sign-in', (await api('GET', '/api/network/status')).status === 401);
check('employees without settings.manage cannot change the mode', (await api('PUT', '/api/network/settings', { lanEnabled: true }, clerk)).status === 403);
check('employees without settings.manage cannot list devices', (await api('GET', '/api/network/devices', undefined, clerk)).status === 403);
check('legacy network-info shows no LAN URL while isolated', ((await api('GET', '/api/system/network-info', undefined, admin)).data.lanUrls ?? []).length === 0);

// 2. LAN over HTTP only
let r = await api('PUT', '/api/network/settings', { lanEnabled: true, httpsEnabled: false }, admin);
check('admin can enable LAN (HTTP only)', r.status === 200 && r.data.mode === 'lan', r.data);
check('LAN address now answers on the app port', await waitFor(() => up(LAN_IP, PORT)));
const lanHealth = await api('GET', '/api/health', undefined, undefined, `http://${LAN_IP}:${PORT}`); check('app reachable through the LAN address', lanHealth.status === 200);
const lanLogin = await login('boss', P.boss).then(async () => (await api('POST', '/api/auth/login', { username: 'boss', password: P.boss }, undefined, `http://${LAN_IP}:${PORT}`)).status); check('sign-in works from the LAN address', lanLogin === 200, lanLogin);
check('database port is NOT reachable from the LAN address', !(await up(LAN_IP, DBPORT)));
st = (await api('GET', '/api/network/status', undefined, admin)).data; const me = st.interfaces.find((i) => i.address === LAN_IP);
check('status lists the LAN address with an open URL and reachable=true', me && me.openUrl === `http://${LAN_IP}:${PORT}` && me.reachable === true && st.dbExposed === false, st.interfaces);
check('no listener on 0.0.0.0 (only specific private addresses + loopback)', !execFileSync('ss', ['-ltn']).toString().split('\n').some((l) => new RegExp(`(0\\.0\\.0\\.0|\\*|\\[::\\]):${PORT}\\s`).test(l)));
check('legacy network-info now lists the real URL', (await api('GET', '/api/system/network-info', undefined, admin)).data.lanUrls.some((u) => u.appUrl === `http://${LAN_IP}:${PORT}`));

// 3. HTTPS
r = await api('PUT', '/api/network/settings', { httpsEnabled: true }, admin);
check('HTTPS listener comes up with a local certificate', await waitFor(async () => (await api('GET', '/api/network/status', undefined, admin)).data.interfaces.some((i) => i.httpsActive)), r.data);
st = (await api('GET', '/api/network/status', undefined, admin)).data; const me2 = st.interfaces.find((i) => i.address === LAN_IP);
check('open URL prefers HTTPS', me2?.openUrl === `https://${LAN_IP}:${HPORT}`, me2);
const ca = fs.readFileSync(`${TLS}/ca.crt`);
const withCa = await get(`https://${LAN_IP}:${HPORT}/api/health`, ca); check('HTTPS verifies with the POMS CA (what a phone does after installing it)', withCa.status === 200, withCa);
const noCa = await get(`https://${LAN_IP}:${HPORT}/api/health`); check('HTTPS is rejected without the CA (no protection is bypassed)', !!noCa.error, noCa);
const red = await api('GET', '/dashboard', undefined, undefined, `http://${LAN_IP}:${PORT}`); check('plain HTTP on the LAN redirects to HTTPS', red.status === 302 && red.headers.get('location') === `https://${LAN_IP}:${HPORT}/dashboard`, [red.status, red.headers.get('location')]);
// rc.3 rejects API requests and unsafe methods on HTTP rather than redirecting them.
const redApi = await api('POST', '/api/auth/login', { username: 'boss', password: P.boss }, undefined, `http://${LAN_IP}:${PORT}`);
check('valid credentials are rejected over plain HTTP on the LAN, without a session or redirect',
  redApi.status === 503 && redApi.data === '' && !redApi.headers.has('set-cookie') && !redApi.headers.has('location')
  && redApi.headers.get('cache-control') === 'no-store', redApi.status);
const protectedHttp = await api('GET', '/api/citizens', undefined, admin, `http://${LAN_IP}:${PORT}`);
check('authenticated API reads are rejected over plain HTTP on the LAN',
  protectedHttp.status === 503 && protectedHttp.data === '' && !protectedHttp.headers.has('location'), protectedHttp.status);
const caDl = await fetch(`http://${LAN_IP}:${PORT}/poms-ca.crt`); check('CA file downloads over HTTP with the certificate content type', caDl.status === 200 && /x-x509-ca-cert/.test(caDl.headers.get('content-type')) && (await caDl.text()).includes('BEGIN CERTIFICATE'));
const setup = await fetch(`http://${LAN_IP}:${PORT}/lan-setup`); const setupHtml = await setup.text(); check('setup page lists steps and the CA fingerprint', setup.status === 200 && setupHtml.includes(st.ca.sha256) && /أندرويد/.test(setupHtml) && /آيفون/.test(setupHtml));
check('CA private key is never served', (await fetch(`http://${LAN_IP}:${PORT}/ca.key`, { redirect: 'manual' })).status !== 200 && !fs.readFileSync(`${TLS}/ca.key`, 'utf8').includes('BEGIN CERTIFICATE'));
check('key files are private (mode 600)', ['ca.key', 'server.key'].every((f) => (fs.statSync(`${TLS}/${f}`).mode & 0o077) === 0));
const text = execFileSync('openssl', ['x509', '-in', `${TLS}/ca.crt`, '-noout', '-text']).toString();
check('CA is name-constrained to private ranges + localhost', /Name Constraints: critical/.test(text) && /192\.168\.0\.0/.test(text) && !/8\.8\./.test(text));
check('server certificate carries the LAN IP and localhost', (st.cert.san || '').includes(`IP Address:${LAN_IP}`) && st.cert.san.includes('DNS:localhost'), st.cert);
check('server certificate validity <= 398 days', (new Date(st.cert.notAfter) - Date.now()) / 86400000 <= 398);
// a certificate for a PUBLIC address issued by this CA must fail verification (name constraints)
const tmp = fs.mkdtempSync('/tmp/poms-nc-'); execFileSync('sh', ['-c', `cd ${tmp} && openssl genrsa -out k.pem 2048 2>/dev/null && openssl req -new -key k.pem -subj /CN=x -out c.csr && printf 'subjectAltName=IP:8.8.8.8\\n' > e.cnf && openssl x509 -req -in c.csr -CA ${TLS}/ca.crt -CAkey ${TLS}/ca.key -CAcreateserial -out pub.pem -days 5 -extfile e.cnf 2>/dev/null`]);
let pubFails = false; try { execFileSync('openssl', ['verify', '-CAfile', `${TLS}/ca.crt`, `${tmp}/pub.pem`], { stdio: 'pipe' }); } catch (e) { pubFails = /permitted subtree violation/.test(String(e.stderr) + String(e.stdout)); }
check('the CA cannot vouch for a public address (name constraint enforced)', pubFails); fs.rmSync(tmp, { recursive: true, force: true });

// 4. IP change => certificate re-issued
const before = fs.readFileSync(`${TLS}/server.crt`, 'utf8'); const { ensureCerts } = await import('../../server/network/lan.ts');
const same = await ensureCerts(TLS, [LAN_IP]); check('same address set: certificate kept', same.ok && !same.changed && fs.readFileSync(`${TLS}/server.crt`, 'utf8') === before, same);
const chg = await ensureCerts(TLS, [LAN_IP, '192.168.77.7']); const san2 = execFileSync('openssl', ['x509', '-in', `${TLS}/server.crt`, '-noout', '-ext', 'subjectAltName']).toString();
check('address set changed: certificate re-issued with the new IP', chg.ok && chg.changed && san2.includes('192.168.77.7'), san2);
await ensureCerts(TLS, [LAN_IP]); // back to the real address, server hot-swaps on its next check
check('server picks up the re-issued certificate without restart', await waitFor(async () => (await get(`https://${LAN_IP}:${HPORT}/api/health`, ca)).status === 200, 15000));
r = await api('POST', '/api/network/regenerate-cert', {}, admin); check('admin can renew the server certificate; CA unchanged so devices keep trusting it', r.status === 200 && fs.readFileSync(`${TLS}/ca.crt`).equals(ca), r.data);
check('devices keep working after renewal', await waitFor(async () => (await get(`https://${LAN_IP}:${HPORT}/api/health`, ca)).status === 200, 15000));

// 5. devices + audit
const dev = (await api('GET', '/api/network/devices', undefined, admin)).data.devices; check('device list shows signed-in sessions with address and user', dev.length >= 2 && dev.every((d) => d.fullName && 'ip' in d && 'online' in d), dev);
const aud = (await api('GET', '/api/audit-logs?limit=50', undefined, admin)).data; const audText = JSON.stringify(aud); check('mode changes are audited', audText.includes('إعدادات الشبكة') || audText.includes('شهادة HTTPS'), audText.slice(0, 200));

// 6. shut off (when a browser suite follows, it switches LAN off itself and checks the same)
if (STATE) { await api('PUT', '/api/network/settings', { lanEnabled: false }, admin); }
r = await api('PUT', '/api/network/settings', { lanEnabled: false }, admin); check('admin can switch LAN off', r.data.mode === 'isolated');
check('LAN ports close immediately (HTTP and HTTPS)', await waitFor(async () => !(await up(LAN_IP, PORT)) && !(await up(LAN_IP, HPORT)), 8000));
check('the app still works on localhost', (await api('GET', '/api/health')).status === 200);
const failed = results.filter((x) => !x).length; console.log(`\n${results.length - failed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
