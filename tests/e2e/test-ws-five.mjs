// Chat WebSocket with FIVE employees at the same time: authentication, presence, ordered delivery of simultaneous messages to every member, privacy of direct conversations,
// idempotent resend, typing, session revocation closing the socket, disconnect presence. Real sockets against the real server, synthetic data only.
//   node test-ws-five.mjs <base> <pg-url>
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url)); const WebSocket = require('ws'); const { Client } = require('pg');
const [BASE, PGURL] = process.argv.slice(2);
const results = []; const check = (n, c, d = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 400)}` : ''}`); };
const pg = new Client({ connectionString: PGURL }); await pg.connect(); const sql = async (t, p) => (await pg.query(t, p)).rows;
async function api(method, p, body, o = {}) {
  const r = await fetch(BASE + p, { method, headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(o.token ? { Authorization: `Bearer ${o.token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let d = t; try { d = JSON.parse(t); } catch { /* text */ } return { status: r.status, data: d };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const pw = () => crypto.randomBytes(8).toString('hex');
const U = ['u1', 'u2', 'u3', 'u4', 'u5']; const P = { boss: pw() }; for (const u of U) P[u] = pw();
await api('POST', '/api/auth/setup-admin', { username: 'boss', password: P.boss, fullName: 'المدير العام' });
const B = { token: (await api('POST', '/api/auth/login', { username: 'boss', password: P.boss })).data.token };
const emp = {}; const tok = {};
for (const u of U) { const r = await api('POST', '/api/employees', { username: u, password: P[u], fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role: 'employee', permissions: ['chat.use', 'citizens.view'], status: 'active' }, B); emp[u] = r.data.employee; tok[u] = (await api('POST', '/api/auth/login', { username: u, password: P[u] })).data.token; }
const T = (u) => ({ token: tok[u] });
const grp = (await api('POST', '/api/chat/conversations', { type: 'group', title: 'فريق الاختبار', isPrivate: true, memberUids: U.map((u) => emp[u].uid) }, B)).data.conversation; check('the administrator creates a group with the five employees', !!grp?.id, grp);
const direct = (await api('POST', '/api/chat/conversations/direct', { employeeUid: emp.u2.uid }, T('u1'))).data.conversation; check('u1 opens a private conversation with u2', !!direct?.id, direct);

console.log('--- five sockets');
const sockets = {}; const events = Object.fromEntries([...U, 'u1x'].map((u) => [u, []])); const closed = {};
const connect = (u, token = tok[u]) => new Promise((resolve) => {
  const ws = new WebSocket(`${BASE.replace('http', 'ws')}/api/chat/ws`, { headers: { Origin: BASE } }); sockets[u] = ws; let ready = false;
  ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token })));
  ws.on('message', (m) => { let j; try { j = JSON.parse(String(m)); } catch { return; } events[u].push(j); if (j.type === 'ready' && !ready) { ready = true; resolve(true); } if (j.type === 'auth_error') resolve(false); });
  ws.on('close', (code) => { closed[u] = code; resolve(false); }); ws.on('error', () => resolve(false)); setTimeout(() => resolve(false), 10000);
});
const up = await Promise.all(U.map((u) => connect(u))); check('all five sockets authenticate and receive "ready"', up.every(Boolean), up);
await sleep(500);
// sockets connect at nearly the same moment: each one learns who is online from its own "ready" (the list at that moment) plus the presence events that follow
const knows = (u) => new Set([...(events[u].find((e) => e.type === 'ready')?.online ?? []), ...events[u].filter((e) => e.type === 'presence' && e.online).map((e) => e.uid)]);
check('every employee ends up knowing that the other four are online (ready list + presence events)', U.every((u) => U.filter((o) => o !== u).every((o) => knows(u).has(emp[o].uid))), U.map((u) => [...knows(u)].length));
const wsBad = await connect('u1x', 'not-a-token').catch(() => false); check('a socket with a bad token is refused (auth_error) and closed', wsBad === false);
const noAuth = await new Promise((resolve) => { const ws = new WebSocket(`${BASE.replace('http', 'ws')}/api/chat/ws`, { headers: { Origin: BASE } }); const t0 = Date.now(); ws.on('close', (c) => resolve([c, Date.now() - t0])); ws.on('error', () => undefined); setTimeout(() => resolve(['open', 0]), 15000); });
check('a socket that never authenticates is closed by the server after about 10 s', noAuth[0] === 4001 && noAuth[1] < 14000, noAuth);

console.log('--- simultaneous messages');
for (const u of U) events[u].length = 0;
const sent = await Promise.all(U.flatMap((u) => [0, 1, 2].map((i) => api('POST', `/api/chat/conversations/${grp.id}/messages`, { clientId: `${u}-msg-${i}-${Date.now()}`, body: `رسالة ${u} رقم ${i}` }, T(u)).then((r) => [u, i, r]))));
check('15 messages from five employees at the same instant are all accepted', sent.every(([, , r]) => r.status === 200 && r.data.message?.id), sent.filter(([, , r]) => r.status !== 200).slice(0, 2).map(([u, i, r]) => [u, i, r.status, r.data]));
await sleep(1500);
const msgsAt = (u) => events[u].filter((e) => e.type === 'message' && e.message.conversationId === grp.id).map((e) => e.message);
check('every one of the five sockets received all 15 messages', U.every((u) => msgsAt(u).length === 15), U.map((u) => msgsAt(u).length));
const seqs = msgsAt('u1').map((m) => m.seq).sort((a, b) => a - b);
check('the 15 messages have 15 distinct, consecutive sequence numbers (no duplicates, no gaps)', new Set(seqs).size === 15 && seqs.every((s, i) => i === 0 || s === seqs[i - 1] + 1), seqs);
const order = (u) => msgsAt(u).map((m) => m.id).join(','); const sorted = (u) => msgsAt(u).slice().sort((a, b) => a.seq - b.seq).map((m) => m.id).join(',');
check('all sockets agree on the content of every message, and sequence order is the same for everyone', U.every((u) => sorted(u) === sorted('u1')), 'order differs');
const db = await sql(`SELECT count(*)::int AS n, count(DISTINCT seq)::int AS d FROM chat_messages WHERE conversation_id = $1`, [grp.id]); check('the database holds exactly 15 messages with 15 distinct sequence numbers', db[0].n === 15 && db[0].d === 15, db);

console.log('--- privacy, idempotence, typing');
for (const u of U) events[u].length = 0;
const dm = await api('POST', `/api/chat/conversations/${direct.id}/messages`, { clientId: `dm-${Date.now()}-a`, body: 'سري بين اثنين' }, T('u1')); await sleep(800);
const got = (u) => events[u].filter((e) => e.type === 'message' && e.message.conversationId === direct.id).length;
check('a direct message reaches only its two participants', ok(dm) && got('u1') >= 1 && got('u2') >= 1 && ['u3', 'u4', 'u5'].every((u) => got(u) === 0), U.map(got));
function ok(r) { return r.status >= 200 && r.status < 300; }
check('the other three cannot read it through the API either (403)', (await api('GET', `/api/chat/conversations/${direct.id}/messages`, undefined, T('u3'))).status === 403 && (await api('POST', `/api/chat/conversations/${direct.id}/messages`, { clientId: `x-${Date.now()}-b`, body: 'تطفل' }, T('u3'))).status === 403);
const cid = `idem-${Date.now()}-c`; const s1 = await api('POST', `/api/chat/conversations/${grp.id}/messages`, { clientId: cid, body: 'مرة واحدة' }, T('u4')); for (const u of U) events[u].length = 0; const s2 = await api('POST', `/api/chat/conversations/${grp.id}/messages`, { clientId: cid, body: 'مرة واحدة' }, T('u4')); await sleep(600);
check('re-sending the same message (flaky network) returns the stored one and delivers nothing twice', s2.data.duplicate === true && s2.data.message.id === s1.data.message.id && U.every((u) => msgsAt(u).length === 0), [s2.data.duplicate, U.map((u) => msgsAt(u).length)]);
for (const u of U) events[u].length = 0; sockets.u3.send(JSON.stringify({ type: 'typing', conversationId: grp.id })); await sleep(600);
const typingAt = (u) => events[u].filter((e) => e.type === 'typing' && e.uid === emp.u3.uid).length;
check('"typing" from u3 reaches the other four members but not u3 itself', ['u1', 'u2', 'u4', 'u5'].every((u) => typingAt(u) === 1) && typingAt('u3') === 0, U.map(typingAt));
for (const u of U) events[u].length = 0; sockets.u3.send(JSON.stringify({ type: 'typing', conversationId: direct.id })); await sleep(600);
check('a non-member cannot inject typing into someone else\'s conversation', U.every((u) => events[u].filter((e) => e.type === 'typing').length === 0), U.map((u) => events[u].length));

console.log('--- leaving and being removed');
for (const u of U) events[u].length = 0; sockets.u5.close(); await sleep(1500);
check('when u5 disconnects the others are told u5 is offline', ['u1', 'u2', 'u3', 'u4'].every((u) => events[u].some((e) => e.type === 'presence' && e.uid === emp.u5.uid && e.online === false)), U.map((u) => events[u].filter((e) => e.type === 'presence').length));
const sess = (await sql(`SELECT s.id FROM sessions s JOIN employees e ON e.id = s.employee_id WHERE e.username = 'u4' AND NOT s.is_revoked`))[0]; const rv = await api('POST', `/api/sessions/${sess.id}/revoke`, {}, B); check('the administrator ends u4\'s session', ok(rv), rv.data);
const t0 = Date.now(); while (closed.u4 === undefined && Date.now() - t0 < 75000) await sleep(1000);
check('the server closes u4\'s open socket by itself (within about a minute)', closed.u4 === 4003, [closed.u4, Date.now() - t0]);
check('the other three sockets are untouched', ['u1', 'u2', 'u3'].every((u) => sockets[u].readyState === 1 && closed[u] === undefined), U.map((u) => [sockets[u].readyState, closed[u]]));
for (const u of U) { try { sockets[u].terminate(); } catch { /* closed */ } }
await pg.end();
const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
