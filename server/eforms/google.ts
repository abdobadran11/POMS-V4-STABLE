// Minimal Google Sheets client for a READ-ONLY service account: RS256 JWT → access token → spreadsheets.get / values.get. node:crypto + fetch only (no googleapis dependency).
// Every call starts at this server and goes to Google over HTTPS; nothing here opens a port. Endpoints can be redirected ONLY for tests (POMS_GOOGLE_*), and only to loopback.
import crypto from 'node:crypto';

export type GoogleErrorCode = 'auth' | 'forbidden' | 'not_found' | 'quota' | 'network' | 'bad_response' | 'config';
export class GoogleError extends Error {
  constructor(public code: GoogleErrorCode, message: string, public retryable = false) { super(message); }
}
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const loopback = (u: URL) => ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
function endpoint(envName: string, fallback: string): string {
  const v = process.env[envName]; if (!v) return fallback;
  try { const u = new URL(v); if (u.protocol === 'https:' || (u.protocol === 'http:' && loopback(u))) return v.replace(/\/$/, ''); } catch { /* ignore */ }
  return fallback;   // an override that is not HTTPS-or-loopback is ignored, never followed
}
const tokenUrl = () => endpoint('POMS_GOOGLE_TOKEN_URL', 'https://oauth2.googleapis.com/token');
const sheetsBase = () => endpoint('POMS_GOOGLE_SHEETS_BASE', 'https://sheets.googleapis.com/v4');
const TIMEOUT_MS = Number(process.env.POMS_GOOGLE_TIMEOUT_MS) > 0 ? Number(process.env.POMS_GOOGLE_TIMEOUT_MS) : 30_000;
const MAX_BYTES = 80 * 1024 * 1024;

export interface ServiceAccount { clientEmail: string; privateKey: string; fingerprint: string }
const b64u = (v: Buffer | string) => Buffer.from(v).toString('base64url');

interface HttpAnswer { status: number; json: any; isJson: boolean; dateHeader: string | null }
async function http(url: string, init: RequestInit): Promise<HttpAnswer> {
  let res: Response;
  try { res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }); }
  catch (e) { throw new GoogleError('network', /timeout|abort/i.test(String(e)) ? 'انتهت مهلة الاتصال بـGoogle.' : 'تعذّر الاتصال بـGoogle (الإنترنت غير متاح أو محجوب).', true); }
  const len = Number(res.headers.get('content-length') ?? 0); if (len > MAX_BYTES) throw new GoogleError('bad_response', 'ردّ Google أكبر من الحد المسموح.');
  const text = await res.text(); if (text.length > MAX_BYTES) throw new GoogleError('bad_response', 'ردّ Google أكبر من الحد المسموح.');
  let json: any = null; let isJson = false; try { json = text ? JSON.parse(text) : null; isJson = json !== null && typeof json === 'object'; } catch { /* not JSON: a proxy / captive-portal page */ }
  return { status: res.status, json, isJson, dateHeader: res.headers.get('date') };
}
/** Everything Google can tell us about a failure, flattened: status words, reasons, message. Only used to CHOOSE a message; it is never shown or logged. */
const reasonsOf = (json: any): string => [json?.error?.status, typeof json?.error === 'string' ? json.error : '', ...(json?.error?.errors ?? []).map((e: any) => e?.reason), ...(json?.error?.details ?? []).map((d: any) => d?.reason)].filter(Boolean).join(' ');
const failFor = (status: number, json: any, what: string): GoogleError => {
  const reasons = reasonsOf(json); const msg = String(json?.error?.message ?? json?.error_description ?? '');
  if (/invalid_grant|invalid_client|unauthorized_client/.test(reasons) || status === 401 || /UNAUTHENTICATED/.test(reasons)) {
    if (/timeframe|iat|\bexp\b|clock|skew|short-lived/i.test(msg)) return new GoogleError('auth', 'رفض Google الطلب لأن ساعة هذا الجهاز غير مضبوطة (فرق الوقت كبير). اضبط التاريخ والوقت والمنطقة الزمنية على جهاز السيرفر ثم أعد المحاولة.');
    if (/signature/i.test(msg)) return new GoogleError('auth', 'مفتاح حساب الخدمة لم يعد صالحًا عند Google (حُذف أو دُوِّر المفتاح). أنشئ مفتاحًا جديدًا وارفعه من «تغيير المفتاح».');
    return new GoogleError('auth', 'رفض Google بيانات الاعتماد (المفتاح ملغى أو تالف، أو حساب الخدمة مُعطَّل أو محذوف).');
  }
  if (status === 429 || /RATE_LIMIT|rateLimitExceeded|userRateLimitExceeded|RESOURCE_EXHAUSTED|quotaExceeded/i.test(reasons)) return new GoogleError('quota', 'تجاوز الاستخدام حصة Google المؤقتة؛ ستُعاد المحاولة تلقائيًا بعد قليل.', true);
  if (/SERVICE_DISABLED|accessNotConfigured/i.test(reasons) || (status === 403 && /has not been used|is disabled|accessNotConfigured/i.test(msg))) return new GoogleError('forbidden', 'واجهة Google Sheets API غير مفعّلة في مشروع Google Cloud الخاص بحساب الخدمة. فعّلها من APIs & Services ← Library ← Google Sheets API ← Enable (الدقائق الأولى بعد التفعيل قد لا تكفي).');
  if (status === 403 || /PERMISSION_DENIED/.test(reasons)) return new GoogleError('forbidden', 'الملف غير مُشارَك مع بريد حساب الخدمة (أو لا يملك صلاحية القراءة). شارك الملف مع البريد بصلاحية Viewer.');
  if (/FAILED_PRECONDITION/.test(reasons) || /not supported for this document/i.test(msg)) return new GoogleError('bad_response', 'هذا الملف ليس Google Sheets أصليًا (غالبًا ملف Excel مرفوع إلى Drive). افتحه في Google Sheets ثم File ← Save as Google Sheets واربط الملف الجديد.');
  if (status === 404 || /NOT_FOUND/.test(reasons)) return new GoogleError('not_found', `${what} غير موجود (تحقق من الرابط، وقد يكون الملف محذوفًا).`);
  if (status === 400 && /unable to parse range/i.test(msg)) return new GoogleError('not_found', 'الورقة غير موجودة في الملف (أُعيدت تسميتها أو حُذفت). أعد اسمها أو عدّل الربط.');
  if (status >= 500) return new GoogleError('network', 'خدمة Google غير متاحة مؤقتًا.', true);
  return new GoogleError('bad_response', `ردّ غير متوقع من Google (${status}).`);
};
const notJson = () => new GoogleError('bad_response', 'وصل ردّ ليس من Google (غالبًا صفحة جدار حماية أو وكيل إنترنت أو بوابة تسجيل دخول للشبكة). تحقق من إنترنت السيرفر.', true);

const tokenCache = new Map<string, { token: string; exp: number; pending?: Promise<string> }>();
export async function accessToken(sa: ServiceAccount): Promise<string> {
  const key = `${sa.clientEmail}:${sa.fingerprint}`; const hit = tokenCache.get(key);
  if (hit?.token && hit.exp > Date.now() + 60_000) return hit.token;
  if (hit?.pending) return hit.pending;
  const pending = (async () => {
    const now = Math.floor(Date.now() / 1000); const url = tokenUrl();
    const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' })); const claims = b64u(JSON.stringify({ iss: sa.clientEmail, scope: SCOPE, aud: url, iat: now, exp: now + 3300 }));
    let sig: Buffer; try { sig = crypto.sign('RSA-SHA256', Buffer.from(`${head}.${claims}`), sa.privateKey); } catch { throw new GoogleError('config', 'تعذّر توقيع طلب الدخول بالمفتاح المخزَّن.'); }
    const r = await http(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claims}.${b64u(sig)}` }) });
    if (r.status === 200 && !r.isJson) throw notJson();
    if (r.status !== 200 || typeof r.json?.access_token !== 'string') throw failFor(r.status === 200 ? 401 : r.status === 400 && !/invalid_grant|invalid_client|unauthorized_client/.test(reasonsOf(r.json)) ? 401 : r.status, r.json, 'الحساب');
    tokenCache.set(key, { token: r.json.access_token, exp: Date.now() + Math.max(120, Number(r.json.expires_in) || 3300) * 1000 }); return r.json.access_token as string;
  })();
  tokenCache.set(key, { token: hit?.token ?? '', exp: hit?.exp ?? 0, pending });
  try { return await pending; } catch (e) { tokenCache.delete(key); throw e; }
}
export const forgetToken = (sa: ServiceAccount) => tokenCache.delete(`${sa.clientEmail}:${sa.fingerprint}`);

/** Accepts a docs.google.com spreadsheet link or a bare id. The link itself is never fetched: only the id is extracted. */
export function parseSpreadsheetRef(input: string): string | null {
  const s = String(input ?? '').trim(); if (!s || s.length > 400) return null;
  if (/^[A-Za-z0-9_-]{20,100}$/.test(s)) return s;
  try { const u = new URL(s); if (u.protocol !== 'https:' || u.hostname !== 'docs.google.com') return null; const m = /^\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,100})(?:\/|$)/.exec(u.pathname); return m ? m[1] : null; } catch { return null; }
}

export interface SheetInfo { sheetId: number; title: string; rows: number; cols: number }
export async function spreadsheetInfo(sa: ServiceAccount, spreadsheetId: string): Promise<{ title: string; sheets: SheetInfo[] }> {
  const token = await accessToken(sa);
  const r = await http(`${sheetsBase()}/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=${encodeURIComponent('properties.title,sheets.properties(sheetId,title,gridProperties)')}`, { headers: { Authorization: `Bearer ${token}` } });
  if (r.status === 401) forgetToken(sa);
  if (r.status === 200 && !r.isJson) throw notJson();
  if (r.status !== 200) throw failFor(r.status, r.json, 'الملف');
  if (!Array.isArray(r.json?.sheets)) throw new GoogleError('bad_response', 'شكل بيانات الملف غير متوقع.');
  return { title: String(r.json?.properties?.title ?? ''), sheets: (r.json?.sheets ?? []).map((s: any) => ({ sheetId: Number(s.properties?.sheetId ?? 0), title: String(s.properties?.title ?? ''), rows: Number(s.properties?.gridProperties?.rowCount ?? 0), cols: Number(s.properties?.gridProperties?.columnCount ?? 0) })) };
}
/** All rows of one sheet as strings (row 1 of the sheet = index 0). Ragged rows are returned as Google gives them. */
export async function sheetRows(sa: ServiceAccount, spreadsheetId: string, sheetTitle: string): Promise<string[][]> {
  const token = await accessToken(sa); const range = encodeURIComponent(`'${sheetTitle.replace(/'/g, "''")}'`);
  const r = await http(`${sheetsBase()}/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${range}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`, { headers: { Authorization: `Bearer ${token}` } });
  if (r.status === 401) forgetToken(sa);
  if (r.status === 200 && !r.isJson) throw notJson();
  if (r.status !== 200) throw failFor(r.status, r.json, 'الورقة');
  if (typeof r.json?.range !== 'string') throw new GoogleError('bad_response', 'شكل بيانات الورقة غير متوقع (لا نطاق في الردّ).');
  const values = r.json?.values; if (values !== undefined && !Array.isArray(values)) throw new GoogleError('bad_response', 'شكل بيانات الورقة غير متوقع.');
  return (values ?? []).map((row: unknown) => (Array.isArray(row) ? row.map((c) => (c == null ? '' : String(c))) : []));
}

/** Reachability + clock check for the readiness screen. Sends NO credentials: an empty token request / an unauthenticated metadata request only has to be ANSWERED (any status) to prove the route to Google is open. */
export interface Reach { ok: boolean; ms: number; status?: number; skewSeconds?: number; error?: string }
const probe = async (url: string, init: RequestInit): Promise<Reach> => {
  const t0 = performance.now();
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(Math.min(TIMEOUT_MS, 15_000)) }); await res.text().catch(() => '');
    const d = res.headers.get('date'); const skew = d && !Number.isNaN(Date.parse(d)) ? Math.round((Date.now() - Date.parse(d)) / 1000) : undefined;
    return { ok: res.status < 500, ms: Math.round(performance.now() - t0), status: res.status, ...(skew !== undefined ? { skewSeconds: skew } : {}) };
  } catch (e) { return { ok: false, ms: Math.round(performance.now() - t0), error: /timeout|abort/i.test(String(e)) ? 'timeout' : 'unreachable' }; }
};
export const reachToken = () => probe(tokenUrl(), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=probe' });
export const reachSheets = () => probe(`${sheetsBase()}/spreadsheets/poms-connectivity-check`, { method: 'GET' });
