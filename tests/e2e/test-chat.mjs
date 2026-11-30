// POMS Messenger + executive dashboard tests against a throwaway server (fresh database).
// node test-chat.mjs <base-url> <state.json> main <office-dir>   then, after restarting the server:
// node test-chat.mjs <base-url> <state.json> after-restart
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));
const WebSocket = require('ws');

const BASE = process.argv[2];
const STATE = process.argv[3];
const PHASE = process.argv[4] || 'main';
const WS_URL = BASE.replace('http', 'ws') + '/api/chat/ws';
const results = [];
const check = (name, cond, detail = '') => {
  results.push([name, !!cond]);
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${!cond && detail ? `  -> ${JSON.stringify(detail).slice(0, 300)}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, path, body, token) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
const login = async (u, p) => (await call('POST', '/api/auth/login', { username: u, password: p })).data?.token;

function socket(token, origin = BASE) {
  return new Promise((resolve) => {
    const ws = new WebSocket(WS_URL, { headers: { Origin: origin } });
    const events = [];
    ws.on('message', (raw) => events.push(JSON.parse(String(raw))));
    ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token })));
    ws.on('close', (code) => { ws.closedCode = code; });
    ws.on('error', () => {});
    const t = setInterval(() => {
      if (events.some((e) => e.type === 'ready' || e.type === 'auth_error') || ws.closedCode) { clearInterval(t); resolve({ ws, events }); }
    }, 20);
  });
}
const waitFor = async (events, pred, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { const e = events.find(pred); if (e) return e; await sleep(25); }
  return null;
};

if (PHASE === 'main') {
  const OFFICE = process.argv[5];
  const pw = () => crypto.randomBytes(8).toString('hex');
  const st = { admin: pw(), a: pw(), b: pw(), c: pw(), nochat: pw() };
  await call('POST', '/api/auth/setup-admin', { username: 'boss', password: st.admin, fullName: 'المدير العام' });
  const admin = await login('boss', st.admin);
  const mk = async (u, p, perms) => {
    const r = await call('POST', '/api/employees', { username: u, password: p, fullName: `موظف ${u}`, jobTitle: 'موظف', department: 'عام', role: 'employee', permissions: perms, status: 'active' }, admin);
    if (r.status !== 200) throw new Error(JSON.stringify(r));
    return login(u, p);
  };
  const base = ['requests.view', 'requests.create', 'ministries.view', 'chat.use'];
  const A = await mk('emp_a', st.a, base);
  const B = await mk('emp_b', st.b, base);
  const C = await mk('emp_c', st.c, base);
  const N = await mk('emp_nochat', st.nochat, ['requests.view']);
  const boot = async (t) => (await call('GET', '/api/chat/bootstrap', undefined, t)).data;
  const [ua, ub, uc] = [(await boot(A)).myUid, (await boot(B)).myUid, (await boot(C)).myUid];

  const sa = await socket(A); const sb = await socket(B);
  check('websocket auth (employee A and B)', sa.events.some((e) => e.type === 'ready') && sb.events.some((e) => e.type === 'ready'));
  const sn = await socket(N);
  check('websocket refused without chat.use', sn.events.some((e) => e.type === 'auth_error') || sn.ws.closedCode === 4003);
  const sbad = await socket('not-a-token');
  check('websocket refused with a forged token', sbad.events.some((e) => e.type === 'auth_error') || sbad.ws.closedCode === 4003);
  check('presence: A sees B online', (await waitFor(sa.events, (e) => e.type === 'presence' && e.uid === ub && e.online)) || (await boot(A)).online.includes(ub));

  const conv = (await call('POST', '/api/chat/conversations/direct', { employeeUid: ub }, A)).data.conversation;
  check('direct conversation created', conv && conv.type === 'direct' && conv.members.length === 2, conv);
  check('same pair reuses one direct conversation', (await call('POST', '/api/chat/conversations/direct', { employeeUid: ua }, B)).data.conversation.id === conv.id);
  sb.ws.send(JSON.stringify({ type: 'typing', conversationId: conv.id }));
  check('typing indicator delivered', await waitFor(sa.events, (e) => e.type === 'typing' && e.uid === ub));
  const cid = crypto.randomUUID();
  const body = 'السلام عليكم، <script>alert(1)</script> بخصوص الطلب';
  const sent = await call('POST', `/api/chat/conversations/${conv.id}/messages`, { clientId: cid, body }, A);
  check('A sends message', sent.status === 200 && sent.data.message.seq > 0, sent);
  const got = await waitFor(sb.events, (e) => e.type === 'message' && e.message.id === sent.data.message.id);
  check('B receives it in real time', got);
  check('message body stored as plain text (rendered escaped by UI)', got && got.message.body.includes('<script>'));
  const dup = await call('POST', `/api/chat/conversations/${conv.id}/messages`, { clientId: cid, body }, A);
  check('resend with same clientId is not duplicated', dup.data.duplicate === true && dup.data.message.id === sent.data.message.id);
  sb.ws.send(JSON.stringify({ type: 'delivered', conversationId: conv.id, seq: sent.data.message.seq }));
  check('delivery receipt reaches sender', await waitFor(sa.events, (e) => e.type === 'delivered' && e.uid === ub));
  await call('POST', `/api/chat/conversations/${conv.id}/read`, { seq: sent.data.message.seq }, B);
  check('read receipt reaches sender', await waitFor(sa.events, (e) => e.type === 'read' && e.uid === ub && e.seq === sent.data.message.seq));
  check('unread count for B is 0 after reading', (await boot(B)).conversations.find((c) => c.id === conv.id).unread === 0);

  check('non-member cannot read a conversation', (await call('GET', `/api/chat/conversations/${conv.id}/messages`, undefined, C)).status === 403);
  check('non-member cannot post', (await call('POST', `/api/chat/conversations/${conv.id}/messages`, { clientId: crypto.randomUUID(), body: 'x' }, C)).status === 403);
  check('employee cannot open admin review', (await call('GET', '/api/chat/review/conversations', undefined, A)).status === 403);
  check('employee cannot change chat settings', (await call('PUT', '/api/chat/settings', {}, A)).status === 403);
  check('employee cannot create groups without chat.groups', (await call('POST', '/api/chat/conversations', { type: 'group', title: 'مجموعة', memberUids: [ub] }, A)).status === 403);
  check('no chat.use -> REST refused', (await call('GET', `/api/chat/conversations/${conv.id}/messages`, undefined, N)).status === 403);
  const evilWs = await new Promise((resolve) => {
    const ws = new WebSocket(WS_URL, { headers: { Origin: 'https://evil.example' } });
    ws.on('error', () => resolve(true)); ws.on('open', () => resolve(false));
  });
  check('websocket from a foreign origin is refused', evilWs);

  const png = 'data:image/png;base64,' + Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8ff1f0003030200ef9a5f4d0000000049454e44ae426082', 'hex').toString('base64');
  const att = await call('POST', `/api/chat/conversations/${conv.id}/messages`, { clientId: crypto.randomUUID(), body: 'صورة المستند', attachments: [{ fileName: 'scan.png', mimeType: 'image/png', dataUrl: png }] }, A);
  check('image attachment sent', att.status === 200 && att.data.message.attachments.length === 1 && !('relPath' in att.data.message.attachments[0]), att);
  const a0 = att.data.message.attachments[0];
  const dl = await fetch(`${BASE}/api/chat/attachments/${att.data.message.id}/${a0.id}`, { headers: { Authorization: `Bearer ${B}` } });
  check('member downloads attachment', dl.status === 200 && (await dl.arrayBuffer()).byteLength === a0.size);
  check('non-member cannot download attachment', (await fetch(`${BASE}/api/chat/attachments/${att.data.message.id}/${a0.id}`, { headers: { Authorization: `Bearer ${C}` } })).status === 404);
  check('SVG / disallowed type rejected', (await call('POST', `/api/chat/conversations/${conv.id}/messages`, { clientId: crypto.randomUUID(), body: '', attachments: [{ fileName: 'x.svg', mimeType: 'image/svg+xml', dataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' }] }, A)).status === 400);
  check('executable rejected', (await call('POST', `/api/chat/conversations/${conv.id}/messages`, { clientId: crypto.randomUUID(), body: '', attachments: [{ fileName: 'tool.exe', mimeType: 'application/octet-stream', dataUrl: 'data:application/octet-stream;base64,TVo=' }] }, A)).status === 400);
  const files = fs.readdirSync(OFFICE, { recursive: true }).map(String);
  check('attachment stored in central office storage (outside the code folder)', files.some((f) => f.includes('مرفقات_المراسلات') && f.endsWith('scan.png')));

  const reply = await call('POST', `/api/chat/conversations/${conv.id}/messages`, { clientId: crypto.randomUUID(), body: 'تمام', replyToId: sent.data.message.id }, B);
  check('reply links to original', reply.data.message.replyToId === sent.data.message.id);
  check('pin message', (await call('POST', `/api/chat/messages/${sent.data.message.id}/pin`, {}, B)).data.message.isPinned === true);
  const edit = await call('PUT', `/api/chat/messages/${sent.data.message.id}`, { body: 'نص بعد التعديل' }, A);
  check('author edits own recent message', edit.status === 200 && edit.data.message.editedAt);
  check('other member cannot edit someone else’s message', (await call('PUT', `/api/chat/messages/${sent.data.message.id}`, { body: 'hack' }, B)).status === 403);
  check('author deletes own message (soft)', (await call('DELETE', `/api/chat/messages/${reply.data.message.id}`, undefined, B)).status === 200);
  const deleted = (await call('GET', `/api/chat/conversations/${conv.id}/messages`, undefined, B)).data.messages.find((m) => m.id === reply.data.message.id);
  check('deleted message hidden from members', deleted && deleted.deletedAt && deleted.body === '');
  check('search finds messages in own conversations', (await call('GET', '/api/chat/search?q=' + encodeURIComponent('بعد التعديل'), undefined, B)).data.results.length === 1);
  check('search does not leak other conversations', (await call('GET', '/api/chat/search?q=' + encodeURIComponent('بعد التعديل'), undefined, C)).data.results.length === 0);

  const grp = await call('POST', '/api/chat/conversations', { type: 'group', title: 'متابعة طلبات الصحة', memberUids: [ua, ub, uc] }, admin);
  check('admin creates a group', grp.status === 200 && grp.data.conversation.members.length === 4, grp);
  const sc = await socket(C);
  const gm = await call('POST', `/api/chat/conversations/${grp.data.conversation.id}/messages`, { clientId: crypto.randomUUID(), body: 'اجتماع المتابعة الساعة 10' }, A);
  check('group message reaches all members', gm.status === 200 && (await waitFor(sc.events, (e) => e.type === 'message' && e.message.id === gm.data.message.id)) && (await waitFor(sb.events, (e) => e.type === 'message' && e.message.id === gm.data.message.id)));
  const ann = await call('POST', '/api/chat/conversations', { type: 'announcement', title: 'إعلانات الإدارة', isPrivate: false }, admin);
  check('announcement channel includes all active staff', ann.status === 200 && ann.data.conversation.members.length === 5, ann.data?.conversation?.members?.length);
  const annId = ann.data.conversation.id;
  check('employee cannot post in announcement channel', (await call('POST', `/api/chat/conversations/${annId}/messages`, { clientId: crypto.randomUUID(), body: 'x' }, A)).status === 403);
  const am = await call('POST', `/api/chat/conversations/${annId}/messages`, { clientId: crypto.randomUUID(), body: 'يرجى الالتزام بمواعيد العمل' }, admin);
  check('admin posts announcement', am.status === 200 && am.data.message.kind === 'announcement');
  check('employee acknowledges announcement', (await call('POST', `/api/chat/messages/${am.data.message.id}/ack`, {}, A)).data.ackCount === 1);
  const acks = await call('GET', `/api/chat/messages/${am.data.message.id}/acks`, undefined, admin);
  check('admin sees who acknowledged', acks.data.acks.length === 1 && acks.data.acks[0].name === 'موظف emp_a');
  check('announcement creates a notification', (await call('GET', '/api/data', undefined, B)).data.notifications.some((n) => n.title.includes('إعلان إداري')));

  sb.ws.terminate();
  await sleep(300);
  const missed = [];
  for (let i = 0; i < 3; i++) missed.push((await call('POST', `/api/chat/conversations/${conv.id}/messages`, { clientId: crypto.randomUUID(), body: `رسالة أثناء الانقطاع ${i + 1}` }, A)).data.message);
  const sb2 = await socket(B);
  const catchUp = (await call('GET', `/api/chat/conversations/${conv.id}/messages?afterSeq=${sent.data.message.seq}`, undefined, B)).data.messages;
  check('after reconnect, missed messages are fetched in order', missed.every((m) => catchUp.some((x) => x.id === m.id)) && catchUp.map((m) => m.seq).every((s, i, a) => i === 0 || s > a[i - 1]));
  check('reconnected socket is ready', sb2.events.some((e) => e.type === 'ready'));

  const rv = await call('GET', '/api/chat/review/conversations', undefined, admin);
  check('admin lists all conversations', rv.status === 200 && rv.data.conversations.length >= 3);
  const rd = await call('GET', `/api/chat/review/conversations/${conv.id}`, undefined, admin);
  check('admin sees deleted message content + edit history', rd.data.messages.some((m) => m.id === reply.data.message.id && m.body === 'تمام') && rd.data.edits.some((e) => e.action === 'edit') && rd.data.edits.some((e) => e.action === 'delete'));
  const ex = await call('GET', `/api/chat/review/search?employeeUid=${ua}&export=1`, undefined, admin);
  check('admin export by employee', ex.status === 200 && ex.data.results.every((m) => m.senderUid === ua) && ex.data.results.length >= 4);
  const audit = (await call('GET', '/api/data', undefined, admin)).data.auditLogs.map((a) => a.action);
  check('review view and export are audited', audit.includes('اطلاع إداري على محادثة') && audit.includes('تصدير سجل المراسلات'));

  const s0 = (await call('GET', '/api/chat/settings', undefined, admin)).data.settings;
  const s1 = await call('PUT', '/api/chat/settings', { ...s0, editDeletePolicy: 'admins_only', maxAttachmentMb: 2 }, admin);
  check('admin updates chat settings', s1.status === 200 && s1.data.settings.editDeletePolicy === 'admins_only');
  check('policy admins_only blocks employee edits', (await call('PUT', `/api/chat/messages/${missed[0].id}`, { body: 'x y' }, A)).status === 403);
  await call('PUT', '/api/chat/settings', { ...s0, enabled: false }, admin);
  check('disabled chat refuses messages', (await call('POST', `/api/chat/conversations/${conv.id}/messages`, { clientId: crypto.randomUUID(), body: 'x' }, A)).status === 403);
  await call('PUT', '/api/chat/settings', s0, admin);

  const m1 = (await call('POST', '/api/ministries', { name: 'وزارة أ', code: 'D-A' }, admin)).data.ministry.id;
  const m2 = (await call('POST', '/api/ministries', { name: 'وزارة ب', code: 'D-B' }, admin)).data.ministry.id;
  const cit = (await call('POST', '/api/citizens', { fullName: 'مواطن لوحة القيادة', nationalId: '28501011234567', phone: '01012345678', governorate: 'القاهرة', district: 'الهرم', address: 'x' }, admin)).data;
  const citId = (cit.citizen || cit).id;
  await call('POST', '/api/requests', { citizenId: citId, ministryIds: [m1, m2], title: 'طلب لوزارتين', description: 'x', requestType: 'طلب', priority: 'طارئ', direction: 'وارد' }, admin);
  await call('POST', '/api/requests', { citizenId: citId, ministryIds: [m1], title: 'تزكية', description: 'x', requestType: 'تزكية', priority: 'عادي', direction: 'صادر' }, admin);
  const dash = await call('GET', '/api/dashboard/executive', undefined, admin);
  const k = dash.data.kpis;
  check('dashboard: 2 requests counted once each (multi-ministry not doubled)', dash.status === 200 && k.total === 2 && k.today === 2, k);
  check('dashboard: urgent / needs-manager / tazkiyat counts', k.urgent === 1 && k.needs_manager >= 1 && k.tazkiyat === 1, k);
  check('dashboard: ministry A has 2 requests, B has 1', dash.data.ministriesTop.find((m) => m.id === m1)?.requests === 2 && dash.data.ministriesTop.find((m) => m.id === m2)?.requests === 1, dash.data.ministriesTop);
  check('dashboard: citizens + direction breakdown', dash.data.citizens.total === 1 && dash.data.byDirection.length === 2);
  check('dashboard: online employees reflected', dash.data.employees.filter((e) => e.online).length >= 2);
  check('dashboard: system status + unread', dash.data.system.database === 'ok' && dash.data.system.dbBytes > 0 && typeof dash.data.unread.chat === 'number');
  check('dashboard: ministry filter', (await call('GET', `/api/dashboard/executive?ministryId=${m2}`, undefined, admin)).data.kpis.total === 1);
  check('dashboard: employee cannot open executive dashboard', (await call('GET', '/api/dashboard/executive', undefined, A)).status === 403);
  const mgr = await socket(admin);
  await call('POST', '/api/ministries', { name: 'وزارة ج', code: 'D-C' }, admin);
  check('dashboard: live activity pushed over websocket', await waitFor(mgr.events, (e) => e.type === 'activity' && e.entry.action.includes('وزارة')));

  const bk = await call('POST', '/api/backups', { notes: 'chat test' }, admin);
  const ver = await call('POST', `/api/backups/${bk.data.backup.id}/verify`, {}, admin);
  check('backup contains chat messages', ver.status === 200 && ver.data.counts.chatMessages === 8, ver.data.counts);

  for (const s of [sa, sb2, sc, mgr]) s.ws.close();
  fs.writeFileSync(STATE, JSON.stringify({ ...st, convId: conv.id, backupId: bk.data.backup.id }));
} else {
  const st = JSON.parse(fs.readFileSync(STATE, 'utf8'));
  const admin = await login('boss', st.admin);
  const B = await login('emp_b', st.b);
  const msgs = (await call('GET', `/api/chat/conversations/${st.convId}/messages`, undefined, B)).data.messages;
  check('messages persisted across server restart', msgs.length === 6, msgs.length);
  const sb = await socket(B);
  check('websocket works after restart', sb.events.some((e) => e.type === 'ready'));
  sb.ws.close();
  const A = await login('emp_a', st.a);
  await call('POST', `/api/chat/conversations/${st.convId}/messages`, { clientId: crypto.randomUUID(), body: 'رسالة بعد النسخة الاحتياطية' }, A);
  const rs = await call('POST', `/api/backups/${st.backupId}/restore`, { confirm: true }, admin);
  check('restore backup', rs.status === 200, rs.data);
  const admin2 = (await login('boss', st.admin)) || admin;
  const after = (await call('GET', `/api/chat/review/conversations/${st.convId}`, undefined, admin2)).data.messages;
  check('restore brings chat back to the backup point', after.length > 0 && !after.some((m) => m.body === 'رسالة بعد النسخة الاحتياطية'), after.length);
  const A2 = await login('emp_a', st.a);
  const post = await call('POST', `/api/chat/conversations/${st.convId}/messages`, { clientId: crypto.randomUUID(), body: 'بعد الاستعادة' }, A2);
  check('new messages work after restore (sequence intact)', post.status === 200, post.data);
}

const failed = results.filter(([, ok]) => !ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
