// Device identity, remote-access rules, TOTP second factor, login history and idempotent retries.
// Everything here is enforced on the SERVER. Identity of a device is a random token kept in an HttpOnly cookie (hashed in the database), never the IP address.
// Remote access = the request reached us through `tailscale serve` (loopback socket + Tailscale-User-Login header). LAN listeners never trust that header.
import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { getOrCreateRuntimeSecret } from '../pgStore.ts';
import { q } from '../dms/store.ts';
import { hasPermission } from '../rbac.ts';
import { totpVerify } from './totp.ts';

export type Via = 'local' | 'remote';
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const rid = () => crypto.randomUUID();
const LOOP = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
export const DEVICE_COOKIE = 'poms_dev';

// ----------------------------------------------------------------------------------------------- settings (cached 3 s)
export interface RemoteSettings { enabled: boolean; requireTotp: boolean; requireDeviceApproval: boolean; mode: 'tailscale' }
export interface DevicePolicy { requireApprovalLocal: boolean; alertNewDevice: boolean }
const cache = new Map<string, { at: number; v: any }>();
export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const c = cache.get(key); if (c && Date.now() - c.at < 3000) return c.v as T;
  let v: any = fallback; try { const r = await q<{ value: any }>('SELECT value FROM sys_settings WHERE key = $1', [key]); if (r[0]) v = { ...(fallback as object), ...r[0].value }; } catch { /* table missing before migration */ }
  cache.set(key, { at: Date.now(), v }); return v as T;
}
export async function setSetting(key: string, value: unknown, by: string) {
  await q('INSERT INTO sys_settings (key, value, updated_at, updated_by) VALUES ($1,$2,now(),$3) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by', [key, JSON.stringify(value), by]); cache.delete(key);
}
export const remoteSettings = () => getSetting<RemoteSettings>('remote_access', { enabled: false, requireTotp: true, requireDeviceApproval: true, mode: 'tailscale' });
export const devicePolicy = () => getSetting<DevicePolicy>('device_policy', { requireApprovalLocal: false, alertNewDevice: true });

// ----------------------------------------------------------------------------------------------- origin
// `tailscale serve` forwards to a DEDICATED loopback-only port (the "remote proxy port"). A request is REMOTE because of the port it arrived on, never because of a header a client can leave out:
// Tailscale does not add identity headers for tagged devices, so header-only classification let such a request pass as "local" and skip the second factor and device approval.
let proxyPort = 0; let proxyReady = false;
export const setRemoteProxy = (port: number, ready: boolean) => { proxyPort = port; proxyReady = ready; };
export const remoteProxy = () => ({ port: proxyPort, ready: proxyReady });
const TS_IDENTITY = /^[^\s@<>"'\\]{1,100}@[^\s@<>"'\\]{1,100}$/;
const idHeader = (req: Request | import('node:http').IncomingMessage) => String((req.headers as any)['tailscale-user-login'] ?? '').trim();
/** The identity `tailscale serve` vouches for (e.g. alice@example.com), or '' when it is absent or malformed. Only meaningful on the remote proxy port. */
export const tailscaleLogin = (req: Request | import('node:http').IncomingMessage) => { const v = idHeader(req); return TS_IDENTITY.test(v) ? v : ''; };
/** "remote" = arrived on the loopback remote-proxy port. Safety net for a publication made before the dedicated port existed (still pointing at the main port): loopback + identity header also counts as remote (stricter, never looser).
 *  Everything else — LAN listeners, the main port without the header — is "local". */
export function originOf(req: Request | import('node:http').IncomingMessage): Via {
  const sock = req.socket as import('node:net').Socket | undefined; if (!LOOP.has(String(sock?.remoteAddress ?? ''))) return 'local';
  if (proxyPort > 0 && sock?.localPort === proxyPort) return 'remote';
  return idHeader(req) ? 'remote' : 'local';
}
/** Deny by default: a remote request without a trustworthy identity (tagged device, header missing or forged-looking) never gets further. */
export const remoteIdentityMissing = (req: Request | import('node:http').IncomingMessage) => originOf(req) === 'remote' && !tailscaleLogin(req);
const NO_IDENTITY = { error: 'تعذّر التحقق من هوية الجهاز البعيد (جهاز غير مصرّح به في شبكة Tailscale أو بلا هوية موثوقة). تم رفض الدخول.', code: 'remote_identity_missing' };

/** Blocks everything that arrives through the remote proxy while remote access is switched off (default), and anything without a trusted identity. */
export function remoteGuard() {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (originOf(req) !== 'remote') return next();
    if (remoteIdentityMissing(req)) { res.status(403).json(NO_IDENTITY); return; }
    const s = await remoteSettings();
    if (!s.enabled) { res.status(403).json({ error: 'الوصول من خارج المكتب غير مفعّل. يفعّله مدير النظام من مركز النظام.', code: 'remote_disabled' }); return; }
    next();
  };
}

// ----------------------------------------------------------------------------------------------- devices
const parseCookie = (h?: string) => Object.fromEntries((h ?? '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
const kindOf = (ua: string): 'pc' | 'phone' | 'tablet' | 'other' => /iPad|Tablet/i.test(ua) ? 'tablet' : /Mobile|Android|iPhone/i.test(ua) ? 'phone' : /Windows|Macintosh|Linux|X11|CrOS/i.test(ua) ? 'pc' : 'other';
const nameOf = (ua: string) => { const os = /Windows NT 10|Windows NT 11/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux|X11/.test(ua) ? 'Linux' : 'جهاز'; const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'متصفح'; return `${br} على ${os}`; };
export interface DeviceRow { id: string; employee_id: string; approved: boolean; revoked_at: string | null; name: string; kind: string }

/** Finds (or creates) the device record of this browser for this employee and refreshes its last-seen data. Sets the cookie when a new token is issued. */
export async function identifyDevice(req: Request, res: Response, emp: { id: string; uid: string }, via: Via): Promise<{ device: DeviceRow; isNew: boolean }> {
  const ua = String(req.headers['user-agent'] ?? '').slice(0, 240); const ip = String(req.socket.remoteAddress ?? '').slice(0, 64);
  const tok = parseCookie(req.headers.cookie)[DEVICE_COOKIE]; let isNew = false;
  if (tok && /^[a-f0-9]{48}$/.test(tok)) {
    const r = (await q<DeviceRow>('SELECT id, employee_id, approved, revoked_at, name, kind FROM sys_devices WHERE key_hash = $1', [sha(tok)]))[0];
    if (r && r.employee_id === emp.id) { await q('UPDATE sys_devices SET last_seen = now(), last_ip = $2, last_via = $3, user_agent = $4 WHERE id = $1', [r.id, ip, via, ua]); return { device: r, isNew: false }; }
  }
  const token = crypto.randomBytes(24).toString('hex'); const id = rid(); isNew = true;
  await q('INSERT INTO sys_devices (id, employee_id, employee_uid, key_hash, name, kind, user_agent, last_ip, last_via) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [id, emp.id, emp.uid, sha(token), nameOf(ua), kindOf(ua), ua, ip, via]);
  const secure = req.secure || String(req.headers['x-forwarded-proto'] ?? '') === 'https' || originOf(req) === 'remote';
  const devCookie = `${DEVICE_COOKIE}=${token}; Path=/; Max-Age=${60 * 60 * 24 * 730}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
  // the session cookie is written later with setHeader('Set-Cookie') which would replace ours: keep the device cookie in every later Set-Cookie of this response
  const orig = res.setHeader.bind(res); res.setHeader = ((name: string, value: any) => (String(name).toLowerCase() === 'set-cookie' ? orig(name, [...(Array.isArray(value) ? value : [String(value)]).filter((c: string) => !c.startsWith(`${DEVICE_COOKIE}=`)), devCookie]) : orig(name, value))) as typeof res.setHeader;
  res.setHeader('Set-Cookie', devCookie);
  return { device: { id, employee_id: emp.id, approved: false, revoked_at: null, name: nameOf(ua), kind: kindOf(ua) }, isNew };
}

export async function logLogin(req: Request, p: { username: string; employeeId?: string; deviceId?: string; result: string; detail?: string }) {
  try { await q('INSERT INTO sys_login_log (id, username, employee_id, device_id, ip, via, result, detail) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [rid(), p.username.slice(0, 80), p.employeeId ?? '', p.deviceId ?? '', String(req.socket.remoteAddress ?? '').slice(0, 64), originOf(req), p.result, (p.detail ?? '').slice(0, 300)]); } catch { /* never block a login on logging */ }
}

async function alertAdmins(emp: { fullName: string; username: string }, device: { name: string }, via: Via) {
  try {
    const admins = await q<{ uid: string; full_name: string }>(`SELECT uid, full_name FROM employees WHERE status = 'active' AND (role = 'super_admin')`);
    for (const a of admins) await q(`INSERT INTO notifications (id, recipient_uid, recipient_name, sender_uid, sender_name, category, priority, title, message, target_section) VALUES ($1,$2,$3,'system','النظام','أمان','عاجل',$4,$5,'system')`, [rid(), a.uid, a.full_name, 'جهاز جديد يحاول الدخول', `${emp.fullName} (${emp.username}) من ${device.name} — ${via === 'remote' ? 'من خارج المكتب' : 'من داخل المكتب'}. راجع «الأجهزة والجلسات» في مركز النظام.`]);
  } catch { /* alerts are best effort */ }
}

// ----------------------------------------------------------------------------------------------- TOTP storage
const totpKey = () => crypto.createHash('sha256').update(`poms-totp|${getOrCreateRuntimeSecret('.session_secret', process.env.SESSION_SECRET)}`).digest();
export const encSecret = (s: string) => { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', totpKey(), iv); const e = Buffer.concat([c.update(s, 'utf8'), c.final()]); return `${iv.toString('hex')}.${c.getAuthTag().toString('hex')}.${e.toString('hex')}`; };
export const decSecret = (s: string) => { const [iv, tag, e] = s.split('.'); const d = crypto.createDecipheriv('aes-256-gcm', totpKey(), Buffer.from(iv, 'hex')); d.setAuthTag(Buffer.from(tag, 'hex')); return Buffer.concat([d.update(Buffer.from(e, 'hex')), d.final()]).toString('utf8'); };

/** Checks a 6-digit code (or a one-time recovery code) for the employee; each time-step can only be used once. */
export async function verifyTotpFor(employeeId: string, code: string): Promise<boolean> {
  const r = (await q<{ secret_enc: string; enabled: boolean; last_counter: string; recovery_hashes: string[] }>('SELECT secret_enc, enabled, last_counter, recovery_hashes FROM sys_totp WHERE employee_id = $1', [employeeId]))[0];
  if (!r || !r.enabled) return false; const clean = String(code ?? '').replace(/\s|-/g, '');
  if (/^\d{6}$/.test(clean)) {
    const counter = totpVerify(decSecret(r.secret_enc), clean, Date.now(), 1); if (counter == null || counter <= Number(r.last_counter)) return false;
    const u = await q('UPDATE sys_totp SET last_counter = $2 WHERE employee_id = $1 AND last_counter < $2 RETURNING 1', [employeeId, counter]); return u.length === 1;
  }
  const h = sha(clean.toLowerCase()); if ((r.recovery_hashes ?? []).includes(h)) { await q('UPDATE sys_totp SET recovery_hashes = recovery_hashes - $2 WHERE employee_id = $1', [employeeId, h]); return true; }
  return false;
}
export const hasTotp = async (employeeId: string) => (await q('SELECT 1 FROM sys_totp WHERE employee_id = $1 AND enabled', [employeeId])).length === 1;

// ----------------------------------------------------------------------------------------------- login gate
export interface GateResult { ok: boolean; status?: number; code?: string; error?: string; ctx?: { via: Via; deviceId: string; totp: boolean } }
const remoteFails = new Map<string, { n: number; until: number }>();
/** Called after the password was verified and before the session is issued. */
export async function loginGate(req: Request, res: Response, emp: { id: string; uid: string; username: string; fullName: string; role: string; permissions: string[]; status?: string }, totpCode?: string): Promise<GateResult> {
  const via = originOf(req); const rs = await remoteSettings(); const pol = await devicePolicy();
  const { device, isNew } = await identifyDevice(req, res, emp, via);
  const deny = async (status: number, code: string, error: string, detail = ''): Promise<GateResult> => { await logLogin(req, { username: emp.username, employeeId: emp.id, deviceId: device.id, result: code, detail }); return { ok: false, status, code, error }; };
  if (isNew && pol.alertNewDevice) void alertAdmins(emp, device, via);
  if (device.revoked_at) return deny(403, 'device_revoked', 'تم إلغاء اعتماد هذا الجهاز. تواصل مع مدير النظام.');
  let totpOk = false;
  if (via === 'remote') {
    if (remoteIdentityMissing(req)) return deny(403, NO_IDENTITY.code, NO_IDENTITY.error);
    const key = `${emp.id}|${req.socket.remoteAddress}`; const f = remoteFails.get(key); if (f && f.until > Date.now() && f.n >= 5) return deny(429, 'remote_rate_limited', 'محاولات كثيرة. حاول بعد 15 دقيقة.');
    if (!rs.enabled) return deny(403, 'remote_disabled', 'الوصول من خارج المكتب غير مفعّل.');
    if (!hasPermission(emp as any, 'remote.access')) return deny(403, 'remote_not_allowed', 'حسابك غير مصرح له بالدخول من خارج المكتب.');
    if (rs.requireTotp && !(await hasTotp(emp.id))) return deny(403, 'totp_not_enrolled', 'فعّل المصادقة الثنائية من داخل المكتب أولاً (مركز النظام ← أمان حسابي) ثم أعد المحاولة من الخارج.');
    // device approval is checked BEFORE the code is asked for/consumed, so a pending device never burns a one-time code
    if (rs.requireDeviceApproval && !device.approved) return deny(403, 'device_pending', 'هذا الجهاز جديد وينتظر اعتماد مدير النظام (مركز النظام ← الأجهزة والجلسات).');
    if (rs.requireTotp) {
      if (!totpCode) { await logLogin(req, { username: emp.username, employeeId: emp.id, deviceId: device.id, result: 'totp_required' }); return { ok: false, status: 401, code: 'totp_required', error: 'أدخل رمز المصادقة الثنائية.' }; }
      if (!(await verifyTotpFor(emp.id, totpCode))) { const n = (f && f.until > Date.now() ? f.n : 0) + 1; remoteFails.set(key, { n, until: Date.now() + 15 * 60000 }); return deny(401, 'totp_failed', 'رمز المصادقة الثنائية غير صحيح.'); }
      totpOk = true;
    }
  } else {
    if (pol.requireApprovalLocal && !device.approved) return deny(403, 'device_pending', 'هذا الجهاز ينتظر اعتماد مدير النظام.');
    // someone who enrolled a second factor keeps using it locally only if they send a code; it is never forced inside the office
    if (totpCode && (await hasTotp(emp.id))) totpOk = await verifyTotpFor(emp.id, totpCode);
  }
  await logLogin(req, { username: emp.username, employeeId: emp.id, deviceId: device.id, result: 'ok', detail: device.name });
  remoteFails.delete(`${emp.id}|${req.socket.remoteAddress}`);
  return { ok: true, ctx: { via, deviceId: device.id, totp: totpOk } };
}
export async function bindSession(rawTokenHash: string, ctx: { via: Via; deviceId: string; totp: boolean }) {
  await q('UPDATE sessions SET device_id = $2, via = $3, totp_verified = $4 WHERE token_hash = $1', [rawTokenHash, ctx.deviceId, ctx.via, ctx.totp]);
}

// ----------------------------------------------------------------------------------------------- per-request session check
const sessCache = new Map<string, { at: number; v: { via: Via; device_id: string } | null }>();
/** A session may only be used from the kind of origin it was created on (a token stolen on the LAN is useless through the remote proxy and vice versa),
 *  and a remote session dies when remote access is switched off, the permission is withdrawn or the device is revoked. */
export async function enforceSession(req: Request, sessionId: string, emp: { permissions: string[]; role: string; status?: string }): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const c = sessCache.get(sessionId); let s = c && Date.now() - c.at < 3000 ? c.v : undefined;
  if (s === undefined) { s = (await q<{ via: Via; device_id: string }>('SELECT via, device_id FROM sessions WHERE id = $1', [sessionId]))[0] ?? null; sessCache.set(sessionId, { at: Date.now(), v: s }); }
  if (!s) return { ok: true }; const now = originOf(req);
  if (s.via !== now) return { ok: false, status: 401, error: 'هذه الجلسة لا تصلح لهذا النوع من الاتصال. سجّل الدخول مجدداً.' };
  if (now === 'remote' && remoteIdentityMissing(req)) return { ok: false, status: 403, error: NO_IDENTITY.error };
  if (s.via === 'remote') {
    const rs = await remoteSettings(); if (!rs.enabled || !hasPermission(emp as any, 'remote.access')) return { ok: false, status: 401, error: 'انتهى تصريح الوصول من خارج المكتب.' };
  }
  return { ok: true };
}
export const dropSessionCache = () => sessCache.clear();
export async function revokeSessions(where: string, params: unknown[]) { const r = await q(`UPDATE sessions SET is_revoked = true WHERE NOT is_revoked AND ${where} RETURNING id`, params); sessCache.clear(); return r.length; }

// ----------------------------------------------------------------------------------------------- idempotent retries
const inflight = new Map<string, Promise<void>>();
/** Mutating requests carrying `Idempotency-Key` are executed once per (session, key): a retry after a lost response gets the stored answer instead of creating a duplicate. */
export function idempotency() {
  return async (req: Request, res: Response, next: NextFunction) => {
    const key = String(req.headers['idempotency-key'] ?? '');
    if (!key || !/^[A-Za-z0-9._:-]{8,100}$/.test(key) || !['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) || !req.path.startsWith('/api/')) return next();
    const auth = String(req.headers.authorization ?? ''); const scope = sha(auth || String(req.headers.cookie ?? '') || 'anon').slice(0, 40); const id = `${scope}|${key}`;
    // claim the key synchronously (before any await) so simultaneous duplicates queue behind the first request instead of racing it
    const prev = inflight.get(id); let done: () => void = () => undefined;
    if (!prev) inflight.set(id, new Promise<void>((r) => { done = r; }));
    const release = () => { if (!prev) { inflight.delete(id); done(); } };
    try {
      if (prev) await prev;
      const r = (await q<{ method: string; path: string; status: number; body: string }>('SELECT method, path, status, body FROM sys_idempotency WHERE employee_id = $1 AND key = $2', [scope, key]))[0];
      if (r) { release(); if (r.method !== req.method || r.path !== req.path) { res.status(422).json({ error: 'مفتاح التكرار مستخدم لعملية مختلفة.', code: 'idempotency_conflict' }); return; } res.setHeader('Idempotent-Replay', 'true'); res.status(r.status).type('application/json').send(r.body); return; }
    } catch { release(); return next(); }
    if (prev) { /* the first attempt produced no storable answer (5xx / non-JSON): this request is allowed to try for itself */ inflight.set(id, new Promise<void>((r) => { done = r; })); }
    const chunks: Buffer[] = []; let size = 0; const wr = res.write.bind(res); const en = res.end.bind(res);
    (res as any).write = (c: any, ...a: any[]) => { if (c && size < 262144) { const b = Buffer.isBuffer(c) ? c : Buffer.from(c); size += b.length; chunks.push(b); } return wr(c, ...a); };
    (res as any).end = (c?: any, ...a: any[]) => {
      if (c && typeof c !== 'function' && size < 262144) { const b = Buffer.isBuffer(c) ? c : Buffer.from(c); size += b.length; chunks.push(b); }
      const ok = res.statusCode < 500 && /json/i.test(String(res.getHeader('content-type') ?? '')) && size < 262144;
      const finish = () => { inflight.delete(id); done(); };
      if (ok) void q('INSERT INTO sys_idempotency (employee_id, key, method, path, status, body) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING', [scope, key, req.method, req.path, res.statusCode, Buffer.concat(chunks).toString('utf8')]).catch(() => undefined).finally(finish); else finish();
      return en(c, ...a);
    };
    next();
  };
}
export async function pruneIdempotency() { try { await q(`DELETE FROM sys_idempotency WHERE created_at < now() - interval '24 hours'`); await q(`DELETE FROM sys_login_log WHERE at < now() - interval '400 days'`); } catch { /* ignore */ } }
