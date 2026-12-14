// Organised electronic archive — entry points: the back-fill / sweep (small batches with a pause, safe to run any number of times), the background worker, and the routes of the archive administrator.
import type { Express } from 'express';
import { appendAuditPg } from '../pgStore.ts';
import { hasPermission } from '../rbac.ts';
import type { ChatContext } from '../chat.ts';
import { isOwnerOrSystemAdmin, q } from '../dms/store.ts';
import { archiveEnabled, ensureAllRoots, resetRootCache } from './core.ts';
import { dayFigures, runDailyArchive, type DailyRun } from './daily.ts';
import { archiveSubmission, pendingSubmissionIds } from './eformsArchive.ts';
import { pendingCitizenIds, pendingMinistryIds, syncCitizen, syncMinistry } from './entities.ts';
import { reconcileRequestArchives } from '../requestArchive.ts';
import { pendingRequestIds, syncRequestFile } from './requestFile.ts';

export { requestStep, requestStepForDocument, requestStepForIssue, resumeRequestFile, suspendRequestFile, syncRequestFile, recordStep } from './requestFile.ts';
export { resumeCitizenFolder, suspendCitizenFolder, syncCitizen, syncMinistry } from './entities.ts';
export { archiveEnabled } from './core.ts';

export interface BackfillReport {
  citizens: number; ministries: number; requests: number; submissions: number; failed: number; daily: DailyRun | null;
  remaining: { citizens: number; ministries: number; requests: number; submissions: number }; rounds: number;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let running: Promise<BackfillReport> | null = null;

/** Creates the folders / cards / request files that are missing or out of date: citizens, ministries, requests, e-form replies, and the due daily documents. Small batches, a pause between records. Single flight. */
export function runArchiveBackfill(opts: { batch?: number; maxRounds?: number; pauseMs?: number; ignoreBackoff?: boolean; daily?: boolean; now?: Date } = {}): Promise<BackfillReport> {
  if (running) return running;
  running = (async () => {
    const rep: BackfillReport = { citizens: 0, ministries: 0, requests: 0, submissions: 0, failed: 0, daily: null, remaining: { citizens: 0, ministries: 0, requests: 0, submissions: 0 }, rounds: 0 };
    if (!archiveEnabled()) return rep;
    const batch = Math.max(1, Math.min(opts.batch ?? 50, 1000)); const pause = opts.pauseMs ?? 0; const all = !!opts.ignoreBackoff;
    await ensureAllRoots();
    for (; rep.rounds < (opts.maxRounds ?? 200); rep.rounds++) {
      let did = 0;
      for (const id of await pendingMinistryIds(batch, all)) { if (await syncMinistry(id)) { rep.ministries++; did++; } else rep.failed++; if (pause) await sleep(pause); }
      for (const id of await pendingCitizenIds(batch, all)) { if (await syncCitizen(id)) { rep.citizens++; did++; } else rep.failed++; if (pause) await sleep(pause); }
      await reconcileRequestArchives({ limit: batch, ignoreBackoff: all, pauseMs: pause }); // the request's own PDF first (request_archive: idempotent), then its file
      for (const id of await pendingRequestIds(batch, all)) { const r = await syncRequestFile(id); if (r.status === 'archived') { rep.requests++; did++; } else if (r.status === 'failed') rep.failed++; if (pause) await sleep(pause); }
      for (const id of await pendingSubmissionIds(batch, all)) { const r = await archiveSubmission(id); if (r === 'archived') { rep.submissions++; did++; } else if (r === 'failed') rep.failed++; if (pause) await sleep(pause); }
      if (!did) break;
    }
    if (opts.daily !== false) rep.daily = await runDailyArchive({ now: opts.now, pauseMs: pause, ignoreBackoff: all });
    const one = async (sql: string) => (await q<{ n: number }>(sql))[0].n;
    rep.remaining = {
      citizens: await one(`SELECT count(*)::int AS n FROM citizens c LEFT JOIN archive_items i ON i.kind = 'citizen' AND i.ref = c.id WHERE i.ref IS NULL OR i.status <> 'archived'`),
      ministries: await one(`SELECT count(*)::int AS n FROM ministries c LEFT JOIN archive_items i ON i.kind = 'ministry' AND i.ref = c.id WHERE i.ref IS NULL OR i.status <> 'archived'`),
      requests: await one(`SELECT count(*)::int AS n FROM requests c LEFT JOIN archive_items i ON i.kind = 'request' AND i.ref = c.id WHERE i.ref IS NULL OR i.status <> 'archived'`),
      submissions: await one(`SELECT count(*)::int AS n FROM ef_submissions c LEFT JOIN archive_items i ON i.kind = 'eform' AND i.ref = c.id WHERE i.ref IS NULL OR i.status <> 'archived'`),
    };
    return rep;
  })().finally(() => { running = null; });
  return running;
}

let kicked = false;
/** After a citizen / ministry / e-form change made outside the main routes: the sweep runs within a couple of seconds. */
export function kickArchiveStructure() {
  if (kicked || !archiveEnabled() || process.env.POMS_DISABLE_ARCHIVE_STRUCTURE_WORKER === 'true') return; kicked = true;
  setTimeout(() => { kicked = false; void runArchiveBackfill({ batch: 25, maxRounds: 4, pauseMs: 150, daily: false }).catch((e) => console.warn('[Archive structure] sweep failed:', (e as Error)?.message ?? e)); }, 1500).unref();
}

let timer: NodeJS.Timeout | undefined;
let tick = 0;
/** Start-up back-fill (batches of 100, 150 ms pause) and, every minute, the due daily documents and the retries; a full sweep every five minutes. */
export function startArchiveStructureWorker() {
  if (!archiveEnabled() || process.env.POMS_DISABLE_ARCHIVE_STRUCTURE_WORKER === 'true') return;
  const run = async () => {
    tick++;
    if (tick === 1 || tick % 5 === 0) { await runArchiveBackfill({ batch: 100, maxRounds: 100, pauseMs: 150 }); return; }
    await runDailyArchive({ pauseMs: 150 });
    const due = await q<{ kind: string; ref: string }>(`SELECT kind, ref FROM archive_items WHERE status IN ('pending','failed') AND next_attempt_at <= now() AND kind IN ('citizen','ministry','request','eform') ORDER BY next_attempt_at LIMIT 50`);
    for (const d of due) { if (d.kind === 'citizen') await syncCitizen(d.ref); else if (d.kind === 'ministry') await syncMinistry(d.ref); else if (d.kind === 'request') await syncRequestFile(d.ref); else await archiveSubmission(d.ref); await sleep(150); }
  };
  setTimeout(() => { void run().catch((e) => console.warn('[Archive structure] start-up back-fill failed:', (e as Error)?.message ?? e)); }, 8000).unref();
  timer = setInterval(() => { void run().catch((e) => console.warn('[Archive structure] worker tick failed:', (e as Error)?.message ?? e)); }, 60_000); timer.unref();
}
export function stopArchiveStructureWorker() { if (timer) clearInterval(timer); }

export async function archiveStructureStatus() {
  const rows = await q<{ kind: string; status: string; n: number }>(`SELECT kind, status, count(*)::int AS n FROM archive_items GROUP BY 1, 2 ORDER BY 1, 2`);
  const failing = await q<{ kind: string; ref: string; attempts: number; last_error: string; next_attempt_at: Date }>(`SELECT kind, ref, attempts, last_error, next_attempt_at FROM archive_items WHERE status = 'failed' ORDER BY updated_at DESC LIMIT 20`);
  const byKind: Record<string, Record<string, number>> = {}; for (const r of rows) (byKind[r.kind] ??= {})[r.status] = r.n;
  const totals = {
    citizens: (await q<{ n: number }>('SELECT count(*)::int AS n FROM citizens'))[0].n, ministries: (await q<{ n: number }>('SELECT count(*)::int AS n FROM ministries'))[0].n,
    requests: (await q<{ n: number }>('SELECT count(*)::int AS n FROM requests'))[0].n, submissions: (await q<{ n: number }>('SELECT count(*)::int AS n FROM ef_submissions'))[0].n,
  };
  return { enabled: archiveEnabled(), byKind, totals, failing, steps: (await q<{ n: number }>('SELECT count(*)::int AS n FROM request_steps'))[0].n };
}

export function registerArchiveStructureRoutes(app: Express, ctx: ChatContext) {
  const { requireAuth, requirePerm, asyncHandler } = ctx;
  app.get('/api/archive-structure/status', requireAuth, requirePerm('archive.admin'), asyncHandler(async (_req, res) => { res.json(await archiveStructureStatus()); }));
  // Runs the (idempotent) back-fill / retry now, ignoring the back-off; the answer is the report.
  app.post('/api/archive-structure/run', requireAuth, requirePerm('archive.admin'), asyncHandler(async (req, res) => {
    const me = req.employee!;
    resetRootCache();
    const num = (v: unknown, d: number, max: number) => Math.max(1, Math.min(Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : d, max));
    const report = await runArchiveBackfill({ batch: num(req.body?.batch, 200, 1000), maxRounds: num(req.body?.maxRounds, 1000, 1000), pauseMs: Math.min(1000, Math.max(0, Number(req.body?.pauseMs) || 0)), ignoreBackoff: true, daily: req.body?.daily !== false });
    await appendAuditPg({ actorUid: me.uid, actorUsername: me.username, actorName: me.fullName, action: 'معالجة الأرشيف المنظّم', module: 'archive', targetType: 'archive-structure', targetId: 'run',
      details: `مواطنون ${report.citizens}، جهات ${report.ministries}، ملفات طلبات ${report.requests}، ردود استمارات ${report.submissions}، فشل ${report.failed}، متبقٍ ${Object.values(report.remaining).reduce((a, b) => a + b, 0)}` });
    res.json({ report, status: await archiveStructureStatus() });
  }));
  // The figures the daily staff-movement / activity documents are built from (owner and system administrator only; used to cross-check them against the activity report).
  app.get('/api/archive-structure/day-figures', requireAuth, asyncHandler(async (req, res) => {
    const me = req.employee!;
    if (!isOwnerOrSystemAdmin(me) || !hasPermission(me, 'archive.view')) { res.status(404).json({ error: 'غير موجود' }); return; }
    const day = String(req.query.day ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) { res.status(400).json({ error: 'day=YYYY-MM-DD' }); return; }
    res.json(await dayFigures(day));
  }));
}
