// Owner-only administration of the Monitor publisher: device registry, in-person enrolment, publication state, reconciliation. Nothing here is reachable by anyone but the office owner
// (not even the super administrator: contract §8.1 — the owner approves and revokes every device). Every change is written to the audit log; nothing individual (no staff name or id) is ever in a response about figures.
import type { Express, Response } from 'express';
import { pool } from '../../src/db/index.ts';
import type { ChatContext } from '../chat.ts';
import { appendAuditPg } from '../pgStore.ts';
import { openKeyStore } from './keys.ts';
import { MonitorBusyError, MonitorHaltError, MonitorRefusal, Publisher } from './publisher.ts';
import { approveSession, cancelSession, confirmSession, createSession, listSessions, submitRequest, unblockEnrollment, cleanLabel } from './enroll.ts';
import { readState, recentEvents } from './store.ts';

type Req = Parameters<Parameters<ChatContext['asyncHandler']>[0]>[0];
let instance: Publisher | null = null;
export const getPublisher = () => (instance ??= new Publisher({ pool, keys: openKeyStore() }));
/** tests replace it (injected clock / sink); the server never calls this */
export const setPublisherForTests = (p: Publisher | null) => { instance = p; };

const TICK_MS = Math.max(500, Number(process.env.POMS_MONITOR_TICK_MS) || 60_000);   // the override exists for the test suites only
/** Every minute: do nothing unless the publisher was initialised AND switched on by the owner; then publish when 15 minutes passed (or retry the same bytes). A busy writer is not an error. */
export function startMonitorScheduler(): NodeJS.Timeout | null {
  if (process.env.POMS_MONITOR_SCHEDULER === 'off') return null;
  const t = setInterval(() => {
    void (async () => {
      try { if (!(await readState(pool))) return; await getPublisher().cycle({ reason: 'scheduled' }); }
      catch (e) { if (!(e instanceof MonitorBusyError) && !(e instanceof MonitorHaltError)) console.warn('[monitor] cycle failed:', (e as Error).message); }
    })();
  }, TICK_MS);
  t.unref(); return t;
}

export function registerMonitorRoutes(app: Express, ctx: ChatContext) {
  const { requireAuth, asyncHandler } = ctx;
  const audit = (req: Req, action: string, targetId: string, details: string, newValues: Record<string, unknown> = {}) => {
    const me = req.employee!;
    return appendAuditPg({ actorUid: me.uid, actorUsername: me.username, actorName: me.fullName, action, module: 'monitor', targetType: 'monitor', targetId, details, ipAddress: ctx.getClientIp(req), userAgent: ctx.getUserAgent(req), newValues });
  };
  /** owner only + the Monitor error vocabulary → HTTP */
  const owner = (fn: (req: Req, res: Response, pub: Publisher) => Promise<void>) => asyncHandler(async (req, res) => {
    if (req.employee!.role !== 'office_owner' || req.employee!.status !== 'active') { res.status(403).json({ error: 'هذه اللوحة لمالك المكتب وحده.' }); return; }
    try { await fn(req, res, getPublisher()); } catch (e) {
      if (e instanceof MonitorRefusal) { res.status(e.status).json({ error: e.message, code: e.code }); return; }
      if (e instanceof MonitorBusyError) { res.status(409).json({ error: 'هناك عملية نشر قيد التنفيذ؛ أعد المحاولة بعد لحظات.', code: 'BUSY' }); return; }
      if (e instanceof MonitorHaltError) { res.status(409).json({ error: 'النشر متوقف: ' + e.reason, code: 'HALTED' }); return; }
      throw e;
    }
  });
  const id = (req: Req) => String(req.params.id ?? '').slice(0, 64);

  app.get('/api/monitor/status', requireAuth, owner(async (_req, res, pub) => {
    const st = await pub.status();
    res.json({ ...st, sessions: st.initialised ? await listSessions(pool, pub.now()) : [], events: st.initialised ? (await recentEvents(pool, 25)).map((e) => ({ id: e.id, at: e.at, kind: e.kind, actor: e.actor === 'system' ? 'system' : 'owner' })) : [] });
  }));
  app.post('/api/monitor/init', requireAuth, owner(async (req, res, pub) => {
    await pub.exclusive(true, async () => { await pub.init(); });
    await audit(req, 'تهيئة ناشر المونيتور', 'publisher', 'إنشاء حالة الناشر ومفتاح التوقيع المحلي');
    res.json(await pub.status());
  }));
  app.post('/api/monitor/enabled', requireAuth, owner(async (req, res, pub) => {
    const enabled = (req.body as { enabled?: unknown })?.enabled; if (typeof enabled !== 'boolean') { res.status(400).json({ error: 'قيمة غير صالحة.' }); return; }
    await pub.setEnabled(enabled); await audit(req, enabled ? 'تشغيل النشر المحلي' : 'إيقاف النشر المحلي', 'publisher', enabled ? 'تشغيل كتابة ملف اللقطة المحلي كل 15 دقيقة' : 'إيقاف النشر الدوري');
    res.json(await pub.status());
  }));
  app.post('/api/monitor/publish-now', requireAuth, owner(async (req, res, pub) => {
    const out = await pub.cycle({ reason: 'manual', force: true, wait: false }); await audit(req, 'نشر لقطة الآن', 'publisher', `النتيجة: ${out.outcome}`, { outcome: out.outcome, seq: out.seq ?? null });
    res.json({ result: out, status: await pub.status() });
  }));
  app.post('/api/monitor/reconcile', requireAuth, owner(async (req, res, pub) => {
    await pub.reconcile({ by: req.employee!.uid, confirm: String((req.body as { confirm?: unknown })?.confirm ?? '') });
    await audit(req, 'مصالحة الناشر بجيل جديد', 'publisher', 'جيل نشر جديد وإنهاء كل الأجهزة (تُسجَّل من جديد)'); res.json(await pub.status());
  }));

  app.post('/api/monitor/devices/:id/revoke', requireAuth, owner(async (req, res, pub) => {
    const body = (req.body ?? {}) as { confirmLast?: unknown };
    const out = await pub.revokeDevice(id(req), { by: req.employee!.uid, confirmLast: body.confirmLast === true });
    await audit(req, 'إبطال جهاز مونيتور', id(req).slice(0, 8), out.terminal ? 'إبطال آخر جهاز وبدء الإصدار الختامي' : 'إبطال جهاز ونشر لقطة بدونه', { terminal: out.terminal });
    res.json({ terminal: out.terminal, result: out.outcome, status: await pub.status() });
  }));

  app.post('/api/monitor/enroll/sessions', requireAuth, owner(async (req, res, pub) => {
    const s = await createSession(pub, { by: req.employee!.uid, label: (req.body as { label?: unknown })?.label });
    await audit(req, 'إنشاء جلسة تسجيل جهاز', s.id.slice(0, 8), `وسم الجهاز: ${cleanLabel((req.body as { label?: unknown })?.label) || '—'}`); res.status(201).json({ session: s });
  }));
  app.post('/api/monitor/enroll/sessions/:id/request', requireAuth, owner(async (req, res, pub) => {
    const s = await submitRequest(pub, id(req), (req.body as { request?: unknown })?.request); res.json({ session: s });
  }));
  app.post('/api/monitor/enroll/sessions/:id/approve', requireAuth, owner(async (req, res, pub) => {
    const r = await approveSession(pub, id(req), { by: req.employee!.uid, fingerprintMatches: (req.body as { fingerprintMatches?: unknown })?.fingerprintMatches });
    await audit(req, 'موافقة المالك على تسجيل جهاز', id(req).slice(0, 8), 'مقارنة بصمة الجهاز وإصدار حزمة التسجيل العامة', { bundleFingerprint: r.bundleFingerprint }); res.json(r);
  }));
  app.post('/api/monitor/enroll/sessions/:id/confirm', requireAuth, owner(async (req, res, pub) => {
    const b = (req.body ?? {}) as { code?: unknown; pop?: unknown };
    const r = await confirmSession(pub, id(req), { by: req.employee!.uid, code: b.code, pop: b.pop });
    await audit(req, r.ok ? 'تفعيل جهاز مونيتور' : 'رمز تأكيد جهاز خاطئ', id(req).slice(0, 8), r.ok ? 'إثبات الحيازة صحيح وتفعيل الجهاز' : `محاولات متبقية: ${r.attemptsLeft}`, { ok: r.ok });
    if (!r.ok) { res.status(422).json({ error: r.locked ? 'رمز التأكيد خاطئ ثلاث مرات: أُغلقت الجلسة وأُتلف الطلب. ابدأ جلسة جديدة بطلب جديد من الهاتف.' : `رمز التأكيد غير صحيح. المحاولات المتبقية: ${r.attemptsLeft}.`, code: 'ENROLL_POP_FAILED', attemptsLeft: r.attemptsLeft, locked: r.locked }); return; }
    res.json({ ...r, status: await pub.status() });
  }));
  app.post('/api/monitor/enroll/sessions/:id/cancel', requireAuth, owner(async (req, res, pub) => { res.json({ session: await cancelSession(pub, id(req), req.employee!.uid) }); }));
  app.post('/api/monitor/enroll/unblock', requireAuth, owner(async (req, res, pub) => { await unblockEnrollment(pub, req.employee!.uid); await audit(req, 'السماح بالتسجيل من جديد', 'publisher', 'رفع حظر التسجيل'); res.json(await pub.status()); }));
}
