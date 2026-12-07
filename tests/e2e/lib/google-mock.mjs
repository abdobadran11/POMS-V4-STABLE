// A local stand-in for Google (token endpoint + Sheets API v4) used by the e-forms tests. NOTHING here talks to Google or the internet.
// It really verifies the service account's RS256 JWT with the registered public key, enforces "the sheet must be shared with the service account e-mail",
// supports failure injection (503 / connection reset / slow) and a control API to build, edit, re-order and delete synthetic rows.
//   node google-mock.mjs <port>      (POMS server must run with POMS_GOOGLE_TOKEN_URL=http://127.0.0.1:<port>/token POMS_GOOGLE_SHEETS_BASE=http://127.0.0.1:<port>/v4)
import crypto from 'node:crypto';
import http from 'node:http';

const PORT = Number(process.argv[2] ?? 3399);
const accounts = new Map();       // email -> public key PEM
const sheets = new Map();         // spreadsheetId -> { title, tabs: Map(title -> rows[][]), sharedWith: Set }
const tokens = new Map();         // token -> email
const stats = { tokens: 0, metaCalls: 0, valuesCalls: 0, rejectedJwt: 0, scopes: [] };
let fail = null;                  // null | '503' | 'reset' | 'slow'
let slowMs = 0;
let skewMs = 0;                   // makes every Date header lie, like a server whose clock is off (readiness check)
const mockUrl = (p) => `http://127.0.0.1:${PORT}${p}`;

const send = (res, status, body, type = 'application/json') => { const t = typeof body === 'string' ? body : JSON.stringify(body); res.writeHead(status, { 'Content-Type': type, Date: new Date(Date.now() + skewMs).toUTCString() }); res.end(t); };
const readBody = (req) => new Promise((resolve) => { const parts = []; req.on('data', (c) => parts.push(c)); req.on('end', () => resolve(Buffer.concat(parts).toString('utf8'))); });
const b64uToBuf = (s) => Buffer.from(s, 'base64url');

function checkJwt(assertion) {
  const [h, c, sig] = String(assertion).split('.'); if (!h || !c || !sig) return null;
  let head; let claims; try { head = JSON.parse(b64uToBuf(h).toString()); claims = JSON.parse(b64uToBuf(c).toString()); } catch { return null; }
  const pem = accounts.get(claims.iss); if (!pem || head.alg !== 'RS256') return null;
  if (!crypto.verify('RSA-SHA256', Buffer.from(`${h}.${c}`), pem, b64uToBuf(sig))) return null;
  if (claims.aud !== mockUrl('/token') || Number(claims.exp) < Date.now() / 1000 || Number(claims.exp) - Number(claims.iat) > 3600) return null;
  stats.scopes.push(String(claims.scope)); if (claims.scope !== 'https://www.googleapis.com/auth/spreadsheets.readonly') return null;   // read-only scope, nothing wider
  return claims.iss;
}
const emailOf = (req) => tokens.get(String(req.headers.authorization ?? '').replace(/^Bearer /, ''));

async function sheetsApi(req, res, url) {
  if (fail === 'reset') { req.socket.destroy(); return; }
  if (fail === '503') return send(res, 503, { error: { code: 503, status: 'UNAVAILABLE', message: 'try later' } });
  // behaviours seen with the REAL service (messages copied in shape, not in secrets)
  if (fail === '429') return send(res, 429, { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded for quota metric Read requests' } });
  if (fail === 'rate403') return send(res, 403, { error: { code: 403, status: 'PERMISSION_DENIED', message: 'Rate Limit Exceeded', errors: [{ reason: 'rateLimitExceeded' }] } });
  if (fail === 'disabled') return send(res, 403, { error: { code: 403, status: 'PERMISSION_DENIED', message: 'Google Sheets API has not been used in project 123456 before or it is disabled. Enable it by visiting https://console.developers.google.com', details: [{ reason: 'SERVICE_DISABLED' }] } });
  if (fail === 'xlsx') return send(res, 400, { error: { code: 400, status: 'FAILED_PRECONDITION', message: 'This operation is not supported for this document' } });
  if (fail === 'html') return send(res, 200, '<html><body>Please sign in to the network</body></html>', 'text/html');
  if (fail === 'slow') await new Promise((r) => setTimeout(r, slowMs));
  const email = emailOf(req); if (!email) return send(res, 401, { error: { code: 401, status: 'UNAUTHENTICATED', message: 'bad token' } });
  const m = /^\/v4\/spreadsheets\/([^/]+)(?:\/values\/(.+))?$/.exec(url.pathname); if (!m) return send(res, 404, { error: { code: 404, status: 'NOT_FOUND' } });
  const sp = sheets.get(decodeURIComponent(m[1])); if (!sp) return send(res, 404, { error: { code: 404, status: 'NOT_FOUND', message: 'Requested entity was not found.' } });
  if (!sp.sharedWith.has(email)) return send(res, 403, { error: { code: 403, status: 'PERMISSION_DENIED', message: 'The caller does not have permission' } });
  if (!m[2]) { stats.metaCalls++; return send(res, 200, { properties: { title: sp.title }, sheets: [...sp.tabs].map(([title, rows], i) => ({ properties: { sheetId: i + 1, title, gridProperties: { rowCount: rows.length + 100, columnCount: Math.max(...rows.map((r) => r.length), 1) } } })) }); }
  stats.valuesCalls++;
  const title = decodeURIComponent(m[2]).replace(/^'|'$/g, '').replace(/''/g, "'"); const rows = sp.tabs.get(title); if (!rows) return send(res, 400, { error: { code: 400, status: 'INVALID_ARGUMENT', message: `Unable to parse range: ${title}` } });
  // like the real API: trailing empty cells and trailing empty rows are NOT returned, and `values` is absent when the range is empty
  const trimmed = rows.map((r) => { const c = [...r]; while (c.length && (c.at(-1) === '' || c.at(-1) == null)) c.pop(); return c; }); while (trimmed.length && trimmed.at(-1).length === 0) trimmed.pop();
  return send(res, 200, { range: `'${title}'!A1:Z${rows.length}`, majorDimension: 'ROWS', ...(trimmed.length ? { values: trimmed } : {}) });
}

// synthetic rows, deterministic: never a real person (patterned national ids, «اصطناعي» names)
const COLLEGES = ['الهندسة', 'الطب', 'التجارة', 'الآداب', 'العلوم', 'الحقوق', 'التربية', 'الزراعة'];
const GOV = ['القاهرة', 'الجيزة', 'الإسكندرية', 'الدقهلية', 'الشرقية', 'القليوبية'];
export function generate(kind, n, seed = 0) {
  const rows = []; const pad = (x, w) => String(x).padStart(w, '0');
  const ts = (i) => `${pad(1 + (i % 28), 2)}/${pad(1 + (i % 12), 2)}/2026 ${pad(i % 24, 2)}:${pad((i * 7) % 60, 2)}:${pad((i * 13) % 60, 2)}`;
  if (kind === 'complaints') { rows.push(['Timestamp', 'الاسم', 'الرقم القومي', 'الهاتف', 'عنوان الشكوى', 'تفاصيل الشكوى', 'الجهة المشكو منها', 'أوافق على استخدام بياناتي']); for (let i = 0; i < n; i++) rows.push([ts(i + seed), `مشتكي اصطناعي ${seed + i}`, `29001011${pad((seed + i) % 1000000, 6)}`, `0100${pad((seed + i) % 10000000, 7)}`, `شكوى اصطناعية رقم ${seed + i}`, `تفاصيل شكوى اصطناعية للاختبار ${seed + i} — انقطاع خدمة`, `جهة اصطناعية ${i % 9}`, i % 7 === 0 ? 'لا' : 'نعم']); }
  else if (kind === 'memberships') { rows.push(['Timestamp', 'الاسم الكامل', 'الرقم القومي', 'الهاتف', 'البريد الإلكتروني', 'المحافظة', 'المهنة', 'أوافق على الشروط والخصوصية']); for (let i = 0; i < n; i++) rows.push([ts(i + seed), `عضو اصطناعي ${seed + i}`, `28501011${pad((seed + i) % 1000000, 6)}`, `0111${pad((seed + i) % 10000000, 7)}`, `member${seed + i}@example.invalid`, GOV[i % GOV.length], `مهنة ${i % 11}`, i % 5 === 0 ? '' : 'أوافق']); }
  else { rows.push(['Timestamp', 'الاسم الرباعي', 'الرقم القومي', 'الهاتف', 'الكلية', 'سنة التخرج', 'المحافظة', 'أوافق على جمع بياناتي']); for (let i = 0; i < n; i++) rows.push([ts(i + seed), `خريج اصطناعي ${seed + i}`, `29501011${pad((seed + i) % 1000000, 6)}`, `0120${pad((seed + i) % 10000000, 7)}`, COLLEGES[i % COLLEGES.length], String(2015 + (i % 11)), GOV[i % GOV.length], i % 9 === 0 ? 'لا' : 'نعم']); }
  return rows;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, mockUrl('')); const body = req.method === 'POST' ? await readBody(req) : '';
  try {
    if (url.pathname === '/token' && req.method === 'POST') {
      if (fail === 'reset') { req.socket.destroy(); return; }
      if (fail === 'token') return send(res, 503, { error: 'unavailable' });
      if (fail === 'html') return send(res, 200, '<html>portal</html>', 'text/html');
      if (fail === 'clock') return send(res, 400, { error: 'invalid_grant', error_description: 'Invalid JWT: Token must be a short-lived token (60 minutes) and in a reasonable timeframe. Check your iat and exp values and use a clock with skew to account for clock differences between systems.' });
      if (fail === 'badsig') return send(res, 400, { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' });
      const p = new URLSearchParams(body); if (p.get('grant_type') !== 'urn:ietf:params:oauth:grant-type:jwt-bearer') return send(res, 400, { error: 'unsupported_grant_type' });
      const email = checkJwt(p.get('assertion')); if (!email) { stats.rejectedJwt++; return send(res, 400, { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' }); }
      const t = `mock-${crypto.randomBytes(8).toString('hex')}`; tokens.set(t, email); stats.tokens++; return send(res, 200, { access_token: t, expires_in: 3600, token_type: 'Bearer' });
    }
    if (url.pathname.startsWith('/v4/')) return await sheetsApi(req, res, url);
    if (url.pathname.startsWith('/__ctl/')) {
      const j = body ? JSON.parse(body) : {}; const op = url.pathname.slice(7);
      if (op === 'account') { accounts.set(j.email, j.publicKeyPem); return send(res, 200, { ok: true }); }
      if (op === 'revoke-account') { accounts.delete(j.email); for (const [t, e] of tokens) if (e === j.email) tokens.delete(t); return send(res, 200, { ok: true }); }
      if (op === 'sheet') { const tabs = new Map(Object.entries(j.tabs ?? {})); sheets.set(j.id, { title: j.title ?? 'اصطناعي', tabs, sharedWith: new Set(j.sharedWith ?? []) }); return send(res, 200, { ok: true }); }
      if (op === 'share') { sheets.get(j.id).sharedWith = new Set(j.sharedWith); return send(res, 200, { ok: true }); }
      if (op === 'generate') { const sp = sheets.get(j.id) ?? { title: 'اصطناعي', tabs: new Map(), sharedWith: new Set(j.sharedWith ?? []) }; sp.tabs.set(j.tab ?? 'Form Responses 1', generate(j.kind, j.n, j.seed ?? 0)); if (j.sharedWith) sp.sharedWith = new Set(j.sharedWith); sheets.set(j.id, sp); return send(res, 200, { ok: true, rows: sp.tabs.get(j.tab ?? 'Form Responses 1').length - 1 }); }
      if (op === 'rows') { sheets.get(j.id).tabs.set(j.tab, j.rows); return send(res, 200, { ok: true }); }
      if (op === 'get') { return send(res, 200, { rows: sheets.get(j.id).tabs.get(j.tab) }); }
      if (op === 'mutate') {
        const rows = sheets.get(j.id).tabs.get(j.tab);
        if (j.op === 'edit') { for (const [r, c, v] of j.cells) rows[r][c] = v; }
        else if (j.op === 'delete') { const del = new Set(j.rows); sheets.get(j.id).tabs.set(j.tab, rows.filter((_, i) => !del.has(i))); }
        else if (j.op === 'reverse') { const [h, ...rest] = rows; sheets.get(j.id).tabs.set(j.tab, [h, ...rest.reverse()]); }
        else if (j.op === 'shuffle') { const [h, ...rest] = rows; let s = j.seed ?? 1; for (let i = rest.length - 1; i > 0; i--) { s = (s * 1103515245 + 12345) & 0x7fffffff; const k = s % (i + 1); [rest[i], rest[k]] = [rest[k], rest[i]]; } sheets.get(j.id).tabs.set(j.tab, [h, ...rest]); }
        else if (j.op === 'append') { rows.push(...j.rows); }
        else if (j.op === 'reorder-columns') { const order = j.order; sheets.get(j.id).tabs.set(j.tab, rows.map((r) => order.map((i) => r[i] ?? ''))); }
        else if (j.op === 'rename-header') { rows[0][j.col] = j.value; }
        return send(res, 200, { ok: true, rows: sheets.get(j.id).tabs.get(j.tab).length - 1 });
      }
      if (op === 'skew') { skewMs = Number(j.ms ?? 0); return send(res, 200, { ok: true, skewMs }); }
      if (op === 'fail') { fail = j.mode ?? null; slowMs = j.ms ?? 0; return send(res, 200, { ok: true, fail }); }
      if (op === 'stats') return send(res, 200, { ...stats, scopes: [...new Set(stats.scopes)] });
      if (op === 'reset') { accounts.clear(); sheets.clear(); tokens.clear(); fail = null; skewMs = 0; stats.tokens = stats.metaCalls = stats.valuesCalls = stats.rejectedJwt = 0; stats.scopes = []; return send(res, 200, { ok: true }); }
    }
    send(res, 404, { error: 'not found' });
  } catch (e) { send(res, 500, { error: String(e.message ?? e) }); }
});
if (import.meta.url === `file://${process.argv[1]}`) server.listen(PORT, '127.0.0.1', () => console.log(`google mock on ${PORT}`));
