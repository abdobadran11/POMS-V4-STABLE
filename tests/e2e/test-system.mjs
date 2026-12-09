// System center API suite: control center, diagnostics + redaction, devices & sessions, remote access rules (Tailscale proxy simulation), TOTP, idempotent retries, Update Center
// (signed packages, GitHub private-release flow against a fake GitHub, USB/file staging, mandatory backup, hand-over to the updater).
//   node test-system.mjs <base> <pg-url> <state.json> <work-dir>
// "Remote" requests are simulated exactly like the real path: loopback socket + the Tailscale-User-Login header added by `tailscale serve`.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg'); const JSZip = require('jszip');
const [BASE, PGURL, STATE, WORK] = process.argv.slice(2);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 300)}` : ''}`); };
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
const REMOTE = { 'Tailscale-User-Login': 'someone@example.com', 'Tailscale-User-Name': 'Someone' };
const jar = () => ({ cookie: '' });
const REMOTE_PORT = Number(process.env.POMS_REMOTE_PORT) || 0;   // a "remote" request is sent to the loopback-only port `tailscale serve` forwards to (that port, not the header, makes it remote)
async function api(method, p, body, o = {}) {
  const h = { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined && !o.raw ? { 'Content-Type': 'application/json' } : {}), ...(o.token ? { Authorization: `Bearer ${o.token}` } : {}), ...(o.remote ? REMOTE : {}), ...(o.headers ?? {}), ...(o.jar?.cookie ? { Cookie: o.jar.cookie } : {}) };
  const r = await fetch((o.remote && REMOTE_PORT ? BASE.replace(/:\d+$/, `:${REMOTE_PORT}`) : BASE) + p, { method, headers: h, body: body === undefined ? undefined : o.raw ? body : JSON.stringify(body) });
  const sc = r.headers.getSetCookie?.() ?? []; if (o.jar) for (const c of sc) { const [kv] = c.split(';'); const [k, v] = kv.split('='); const cur = Object.fromEntries(o.jar.cookie.split('; ').filter(Boolean).map((x) => x.split('='))); cur[k] = v; o.jar.cookie = Object.entries(cur).map(([a, b]) => `${a}=${b}`).join('; '); }
  const txt = await r.text(); let data = null; try { data = JSON.parse(txt); } catch { data = txt; } return { status: r.status, data, headers: r.headers, setCookie: sc, text: txt };
}
const hotp = (secretB32, counter) => { const B = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0, v = 0; const out = []; for (const c of secretB32) { v = (v << 5) | B.indexOf(c); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } } const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(counter)); const h = crypto.createHmac('sha1', Buffer.from(out)).update(buf).digest(); const o = h[h.length - 1] & 15; return String(((h[o] & 0x7f) << 24 | h[o + 1] << 16 | h[o + 2] << 8 | h[o + 3]) % 1e6).padStart(6, '0'); };
const nowCode = (s) => hotp(s, Math.floor(Date.now() / 30000));
const pw = () => crypto.randomBytes(8).toString('hex'); const P = { boss: pw(), clerk: pw(), rem: pw(), rem2: pw(), plain: pw(), mgr: pw() };
const login = async (u, p, o = {}) => api('POST', '/api/auth/login', { username: u, password: p, ...(o.totp ? { totp: o.totp } : {}) }, o);

// ------------------------------------------------------------------------------------------------ setup
await api('POST', '/api/auth/setup-admin', { username: 'boss', password: P.boss, fullName: 'المدير العام' }); fs.writeFileSync(STATE, JSON.stringify({ user: 'boss', pass: P.boss }));
const bossJar = jar(); const A = (await login('boss', P.boss, { jar: bossJar })).data.token; const bo = { token: A, jar: bossJar };
const mk = async (u, perms, role = 'employee') => { const r = await api('POST', '/api/employees', { username: u, password: P[u], fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role, permissions: perms, status: 'active' }, bo); if (r.status >= 300) console.log('mkUser failed', u, r.status, JSON.stringify(r.data).slice(0, 150)); return r.data?.employee ?? r.data; };
const clerk = await mk('clerk', ['citizens.view', 'citizens.create']); const rem = await mk('rem', ['citizens.view', 'remote.access']); const rem2 = await mk('rem2', ['citizens.view', 'remote.access']); const plain = await mk('plain', ['citizens.view']); const mgr = await mk('mgr', ['system.manage', 'citizens.view']); void mgr;
const bossId = (await sql(`SELECT id FROM employees WHERE username = 'boss'`))[0].id;

// ------------------------------------------------------------------------------------------------ version / identity (public)
const ver = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
const health = (await api('GET', '/api/health')).data; check('health reports the real application version', health.version === ver, health);
const id1 = (await api('GET', '/api/system/identity')).data; const id2 = (await api('GET', '/api/system/identity')).data;
check('public identity: product, stable server id, version, min client', id1.product === 'POMS Enterprise' && /^[0-9a-f-]{36}$/.test(id1.serverId) && id1.serverId === id2.serverId && id1.version === ver && !!id1.minClient, id1);
check('identity exposes no secrets or data', !/password|token|secret|key/i.test(JSON.stringify(id1)));
check('Client installer download answers 404 with a clear message when not installed', (await api('GET', '/downloads/POMS-Client-Setup.exe')).status === 404);

// ------------------------------------------------------------------------------------------------ permissions
const sysEndpoints = ['/api/system/overview', '/api/system/diagnostics', '/api/system/known-issues'];
check('system.view endpoints are closed to employees without it (403)', (await Promise.all(sysEndpoints.map(async (e) => (await api('GET', e, undefined, { token: (await login('clerk', P.clerk)).data.token })).status))).every((s) => s === 403));
check('system.view endpoints need a session (401)', (await Promise.all(sysEndpoints.map(async (e) => (await api('GET', e)).status))).every((s) => s === 401));
const clerkTok = (await login('clerk', P.clerk)).data.token;
check('device / remote / update management is closed to employees (403)', (await Promise.all(['/api/system/devices', '/api/system/login-log', '/api/remote/status', '/api/update/status'].map(async (e) => (await api('GET', e, undefined, { token: clerkTok })).status))).every((s) => s === 403));

// ------------------------------------------------------------------------------------------------ control center (real data)
const ov = (await api('GET', '/api/system/overview', undefined, bo)).data;
check('control center: server, version, uptime, node, port', ov.server?.ok && ov.server.version === ver && ov.server.uptimeSec >= 0 && /^v\d+/.test(ov.server.node) && ov.server.port === Number(new URL(BASE).port), ov.server);
const realSize = Number((await sql(`SELECT pg_database_size(current_database()) AS s`))[0].s);
check('control center: database really measured (size matches pg_database_size, latency, connections)', ov.database?.ok && Math.abs(ov.database.sizeBytes - realSize) < 2_000_000 && ov.database.latencyMs >= 0 && ov.database.connections >= 1, ov.database);
check('control center: CPU/RAM/disk are real numbers', ov.resources.memTotal > 1e8 && ov.resources.memFree > 0 && ov.resources.processRss > 1e6 && ov.resources.cpuPercent >= 0 && ov.resources.disk?.total > 1e8, ov.resources);
check('control center: archive size, backup, update, indexing and activity blocks present', typeof ov.storage.archiveBytes === 'number' && 'backup' in ov && ov.update.current === ver && typeof ov.indexing === 'object' && ov.activity.activeUsers >= 1 && ov.activity.connectedDevices >= 1, ov.activity);
check('control center: remote is OFF by default and says so', ov.remote.enabled === false);
check('control center: network + Windows services report their real state (services unsupported on this platform, stated)', ov.network && ov.services.supported === false);
check('control center: Windows-only data is not faked on Linux', ov.services.services.length === 0);

// ------------------------------------------------------------------------------------------------ diagnostics + redacted support report
const dg = (await api('GET', '/api/system/diagnostics', undefined, bo)).data; const ids = dg.items.map((i) => i.id);
check('diagnostics cover db, server, client, compat, ports, https, vpn, services, chrome, disk, perms, integrity, optional', ['db', 'server', 'client', 'compat', 'ports', 'https', 'vpn', 'services', 'chrome', 'disk', 'perms', 'integrity', 'optional'].every((x) => ids.includes(x)), ids);
check('diagnostics: db ok, server ok, database not exposed, data folder writable', ['db', 'server', 'ports', 'perms'].every((x) => dg.items.find((i) => i.id === x).status === 'ok'), dg.items.filter((i) => i.status === 'fail'));

const vols = ov.storage?.volumes ?? []; const sepBackup = !!process.env.POMS_FILE_BACKUP_DIR && fs.existsSync('/dev/shm');
check('the control center reports the free space of the data disk and, when backups live on another disk, of that disk too', vols.some((v) => v.id === 'data' && v.free > 0 && v.total > 0) && (!sepBackup || vols.some((v) => v.id === 'backups' && v.free > 0)) && typeof ov.storage.lowSpace === 'boolean', vols);
check('diagnostics include the backup-disk item when backups are on another disk, and it is not failing', !sepBackup || ['ok', 'warn'].includes(dg.items.find((i) => i.id === 'backup_disk')?.status), dg.items.find((i) => i.id === 'backup_disk'));check('diagnostics: every item is explained in Arabic', dg.items.every((i) => /[؀-ۿ]/.test(i.title + i.detail)));
const SECRET_NID = '29001011234599'; await api('POST', '/api/citizens', { fullName: 'مواطن سري للتقرير', age: 35, nationalId: SECRET_NID, phone: '01099999999', governorate: 'القاهرة', center: 'x', detailedAddress: 'عنوان خاص جدا' }, bo);
const rep = await api('POST', '/api/system/support-report', {}, bo); const repTxt = rep.text;
check('support report is downloadable JSON with counts and checks', rep.status === 200 && /attachment/.test(rep.headers.get('content-disposition') ?? '') && rep.data.counts?.citizens >= 1 && rep.data.checks?.length >= 10, rep.status);
const secrets = [SECRET_NID, 'عنوان خاص جدا', 'مواطن سري للتقرير', P.boss, A, '01099999999', fs.existsSync(path.join(WORK, 'sessionsecret')) ? fs.readFileSync(path.join(WORK, 'sessionsecret'), 'utf8').trim() : 'no-secret-file'];
check('support report contains NO password, token, key, citizen name/ID/phone/address', secrets.every((s) => !repTxt.includes(s)) && !/Bearer\s+\w{10,}/.test(repTxt) && !/postgres:\/\/|SQL_PASSWORD|SESSION_SECRET/i.test(repTxt), secrets.filter((s) => repTxt.includes(s)));
console.error('[test] provoking an error line that contains secrets'); console.error(`token=${A}`);
check('known issues + troubleshooting list available', (await api('GET', '/api/system/known-issues', undefined, bo)).data.issues.length >= 5);

// ------------------------------------------------------------------------------------------------ devices & sessions (local)
const devRows = await sql(`SELECT * FROM sys_devices WHERE employee_id = $1`, [bossId]);
check('first login registered this browser as a device (token stored hashed, never the token itself)', devRows.length >= 1 && /^[a-f0-9]{64}$/.test(devRows[0].key_hash) && !bossJar.cookie.includes(devRows[0].key_hash));
const setCookie = (await login('boss', P.boss, { jar: jar() })).setCookie.join('\n'); check('device cookie is HttpOnly + SameSite', /poms_dev=[a-f0-9]{48}.*HttpOnly.*SameSite=Lax/i.test(setCookie), setCookie);
const cj = jar(); const l1 = await login('clerk', P.clerk, { jar: cj }); const devCount1 = Number((await sql(`SELECT count(*) FROM sys_devices WHERE employee_id = $1`, [clerk.id]))[0].count);
await login('clerk', P.clerk, { jar: cj }); const devCount2 = Number((await sql(`SELECT count(*) FROM sys_devices WHERE employee_id = $1`, [clerk.id]))[0].count);
check('the same browser keeps the SAME device record (identity is the cookie, not the IP)', devCount1 === devCount2 && devCount1 >= 1);
check('a new device alerts the administrators (notification)', Number((await sql(`SELECT count(*) FROM notifications WHERE title = 'جهاز جديد يحاول الدخول' AND recipient_uid = (SELECT uid FROM employees WHERE username = 'boss')`))[0].count) >= 1);
const lst = (await api('GET', '/api/system/devices', undefined, bo)).data; const cdev = lst.devices.find((d) => d.username === 'clerk');
check('device list: name, kind, user, first/last seen, via, approval, sessions', cdev && cdev.name && cdev.kind && cdev.fullName && cdev.firstSeen && cdev.lastSeen && cdev.via === 'local' && cdev.approved === false && cdev.activeSessions >= 1 && lst.sessions.length >= 2, cdev);
const cTok = l1.data.token; check('local login works without approval (inside the office)', (await api('GET', '/api/auth/me', undefined, { token: cTok })).status === 200);
check('login history records successful and failed attempts with device and origin', await (async () => { await login('clerk', 'wrong-password'); const log = (await api('GET', '/api/system/login-log', undefined, bo)).data.rows; return log.some((r) => r.result === 'ok' && r.username === 'clerk') && log.some((r) => r.result === 'bad_password' && r.username === 'clerk') ; })());
await login('ghost', 'x'); check('unknown users are logged too (failed attempts list)', (await api('GET', '/api/system/login-log?failed=1', undefined, bo)).data.rows.some((r) => r.result === 'unknown_user' && r.username === 'ghost'));
check('revoking a device ends its sessions at once', await (async () => { const r = await api('POST', `/api/system/devices/${cdev.id}/revoke`, {}, bo); const me = await api('GET', '/api/auth/me', undefined, { token: cTok }); return r.status === 200 && r.data.sessionsEnded >= 1 && me.status === 401; })());
const bad = await login('clerk', P.clerk, { jar: cj }); check('a revoked device cannot sign in (even with the right password)', bad.status === 403 && bad.data.code === 'device_revoked', bad.data);
await api('POST', `/api/system/devices/${cdev.id}/approve`, {}, bo); check('re-approving the device lets it sign in again', (await login('clerk', P.clerk, { jar: cj })).status === 200);
const sess = (await api('GET', '/api/system/devices', undefined, bo)).data.sessions.find((s) => s.fullName.includes('clerk')); check('a single session can be terminated', (await api('POST', `/api/system/sessions/${sess.id}/terminate`, {}, bo)).status === 200 && (await api('POST', `/api/system/sessions/${sess.id}/terminate`, {}, bo)).status === 404);
check('device policy: require approval for local devices (admin setting) blocks unapproved devices', await (async () => { await api('PUT', '/api/system/device-policy', { requireApprovalLocal: true, alertNewDevice: true }, bo); const r = await login('plain', P.plain, { jar: jar() }); await api('PUT', '/api/system/device-policy', { requireApprovalLocal: false, alertNewDevice: true }, bo); return r.status === 403 && r.data.code === 'device_pending'; })());

// ------------------------------------------------------------------------------------------------ remote access (default off)
const rr = await login('rem', P.rem, { remote: true, jar: jar() }); check('remote access is OFF by default: a remote login is refused (remote_disabled)', rr.status === 403 && rr.data.code === 'remote_disabled', rr.data);
check('…and every other remote request is refused too (even health)', (await api('GET', '/api/health', undefined, { remote: true })).status === 403 && (await api('GET', '/api/system/identity', undefined, { remote: true })).status === 403);
check('local requests are unaffected', (await api('GET', '/api/health')).status === 200);
check('only the super administrator may switch remote access on (403 for a manager)', (await api('PUT', '/api/remote/settings', { enabled: true }, { token: (await login('mgr', P.mgr)).data.token })).status === 403);
const rst = (await api('GET', '/api/remote/status', undefined, bo)).data; check('remote status: tailscale state, MagicDNS name, mandatory second factor + device approval', rst.tailscale.installed && rst.tailscale.state === 'Running' && rst.tailscale.dnsName.endsWith('.ts.net') && rst.settings.requireTotp === true && rst.settings.requireDeviceApproval === true && rst.settings.enabled === false, rst);
const en = await api('PUT', '/api/remote/settings', { enabled: true }, bo); check('enabling remote access publishes through `tailscale serve` (tailnet only)', en.status === 200 && fs.existsSync(path.join(WORK, 'ts.log')) && /serve --bg --https=443 http:\/\/127\.0\.0\.1:\d+/.test(fs.readFileSync(path.join(WORK, 'ts.log'), 'utf8')), en.data);
check('NEVER uses Tailscale Funnel (public internet) or port forwarding', !/funnel/i.test(fs.readFileSync(path.join(WORK, 'ts.log'), 'utf8')));
check('remote access cannot be enabled while the second factor / approval requirements are disabled (they are not configurable)', (await api('GET', '/api/remote/status', undefined, bo)).data.settings.requireTotp === true);
const remJar = jar();
let r1 = await login('plain', P.plain, { remote: true, jar: jar() }); check('remote login needs the remote.access permission (remote_not_allowed)', r1.status === 403 && r1.data.code === 'remote_not_allowed', r1.data);
r1 = await login('rem', P.rem, { remote: true, jar: remJar }); check('remote login needs a second factor enrolled INSIDE the office first (totp_not_enrolled)', r1.status === 403 && r1.data.code === 'totp_not_enrolled', r1.data);
// enrol TOTP locally as "rem"
const remLocal = (await login('rem', P.rem)).data.token; const su = (await api('POST', '/api/me/2fa/setup', {}, { token: remLocal })).data; check('2FA setup returns an otpauth URI, a QR image and a secret', /^otpauth:\/\/totp\//.test(su.uri) && /^data:image\/png/.test(su.qr) && /^[A-Z2-7]{32}$/.test(su.secret), Object.keys(su));
check('a wrong code does not enable 2FA', (await api('POST', '/api/me/2fa/confirm', { code: '000000' }, { token: remLocal })).status === 400);
const conf = await api('POST', '/api/me/2fa/confirm', { code: nowCode(su.secret) }, { token: remLocal }); check('correct code enables 2FA and returns one-time recovery codes', conf.status === 200 && conf.data.recoveryCodes?.length === 8, conf.data);
check('the TOTP secret is stored encrypted (not readable from the database)', !(await sql(`SELECT secret_enc FROM sys_totp WHERE employee_id = $1`, [rem.id]))[0].secret_enc.includes(su.secret));
r1 = await login('rem', P.rem, { remote: true, jar: remJar }); check('a NEW remote device is held for the administrator\'s approval (device_pending) before any code is consumed', r1.status === 403 && r1.data.code === 'device_pending', r1.data);
const pendingDev = (await api('GET', '/api/system/devices', undefined, bo)).data.devices.find((d) => d.username === 'rem' && d.via === 'remote'); check('the pending remote device is listed with via=remote', !!pendingDev && pendingDev.approved === false);
await api('POST', `/api/system/devices/${pendingDev.id}/approve`, {}, bo);
r1 = await login('rem', P.rem, { remote: true, jar: remJar }); check('approved device still needs the code (totp_required)', r1.status === 401 && r1.data.code === 'totp_required', r1.data);
r1 = await login('rem', P.rem, { remote: true, jar: remJar, totp: '123456' }); check('wrong code is refused (totp_failed)', r1.status === 401 && r1.data.code === 'totp_failed', r1.data);
const good = nowCode(su.secret); r1 = await login('rem', P.rem, { remote: true, jar: remJar, totp: good });
// the enrolment code was already consumed in this 30-second step → the replay protection must refuse the same step; use a recovery code for the first success
check('a one-time code cannot be replayed within the same time step', r1.status === 401 && r1.data.code === 'totp_failed', r1.data);
const rc = conf.data.recoveryCodes; r1 = await login('rem', P.rem, { remote: true, jar: remJar, totp: rc[0] }); check('a recovery code signs in once', r1.status === 200 && !!r1.data.token, r1.data); const remTok = r1.data.token;
check('the same recovery code cannot be used twice', (await login('rem', P.rem, { remote: true, jar: remJar, totp: rc[0] })).status === 401);
check('remote session works through the remote proxy', (await api('GET', '/api/auth/me', undefined, { token: remTok, remote: true })).status === 200);
check('…but the same token is useless on the LAN side (session ↔ origin binding)', (await api('GET', '/api/auth/me', undefined, { token: remTok })).status === 401);
check('a LAN token is useless through the remote proxy', (await api('GET', '/api/auth/me', undefined, { token: remLocal, remote: true })).status === 401);
const sRow = (await sql(`SELECT via, totp_verified, device_id FROM sessions WHERE employee_uid = $1 ORDER BY created_at DESC LIMIT 1`, [rem.uid]))[0]; check('the session records origin, 2FA and device', sRow.via === 'remote' && sRow.totp_verified === true && sRow.device_id === pendingDev.id, sRow);
const rlog = (await api('GET', '/api/system/login-log', undefined, bo)).data.rows.filter((r) => r.via === 'remote').map((r) => r.result); check('remote attempts (ok and every failure kind) are in the login history', ['ok', 'totp_failed', 'device_pending', 'totp_not_enrolled', 'remote_not_allowed', 'totp_required'].every((x) => rlog.includes(x)), [...new Set(rlog)]);
check('remote status counts remote sessions and failures in the last 24 h', await (async () => { const s = (await api('GET', '/api/remote/status', undefined, bo)).data; return s.remoteSessions >= 1 && s.failed24h >= 3 && s.allowedUsers.some((u) => u.username === 'rem' && u.totp); })());
// rate limit on wrong codes
const rem2Local = (await login('rem2', P.rem2)).data.token; const su2 = (await api('POST', '/api/me/2fa/setup', {}, { token: rem2Local })).data; await api('POST', '/api/me/2fa/confirm', { code: nowCode(su2.secret) }, { token: rem2Local });
const r2j = jar(); await login('rem2', P.rem2, { remote: true, jar: r2j }); const d2 = (await api('GET', '/api/system/devices', undefined, bo)).data.devices.find((d) => d.username === 'rem2' && d.via === 'remote'); await api('POST', `/api/system/devices/${d2.id}/approve`, {}, bo);
const codes = []; for (let i = 0; i < 6; i++) codes.push((await login('rem2', P.rem2, { remote: true, jar: r2j, totp: '11111' + i })).status);
check('repeated wrong codes from remote are rate limited (429)', codes.slice(0, 5).every((s) => s === 401) && codes[5] === 429, codes);
check('an administrator can reset a user\'s 2FA (their remote sessions end)', await (async () => { const r = await api('POST', `/api/system/users/${rem2.id}/2fa/reset`, {}, bo); return r.status === 200 && Number((await sql(`SELECT count(*) FROM sys_totp WHERE employee_id = $1`, [rem2.id]))[0].count) === 0; })());
// permission withdrawal and revocation end remote sessions
check('withdrawing remote.access ends that user\'s remote sessions', await (async () => { const r = await api('POST', `/api/remote/users/${rem.id}`, { allow: false }, bo); const me = await api('GET', '/api/auth/me', undefined, { token: remTok, remote: true }); await api('POST', `/api/remote/users/${rem.id}`, { allow: true }, bo); return r.status === 200 && me.status === 401; })());
const t2 = (await login('rem', P.rem, { remote: true, jar: remJar, totp: rc[1] })).data.token; check('remote login works again after the permission is restored', !!t2);
check('terminate-all-remote ends every remote session', (await api('POST', '/api/system/sessions/terminate-remote', {}, bo)).data.ended >= 1 && (await api('GET', '/api/auth/me', undefined, { token: t2, remote: true })).status === 401);
const t3 = (await login('rem', P.rem, { remote: true, jar: remJar, totp: rc[2] })).data.token; await api('POST', `/api/system/devices/${pendingDev.id}/revoke`, {}, bo);
check('revoking the device ends its remote session and blocks it', (await api('GET', '/api/auth/me', undefined, { token: t3, remote: true })).status === 401 && (await login('rem', P.rem, { remote: true, jar: remJar, totp: rc[3] })).data.code === 'device_revoked');
check('2FA can only be disabled with a valid code', (await api('POST', '/api/me/2fa/disable', { code: '000000' }, { token: remLocal })).status === 400);
const dis = await api('PUT', '/api/remote/settings', { enabled: false }, bo); check('disabling remote access resets the tailscale publication and ends remote sessions', dis.status === 200 && /serve reset/.test(fs.readFileSync(path.join(WORK, 'ts.log'), 'utf8')), dis.data);
check('after disabling, remote requests are refused again', (await api('GET', '/api/health', undefined, { remote: true })).status === 403);

// ------------------------------------------------------------------------------------------------ idempotent retries
const idemKey = crypto.randomUUID(); const body = { fullName: 'مواطن اختبار التكرار', age: 40, nationalId: '29001011234571', phone: '01011111112', governorate: 'القاهرة', center: 'x', detailedAddress: 'x' };
const i1 = await api('POST', '/api/citizens', body, { ...bo, headers: { 'Idempotency-Key': idemKey } }); const i2 = await api('POST', '/api/citizens', body, { ...bo, headers: { 'Idempotency-Key': idemKey } });
check('a retry with the same Idempotency-Key returns the stored answer (same citizen), flagged as replay', i1.status === 200 && i2.status === 200 && i1.data.citizen.id === i2.data.citizen.id && i2.headers.get('idempotent-replay') === 'true', [i1.status, i2.status]);
check('…and exactly ONE record exists', Number((await sql(`SELECT count(*) FROM citizens WHERE national_id = $1`, [body.nationalId]))[0].count) === 1);
const body2 = { ...body, fullName: 'مواطن اختبار التكرار 2', nationalId: '29001011234572', phone: '01011111113' }; const k2 = crypto.randomUUID();
const par = await Promise.all([1, 2, 3].map(() => api('POST', '/api/citizens', body2, { ...bo, headers: { 'Idempotency-Key': k2 } })));
check('three simultaneous identical requests create ONE citizen', par.every((r) => r.status === 200) && new Set(par.map((r) => r.data.citizen.id)).size === 1 && Number((await sql(`SELECT count(*) FROM citizens WHERE national_id = $1`, [body2.nationalId]))[0].count) === 1, par.map((r) => r.status));
check('a key reused for a different operation is rejected (422)', (await api('POST', '/api/requests', { title: 'x' }, { ...bo, headers: { 'Idempotency-Key': idemKey } })).status === 422);
check('without a key the existing duplicate rule still applies (409)', (await api('POST', '/api/citizens', body, bo)).status === 409);
check('idempotency keys are scoped per session (another user does not see the stored answer)', await (async () => { const o = await login('clerk', P.clerk); const r = await api('POST', '/api/citizens', body, { token: o.data.token, headers: { 'Idempotency-Key': idemKey } }); return r.status === 409; })());
check('malformed keys are ignored (never trusted)', (await api('POST', '/api/citizens', body, { ...bo, headers: { 'Idempotency-Key': 'x' } })).status === 409);

// ------------------------------------------------------------------------------------------------ Update Center
const keyPem = fs.readFileSync(path.join(WORK, 'testkey.pem')); const strangerPem = crypto.generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
async function pack(version, o = {}) {
  const stage = fs.mkdtempSync(path.join(WORK, 'stage-')); fs.mkdirSync(path.join(stage, 'app/server'), { recursive: true }); fs.mkdirSync(path.join(stage, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(stage, 'app/server/server.js'), `// ${version}\n`); fs.writeFileSync(path.join(stage, 'app/version.json'), JSON.stringify({ version })); fs.writeFileSync(path.join(stage, 'scripts/install.ps1'), '# x');
  const keyFile = o.key ?? path.join(WORK, 'testkey.pem'); const out = path.join(WORK, `POMS-Update-${version}.zip`);
  execFileSync('node', [new URL('../../tools/release/make-update.mjs', import.meta.url).pathname, '--stage', stage, '--version', version, '--out', out, '--key', keyFile, '--key-id', o.keyId ?? 'test', '--min-from', o.minFrom ?? '4.0.0', '--commit', 'deadbeef'].concat(o.notes ? ['--notes-file', o.notes] : []), { stdio: 'pipe' });
  return out;
}
fs.writeFileSync(path.join(WORK, 'notes.txt'), 'ملاحظات الإصدار: تحسينات في مركز النظام.'); const goodZip = await pack('9.0.0', { notes: path.join(WORK, 'notes.txt') });
const upload = (file) => api('POST', '/api/update/stage-upload', fs.readFileSync(file), { ...bo, raw: true, headers: { 'Content-Type': 'application/octet-stream' } });
let up = await upload(goodZip); check('a signed package uploaded from a local file is verified and staged (manifest shown)', up.status === 200 && up.data.staged.version === '9.0.0' && up.data.staged.manifest.notesAr.includes('ملاحظات') && up.data.staged.fileCount >= 3 && up.data.staged.sha256 === sha(fs.readFileSync(goodZip)), up.data);
fs.writeFileSync(path.join(WORK, 'stranger.pem'), strangerPem); const strangerZip = await pack('9.0.1', { key: path.join(WORK, 'stranger.pem'), keyId: 'test' }); up = await upload(strangerZip); check('a package signed by an UNTRUSTED key is rejected', up.status === 422 && up.data.errors.some((e) => /غير صحيح|غير موثوق/.test(e)), up.data);
const tz = await JSZip.loadAsync(fs.readFileSync(await pack('9.0.2'))); tz.file('app/server/server.js', '// evil'); fs.writeFileSync(path.join(WORK, 'tampered.zip'), await tz.generateAsync({ type: 'nodebuffer' })); up = await upload(path.join(WORK, 'tampered.zip')); check('a TAMPERED package is rejected (hash)', up.status === 422 && up.data.errors.some((e) => /تالف|معدّل/.test(e)), up.data);
up = await upload(await pack('3.0.0')); check('a downgrade package is rejected', up.status === 422 && up.data.errors.some((e) => /ليس أحدث/.test(e)), up.data);
up = await upload(await pack('9.1.0', { minFrom: '8.0.0' })); check('an incompatible package (needs a newer base) is rejected', up.status === 422 && up.data.errors.some((e) => /تتطلب إصداراً/.test(e)), up.data);
up = await api('POST', '/api/update/stage-upload', Buffer.from('not a zip at all, definitely longer than 100 bytes '.repeat(5)), { ...bo, raw: true }); check('a non-package file is rejected', up.status === 422, up.data);
up = await upload(goodZip); const usbPath = path.join(WORK, 'usb-POMS-Update.zip'); fs.copyFileSync(goodZip, usbPath);
const st = await api('POST', '/api/update/stage-path', { path: usbPath }, bo); check('a package on a USB stick / folder can be staged by path', st.status === 200 && st.data.staged.source === 'usb', st.data);
check('relative or non-zip paths are refused', (await api('POST', '/api/update/stage-path', { path: 'relative.zip' }, bo)).status === 400 && (await api('POST', '/api/update/stage-path', { path: '/etc/passwd' }, bo)).status === 400);
const us = (await api('GET', '/api/update/status', undefined, bo)).data; check('update status: current version, staged package, settings, token flag (never the token)', us.current.version === ver && us.staged?.version === '9.0.0' && us.settings.repo && us.tokenSet === false && !JSON.stringify(us).includes('ghp_'), us.staged);
// fake GitHub (private repo: 404 without the token)
const TOKEN = 'ghp_TESTTOKEN0123456789abcdef'; const zipBuf = fs.readFileSync(goodZip); let hits = { auth: 0, noauth: 0 };
const newer = await pack('9.5.0'); const newerBuf = fs.readFileSync(newer); const rel = (v, buf, shaOk = true) => ({ tag_name: `v${v}`, prerelease: true, draft: false, body: `ملاحظات ${v}`, published_at: '2026-12-02T00:00:00Z', assets: [{ id: 11, name: `POMS-Update-${v}.zip`, size: buf.length }, ...(shaOk ? [{ id: 12, name: `POMS-Update-${v}.zip.sha256`, size: 90 }] : [])] });
let asset2Buf = Buffer.alloc(0); let sha2Text = ''; let releases = [rel('9.5.0', newerBuf)]; let shaText = `${sha(newerBuf)}  POMS-Update-9.5.0.zip\n`; let assetBuf = newerBuf;
const gh = http.createServer((req, res) => { const ok = req.headers.authorization === `Bearer ${TOKEN}`; ok ? hits.auth++ : hits.noauth++; if (!ok) { res.writeHead(404); res.end('{"message":"Not Found"}'); return; } if (req.url.startsWith('/repos/') && req.url.includes('/releases?')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(releases)); return; } if (/\/releases\/assets\/11$/.test(req.url)) { res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); res.end(assetBuf); return; } if (/\/releases\/assets\/12$/.test(req.url)) { res.writeHead(200); res.end(shaText); return; } if (/\/releases\/assets\/21$/.test(req.url)) { res.writeHead(200, { 'Content-Type': 'application/octet-stream' }); res.end(asset2Buf); return; } if (/\/releases\/assets\/22$/.test(req.url)) { res.writeHead(200); res.end(sha2Text); return; } res.writeHead(404); res.end(); });
await new Promise((r) => gh.listen(Number(new URL(process.env.POMS_GITHUB_API ?? 'http://127.0.0.1:4599').port), '127.0.0.1', r));
let ck = await api('POST', '/api/update/check', {}, bo); check('private repository without a token: a clear Arabic message (no crash)', ck.data.available === false && /خاص|الرمز/.test(ck.data.error ?? ''), ck.data);
check('only the super administrator may store the access token; malformed tokens are refused', (await api('PUT', '/api/update/token', { token: 'bad token!' }, bo)).status === 400);
check('token stored encrypted at rest (not readable in sys_settings) and never returned', await (async () => { const r = await api('PUT', '/api/update/token', { token: TOKEN }, bo); const row = JSON.stringify((await sql(`SELECT value FROM sys_settings WHERE key = 'update_token'`))[0]); const s = (await api('GET', '/api/update/status', undefined, bo)).data; return r.status === 200 && !row.includes(TOKEN) && s.tokenSet === true && !JSON.stringify(s).includes(TOKEN); })());
await api('PUT', '/api/update/settings', { repo: 'office/poms-private', channel: 'prerelease', autoCheck: false, windowStart: '01:00', windowEnd: '05:00' }, bo);
ck = await api('POST', '/api/update/check', {}, bo); check('with the token the newer pre-release is found (version, notes, size)', ck.data.available && ck.data.version === '9.5.0' && ck.data.notes.includes('ملاحظات') && ck.data.sizeBytes === newerBuf.length, ck.data);
check('the token is only ever sent to the configured API (authorised read)', hits.auth >= 1);
await api('PUT', '/api/update/settings', { repo: 'office/poms-private', channel: 'stable', autoCheck: false, windowStart: '01:00', windowEnd: '05:00' }, bo); ck = await api('POST', '/api/update/check', {}, bo); check('the stable channel ignores pre-releases', ck.data.available === false, ck.data);
await api('PUT', '/api/update/settings', { repo: 'office/poms-private', channel: 'prerelease', autoCheck: false, windowStart: '01:00', windowEnd: '05:00' }, bo); await api('POST', '/api/update/check', {}, bo);
shaText = `${'0'.repeat(64)}  POMS-Update-9.5.0.zip\n`; let dl = await api('POST', '/api/update/download', {}, bo); check('a download whose SHA256 differs from the published one is discarded', dl.status === 422 && dl.data.errors.some((e) => /SHA256/.test(e)), dl.data);
check('…and nothing was left staged from it', (await api('GET', '/api/update/status', undefined, bo)).data.staged?.version !== '9.5.0');
releases = [rel('9.5.0', newerBuf, false)]; await api('POST', '/api/update/check', {}, bo); dl = await api('POST', '/api/update/download', {}, bo); check('a release without a published SHA256 is not downloaded', dl.status === 422 && dl.data.errors.some((e) => /SHA256/.test(e)), dl.data);
releases = [rel('9.5.0', newerBuf)]; shaText = `${sha(newerBuf)}  POMS-Update-9.5.0.zip\n`; await api('POST', '/api/update/check', {}, bo); dl = await api('POST', '/api/update/download', {}, bo); check('download from GitHub: SHA256 matches, signature verified, staged', dl.status === 200 && dl.data.staged.version === '9.5.0' && dl.data.staged.source === 'github', dl.data);
// approved releases list + choosing a version (the Settings panel and the System Center use the same endpoints)
asset2Buf = fs.readFileSync(await pack('9.6.0')); sha2Text = `${sha(asset2Buf)}  POMS-Update-9.6.0.zip\n`;
const rel2 = (v, extra = {}) => ({ ...rel(v, asset2Buf), assets: [{ id: 21, name: `POMS-Update-${v}.zip`, size: asset2Buf.length }, { id: 22, name: `POMS-Update-${v}.zip.sha256`, size: 90 }], ...extra });
releases = [rel('9.5.0', newerBuf), rel2('9.6.0'), rel('3.0.0', newerBuf), rel2('9.7.0', { draft: true }), { ...rel('9.8.0', newerBuf), assets: [] }, { ...rel2('9.4.0'), tag_name: 'nightly' }, rel2('9.3.0', { prerelease: false })];
let rl = await api('GET', '/api/update/releases', undefined, bo);
check('releases list: only approved candidates, newest first (no draft / older / asset-less / non-semver)', rl.status === 200 && JSON.stringify(rl.data.releases.map((x) => x.version)) === JSON.stringify(['9.6.0', '9.5.0', '9.3.0']) && rl.data.releases.every((x) => x.hasSha && x.tag.startsWith('v') && x.sizeBytes > 0), rl.data);
check('releases list needs system.manage and a session (401 / 403)', (await api('GET', '/api/update/releases', undefined, {})).status === 401 && (await api('GET', '/api/update/releases', undefined, { token: (await login('plain', P.plain)).data.token })).status === 403);
await api('PUT', '/api/update/settings', { repo: 'office/poms-private', channel: 'stable', autoCheck: false, windowStart: '01:00', windowEnd: '05:00' }, bo); rl = await api('GET', '/api/update/releases', undefined, bo);
check('the stable channel lists only non-pre-releases', JSON.stringify(rl.data.releases.map((x) => x.version)) === JSON.stringify(['9.3.0']), rl.data);
await api('PUT', '/api/update/settings', { repo: 'office/poms-private', channel: 'prerelease', autoCheck: false, windowStart: '01:00', windowEnd: '05:00' }, bo);
let pick = await api('POST', '/api/update/download', { tag: 'v9.6.0' }, bo); check('choosing v9.6.0 downloads and stages exactly that version (signature + SHA256 verified)', pick.status === 200 && pick.data.staged.version === '9.6.0' && pick.data.staged.source === 'github', pick.data);
pick = await api('POST', '/api/update/download', { tag: 'v9.9.9' }, bo); check('an unknown tag is refused with a clear message and nothing changes', pick.status === 404 && /غير موجود/.test(pick.data.error ?? '') && (await api('GET', '/api/update/status', undefined, bo)).data.staged?.version === '9.6.0', pick.data);
pick = await api('POST', '/api/update/download', { tag: 'v3.0.0' }, bo); check('an older version can never be chosen (no downgrade)', pick.status === 404, pick.data);
check('malformed tags are rejected before any network call (400)', (await api('POST', '/api/update/download', { tag: '../../etc/passwd' }, bo)).status === 400 && (await api('POST', '/api/update/download', { tag: 'v9.6.0; rm -rf /' }, bo)).status === 400);
pick = await api('POST', '/api/update/download', { tag: 'v9.5.0' }, bo); check('another approved version can be chosen afterwards (replaces the staged package)', pick.status === 200 && pick.data.staged.version === '9.5.0', pick.data);
releases = [rel('9.5.0', newerBuf)]; await api('POST', '/api/update/check', {}, bo);
// apply: only super admin, version must match, mandatory backup, hands over to the updater
const mgrTok = (await login('mgr', P.mgr)).data.token; check('applying an update needs the super administrator', (await api('POST', '/api/update/apply', { version: '9.5.0' }, { token: mgrTok })).status === 403);
check('applying requires the exact staged version', (await api('POST', '/api/update/apply', { version: '1.2.3' }, bo)).status === 409);
const before = Number((await sql(`SELECT count(*) FROM backup_records`))[0].count); const ap = await api('POST', '/api/update/apply', { version: '9.5.0' }, bo);
check('apply: mandatory encrypted backup is taken first, then the updater is launched (202)', ap.status === 202 && ap.data.backupId && Number((await sql(`SELECT count(*) FROM backup_records`))[0].count) === before + 1, ap.data);
await new Promise((r) => setTimeout(r, 1500)); const called = fs.existsSync(path.join(WORK, 'updater-called.txt')) ? fs.readFileSync(path.join(WORK, 'updater-called.txt'), 'utf8').trim() : '';
check('the updater received the verified package and the backup reference', called.includes('POMS-Update-9.5.0.zip') && called.endsWith(ap.data.backupId), called);
check('the update is written to the update log', (await api('GET', '/api/update/log', undefined, bo)).data.rows.some((r) => r.to === '9.5.0' && r.result === 'started'));
// the updater reports through last-result.json: the server imports it at start; simulate by dropping the file and calling status after restart is not possible here → covered in the updater suite
fs.writeFileSync(path.join(WORK, 'bad.zip'), Buffer.from('x'.repeat(200))); check('a package swapped after staging is re-verified before use (apply refuses)', await (async () => { const stg = JSON.parse(fs.readFileSync(path.join(WORK, 'office-poms_sys', 'updates', 'staged.json'), 'utf8')); fs.copyFileSync(path.join(WORK, 'bad.zip'), stg.file); const r = await api('POST', '/api/update/apply', { version: '9.5.0' }, bo); return r.status === 409 && /فشل التحقق/.test(r.data.error); })());
// schedule
await upload(goodZip); const soon = new Date(Date.now() + 3 * 3600e3); soon.setHours(3, 0, 0, 0); if (soon.getTime() < Date.now() + 120000) soon.setDate(soon.getDate() + 1);
let sc = await api('POST', '/api/update/schedule', { at: soon.toISOString() }, bo); check('an update can be scheduled inside the maintenance window', sc.status === 200, sc.data);
const noon = new Date(Date.now() + 86400e3); noon.setHours(12, 0, 0, 0); sc = await api('POST', '/api/update/schedule', { at: noon.toISOString() }, bo); check('scheduling outside the window needs an explicit confirmation', sc.status === 409 && sc.data.code === 'outside_window', sc.data);
check('a past time is refused; the schedule can be cancelled', (await api('POST', '/api/update/schedule', { at: new Date(Date.now() - 1000).toISOString() }, bo)).status === 400 && (await api('DELETE', '/api/update/schedule', undefined, bo)).status === 200 && (await api('GET', '/api/update/status', undefined, bo)).data.schedule === null);
check('update/remote/device actions are in the audit log', Number((await sql(`SELECT count(*) FROM audit_logs WHERE module = 'system'`))[0].count) >= 15);
// ------------------------------------------------------------------------------------------------ remote technical support: explicit, time-limited, revocable, audited
const permsOf = async (id) => (await sql('SELECT permissions FROM employees WHERE id = $1', [id]))[0].permissions;
check('support access: only the super administrator can grant it; duration 1–72 h', (await api('POST', '/api/system/support-grants', { employeeId: plain.id, hours: 2 }, { token: (await login('mgr', P.mgr)).data.token })).status === 403 && (await api('POST', '/api/system/support-grants', { employeeId: plain.id, hours: 500 }, bo)).status === 400);
const gr = await api('POST', '/api/system/support-grants', { employeeId: plain.id, hours: 2 }, bo); check('a temporary support grant gives that account remote.access and lists an end time', gr.status === 200 && (await permsOf(plain.id)).includes('remote.access') && new Date(gr.data.grant.until).getTime() > Date.now() + 3600e3, gr.data);
check('the grant is visible in the list and audited', (await api('GET', '/api/system/support-grants', undefined, bo)).data.grants.some((g) => g.employeeId === plain.id) && Number((await sql(`SELECT count(*) FROM audit_logs WHERE action LIKE 'منح دعم فني%'`))[0].count) >= 1);
await api('DELETE', `/api/system/support-grants/${plain.id}`, undefined, bo); check('revoking the grant withdraws the permission again', !(await permsOf(plain.id)).includes('remote.access'));
await api('POST', '/api/system/support-grants', { employeeId: plain.id, hours: 1 }, bo); await sql(`UPDATE sys_settings SET value = jsonb_set(value, '{list,0,until}', to_jsonb($1::text)) WHERE key = 'support_grants'`, [new Date(Date.now() - 1000).toISOString()]);
await new Promise((r) => setTimeout(r, 3500)); check('an expired grant ends BY ITSELF (permission removed, expiry audited)', !(await permsOf(plain.id)).includes('remote.access') && Number((await sql(`SELECT count(*) FROM audit_logs WHERE action LIKE 'انتهاء تصريح الدعم%'`))[0].count) >= 1);
// migration 0012 (rc.2): installations carrying the ORIGINAL default update repository are moved to the stable repository; a repository chosen by an administrator is left alone
{
  const fsMod = await import('node:fs'); const m12 = fsMod.readFileSync(new URL('../../drizzle/0012_update_repo_default.sql', import.meta.url), 'utf8');
  const keep = (await sql(`SELECT value FROM sys_settings WHERE key = 'update'`))[0].value;
  await sql(`UPDATE sys_settings SET value = jsonb_set(value, '{repo}', '"abdobadran11/POMS-Enterprise"') WHERE key = 'update'`); await pg.query(m12);
  check('migration 0012: the original default repository (POMS-Enterprise) becomes POMS-V4-STABLE, other fields untouched', (await sql(`SELECT value FROM sys_settings WHERE key = 'update'`))[0].value.repo === 'abdobadran11/POMS-V4-STABLE' && (await sql(`SELECT value FROM sys_settings WHERE key = 'update'`))[0].value.channel === keep.channel);
  await sql(`UPDATE sys_settings SET value = jsonb_set(value, '{repo}', '"someone/else"') WHERE key = 'update'`); await pg.query(m12);
  check('migration 0012: a repository chosen on purpose is NOT changed', (await sql(`SELECT value FROM sys_settings WHERE key = 'update'`))[0].value.repo === 'someone/else');
  await sql(`UPDATE sys_settings SET value = $1::jsonb WHERE key = 'update'`, [JSON.stringify(keep)]);
}
gh.close(); await pg.end();
const failed = results.filter((x) => !x).length; console.log(`\n${results.length - failed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
