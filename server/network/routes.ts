// Network (LAN mode) API. Status for the QR code is available to any signed-in user; changing the mode, the device list and the certificate are admin-only
// (settings.manage). /poms-ca.crt and /lan-setup are public on purpose: a phone needs them BEFORE it can trust the HTTPS address (the CA certificate is public;
// its private key never leaves the server). The CA fingerprint is shown to the admin so it can be compared on the phone.
import fs from 'node:fs';
import type { Express, Response } from 'express';
import type { ChatContext } from '../chat.ts';
import { appendAuditPg } from '../pgStore.ts';
import { q, type Emp } from '../dms/store.ts';
import { caInfo, ensureCerts, getLanController, lanAddresses, tlsPaths } from './lan.ts';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export function registerNetworkRoutes(app: Express, ctx: ChatContext, o: { tlsDir: string; port: number; httpsPort: number }) {
  const { requireAuth, requirePerm } = ctx;
  const ah = (fn: (req: any, res: Response) => Promise<unknown>) => ctx.asyncHandler(async (req, res) => { await fn(req, res); });
  const idle = async () => ({ mode: 'isolated', lanEnabled: false, httpsEnabled: true, httpsReady: false, tlsError: '', port: o.port, httpsPort: o.httpsPort, interfaces: [], errors: {}, ca: caInfo(o.tlsDir), cert: { present: false }, dbExposed: false, openHost: false });

  app.get('/poms-ca.crt', (_req, res) => {
    const f = tlsPaths(o.tlsDir).ca; if (!fs.existsSync(f)) return void res.status(404).type('text/plain').send('no CA yet');
    res.setHeader('Content-Type', 'application/x-x509-ca-cert'); res.setHeader('Content-Disposition', 'attachment; filename="poms-local-ca.crt"'); res.setHeader('Cache-Control', 'no-store'); res.send(fs.readFileSync(f));
  });
  app.get('/lan-setup', (req, res) => { // steps for a phone/PC that has not trusted the local CA yet (static, no data)
    const ca = caInfo(o.tlsDir); const host = String(req.headers.host ?? '').replace(/:\d+$/, '').replace(/[^0-9.a-z-]/gi, ''); const https = `https://${host}:${o.httpsPort}`;
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
    res.type('html').send(`<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>اتصال آمن بـ POMS</title>
<body style="font-family:system-ui,Tahoma;max-width:560px;margin:24px auto;padding:0 16px;line-height:1.9"><h2>اتصال آمن بنظام POMS</h2>
<p>لفتح البرنامج بأمان (ولتشغيل الميكروفون) ثبّت شهادة المكتب المحلية مرة واحدة على هذا الجهاز:</p>
<ol><li><a href="/poms-ca.crt" download>نزّل شهادة المكتب (poms-local-ca.crt)</a></li>
<li><b>أندرويد:</b> الإعدادات ← الأمان ← التشفير وبيانات الاعتماد ← تثبيت شهادة ← شهادة CA ← اختر الملف.<br><b>آيفون:</b> افتح الملف ← تثبيت، ثم الإعدادات ← عام ← حول ← إعدادات الثقة بالشهادات ← فعّل POMS Local CA.<br><b>ويندوز:</b> انقر مرتين ← تثبيت ← الجهاز المحلي ← مخزن «الجذر الموثوق».</li>
<li>${ca.present ? `تأكد أن بصمة الشهادة تطابق المعروضة عند مسؤول النظام:<br><code dir="ltr" style="word-break:break-all;font-size:12px">${esc(ca.sha256)}</code>` : 'الشهادة غير مُنشأة بعد؛ اطلب من مسؤول النظام تفعيل HTTPS.'}</li>
<li><a href="${esc(https)}">افتح البرنامج الآمن</a></li></ol>
<p style="color:#555;font-size:13px">الشهادة مقيّدة تقنياً بعناوين الشبكة الخاصة فقط، ولا تصلح لانتحال مواقع الإنترنت.</p></body></html>`);
  });

  app.get('/api/network/status', requireAuth, ah(async (_req, res) => { const c = getLanController(); res.json(c ? await c.status() : await idle()); }));
  app.put('/api/network/settings', requireAuth, requirePerm('settings.manage'), ah(async (req, res) => {
    const b = req.body ?? {}; const e = req.employee as Emp & { username?: string; fullName?: string };
    const lan = typeof b.lanEnabled === 'boolean' ? b.lanEnabled : null; const https = typeof b.httpsEnabled === 'boolean' ? b.httpsEnabled : null;
    if (lan === null && https === null) return res.status(400).json({ error: 'لا توجد إعدادات للحفظ' });
    await q('UPDATE network_settings SET lan_enabled = COALESCE($1, lan_enabled), https_enabled = COALESCE($2, https_enabled), updated_by = $3, updated_at = now() WHERE id = 1', [lan, https, e.uid]);
    await appendAuditPg({ actorUid: e.uid, actorUsername: e.username ?? '', actorName: e.fullName ?? '', action: 'تغيير إعدادات الشبكة المحلية', module: 'system', targetType: 'network', targetId: 'lan', details: JSON.stringify({ lanEnabled: lan, httpsEnabled: https }), ipAddress: req.socket.remoteAddress ?? '', userAgent: String(req.headers['user-agent'] ?? '') });
    const c = getLanController(); if (c) { await c.reconcile(); res.json(await c.status()); } else res.json(await idle());
  }));
  app.post('/api/network/regenerate-cert', requireAuth, requirePerm('settings.manage'), ah(async (req, res) => { // re-issue the server certificate (the CA stays, so devices keep trusting it)
    const r = await ensureCerts(o.tlsDir, lanAddresses().map((a) => a.address), true); const c = getLanController(); if (c) await c.reconcile();
    await appendAuditPg({ actorUid: req.employee.uid, actorUsername: req.employee.username ?? '', actorName: req.employee.fullName ?? '', action: 'تجديد شهادة HTTPS المحلية', module: 'system', targetType: 'network', targetId: 'cert', details: r.ok ? 'ok' : String(r.error), ipAddress: req.socket.remoteAddress ?? '', userAgent: String(req.headers['user-agent'] ?? '') });
    res.status(r.ok ? 200 : 500).json({ ok: r.ok, error: r.error });
  }));
  app.get('/api/network/devices', requireAuth, requirePerm('settings.manage'), ah(async (_req, res) => { // signed-in sessions (who, from which device and address); revoke with POST /api/sessions/:id/revoke
    const rows = await q(`SELECT s.id, s.employee_uid AS "employeeUid", e.full_name AS "fullName", s.device_name AS "deviceName", s.user_agent AS "userAgent", s.ip_address AS "ip", s.last_active_at AS "lastActiveAt", s.created_at AS "createdAt"
      FROM sessions s JOIN employees e ON e.id = s.employee_id WHERE NOT s.is_revoked AND s.expires_at > now() ORDER BY s.last_active_at DESC LIMIT 200`);
    const now = Date.now(); res.json({ devices: rows.map((r: any) => ({ ...r, online: now - new Date(r.lastActiveAt).getTime() < 10 * 60000, local: /^(::1|127\.|::ffff:127\.)/.test(r.ip) })) });
  }));
}
