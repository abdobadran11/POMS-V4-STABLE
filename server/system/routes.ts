// POMS System Center API: control center, diagnostics, support report, devices & sessions, remote access (Tailscale), two-factor, Update Center.
// Everything is permission-checked here on the server (system.view / system.manage / remote.access); the screens only mirror it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import express, { type Express, type Response } from 'express';
import QRCode from 'qrcode';
import type { ChatContext } from '../chat.ts';
import { appendAuditPg } from '../pgStore.ts';
import { q } from '../dms/store.ts';
import { caInfo, tlsDirPath } from '../network/lan.ts';
import { controlCenter, diagnostics, installErrorCapture, supportReport, tailscaleExe, tailscaleStatus } from './status.ts';
import { describeLow } from './disk.ts';
import { devicePolicy, getSetting, hasTotp, pruneIdempotency, remoteProxy, remoteSettings, revokeSessions, setSetting, decSecret, encSecret, verifyTotpFor, dropSessionCache } from './security.ts';
import { newTotpSecret, otpauthUri, totpVerify } from './totp.ts';
import { applyStaged, checkForUpdate, clearStaged, downloadUpdate, getSchedule, getStaged, hasToken, importUpdateResult, inWindow, lastCheckResult, listReleases, setSchedule, setToken, stagePackage, startUpdateScheduler, updateLog, updateSettings, updatesDir } from './update.ts';
import { versionInfo } from './version.ts';

const run = promisify(execFile);
export const KNOWN_ISSUES = [
  { id: 'ps', title: 'تحذير SmartScreen عند تشغيل المثبّت', body: 'ملفات EXE غير موقّعة بشهادة Authenticode رسمية، فتعرض Windows تحذير «ناشر غير معروف». تحقق من SHA256 ثم اختر «مزيد من المعلومات ← تشغيل على أي حال».' },
  { id: 'cert', title: 'الهاتف يحذّر من الشهادة', body: 'ثبّت شهادة المكتب المحلية مرة واحدة من صفحة /lan-setup وقارن البصمة مع المعروضة في مركز النظام. لا تتجاوز التحذير.' },
  { id: 'port', title: 'المنفذ 3000 أو 5433 مشغول', body: 'برنامج آخر يستخدم المنفذ. أغلقه أو أعد التثبيت واختر منفذاً آخر.' },
  { id: 'remote', title: 'الدخول من الخارج لا يعمل', body: 'تحقق من: تفعيل الوصول عن بُعد، تشغيل Tailscale على السيرفر والجهاز، منح المستخدم صلاحية الدخول من الخارج، تفعيل المصادقة الثنائية من داخل المكتب، واعتماد الجهاز.' },
  { id: 'voice', title: 'البحث الصوتي', body: 'ميزة اختيارية؛ دقتها على اللهجة المصرية محدودة وتحتاج HTTPS ونموذج الصوت. البحث الكتابي يعمل دائماً.' },
  { id: 'edge', title: 'المتصفح', body: 'المتصفح المعتمد هو Google Chrome. المتصفحات الأخرى تعمل يدوياً لكنها غير مختبرة رسمياً.' },
];

export function registerSystemRoutes(app: Express, ctx: ChatContext, o: { port: number }) {
  const { requireAuth, requirePerm } = ctx;
  const ah = (fn: (req: any, res: Response) => Promise<unknown>) => ctx.asyncHandler(async (req, res) => { await fn(req, res); });
  const E = (req: any) => req.employee as { id: string; uid: string; username: string; fullName: string; role: string; permissions: string[] };
  const audit = (req: any, action: string, target: string, details = '') => appendAuditPg({ actorUid: E(req).uid, actorUsername: E(req).username, actorName: E(req).fullName, action, module: 'system', targetType: 'system', targetId: target, details: details.slice(0, 400), ipAddress: ctx.getClientIp(req), userAgent: ctx.getUserAgent(req) }).catch(() => undefined);
  const superOnly = (req: any, res: Response) => { if (E(req).role !== 'super_admin') { res.status(403).json({ error: 'هذا الإجراء لمدير النظام فقط.' }); return false; } return true; };
  const view = [requireAuth, requirePerm('system.view')]; const manage = [requireAuth, requirePerm('system.manage')];
  installErrorCapture();

  // ------------------------------------------------------------------------------------------- public identity (no data): lets a client verify it talks to the right server and whether versions are compatible
  app.get('/api/system/identity', ah(async (_req, res) => {
    const readIdentity = async () => (await q<{ id: string }>(`SELECT value->>'id' AS id FROM sys_settings WHERE key = 'server_identity'`))[0]?.id;
    let id = await readIdentity();
    if (!id) {
      await q(`INSERT INTO sys_settings (key, value) VALUES ('server_identity', jsonb_build_object('id', $1::text))
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value WHERE NULLIF(sys_settings.value->>'id', '') IS NULL`, [crypto.randomUUID()]);
      id = await readIdentity();
    }
    const v = versionInfo(); const office = await getSetting<{ name?: string }>('office', {}); res.set('Cache-Control', 'no-store').json({ product: 'POMS Enterprise', office: String(office.name ?? '').slice(0, 120), serverId: id, version: v.version, minClient: v.minClient, channel: v.channel, caSha256: (caInfo(tlsDirPath()) as any).sha256 ?? '', time: new Date().toISOString() });
  }));
  // the Client installer is served by the main computer itself (no internet needed to equip an employee's PC)
  app.get('/downloads/POMS-Client-Setup.exe', (_req, res) => { const staged = path.resolve(process.cwd(), 'downloads', 'POMS-Client-Setup.exe');
    const f = fs.existsSync(staged) ? staged : path.join(process.env.POMS_ROOT || path.resolve(process.cwd(), '..'), 'downloads', 'POMS-Client-Setup.exe'); if (!fs.existsSync(f)) { res.status(404).type('text/plain; charset=utf-8').send('مثبّت العميل غير موجود على هذا السيرفر.'); return; } res.download(f); });

  // ------------------------------------------------------------------------------------------- control center / diagnostics / support
  app.get('/api/system/overview', ...view, ah(async (_req, res) => { res.set('Cache-Control', 'no-store').json(await controlCenter(o.port)); }));
  app.get('/api/system/diagnostics', ...view, ah(async (req, res) => { res.set('Cache-Control', 'no-store').json(await diagnostics({ port: o.port, userAgent: String(req.headers['user-agent'] ?? ''), clientVersion: typeof req.query.client === 'string' ? req.query.client.slice(0, 40) : undefined })); }));
  app.post('/api/system/support-report', ...view, ah(async (req, res) => {
    const r = await supportReport({ port: o.port, userAgent: String(req.headers['user-agent'] ?? '') }); await audit(req, 'إنشاء تقرير تشخيص', 'support-report');
    res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="poms-diagnostics-${new Date().toISOString().slice(0, 10)}.json"`, 'Cache-Control': 'no-store' }).send(JSON.stringify(r, null, 2));
  }));
  app.get('/api/system/known-issues', ...view, (_req, res) => { res.json({ issues: KNOWN_ISSUES, version: versionInfo() }); });

  // ------------------------------------------------------------------------------------------- devices, sessions, login history
  app.get('/api/system/devices', ...manage, ah(async (_req, res) => {
    const rows = await q(`SELECT d.id, d.name, d.kind, d.employee_id AS "employeeId", e.full_name AS "fullName", e.username, d.first_seen AS "firstSeen", d.last_seen AS "lastSeen", d.last_ip AS "lastIp", d.last_via AS "via", d.approved, d.approved_by AS "approvedBy", d.revoked_at AS "revokedAt",
        (SELECT count(*) FROM sessions s WHERE s.device_id = d.id AND NOT s.is_revoked AND s.expires_at > now())::int AS "activeSessions",
        (SELECT max(s.last_active_at) FROM sessions s WHERE s.device_id = d.id AND NOT s.is_revoked AND s.expires_at > now()) AS "sessionActiveAt"
      FROM sys_devices d JOIN employees e ON e.id = d.employee_id ORDER BY d.last_seen DESC LIMIT 300`);
    const sessions = await q(`SELECT s.id, s.employee_uid AS "employeeUid", e.full_name AS "fullName", s.device_id AS "deviceId", s.device_name AS "deviceName", s.via, s.ip_address AS ip, s.last_active_at AS "lastActiveAt", s.created_at AS "createdAt", s.totp_verified AS "totp"
      FROM sessions s JOIN employees e ON e.id = s.employee_id WHERE NOT s.is_revoked AND s.expires_at > now() ORDER BY s.last_active_at DESC LIMIT 200`);
    res.json({ devices: rows, sessions, policy: await devicePolicy() });
  }));
  app.post('/api/system/devices/:id/approve', ...manage, ah(async (req, res) => { const r = await q(`UPDATE sys_devices SET approved = true, approved_by = $2, approved_at = now(), revoked_at = NULL, revoked_by = '' WHERE id = $1 RETURNING name`, [req.params.id, E(req).fullName]); if (!r[0]) return res.status(404).json({ error: 'الجهاز غير موجود.' }); await audit(req, 'اعتماد جهاز', req.params.id, r[0].name); res.json({ ok: true }); }));
  app.post('/api/system/devices/:id/revoke', ...manage, ah(async (req, res) => { const r = await q(`UPDATE sys_devices SET approved = false, revoked_at = now(), revoked_by = $2 WHERE id = $1 RETURNING name`, [req.params.id, E(req).fullName]); if (!r[0]) return res.status(404).json({ error: 'الجهاز غير موجود.' }); const n = await revokeSessions('device_id = $1', [req.params.id]); await audit(req, 'إلغاء اعتماد جهاز', req.params.id, `${r[0].name} · جلسات أُنهيت: ${n}`); res.json({ ok: true, sessionsEnded: n }); }));
  app.post('/api/system/sessions/:id/terminate', ...manage, ah(async (req, res) => { const n = await revokeSessions('id = $1', [req.params.id]); if (!n) return res.status(404).json({ error: 'الجلسة غير موجودة أو منتهية.' }); await audit(req, 'إنهاء جلسة', req.params.id); res.json({ ok: true }); }));
  app.post('/api/system/sessions/terminate-remote', ...manage, ah(async (req, res) => { const n = await revokeSessions(`via = 'remote'`, []); await audit(req, 'إنهاء كل الجلسات البعيدة', 'remote', `${n}`); res.json({ ok: true, ended: n }); }));
  app.get('/api/system/login-log', ...manage, ah(async (req, res) => { const only = req.query.failed === '1'; res.json({ rows: await q(`SELECT l.id, l.at, l.username, l.ip, l.via, l.result, l.detail, d.name AS "deviceName" FROM sys_login_log l LEFT JOIN sys_devices d ON d.id = l.device_id ${only ? `WHERE l.result <> 'ok'` : ''} ORDER BY l.at DESC LIMIT 200`) }); }));
  app.put('/api/system/device-policy', ...manage, ah(async (req, res) => { const b = req.body ?? {}; await setSetting('device_policy', { requireApprovalLocal: !!b.requireApprovalLocal, alertNewDevice: b.alertNewDevice !== false }, E(req).uid); await audit(req, 'تعديل سياسة الأجهزة', 'device_policy', JSON.stringify(b).slice(0, 120)); res.json({ ok: true }); }));

  app.get('/api/system/employees', ...manage, ah(async (_req, res) => { res.json({ employees: (await q(`SELECT id, full_name AS "fullName", username, role, permissions FROM employees WHERE status = 'active' ORDER BY full_name`)) }); }));
  // ------------------------------------------------------------------------------------------- remote access (Tailscale). Off by default. Second factor + approved device are NOT optional while it is on.
  const serveApply = async (enable: boolean) => {
    const ts = await tailscaleStatus(); if (!ts.installed) return { ok: false, note: 'Tailscale غير مثبت على السيرفر.' };
    try {
      if (enable) { const rp = remoteProxy(); if (!rp.ready) return { ok: false, note: `منفذ الإدارة عن بُعد (127.0.0.1:${rp.port || '؟'}) غير جاهز على هذا الخادم، فلا يمكن تفعيل الوصول عن بُعد. أعد تشغيل الخادم أو حرّر المنفذ.` }; if (ts.state !== 'Running') return { ok: false, note: `Tailscale غير متصل (الحالة: ${ts.state}). سجّل الدخول في تطبيق Tailscale ثم أعد المحاولة.` }; await run(tailscaleExe(), ['serve', '--bg', '--https=443', `http://127.0.0.1:${rp.port}`], { timeout: 25000, windowsHide: true }); return { ok: true, note: 'تم نشر النظام داخل شبكتك الخاصة فقط (ليس على الإنترنت العام).' }; }
      await run(tailscaleExe(), ['serve', 'reset'], { timeout: 15000, windowsHide: true }); return { ok: true, note: 'أُوقف النشر عبر Tailscale.' };
    } catch (e: any) { return { ok: false, note: `تعذر تنفيذ أمر Tailscale: ${String(e?.stderr || e?.message || e).slice(0, 200)}. تأكد من تفعيل HTTPS Certificates في لوحة Tailscale.` }; }
  };
  app.get('/api/remote/status', ...manage, ah(async (_req, res) => {
    const rs = await remoteSettings(); const ts = await tailscaleStatus();
    const users = await q(`SELECT e.id, e.full_name AS "fullName", e.username, e.role, e.permissions, (t.enabled IS TRUE) AS "totp" FROM employees e LEFT JOIN sys_totp t ON t.employee_id = e.id WHERE e.status = 'active' ORDER BY e.full_name`);
    const allowed = users.filter((u: any) => u.role === 'super_admin' || (u.permissions ?? []).includes('remote.access')).map((u: any) => ({ id: u.id, fullName: u.fullName, username: u.username, totp: u.totp }));
    res.json({ settings: { enabled: rs.enabled, requireTotp: true, requireDeviceApproval: true }, tailscale: ts, url: ts.dnsName ? `https://${ts.dnsName}` : '', allowedUsers: allowed, remoteSessions: (await q(`SELECT count(*)::int AS n FROM sessions WHERE via = 'remote' AND NOT is_revoked AND expires_at > now()`))[0].n, failed24h: (await q(`SELECT count(*)::int AS n FROM sys_login_log WHERE via = 'remote' AND result <> 'ok' AND at > now() - interval '24 hours'`))[0].n });
  }));
  app.put('/api/remote/settings', ...manage, ah(async (req, res) => {
    if (!superOnly(req, res)) return; const enable = !!req.body?.enabled; let note = '';
    if (enable) { const ts = await tailscaleStatus(); if (!ts.installed || ts.state !== 'Running') return res.status(409).json({ error: ts.installed ? `Tailscale غير متصل (${ts.state}). أكمل معالج الإعداد أولاً.` : 'Tailscale غير مثبت على السيرفر. أكمل معالج الإعداد أولاً.', code: 'tailscale_not_ready' }); }
    await setSetting('remote_access', { enabled: enable, requireTotp: true, requireDeviceApproval: true, mode: 'tailscale' }, E(req).uid);
    if (enable) { const r = await serveApply(true); note = r.note; if (!r.ok) { await setSetting('remote_access', { enabled: false, requireTotp: true, requireDeviceApproval: true, mode: 'tailscale' }, E(req).uid); return res.status(502).json({ error: r.note }); } }
    else { const n = await revokeSessions(`via = 'remote'`, []); const r = await serveApply(false); note = `${r.note} · جلسات بعيدة أُنهيت: ${n}`; }
    dropSessionCache(); await audit(req, enable ? 'تفعيل الوصول من خارج المكتب' : 'تعطيل الوصول من خارج المكتب', 'remote_access', note); res.json({ ok: true, note });
  }));
  app.post('/api/remote/users/:id', ...manage, ah(async (req, res) => { // grant / withdraw the remote.access permission of one employee
    if (!superOnly(req, res)) return; const grant = !!req.body?.allow; const r = (await q<{ permissions: string[]; uid: string; full_name: string; role: string }>('SELECT permissions, uid, full_name, role FROM employees WHERE id = $1', [req.params.id]))[0]; if (!r) return res.status(404).json({ error: 'الموظف غير موجود.' });
    const set = new Set(r.permissions ?? []); if (grant) set.add('remote.access'); else set.delete('remote.access'); await q('UPDATE employees SET permissions = $2::jsonb, updated_at = now() WHERE id = $1', [req.params.id, JSON.stringify([...set])]);
    if (!grant) { const n = await revokeSessions(`employee_id = $1 AND via = 'remote'`, [req.params.id]); void n; } await audit(req, grant ? 'منح صلاحية الدخول من الخارج' : 'سحب صلاحية الدخول من الخارج', req.params.id, r.full_name); res.json({ ok: true });
  }));

  // ------------------------------------------------------------------------------------------- remote technical support: explicit, time-limited, revocable, audited. No hidden account, no standing access.
  interface Grant { employeeId: string; name: string; until: string; addedPermission: boolean; by: string; at: string }
  const grants = async () => (await getSetting<{ list?: Grant[] }>('support_grants', {})).list ?? [];
  const saveGrants = (list: Grant[], by: string) => setSetting('support_grants', { list }, by);
  const endGrant = async (g: Grant, by: string) => { if (g.addedPermission) { const r = (await q<{ permissions: string[] }>('SELECT permissions FROM employees WHERE id = $1', [g.employeeId]))[0]; if (r) await q('UPDATE employees SET permissions = $2::jsonb, updated_at = now() WHERE id = $1', [g.employeeId, JSON.stringify((r.permissions ?? []).filter((p) => p !== 'remote.access'))]); } await revokeSessions(`employee_id = $1 AND via = 'remote'`, [g.employeeId]); void by; };
  app.get('/api/system/support-grants', ...manage, ah(async (_req, res) => { res.json({ grants: (await grants()).filter((g) => new Date(g.until).getTime() > Date.now()) }); }));
  app.post('/api/system/support-grants', ...manage, ah(async (req, res) => {
    if (!superOnly(req, res)) return; const hours = Math.round(Number(req.body?.hours)); if (!Number.isFinite(hours) || hours < 1 || hours > 72) return res.status(400).json({ error: 'المدة من ساعة إلى 72 ساعة.' });
    const emp = (await q<{ id: string; full_name: string; permissions: string[]; status: string }>('SELECT id, full_name, permissions, status FROM employees WHERE id = $1', [req.body?.employeeId]))[0]; if (!emp || emp.status !== 'active') return res.status(404).json({ error: 'الحساب غير موجود أو غير نشط.' });
    const had = (emp.permissions ?? []).includes('remote.access'); if (!had) await q('UPDATE employees SET permissions = $2::jsonb, updated_at = now() WHERE id = $1', [emp.id, JSON.stringify([...(emp.permissions ?? []), 'remote.access'])]);
    const list = (await grants()).filter((g) => g.employeeId !== emp.id); const g: Grant = { employeeId: emp.id, name: emp.full_name, until: new Date(Date.now() + hours * 3600e3).toISOString(), addedPermission: !had, by: E(req).fullName, at: new Date().toISOString() }; await saveGrants([...list, g], E(req).uid);
    await audit(req, 'منح دعم فني عن بُعد مؤقت', emp.id, `${emp.full_name} · ${hours} ساعة`); res.json({ ok: true, grant: g });
  }));
  app.delete('/api/system/support-grants/:employeeId', ...manage, ah(async (req, res) => { if (!superOnly(req, res)) return; const all = await grants(); const g = all.find((x) => x.employeeId === req.params.employeeId); if (!g) return res.status(404).json({ error: 'لا يوجد تصريح دعم لهذا الحساب.' }); await endGrant(g, E(req).uid); await saveGrants(all.filter((x) => x !== g), E(req).uid); await audit(req, 'إلغاء تصريح الدعم الفني عن بُعد', g.employeeId, g.name); res.json({ ok: true }); }));
  const expiry = setInterval(async () => { try { const all = await grants(); const dead = all.filter((g) => new Date(g.until).getTime() <= Date.now()); if (!dead.length) return; for (const g of dead) { await endGrant(g, 'system'); await appendAuditPg({ actorUid: 'system', actorUsername: 'system', actorName: 'النظام', action: 'انتهاء تصريح الدعم الفني عن بُعد', module: 'system', targetType: 'system', targetId: g.employeeId, details: g.name, ipAddress: '', userAgent: '' }).catch(() => undefined); } await saveGrants(all.filter((g) => !dead.includes(g)), 'system'); } catch { /* next tick */ } }, Number(process.env.POMS_SUPPORT_EXPIRY_MS) || 30000); expiry.unref();

  // ------------------------------------------------------------------------------------------- two-factor (TOTP)
  app.get('/api/me/2fa', requireAuth, ah(async (req, res) => { const r = (await q<{ enabled: boolean; confirmed_at: string }>('SELECT enabled, confirmed_at FROM sys_totp WHERE employee_id = $1', [E(req).id]))[0]; res.json({ enabled: !!r?.enabled, since: r?.confirmed_at ?? null, remoteAllowed: E(req).role === 'super_admin' || E(req).permissions.includes('remote.access') }); }));
  app.post('/api/me/2fa/setup', requireAuth, ah(async (req, res) => {
    if (await hasTotp(E(req).id)) return res.status(409).json({ error: 'المصادقة الثنائية مفعّلة بالفعل. عطّلها أولاً لإعادة الإعداد.' });
    const secret = newTotpSecret(); await q(`INSERT INTO sys_totp (employee_id, secret_enc, enabled) VALUES ($1,$2,false) ON CONFLICT (employee_id) DO UPDATE SET secret_enc = EXCLUDED.secret_enc, enabled = false, recovery_hashes = '[]'::jsonb, last_counter = 0`, [E(req).id, encSecret(secret)]);
    const uri = otpauthUri(secret, E(req).username); res.json({ secret, uri, qr: await QRCode.toDataURL(uri, { margin: 2, width: 220 }) });
  }));
  app.post('/api/me/2fa/confirm', requireAuth, ah(async (req, res) => {
    const r = (await q<{ secret_enc: string; enabled: boolean }>('SELECT secret_enc, enabled FROM sys_totp WHERE employee_id = $1', [E(req).id]))[0]; if (!r || r.enabled) return res.status(409).json({ error: 'ابدأ الإعداد أولاً.' });
    const counter = totpVerify(decSecret(r.secret_enc), String(req.body?.code ?? '').replace(/\s/g, ''), Date.now(), 1); if (counter == null) return res.status(400).json({ error: 'الرمز غير صحيح. تأكد من ساعة الهاتف وأعد المحاولة.' });
    const codes = Array.from({ length: 8 }, () => crypto.randomBytes(5).toString('hex')); await q(`UPDATE sys_totp SET enabled = true, confirmed_at = now(), last_counter = $2, recovery_hashes = $3 WHERE employee_id = $1`, [E(req).id, counter, JSON.stringify(codes.map((c) => crypto.createHash('sha256').update(c).digest('hex')))]);
    await audit(req, 'تفعيل المصادقة الثنائية', E(req).uid); res.json({ ok: true, recoveryCodes: codes });
  }));
  app.post('/api/me/2fa/disable', requireAuth, ah(async (req, res) => { if (!(await verifyTotpFor(E(req).id, String(req.body?.code ?? '')))) return res.status(400).json({ error: 'أدخل رمزاً صحيحاً لتعطيل المصادقة الثنائية.' }); await q('DELETE FROM sys_totp WHERE employee_id = $1', [E(req).id]); await revokeSessions(`employee_id = $1 AND via = 'remote'`, [E(req).id]); await audit(req, 'تعطيل المصادقة الثنائية', E(req).uid); res.json({ ok: true }); }));
  app.post('/api/system/users/:id/2fa/reset', ...manage, ah(async (req, res) => { if (!superOnly(req, res)) return; await q('DELETE FROM sys_totp WHERE employee_id = $1', [req.params.id]); const n = await revokeSessions(`employee_id = $1 AND via = 'remote'`, [req.params.id]); await audit(req, 'إعادة ضبط المصادقة الثنائية لموظف', req.params.id, `جلسات بعيدة أُنهيت: ${n}`); res.json({ ok: true }); }));

  // ------------------------------------------------------------------------------------------- Update Center
  app.get('/api/update/status', ...manage, ah(async (_req, res) => {
    const v = versionInfo(); const st = getStaged(); const sch = await getSchedule();
    res.json({ current: v, settings: await updateSettings(), tokenSet: await hasToken(), staged: st, schedule: sch.runAt ? sch : null, lastCheck: lastCheckResult(), log: await updateLog(), updatesDir: updatesDir() });
  }));
  app.put('/api/update/settings', ...manage, ah(async (req, res) => { if (!superOnly(req, res)) return; const b = req.body ?? {}; const repo = String(b.repo ?? '').trim(); if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) return res.status(400).json({ error: 'اسم المستودع غير صالح (owner/name).' }); await setSetting('update', { repo, channel: b.channel === 'stable' ? 'stable' : 'prerelease', autoCheck: !!b.autoCheck, windowStart: /^\d\d:\d\d$/.test(b.windowStart) ? b.windowStart : '01:00', windowEnd: /^\d\d:\d\d$/.test(b.windowEnd) ? b.windowEnd : '05:00' }, E(req).uid); await audit(req, 'تعديل إعدادات التحديث', 'update', repo); res.json({ ok: true }); }));
  app.put('/api/update/token', ...manage, ah(async (req, res) => { if (!superOnly(req, res)) return; const t = String(req.body?.token ?? '').trim(); if (t && !/^[A-Za-z0-9_\-]{20,255}$/.test(t)) return res.status(400).json({ error: 'صيغة الرمز غير صحيحة.' }); await setToken(t, E(req).uid); await audit(req, t ? 'حفظ رمز وصول التحديثات' : 'حذف رمز وصول التحديثات', 'update_token'); res.json({ ok: true, tokenSet: !!t }); }));
  app.post('/api/update/check', ...manage, ah(async (req, res) => { const r = await checkForUpdate(); await audit(req, 'التحقق من التحديثات', 'update', r.available ? `متاح ${r.version}` : r.error ?? 'لا يوجد'); res.json(r); }));
  app.get('/api/update/releases', ...manage, ah(async (_req, res) => { res.json(await listReleases()); }));
  app.post('/api/update/download', ...manage, ah(async (req, res) => { const tag = typeof req.body?.tag === 'string' ? req.body.tag.trim() : ''; if (tag && !/^v?\d+\.\d+\.\d+[0-9A-Za-z.+-]{0,40}$/.test(tag)) return res.status(400).json({ error: 'رقم إصدار غير صالح.' }); const a = tag ? await checkForUpdate(tag) : (lastCheckResult() ?? (await checkForUpdate())); if (!a.available) return res.status(404).json({ error: a.error ?? 'لا يوجد تحديث متاح.' }); const r = await downloadUpdate(a); await audit(req, r.ok ? 'تنزيل تحديث والتحقق منه' : 'فشل تنزيل التحديث', a.version ?? '', r.errors.join(' | ')); res.status(r.ok ? 200 : 422).json(r.ok ? r : { ...r, error: r.errors.join(' — ') }); }));
  app.post('/api/update/stage-upload', ...manage, express.raw({ type: () => true, limit: '600mb' }), ah(async (req, res) => {
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0); if (buf.length < 100) return res.status(400).json({ error: 'لم يصل ملف.' });
    fs.mkdirSync(updatesDir(), { recursive: true }); const tmp = path.join(updatesDir(), `upload-${crypto.randomBytes(4).toString('hex')}.part`); fs.writeFileSync(tmp, buf);
    const r = await stagePackage(tmp, 'file'); try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ } await audit(req, r.ok ? 'رفع حزمة تحديث محلية' : 'رفض حزمة تحديث محلية', r.staged?.version ?? '', r.errors.join(' | ')); res.status(r.ok ? 200 : 422).json(r.ok ? r : { ...r, error: r.errors.join(' — ') });
  }));
  app.post('/api/update/stage-path', ...manage, ah(async (req, res) => { // a package on a USB stick / folder of the server machine
    const p = String(req.body?.path ?? '').trim(); if (!p || !/\.zip$/i.test(p) || !path.isAbsolute(p)) return res.status(400).json({ error: 'أدخل المسار الكامل لملف التحديث (.zip).' });
    if (!fs.existsSync(p)) return res.status(404).json({ error: 'الملف غير موجود على هذا الكمبيوتر.' });
    const r = await stagePackage(p, 'usb', undefined); await audit(req, r.ok ? 'تجهيز حزمة تحديث من فلاشة/مجلد' : 'رفض حزمة تحديث من فلاشة/مجلد', r.staged?.version ?? '', r.errors.join(' | ')); res.status(r.ok ? 200 : 422).json(r.ok ? r : { ...r, error: r.errors.join(' — ') });
  }));
  app.delete('/api/update/staged', ...manage, ah(async (req, res) => { clearStaged(); await audit(req, 'حذف حزمة التحديث الجاهزة', 'update'); res.json({ ok: true }); }));
  app.post('/api/update/apply', ...manage, ah(async (req, res) => {
    if (!superOnly(req, res)) return; const st = getStaged(); if (!st) return res.status(404).json({ error: 'لا توجد حزمة جاهزة.' }); if (req.body?.version !== st.version) return res.status(409).json({ error: 'الإصدار المطلوب لا يطابق الحزمة الجاهزة.' });
    const r = await applyStaged({ uid: E(req).uid, fullName: E(req).fullName }); await audit(req, r.ok ? 'بدء تثبيت تحديث' : 'تعذر بدء التحديث', st.version, r.error ?? `نسخة احتياطية ${r.backupId}`); res.status(r.ok ? 202 : 409).json(r);
  }));
  app.post('/api/update/schedule', ...manage, ah(async (req, res) => {
    if (!superOnly(req, res)) return; const st = getStaged(); if (!st) return res.status(404).json({ error: 'جهّز الحزمة أولاً.' }); const at = new Date(String(req.body?.at ?? '')); if (Number.isNaN(at.getTime()) || at.getTime() < Date.now() + 60000) return res.status(400).json({ error: 'اختر وقتاً في المستقبل.' });
    const s = await updateSettings(); if (!inWindow(s.windowStart, s.windowEnd, at) && !req.body?.outsideWindow) return res.status(409).json({ error: `الوقت خارج نافذة الصيانة (${s.windowStart}–${s.windowEnd}). أكّد للمتابعة.`, code: 'outside_window' });
    await setSchedule({ version: st.version, runAt: at.toISOString(), by: E(req).fullName }, E(req).uid); await audit(req, 'جدولة تحديث', st.version, at.toISOString()); res.json({ ok: true, runAt: at.toISOString() });
  }));
  app.delete('/api/update/schedule', ...manage, ah(async (req, res) => { await setSchedule(null, E(req).uid); await audit(req, 'إلغاء جدولة التحديث', 'update'); res.json({ ok: true }); }));
  app.get('/api/update/log', ...manage, ah(async (_req, res) => { res.json({ rows: await updateLog() }); }));

  // ------------------------------------------------------------------------------------------- low-disk alert: the administrators get ONE notification per day while free space is low
  const lastLow = new Map<string, number>(); const lowWatch = setInterval(async () => { try { const c = await controlCenter(o.port); const due = c.storage.volumes.filter((v) => v.low && Date.now() - (lastLow.get(v.id) ?? 0) >= 24 * 3600e3); if (!due.length) return; const admins = await q<{ uid: string; full_name: string }>(`SELECT uid, full_name FROM employees WHERE status = 'active' AND role = 'super_admin'`); for (const v of due) { lastLow.set(v.id, Date.now()); for (const a of admins) await q(`INSERT INTO notifications (id, recipient_uid, recipient_name, sender_uid, sender_name, category, priority, title, message, target_section) VALUES ($1,$2,$3,'system','النظام','نظام','عاجل',$4,$5,'system')`, [crypto.randomUUID(), a.uid, a.full_name, v.id === 'backups' ? 'مساحة قرص النسخ الاحتياطية منخفضة' : 'مساحة التخزين منخفضة', describeLow(v)]); } } catch { /* next tick */ } }, Number(process.env.POMS_LOWSPACE_CHECK_MS) || 30 * 60000); lowWatch.unref();
  // ------------------------------------------------------------------------------------------- background housekeeping
  setTimeout(() => void importUpdateResult(), 4000).unref(); startUpdateScheduler((m) => console.log(m));
  const t = setInterval(() => void pruneIdempotency(), 6 * 3600 * 1000); t.unref(); setTimeout(() => void pruneIdempotency(), 60000).unref();
}
