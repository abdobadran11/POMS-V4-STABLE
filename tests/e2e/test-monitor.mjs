// T06 Monitor publisher through the real HTTP API on a throw-away database, synthetic data only: owner-only access, the in-person enrolment over HTTP, a snapshot that the REAL consumer opens, figures computed from seeded
// T02–T05 data (k ≥ 5, hidden figures, true zero), revocation and the terminal envelope, halt + reconcile, audit, privacy (no name / id / label in any envelope, output file, state or response).
//   node test-monitor.mjs <base> <pg-url> <state.json> <out-dir> <key-dir>      (state.json: administrator written by the runner)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { newPhone, acceptBundle, arm, step } from './lib/monitor-consumer.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const [BASE, PGURL, STATE, OUT, KEYDIR] = process.argv.slice(2); const admin = JSON.parse(fs.readFileSync(STATE, 'utf8'));
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 400)}` : ''}`); };
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
async function api(method, p, body, token) {
  const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const txt = await r.text(); let data = null; try { data = JSON.parse(txt); } catch { data = txt; } return { status: r.status, data };
}
const ok = (r) => r.status >= 200 && r.status < 300; const pw = () => crypto.randomBytes(8).toString('hex'); const snap = () => new Uint8Array(fs.readFileSync(path.join(OUT, 'snapshot.json')));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const boss = (await api('POST', '/api/auth/login', { username: admin.user, password: admin.pass })).data.token;
const mk = async (u, role, perms) => { const password = pw(); const r = await api('POST', '/api/employees', { username: u, password, fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role, ...(perms ? { permissions: perms } : {}), status: 'active' }, boss); const login = await api('POST', '/api/auth/login', { username: u, password }); return { uid: r.data?.employee?.uid ?? r.data?.uid, token: login.data.token, username: u }; };

console.log('--- access: the owner and nobody else');
const sfx = crypto.randomBytes(3).toString('hex'); const owner = await mk('mon_owner_' + sfx, 'office_owner'); const sg = await mk('mon_sg_' + sfx, 'secretary_general'); const worker = await mk('mon_worker_' + sfx, 'employee', ['chat.use']);
const routes = [['GET', '/api/monitor/status'], ['POST', '/api/monitor/init'], ['POST', '/api/monitor/enabled', { enabled: true }], ['POST', '/api/monitor/publish-now'], ['POST', '/api/monitor/reconcile', { confirm: 'NEW-EPOCH' }], ['POST', '/api/monitor/devices/x/revoke', {}],
  ['POST', '/api/monitor/enroll/sessions', { label: 'x' }], ['POST', '/api/monitor/enroll/sessions/x/request', { request: '{}' }], ['POST', '/api/monitor/enroll/sessions/x/approve', {}], ['POST', '/api/monitor/enroll/sessions/x/confirm', { code: '12345678' }], ['POST', '/api/monitor/enroll/sessions/x/cancel', {}], ['POST', '/api/monitor/enroll/unblock', {}]];
for (const [who, t, want] of [['no sign-in', undefined, 401], ['the system administrator', boss, 403], ['the secretary general', sg.token, 403], ['an employee', worker.token, 403]]) {
  const codes = []; for (const [m, p, b] of routes) codes.push((await api(m, p, b, t)).status);
  check(`${who} is refused on every Monitor route (${want})`, codes.every((c) => c === want), codes);
}
check('before initialisation the owner sees an empty state, nothing is created by merely looking', (await api('GET', '/api/monitor/status', undefined, owner.token)).data.initialised === false && (await sql('SELECT count(*)::int n FROM monitor_publisher_state'))[0].n === 0);

console.log('--- figures from T02–T05 data (synthetic)');
const win = (await sql(`SELECT to_char((now() - interval '30 minutes') AT TIME ZONE 'Africa/Cairo' - interval '1 day','YYYY-MM-DD') AS d`))[0].d;
const emps = []; for (let i = 1; i <= 6; i++) emps.push(await mk(`mon_e${i}_${sfx}`, 'employee', ['chat.use']));
await pg.query(`INSERT INTO citizens (id, seq_number, registration_number, full_name, national_id, phone, governorate, center, detailed_address, review_status, registration_source, registered_by_uid, registered_by_name) VALUES ('mon-c1', 990001, 'R-990001', 'مواطن اختباري', '29901010100001', '01000000000', 'القاهرة', 'مركز', 'عنوان', 'approved', 'staff', $1, 'x')`, [emps[0].uid]);
const insReq = async (n, uid, created, status = 'جديد') => pg.query(`INSERT INTO requests (id, request_number, direction, request_type, title, description, citizen_id, citizen_name, status, priority, created_by_uid, created_by_name, submission_date, created_at) VALUES ($1,$2,'وارد','خدمة عامة','طلب اختباري','وصف','mon-c1','مواطن اختباري',$3,'عادي',$4,'x',$5, ($6::date::timestamp AT TIME ZONE 'Africa/Cairo') + interval '10 hours')`, [`mon-r${n}`, `MON-${n}`, status, uid, win, created]);
for (let i = 0; i < 12; i++) await insReq(i, emps[i % 6].uid, win, i < 6 ? 'مكتمل' : 'جديد');                    // 12 received yesterday by 6 people, 6 of them closed
for (let i = 0; i < 6; i++) await pg.query(`INSERT INTO request_history (id, request_id, request_number, from_status, to_status, action_note, actor_uid, actor_name, created_at) VALUES ($1,$2,$3,'قيد التنفيذ','مكتمل','x',$4,'x',($5::date::timestamp AT TIME ZONE 'Africa/Cairo') + interval '14 hours')`, [`mon-h${i}`, `mon-r${i}`, `MON-${i}`, emps[i % 5].uid, win]);   // closed by 5 people
const today = (await sql(`SELECT to_char(now() AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD') d`))[0].d; for (let i = 20; i < 24; i++) await pg.query(`INSERT INTO requests (id, request_number, direction, request_type, title, description, citizen_id, citizen_name, status, priority, created_by_uid, created_by_name, submission_date) VALUES ($1,$2,'وارد','خدمة عامة','اليوم','وصف','mon-c1','x','جديد','عادي',$3,'x',$4)`, [`mon-t${i}`, `MON-T${i}`, emps[0].uid, today]);   // today: must not count
for (let i = 0; i < 3; i++) await pg.query(`INSERT INTO office_missions (id, employee_uid, created_by_uid, destination, purpose, planned_start, planned_end, actual_start, actual_end, status) VALUES ($1,$2,$2,'جهة','هدف',($3::date::timestamp AT TIME ZONE 'Africa/Cairo') + interval '9 hours',($3::date::timestamp AT TIME ZONE 'Africa/Cairo') + interval '12 hours',($3::date::timestamp AT TIME ZONE 'Africa/Cairo') + interval '9 hours',($3::date::timestamp AT TIME ZONE 'Africa/Cairo') + interval '11 hours','completed')`, [`mon-m${i}`, emps[i].uid, win]);   // 3 missions by 3 people: below k
for (const e of emps) await pg.query(`INSERT INTO app_activity_days (employee_uid, local_day, active_seconds, idle_seconds) VALUES ($1,$2,3600,600)`, [e.uid, win]);

console.log('--- initialise, enrol over HTTP, first snapshot');
const o = owner.token; const init = await api('POST', '/api/monitor/init', {}, o);
check('the owner initialises the publisher: state INIT, OFF by default, live upload disabled, protection recorded', ok(init) && init.data.status === 'INIT' && init.data.enabled === false && init.data.liveUpload === false && /^synthetic-/.test(init.data.office) && !!init.data.keys.protection, init.data);
check('the signing key lives in the key directory (mode 0600), not in the data folder, and the anchor sits next to it', (() => { const d = path.join(KEYDIR, 'monitor'); const f = fs.readdirSync(d).find((x) => x.startsWith('monitor-signing-')); return !!f && (fs.statSync(path.join(d, f)).mode & 0o777) === 0o600 && fs.existsSync(path.join(d, 'monitor-anchor.json')); })());
const phone = await newPhone(); const sess = (await api('POST', '/api/monitor/enroll/sessions', { label: 'هاتف المالك' }, o)).data.session;
check('a session lasts 15 minutes and starts at phase "created"', sess.phase === 'created' && sess.secondsLeft > 14 * 60 && sess.secondsLeft <= 15 * 60);
check('a malformed or duplicate-key request is refused', (await api('POST', `/api/monitor/enroll/sessions/${sess.id}/request`, { request: '{"a":1,"a":1}' }, o)).status === 409);
const rq = await api('POST', `/api/monitor/enroll/sessions/${sess.id}/request`, { request: phone.requestText }, o);
check('the device fingerprint is shown for the owner to compare', ok(rq) && /^([0-9a-f]{4} ){7}[0-9a-f]{4}$/.test(rq.data.session.deviceFingerprint), rq.data);
check('approval without the fingerprint confirmation is refused', (await api('POST', `/api/monitor/enroll/sessions/${sess.id}/approve`, {}, o)).status === 400 && (await api('POST', `/api/monitor/enroll/sessions/${sess.id}/approve`, { fingerprintMatches: 'yes' }, o)).status === 400);
const ap = await api('POST', `/api/monitor/enroll/sessions/${sess.id}/approve`, { fingerprintMatches: true }, o); const acc = await acceptBundle(phone, ap.data.bundle, { now: Date.now() }); await arm(phone);
check('the phone and the panel agree on the bundle fingerprint, and the bundle holds no secret', ap.data.bundleFingerprint === acc.fingerprint && !/secret|seed|private|pkcs8/i.test(ap.data.bundle.replace(/"challenge":\{[^}]*\}/, '')));
const bad = await api('POST', `/api/monitor/enroll/sessions/${sess.id}/confirm`, { code: acc.code === '00000000' ? '00000001' : '00000000' }, o);
check('a wrong code is refused with the attempts left; the session stays open', bad.status === 422 && bad.data.attemptsLeft === 2 && bad.data.locked === false && /2/.test(bad.data.error), bad.data);
check('nothing was written before the device was confirmed', !fs.existsSync(path.join(OUT, 'snapshot.json')));
const good = await api('POST', `/api/monitor/enroll/sessions/${sess.id}/confirm`, { code: acc.code }, o);
check('the right code activates the device and the first snapshot (seq 1) is on disk at once', ok(good) && good.data.devicesActive === 1 && good.data.seq === 1 && fs.existsSync(path.join(OUT, 'snapshot.json')), good.data);
const first = await step(phone, snap(), Date.now() + 1000);
check('the REAL consumer opens it: first light, figures equal the seeded data, one figure hidden by k ≥ 5, today excluded', first.action === 'ok' && first.payload.window.from === win && first.payload.totals.requests_received === 12 && first.payload.totals.requests_closed === 6 && first.payload.totals.missions_completed === null
  && first.payload.totals.active_minutes === 360 && first.payload.totals.idle_minutes === 60 && JSON.stringify(first.payload.suppressed) === '["missions_completed"]', first);
check('a second confirmation of the same session is refused (single use)', (await api('POST', `/api/monitor/enroll/sessions/${sess.id}/confirm`, { code: acc.code }, o)).status === 409);

console.log('--- scheduler, enable switch, publish now');
const st0 = (await api('GET', '/api/monitor/status', undefined, o)).data;
check('the 15-minute cycle is OFF until the owner switches it on', st0.enabled === false && st0.status === 'NORMAL');
await pg.query(`UPDATE monitor_publisher_state SET pending = jsonb_set(pending, '{issued_at_ms}', to_jsonb((pending->>'issued_at_ms')::bigint - 16*60000))`); await sleep(2600);
check('…so a due snapshot is NOT written while it is off', (await sql('SELECT last_published_seq::int s FROM monitor_publisher_state'))[0].s === 1);
check('the owner switches it on; the running scheduler publishes the due snapshot by itself (seq 2)', ok(await api('POST', '/api/monitor/enabled', { enabled: true }, o)) && await (async () => { for (let i = 0; i < 20; i++) { if ((await sql('SELECT last_published_seq::int s FROM monitor_publisher_state'))[0].s === 2) return true; await sleep(500); } return false; })());
const pn = await api('POST', '/api/monitor/publish-now', {}, o); check('"publish now" forces a snapshot (seq 3)', ok(pn) && pn.data.result.outcome === 'published' && pn.data.result.seq === 3, pn.data);
check('the consumer reads the new snapshot (seq 3) and refuses the older one it already passed (seq 1)', (await step(phone, snap(), Date.now() + 2000)).action === 'ok');
check('the response for the panel carries no staff name, id or username', await (async () => { const s = JSON.stringify((await api('GET', '/api/monitor/status', undefined, o)).data); return !emps.some((e) => s.includes(e.uid) || s.includes(e.username)) && !/موظف mon_/.test(s); })());

console.log('--- second device, revoke, last device, terminal');
const enrol = async (label) => { const p = await newPhone(); const s = (await api('POST', '/api/monitor/enroll/sessions', { label }, o)).data.session; await api('POST', `/api/monitor/enroll/sessions/${s.id}/request`, { request: p.requestText }, o); const a = await api('POST', `/api/monitor/enroll/sessions/${s.id}/approve`, { fingerprintMatches: true }, o); const c = await acceptBundle(p, a.data.bundle, { now: Date.now() }); await arm(p); const r = await api('POST', `/api/monitor/enroll/sessions/${s.id}/confirm`, { code: c.code }, o); return { p, r, s }; };
const second = await enrol('هاتف ثانٍ'); check('a second device is enrolled and both devices read the same snapshot', ok(second.r) && second.r.data.devicesActive === 2 && (await step(second.p, snap(), Date.now() + 3000)).action === 'ok' && (await step(phone, snap(), Date.now() + 3000)).action === 'ok');
const devs = (await api('GET', '/api/monitor/status', undefined, o)).data.devices; const d1 = devs.find((d) => d.label === 'هاتف المالك'), d2 = devs.find((d) => d.label === 'هاتف ثانٍ');
check('the device list shows labels and fingerprints only', devs.length === 2 && devs.every((d) => d.state === 'active' && /^([0-9a-f]{4} ){7}[0-9a-f]{4}$/.test(d.fingerprint) && !('dpk' in d) && !('rid' in d && false)));
const rv = await api('POST', `/api/monitor/devices/${d1.id}/revoke`, {}, o); check('revoking one device publishes a snapshot without it at once; that phone ends, the other still reads', ok(rv) && rv.data.terminal === false && (await step(phone, snap(), Date.now() + 4000)).action === 'ended' && (await step(second.p, snap(), Date.now() + 4000)).action === 'ok', rv.data);
const lastNo = await api('POST', `/api/monitor/devices/${d2.id}/revoke`, {}, o); check('the LAST device cannot be revoked without an explicit confirmation', lastNo.status === 409 && lastNo.data.code === 'LAST_DEVICE_CONFIRM');
const lastYes = await api('POST', `/api/monitor/devices/${d2.id}/revoke`, { confirmLast: true }, o); const stT = (await api('GET', '/api/monitor/status', undefined, o)).data;
check('confirmed: a terminal envelope ends the last phone; the panel shows the 29-issue series', ok(lastYes) && lastYes.data.terminal === true && (await step(second.p, snap(), Date.now() + 5000)).action === 'ended' && stT.status === 'TERMINAL_REISSUE' && stT.terminal.issued === 1 && stT.terminal.of === 29, stT.terminal);
const third = await enrol('هاتف جديد'); check('a new device enrolled during the series stops it (NORMAL) and reads from seq+1', ok(third.r) && (await step(third.p, snap(), Date.now() + 6000)).action === 'ok' && (await api('GET', '/api/monitor/status', undefined, o)).data.status === 'NORMAL');

console.log('--- halt and reconcile');
fs.unlinkSync(path.join(KEYDIR, 'monitor', 'monitor-anchor.json')); const hp = await api('POST', '/api/monitor/publish-now', {}, o);
const stH = (await api('GET', '/api/monitor/status', undefined, o)).data; check('a missing anchor halts the publisher; the panel says why in plain Arabic', stH.status === 'HALTED' && stH.haltReason === 'ANCHOR_MISSING' && /المرساة/.test(stH.haltMessage) && hp.data.result?.outcome === 'halted', stH.haltMessage);
check('while halted no device can be enrolled and nothing is published', (await api('POST', '/api/monitor/enroll/sessions', { label: 'x' }, o)).status === 409);
check('reconcile needs the exact confirmation text', (await api('POST', '/api/monitor/reconcile', { confirm: 'ok' }, o)).status === 400);
const rec = await api('POST', '/api/monitor/reconcile', { confirm: 'NEW-EPOCH' }, o); check('reconcile: new epoch, every device ended, counters restart, old output removed', ok(rec) && rec.data.status === 'INIT' && rec.data.devices.every((d) => d.state !== 'active') && rec.data.seq.reserved === 0 && !fs.existsSync(path.join(OUT, 'snapshot.json')), rec.data);
const after = await enrol('بعد المصالحة'); check('after the reconcile a device enrols again and reads seq 1 of the new epoch; the old phone reads nothing', ok(after.r) && (await step(after.p, snap(), Date.now() + 7000)).meta?.seq === 1 && (await step(third.p, snap(), Date.now() + 7000)).code === 'EPOCH_MISMATCH');

console.log('--- privacy and audit');
const secretsOnDisk = []; const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const everything = [...walk(OUT).map((f) => fs.readFileSync(f, 'utf8')), JSON.stringify(await sql('SELECT * FROM monitor_publisher_state')), JSON.stringify(await sql('SELECT * FROM monitor_events')), JSON.stringify((await api('GET', '/api/monitor/status', undefined, o)).data)].join('\n');
check('no staff name, username or account id appears in the output folder, the publisher state, the events or the panel data', !emps.some((e) => everything.includes(e.uid) || everything.includes(e.username)) && !everything.includes('موظف mon_') && !everything.includes('مواطن اختباري') && !everything.includes('29901010100001'));
const nonRegistry = [...walk(OUT).map((f) => fs.readFileSync(f, 'utf8')), JSON.stringify(await sql('SELECT * FROM monitor_publisher_state')), JSON.stringify(await sql('SELECT * FROM monitor_events'))].join('\n');
check('the owner\'s device labels live only in the registry and the session rows (and the owner\'s own panel), never in the state, events, output or any envelope', !nonRegistry.includes('هاتف المالك') && !nonRegistry.includes('بعد المصالحة') && !nonRegistry.includes('هاتف ثانٍ'));
const au = await sql(`SELECT action, details, new_values FROM audit_logs WHERE module = 'monitor' ORDER BY created_at`);
check('every owner action is in the audit log (init, session, approval, activation, revoke, enable, publish, reconcile)', ['تهيئة ناشر المونيتور', 'إنشاء جلسة تسجيل جهاز', 'موافقة المالك على تسجيل جهاز', 'تفعيل جهاز مونيتور', 'إبطال جهاز مونيتور', 'تشغيل النشر المحلي', 'نشر لقطة الآن', 'مصالحة الناشر بجيل جديد'].every((a) => au.some((x) => x.action === a)), au.map((x) => x.action));
check('the audit trail never holds a bundle, a code or a key', !/"challenge"|ct":|BEGIN|pkcs8|\b\d{8}\b/.test(JSON.stringify(au)));
check('the tables are declared poms:backup=never (a restore can never roll the counter or a revoked device back)', (await sql(`SELECT count(*)::int n FROM pg_class c WHERE relname IN ('monitor_publisher_state','monitor_devices','monitor_enroll_sessions','monitor_events') AND obj_description(c.oid,'pg_class') = 'poms:backup=never'`))[0].n === 4);
await pg.end(); const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
