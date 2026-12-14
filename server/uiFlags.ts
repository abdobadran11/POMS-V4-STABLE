// Interface switches for the whole office (kept in sys_settings, key "ui_flags"; no migration). Today: showLegacyUi, default OFF — the older screens stay in the code and the database, they are only hidden from menus and tabs.
// Everyone signed in may READ it (the screens need it to decide what to draw); only the system administrator changes it, and every change is audited.
import type { Express } from 'express';
import { appendAuditPg } from './pgStore.ts';
import { getSetting, setSetting } from './system/security.ts';
import type { ChatContext } from './chat.ts';

export interface UiFlags { showLegacyUi: boolean }
const DEFAULTS: UiFlags = { showLegacyUi: false };
export const readUiFlags = async (): Promise<UiFlags> => { const v = await getSetting<UiFlags>('ui_flags', DEFAULTS); return { showLegacyUi: v.showLegacyUi === true }; };

export function registerUiFlagRoutes(app: Express, ctx: ChatContext) {
  const { requireAuth, asyncHandler } = ctx;
  app.get('/api/ui-flags', requireAuth, asyncHandler(async (_req, res) => { res.json(await readUiFlags()); }));
  app.put('/api/ui-flags', requireAuth, asyncHandler(async (req, res) => {
    const me = req.employee!;
    if (me.role !== 'super_admin') { res.status(403).json({ error: 'تغيير هذا الإعداد لمدير النظام فقط.' }); return; }
    const body = req.body as { showLegacyUi?: unknown };
    if (typeof body?.showLegacyUi !== 'boolean') { res.status(400).json({ error: 'القيمة غير صحيحة.' }); return; }
    const before = await readUiFlags();
    await setSetting('ui_flags', { showLegacyUi: body.showLegacyUi }, me.uid);
    await appendAuditPg({ actorUid: me.uid, actorUsername: me.username, actorName: me.fullName, action: body.showLegacyUi ? 'إظهار الوظائف القديمة' : 'إخفاء الوظائف القديمة', module: 'settings', targetType: 'ui_flags', targetId: 'showLegacyUi', details: `${before.showLegacyUi ? 'ظاهرة' : 'مخفية'} ← ${body.showLegacyUi ? 'ظاهرة' : 'مخفية'}`, ipAddress: ctx.getClientIp(req), userAgent: ctx.getUserAgent(req) });
    res.json(await readUiFlags());
  }));
}
