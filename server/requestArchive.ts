// Request lifecycle: every registered request (incoming or outgoing) gets ONE PDF in the Smart Archive, listed as correspondence of its direction with kind 'request'
// (so it is never mistaken for an official letter) and linked to the original request, its citizen and its ministries. The state of each request's archive copy lives in
// request_archive: a failed or interrupted run is retried (never duplicated), old requests are back-filled once, and running the reconciler again changes nothing.
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { PDFDocument } from 'pdf-lib';
import { appendAuditPg } from './pgStore.ts';
import { createDocument, createFolder, putBlob, q, REQUEST_ARCHIVE_FOLDER, SYSTEM_ARCHIVE_FOLDER, tmpDir, tx } from './dms/store.ts';
import { kickQueue } from './dms/jobs.ts';
import { ensureLetterFont } from './directory/letter-pdf.ts';

const require = createRequire(import.meta.url);

export interface RequestRow {
  id: string; request_number: string; direction: string; sader_number: string; wared_number: string; request_type: string; title: string; description: string;
  citizen_id: string; citizen_name: string; ministry_name: string; status: string; priority: string; created_by_name: string; submission_date: string; deadline_date: string;
}
export type ArchiveState = 'pending' | 'archived' | 'failed' | 'suspended';
export interface ArchiveOutcome { status: ArchiveState | 'missing'; documentId?: string; archiveNo?: string; created?: boolean; error?: string }
type Actor = { uid: string; username?: string; fullName: string };
const SYSTEM_ACTOR: Actor = { uid: 'system', username: 'system', fullName: 'النظام (أرشفة آلية)' };
const MAX_BACKOFF_MS = 15 * 60_000;

/** Test-only fault injection (never in production): the file named by POMS_TEST_REQUEST_ARCHIVE_FAIL_FILE holds the step that must fail: render | store | link. */
function injectedFault(step: 'render' | 'store' | 'link') {
  const file = process.env.POMS_TEST_REQUEST_ARCHIVE_FAIL_FILE;
  if (!file || process.env.NODE_ENV === 'production') return;
  let want = '';
  try { want = fs.readFileSync(file, 'utf8').trim(); } catch { return; }
  if (want === step) throw new Error(`تعطل مقصود للاختبار في خطوة ${step}`);
}

const dirKey = (direction: string) => (direction === 'صادر' ? 'outgoing' : 'incoming');
const kindLabel = (direction: string) => (direction === 'صادر' ? 'طلب صادر' : 'طلب وارد');
const safeDate = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : new Date().toISOString().slice(0, 10));

/** One A4 page per ~35 lines; deterministic for a given request so a retry produces the very same bytes (same SHA-256). */
export async function renderRequestPdf(r: RequestRow, ministries: string[]): Promise<Buffer> {
  const { createCanvas } = require('@napi-rs/canvas') as typeof import('@napi-rs/canvas');
  ensureLetterFont();
  const pdf = await PDFDocument.create();
  const canvas = createCanvas(1190, 1684);
  const ctx = canvas.getContext('2d');
  const margin = 105; const width = canvas.width - 2 * margin;
  let y = 0;
  const startPage = (first: boolean) => {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.direction = 'rtl'; ctx.textAlign = 'right'; ctx.fillStyle = '#142841';
    y = 120;
    ctx.font = '40px PomsLetter'; ctx.textAlign = 'center';
    ctx.fillText(`${first ? 'نسخة تسجيل' : 'تابع نسخة تسجيل'} ${kindLabel(r.direction)}`, canvas.width / 2, y); y += 52;
    ctx.font = '25px PomsLetter';
    ctx.fillText('وثيقة آلية لتسجيل الطلب في النظام — ليست خطابًا رسميًا', canvas.width / 2, y); y += 28;
    ctx.fillStyle = '#9a7b2f'; ctx.fillRect(margin, y, width, 3); y += 52;
    ctx.fillStyle = '#111111'; ctx.textAlign = 'right';
  };
  const finishPage = async () => {
    ctx.textAlign = 'center'; ctx.font = '22px PomsLetter'; ctx.fillStyle = '#555555';
    ctx.fillText(`${r.request_number} · ${kindLabel(r.direction)} · ${safeDate(r.submission_date)}`, canvas.width / 2, 1600);
    const image = await pdf.embedPng(canvas.toBuffer('image/png'));
    pdf.addPage([595.28, 841.89]).drawImage(image, { x: 0, y: 0, width: 595.28, height: 841.89 });
  };
  const wrap = (text: string, size: number, maxWidth: number) => {
    ctx.font = `${size}px PomsLetter`;
    const lines: string[] = [];
    for (const para of text.split(/\r?\n/)) {
      let line = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const candidate = line ? `${line} ${word}` : word;
        if (line && ctx.measureText(candidate).width > maxWidth) { lines.push(line); line = word; } else line = candidate;
        while (ctx.measureText(line).width > maxWidth) {
          let end = 1; while (end < line.length && ctx.measureText(line.slice(0, end + 1)).width <= maxWidth) end++;
          lines.push(line.slice(0, end)); line = line.slice(end);
        }
      }
      lines.push(line);
    }
    return lines;
  };
  const row = async (label: string, value: string, size = 29) => {
    for (const [i, line] of wrap(`${label}: ${value || '—'}`, size, width).entries()) {
      if (y > 1520) { await finishPage(); startPage(false); }
      ctx.font = `${size}px PomsLetter`; ctx.fillText(line, canvas.width - margin, y); y += size + 18; void i;
    }
  };
  startPage(true);
  await row('رقم الطلب', r.request_number);
  await row(r.direction === 'صادر' ? 'رقم الصادر' : 'رقم الوارد', (r.direction === 'صادر' ? r.sader_number : r.wared_number) || r.request_number);
  await row('الاتجاه', r.direction);
  await row('نوع الطلب', r.request_type);
  await row('تاريخ التسجيل', safeDate(r.submission_date));
  await row('الحالة عند التسجيل', 'جديد');
  await row('الأولوية', r.priority);
  await row('المواطن', r.citizen_name);
  await row('الجهة', ministries.length ? ministries.join('، ') : r.ministry_name);
  if (r.deadline_date) await row('الموعد النهائي', r.deadline_date);
  await row('سُجّل بواسطة', r.created_by_name);
  y += 20; await row('الموضوع', r.title, 31);
  y += 12; await row('التفاصيل', r.description);
  await finishPage();
  return Buffer.from(await pdf.save({ useObjectStreams: false }));
}

async function requestFolder(submissionDate: string) {
  const [year, month] = safeDate(submissionDate).split('-');
  const root = await createFolder(null, SYSTEM_ARCHIVE_FOLDER, 'system');
  let parent = (await createFolder(root.id, REQUEST_ARCHIVE_FOLDER, 'system')).id;
  const top = parent;
  for (const part of [year, month]) parent = (await createFolder(parent, part, 'system')).id;
  await q('UPDATE dms_folders SET is_system = true WHERE id = ANY($1::uuid[])', [[root.id, top, parent]]);
  return parent;
}

const ONE_DOC = `SELECT d.id, d.archive_no, d.deleted_at FROM request_archive a JOIN dms_documents d ON d.id::text = a.document_id WHERE a.request_id = $1`;

/** Creates (or resumes) the archive copy of one request. Idempotent: calling it again never creates a second document. Never throws: a failure is recorded and retried. */
export async function archiveRequest(requestId: string, actor: Actor = SYSTEM_ACTOR): Promise<ArchiveOutcome> {
  let r: RequestRow | undefined;
  try {
    r = (await q<RequestRow>('SELECT id, request_number, direction, sader_number, wared_number, request_type, title, description, citizen_id, citizen_name, ministry_name, status, priority, created_by_name, submission_date, deadline_date FROM requests WHERE id = $1', [requestId]))[0];
    if (!r) return { status: 'missing' };
    await q(`INSERT INTO request_archive (request_id, request_number) VALUES ($1,$2) ON CONFLICT (request_id) DO NOTHING`, [r.id, r.request_number]);
    const state = (await q<{ status: ArchiveState; document_id: string | null }>('SELECT status, document_id FROM request_archive WHERE request_id = $1', [r.id]))[0];
    const existing = (await q<{ id: string; archive_no: string; deleted_at: Date | null }>(ONE_DOC, [r.id]))[0];
    if (state.status === 'archived' && existing) return { status: 'archived', documentId: existing.id, archiveNo: existing.archive_no, created: false };
    if (state.status === 'suspended' && existing) { // the request came back from the trash: the same document, the same archive number
      await q('UPDATE dms_documents SET deleted_at = NULL WHERE id = $1', [existing.id]);
      await q(`UPDATE request_archive SET status = 'archived', last_error = '', updated_at = now() WHERE request_id = $1`, [r.id]);
      return { status: 'archived', documentId: existing.id, archiveNo: existing.archive_no, created: false };
    }

    injectedFault('render');
    const links = await q<{ ministry_id: string; ministry_name: string }>('SELECT ministry_id, ministry_name FROM request_ministries WHERE request_id = $1 ORDER BY created_at', [r.id]);
    const pdf = await renderRequestPdf(r, links.map((l) => l.ministry_name));
    const sha = crypto.createHash('sha256').update(pdf).digest('hex');
    injectedFault('store');
    const tmp = path.join(tmpDir(), `request-${crypto.randomUUID()}`);
    try { await fsp.writeFile(tmp, pdf); await putBlob(tmp, sha, pdf.length, 'application/pdf'); } finally { await fsp.rm(tmp, { force: true }); }
    const folderId = await requestFolder(r.submission_date);
    const label = kindLabel(r.direction);

    const done = await tx(async (client) => {
      const locked = (await q<{ status: ArchiveState; document_id: string | null }>('SELECT status, document_id FROM request_archive WHERE request_id = $1 FOR UPDATE', [r!.id], client))[0];
      if (locked.document_id) { // another caller finished while this one was rendering
        const doc = (await q<{ id: string; archive_no: string }>('SELECT id, archive_no FROM dms_documents WHERE id::text = $1', [locked.document_id], client))[0];
        if (doc) return { id: doc.id, archiveNo: doc.archive_no, created: false };
      }
      const doc = await createDocument({
        folderId, name: `${r!.request_number}.pdf`, sha256: sha, size: pdf.length, emp: actor, source: 'system', status: 'final', locked: true, confidentiality: 1,
        title: `${label} ${r!.request_number} — ${r!.title}`, docType: label, category: 'تسجيل طلب', ministryId: links[0]?.ministry_id || null,
      }, client);
      injectedFault('link');
      await q(`INSERT INTO corr_docs (document_id, direction, approved, kind, request_id, citizen_id, corr_number, corr_date, approved_by_uid, approved_at)
        VALUES ($1,$2,true,'request',$3,$4,$5,$6,$7,now()) ON CONFLICT (document_id) DO NOTHING`, [doc.id, dirKey(r!.direction), r!.id, r!.citizen_id, r!.request_number, safeDate(r!.submission_date), actor.uid], client);
      const targets: [string, string, string][] = [['request', r!.id, r!.request_number], ['citizen', r!.citizen_id, r!.citizen_name], [dirKey(r!.direction), (r!.direction === 'صادر' ? r!.sader_number : r!.wared_number) || r!.request_number, r!.request_number]];
      for (const l of links) targets.push(['ministry', l.ministry_id, l.ministry_name]);
      for (const [type, id, lbl] of targets) if (id) await q('INSERT INTO dms_links (id, document_id, target_type, target_id, label, created_by_uid) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING', [crypto.randomUUID(), doc.id, type, id, lbl, actor.uid], client);
      await q(`UPDATE request_archive SET status = 'archived', document_id = $2, sha256 = $3, last_error = '', updated_at = now(), archived_at = now() WHERE request_id = $1`, [r!.id, doc.id, sha], client);
      return { id: doc.id, archiveNo: doc.archiveNo, created: true };
    });
    if (done.created) {
      kickQueue();
      await appendAuditPg({ actorUid: actor.uid, actorUsername: actor.username, actorName: actor.fullName, action: 'أرشفة تلقائية لطلب', module: 'requests', targetType: 'request', targetId: r.id, details: `${r.request_number} ← ${done.archiveNo} (${label})` });
    }
    return { status: 'archived', documentId: done.id, archiveNo: done.archiveNo, created: done.created };
  } catch (e) {
    const message = String((e as Error)?.message ?? e).slice(0, 300);
    console.warn('[Request archive] will retry', r?.request_number ?? requestId, message);
    if (r) {
      await q(`UPDATE request_archive SET status = CASE WHEN document_id IS NULL THEN 'failed' ELSE status END, attempts = attempts + 1, last_error = $2, updated_at = now(),
        next_attempt_at = now() + (LEAST($3::bigint, 5000::bigint * power(2, LEAST(attempts, 10))::bigint) || ' milliseconds')::interval WHERE request_id = $1`, [r.id, message, MAX_BACKOFF_MS]).catch(() => undefined);
    }
    return { status: 'failed', error: message };
  }
}

/** A deleted request leaves the Smart Archive lists (its PDF goes to the archive's own recycle bin); restoring it brings the same document back. */
export async function suspendRequestArchive(requestId: string) {
  const doc = (await q<{ id: string }>(ONE_DOC, [requestId]))[0];
  if (!doc) return;
  await q('UPDATE dms_documents SET deleted_at = COALESCE(deleted_at, now()) WHERE id = $1', [doc.id]);
  await q(`UPDATE request_archive SET status = 'suspended', updated_at = now() WHERE request_id = $1`, [requestId]);
}

export interface ReconcileReport { scanned: number; created: number; alreadyArchived: number; resumed: number; failed: number; remaining: number }
let reconciling: Promise<ReconcileReport> | null = null;

/** Archives every request that has no (usable) archive copy yet: new ones, old ones (back-fill), retries whose back-off passed and requests restored from the trash. Safe to run any number of times. */
export function reconcileRequestArchives(opts: { limit?: number; ignoreBackoff?: boolean; pauseMs?: number } = {}): Promise<ReconcileReport> {
  if (reconciling) return reconciling;
  reconciling = (async () => {
    const limit = Math.max(1, Math.min(opts.limit ?? 200, 5000));
    const todo = await q<{ id: string; status: ArchiveState | null }>(`SELECT r.id, a.status FROM requests r LEFT JOIN request_archive a ON a.request_id = r.id
      WHERE a.request_id IS NULL OR a.status = 'suspended' OR (a.status IN ('pending','failed') AND ($2::boolean OR a.next_attempt_at <= now()))
        OR (a.status = 'archived' AND NOT EXISTS (SELECT 1 FROM dms_documents d WHERE d.id::text = a.document_id))
      ORDER BY r.created_at, r.id LIMIT $1`, [limit, !!opts.ignoreBackoff]);
    const report: ReconcileReport = { scanned: todo.length, created: 0, alreadyArchived: 0, resumed: 0, failed: 0, remaining: 0 };
    for (const t of todo) {
      const out = await archiveRequest(t.id);
      if (opts.pauseMs) await new Promise((r) => setTimeout(r, opts.pauseMs)); // background runs leave CPU for the staff
      if (out.status === 'failed') report.failed++;
      else if (out.created) { report.created++; if (t.status) report.resumed++; } else report.alreadyArchived++;
    }
    report.remaining = (await q<{ n: number }>(`SELECT count(*)::int AS n FROM requests r LEFT JOIN request_archive a ON a.request_id = r.id WHERE a.request_id IS NULL OR a.status <> 'archived'`))[0].n;
    return report;
  })().finally(() => { reconciling = null; });
  return reconciling;
}

export async function requestArchiveStatus() {
  const rows = await q<{ status: string; n: number }>(`SELECT COALESCE(a.status, 'missing') AS status, count(*)::int AS n FROM requests r LEFT JOIN request_archive a ON a.request_id = r.id GROUP BY 1`);
  const by = Object.fromEntries(rows.map((x) => [x.status, x.n])) as Record<string, number>;
  const failing = await q<{ request_number: string; attempts: number; last_error: string; next_attempt_at: Date }>(`SELECT request_number, attempts, last_error, next_attempt_at FROM request_archive WHERE status = 'failed' ORDER BY updated_at DESC LIMIT 20`);
  return { total: rows.reduce((s, x) => s + x.n, 0), archived: by.archived ?? 0, missing: by.missing ?? 0, pending: by.pending ?? 0, failed: by.failed ?? 0, suspended: by.suspended ?? 0, failing };
}

let timer: NodeJS.Timeout | undefined;
let kicked = false;
/** Called after a request was created outside the main route (portal, e-forms): archives it within seconds. */
export function kickRequestArchive() {
  if (kicked) return; kicked = true;
  setTimeout(() => { kicked = false; void reconcileRequestArchives().catch((e) => console.warn('[Request archive] reconcile failed:', (e as Error)?.message ?? e)); }, 1500).unref();
}
/** Back-fills old requests at start-up (in batches) and retries failures every minute. */
export function startRequestArchiveWorker() {
  if (process.env.POMS_DISABLE_REQUEST_ARCHIVE_WORKER === 'true') return;
  const run = async () => { for (let i = 0; i < 100; i++) { const rep = await reconcileRequestArchives({ limit: 100, pauseMs: 150 }); if (rep.scanned < 100 || rep.created + rep.alreadyArchived === 0) break; } };
  setTimeout(() => { void run().catch((e) => console.warn('[Request archive] start-up back-fill failed:', (e as Error)?.message ?? e)); }, 5000).unref();
  timer = setInterval(() => { void run().catch(() => undefined); }, 60_000); timer.unref();
}
export function stopRequestArchiveWorker() { if (timer) clearInterval(timer); }
