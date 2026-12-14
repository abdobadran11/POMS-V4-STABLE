// Organised archive — the FILE of one request.
//   المواطنون / <citizen> / الطلبات (وارد وصادر) / <REQ-… — title> /   سجل الخطوات.pdf (a new version after every step) · الملخص الختامي.pdf (when closed) · delivery proof · printed copies · reply scans · links to the request PDF, letters, papers
// Every step that happens to a request is a row of request_steps (append-only, one row per step key: re-running never duplicates). Rows come from the routes (explicit steps) AND are
// derived from the tables that already keep the facts (history, letters, copies, replies), so a step missed by a crash is picked up by the next run. The PDF is rendered from the rows.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { resolveInsideOffice } from '../storage.ts';
import { archiveRequest } from '../requestArchive.ts';
import { ARCHIVE_ROOTS, REQUEST_ARCHIVE_FOLDER, SYSTEM_ARCHIVE_FOLDER, createDocument, createFolder, putBlob, q, tmpDir, tx, type FolderRow } from '../dms/store.ts';
import { kickQueue } from '../dms/jobs.ts';
import {
  archiveEnabled, audit, ensureItem, ensureRoot, fingerprintOf, getItem, guarded, hideTree, injectedFault, linkFolder, linkIntoFolder, linkToRecord, mappedFolder, markArchived, markFailed, showTree, sha256, storeAutoDoc, sub, type Actor,
} from './core.ts';
import { noMinistryOutRoot, SUB, syncCitizen, syncMinistry, type CitizenFolders, type MinistryFolders } from './entities.ts';
import { cairoText, renderPdf } from './pdfKit.ts';

export interface ReqRow {
  id: string; request_number: string; direction: string; sader_number: string; wared_number: string; request_type: string; title: string; description: string; citizen_id: string; citizen_name: string;
  ministry_id: string; ministry_name: string; status: string; priority: string; assigned_to_name: string; created_by_name: string; submission_date: string; deadline_date: string; completion_date: string;
  official_response: string; version: number;
}
const REQ_COLS = `id, request_number, direction, sader_number, wared_number, request_type, title, description, citizen_id, citizen_name, ministry_id, ministry_name, status, priority, assigned_to_name, created_by_name, submission_date, deadline_date, completion_date, official_response, version`;
interface Step { step_key: string; kind: string; label: string; details: string; actor_name: string; occurred_at: Date }
export const FILES_FOLDER = 'ملفات الطلبات';
async function requestFilesRoot(): Promise<FolderRow> {
  const root = await createFolder(null, SYSTEM_ARCHIVE_FOLDER, 'system'); const top = await createFolder(root.id, REQUEST_ARCHIVE_FOLDER, 'system');
  await q('UPDATE dms_folders SET is_system = true WHERE id = ANY($1::uuid[]) AND NOT is_system', [[root.id, top.id]]);
  return sub(top, FILES_FOLDER);
}
export const LOG_NAME = 'سجل الخطوات.pdf';
export const FINAL_NAME = 'الملخص الختامي.pdf';
const CLOSED = ['مكتمل', 'مرفوض'];

const serialLocks = new Map<string, Promise<unknown>>();
async function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = serialLocks.get(key) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  serialLocks.set(key, run);
  try { return await run; } finally { if (serialLocks.get(key) === run) serialLocks.delete(key); }
}

// ------------------------------------------------------------------------------------------------ steps
export async function recordStep(requestId: string, key: string, kind: string, label: string, details: string, actor: { uid?: string; fullName?: string }, at?: Date) {
  await q(`INSERT INTO request_steps (id, request_id, step_key, kind, label, details, actor_uid, actor_name, occurred_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9::timestamptz, now())) ON CONFLICT (request_id, step_key) DO NOTHING`,
    [crypto.randomUUID(), requestId, key, kind, label, details.slice(0, 1000), actor.uid ?? '', actor.fullName ?? '', at ?? null]);
}

/** Derives the steps the existing tables already prove (same keys every time ⇒ nothing is ever duplicated). */
async function deriveSteps(requestId: string) {
  const ins = `INSERT INTO request_steps (id, request_id, step_key, kind, label, details, actor_uid, actor_name, occurred_at)`;
  await q(`${ins} SELECT gen_random_uuid(), h.request_id, 'hist:' || h.id,
      CASE WHEN h.action_note LIKE 'إنشاء معاملة%' THEN 'registered' WHEN h.action_note LIKE 'تحديث متابعة وزارة%' THEN 'ministry' WHEN h.action_note LIKE 'إرفاق%' THEN 'attachment'
           WHEN h.from_status <> h.to_status AND h.to_status = 'مكتمل' THEN 'closed' WHEN h.from_status <> h.to_status AND h.to_status = 'مرفوض' THEN 'rejected'
           WHEN h.from_status <> h.to_status AND h.to_status = 'مؤجل' THEN 'deferred' WHEN h.from_status <> h.to_status THEN 'status' ELSE 'update' END,
      CASE WHEN h.action_note LIKE 'إنشاء معاملة%' THEN 'تسجيل الملف' WHEN h.action_note LIKE 'تحديث متابعة وزارة%' THEN 'تحديث متابعة الجهة' WHEN h.action_note LIKE 'إرفاق%' THEN 'إرفاق مستند'
           WHEN h.from_status <> h.to_status AND h.to_status = 'مكتمل' THEN 'إغلاق الطلب (مكتمل)' WHEN h.from_status <> h.to_status AND h.to_status = 'مرفوض' THEN 'رفض الطلب'
           WHEN h.from_status <> h.to_status AND h.to_status = 'مؤجل' THEN 'تأجيل الطلب' WHEN h.from_status <> h.to_status THEN 'تغيير الحالة: من ' || h.from_status || ' إلى ' || h.to_status
           ELSE 'تعديل بيانات الطلب' END,
      h.action_note, h.actor_uid, h.actor_name, h.created_at
    FROM request_history h WHERE h.request_id = $1 ON CONFLICT (request_id, step_key) DO NOTHING`, [requestId]);
  const letters = `FROM corr_issues i JOIN corr_docs c ON c.document_id = i.document_id WHERE c.request_id = $1`;
  await q(`${ins} SELECT gen_random_uuid(), $1, 'issue:' || i.id || ':issued', 'letter', 'إصدار خطاب رسمي', i.tracking_number || ' — إلى ' || i.ministry_name, i.issued_by_uid, i.issued_by_name, i.issued_at ${letters} ON CONFLICT (request_id, step_key) DO NOTHING`, [requestId]);
  await q(`${ins} SELECT gen_random_uuid(), $1, 'issue:' || i.id || ':sent', 'sent', 'إرسال الخطاب', i.tracking_number || ' — الوسيلة: ' || COALESCE(i.sent_method, '') || CASE WHEN COALESCE(i.sent_note, '') <> '' THEN ' — ' || i.sent_note ELSE '' END,
      COALESCE(i.sent_by_uid, ''), COALESCE(i.sent_by_name, ''), i.sent_at ${letters} AND i.sent_at IS NOT NULL ON CONFLICT (request_id, step_key) DO NOTHING`, [requestId]);
  await q(`${ins} SELECT gen_random_uuid(), $1, 'issue:' || i.id || ':delivered', 'delivered', 'إثبات التسليم', i.tracking_number || COALESCE(' — ' || i.delivery_name, ''), COALESCE(i.delivered_by_uid, ''), COALESCE(i.delivered_by_name, ''), i.delivered_at
      ${letters} AND i.delivered_at IS NOT NULL ON CONFLICT (request_id, step_key) DO NOTHING`, [requestId]);
  await q(`${ins} SELECT gen_random_uuid(), $1, 'issue:' || i.id || ':cancelled', 'cancelled', 'إلغاء الخطاب', i.tracking_number || ' — السبب: ' || COALESCE(i.cancellation_reason, ''), COALESCE(i.cancelled_by_uid, ''), COALESCE(i.cancelled_by_name, ''), i.cancelled_at
      ${letters} AND i.cancelled_at IS NOT NULL ON CONFLICT (request_id, step_key) DO NOTHING`, [requestId]);
  await q(`${ins} SELECT gen_random_uuid(), $1, 'followup:' || i.id || ':' || (extract(epoch FROM i.follow_up_changed_at) * 1000)::bigint::text, 'followup', 'تعديل موعد المتابعة',
      i.tracking_number || ' — ' || COALESCE('الموعد الجديد: ' || i.follow_up_due_on::text, 'إزالة الموعد'), COALESCE(i.follow_up_changed_by_uid, ''), COALESCE(i.follow_up_changed_by_name, ''), i.follow_up_changed_at
      ${letters} AND i.follow_up_changed_at IS NOT NULL ON CONFLICT (request_id, step_key) DO NOTHING`, [requestId]);
  await q(`${ins} SELECT gen_random_uuid(), $1, 'copy:' || k.code, 'printed', 'إصدار نسخة الخطاب للطباعة / التسليم', i.tracking_number || ' — رمز النسخة ' || k.code, k.issued_by_uid, k.issued_by_name, k.issued_at
      FROM corr_issue_copies k JOIN corr_issues i ON i.id = k.issue_id JOIN corr_docs c ON c.document_id = i.document_id WHERE c.request_id = $1 ON CONFLICT (request_id, step_key) DO NOTHING`, [requestId]);
  await q(`${ins} SELECT gen_random_uuid(), $1, 'reply:' || r.incoming_doc_id, 'reply', 'رد الجهة', 'ردًا على ' || COALESCE(NULLIF(o.corr_number, ''), r.outgoing_doc_id) || COALESCE(' — وصل ' || r.received_at::date::text, ''),
      COALESCE(r.registered_by_uid, ''), COALESCE(r.registered_by_name, ''), COALESCE(r.registered_at, r.received_at, now())
      FROM corr_replies r JOIN corr_docs o ON o.document_id = r.outgoing_doc_id WHERE o.request_id = $1 ON CONFLICT (request_id, step_key) DO NOTHING`, [requestId]);
  await q(`${ins} SELECT gen_random_uuid(), $1, 'incoming:' || c.document_id, 'incoming', 'تسجيل وارد من الجهة', COALESCE(NULLIF(c.corr_number, ''), c.document_id), c.approved_by_uid, COALESCE(e.full_name, ''), COALESCE(c.approved_at, now())
      FROM corr_docs c LEFT JOIN employees e ON e.uid = c.approved_by_uid WHERE c.request_id = $1 AND c.direction = 'incoming' AND c.kind = 'letter' AND c.approved
        AND NOT EXISTS (SELECT 1 FROM corr_replies r WHERE r.incoming_doc_id = c.document_id) ON CONFLICT (request_id, step_key) DO NOTHING`, [requestId]);
}

// ------------------------------------------------------------------------------------------------ one request
const ministryIdsOf = async (r: ReqRow) => [...new Set([...(await q<{ ministry_id: string }>('SELECT ministry_id FROM request_ministries WHERE request_id = $1 ORDER BY created_at, ministry_id', [r.id])).map((x) => x.ministry_id), ...(r.ministry_id ? [r.ministry_id] : [])])];

async function importFile(kind: string, ref: string, buffer: Buffer, name: string, folder: FolderRow, title: string, actor: Actor, extra: { docType: string; category: string; source: string; ministryId?: string | null; locked?: boolean }) {
  const item = await ensureItem(kind, ref);
  if (item.document_id && (await q('SELECT 1 FROM dms_documents WHERE id = $1', [item.document_id])).length) return item.document_id;
  const sha = sha256(buffer); const tmp = path.join(tmpDir(), `auto-${crypto.randomUUID()}`);
  const ext = path.extname(name).slice(1).toLowerCase();
  try { await fsp.writeFile(tmp, buffer); await putBlob(tmp, sha, buffer.length, ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : ext ? `image/${ext === 'jpg' ? 'jpeg' : ext}` : 'application/octet-stream'); } finally { await fsp.rm(tmp, { force: true }); }
  const doc = await tx(async (client) => {
    const locked = (await q<{ document_id: string | null }>('SELECT document_id FROM archive_items WHERE kind = $1 AND ref = $2 FOR UPDATE', [kind, ref], client))[0];
    if (locked?.document_id) return { id: locked.document_id };
    const d = await createDocument({ folderId: folder.id, name, sha256: sha, size: buffer.length, emp: actor, source: extra.source, status: 'final', locked: extra.locked ?? false, confidentiality: 1, title, docType: extra.docType, category: extra.category, ministryId: extra.ministryId ?? null }, client);
    await markArchived(kind, ref, { folderId: folder.id, documentId: d.id, sha }, client);
    return { id: d.id };
  });
  kickQueue();
  return doc.id;
}

interface SyncOpts { actor?: Actor; row?: ReqRow }
export interface RequestFileResult { status: 'archived' | 'failed' | 'missing' | 'disabled'; folderId?: string; logDocumentId?: string; steps?: number; version?: number; error?: string }

/** Brings the whole file of one request up to date. Idempotent and never throws (a failure is recorded on the item and retried by the worker). */
export function syncRequestFile(requestId: string, opts: SyncOpts = {}): Promise<RequestFileResult> {
  return serial(`request:${requestId}`, () => syncNow(requestId, opts));
}

async function syncNow(requestId: string, opts: SyncOpts): Promise<RequestFileResult> {
  if (!archiveEnabled()) return { status: 'disabled' };
  const live = (await q<ReqRow>(`SELECT ${REQ_COLS} FROM requests WHERE id = $1`, [requestId]))[0];
  const r = live ?? opts.row;
  if (!r) return { status: 'missing' };
  const res = await guarded('request', r.id, async () => {
    if (live) await deriveSteps(r.id); // the request's own PDF is made by the request archive (request_archive); this file only links it as soon as it exists
    const cit = await syncCitizen(r.citizen_id);
    if (!cit) throw new Error('تعذر تجهيز مجلد المواطن');
    // the file folder lives in the request archive (hidden from accounts that cannot see requests: 404) and is SHOWN inside the citizen's «الطلبات (وارد وصادر)» folder by a link
    const fileFolder = await mappedFolder('request', r.id, await requestFilesRoot(), `${r.request_number} — ${r.title}`.slice(0, 120));
    await linkFolder(fileFolder, cit.requests);
    const mins = new Map<string, MinistryFolders>();
    for (const id of await ministryIdsOf(r)) { const m = await syncMinistry(id); if (m) mins.set(id, m); }
    const pdfDoc = (await q<{ document_id: string | null }>(`SELECT document_id FROM request_archive WHERE request_id = $1 AND status = 'archived'`, [r.id]))[0]?.document_id ?? null;
    const outgoing = r.direction === 'صادر'; const incomingRoot = await ensureRoot(ARCHIVE_ROOTS.incoming);

    // 1) the request's own PDF: stored once (system folder), shown in the citizen's folder, the request folder, the ministry folders and «الصادر/<وزارة>» or «الوارد»
    const ministryPlaces = [...mins.values()].flatMap((m) => (outgoing ? [m.sentTo, m.outRoot] : [m.receivedFrom]));
    await linkIntoFolder(pdfDoc, cit.requests, fileFolder, ...ministryPlaces, ...(outgoing ? (mins.size ? [] : [await noMinistryOutRoot()]) : [incomingRoot]));

    // 2) papers brought by the citizen (handwritten request scans) → «الأوراق التي قدّمها» (+ shown in the request folder); replies of the ministry → the request folder
    const scans = await q<{ id: string; file_name: string; rel_file_path: string; ministry_id: string; notes: string; uploaded_by_uid: string; uploaded_by_name: string }>(
      `SELECT id, file_name, rel_file_path, ministry_id, notes, uploaded_by_uid, uploaded_by_name FROM archive_docs WHERE request_id = $1 ORDER BY created_at, id`, [r.id]);
    for (const s of scans) {
      const reply = s.file_name.startsWith('رد_الوزارة_') || s.notes.startsWith('نسخة خطاب');
      let abs = ''; try { abs = resolveInsideOffice(s.rel_file_path); } catch { continue; }
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile() || fs.statSync(abs).size > 60 * 1024 * 1024) { await ensureItem('attachment', s.id); await markFailed('attachment', s.id, new Error('ملف المرفق غير موجود على القرص أو أكبر من الحد')); continue; }
      const mm = (reply && s.ministry_id && mins.get(s.ministry_id)) || null;
      const docId = await importFile('attachment', s.id, await fsp.readFile(abs), s.file_name, fileFolder, `${s.file_name} — ${r.request_number}`,
        { uid: s.uploaded_by_uid || 'system', fullName: s.uploaded_by_name || 'النظام' }, { docType: reply ? 'رد جهة' : 'ورقة مواطن', category: reply ? 'رد جهة' : 'أوراق المواطن', source: 'request-attachment', ministryId: s.ministry_id || null });
      if (reply) await linkIntoFolder(docId, ...(mm ? [mm.receivedFrom] : [...mins.values()].map((m) => m.receivedFrom)), incomingRoot);
      else await linkIntoFolder(docId, cit.papers); // the citizen's papers show the scan; it is stored (and protected) with the request it belongs to
      await linkToRecord(docId, 'request', r.id, r.request_number);
    }

    // 3) official letters of this request: shown in the request folder and the ministry's «الصادر إليها» / «الصادر/<وزارة>»; printed copies and delivery proofs are stored in the request folder
    const issues = await q<{ id: string; tracking_number: string; document_id: string; ministry_link_id: string | null; ministry_name: string; delivered_at: Date | null; delivery_name: string | null; delivery_bytes: Buffer | null; issued_by_uid: string; delivered_by_uid: string | null; delivered_by_name: string | null }>(
      `SELECT i.id, i.tracking_number, i.document_id, i.ministry_link_id, i.ministry_name, i.delivered_at, i.delivery_name, i.delivery_bytes, i.issued_by_uid, i.delivered_by_uid, i.delivered_by_name
         FROM corr_issues i JOIN corr_docs c ON c.document_id = i.document_id WHERE c.request_id = $1 ORDER BY i.issued_at, i.id`, [r.id]);
    for (const i of issues) {
      let mid = i.ministry_link_id ? (await q<{ ministry_id: string }>('SELECT ministry_id FROM request_ministries WHERE id = $1', [i.ministry_link_id]))[0]?.ministry_id : undefined;
      mid ??= (await q<{ id: string }>('SELECT id FROM ministries WHERE name = $1', [i.ministry_name]))[0]?.id;
      const m = mid ? mins.get(mid) ?? (await syncMinistry(mid)) : null;
      const outPlaces = m ? [m.sentTo, m.outRoot] : [await noMinistryOutRoot()];
      await linkIntoFolder(i.document_id, fileFolder, ...outPlaces);
      await linkToRecord(i.document_id, 'request', r.id, r.request_number);
      if (i.delivered_at && i.delivery_bytes) {
        const docId = await importFile('delivery', i.id, i.delivery_bytes, i.delivery_name || `${i.tracking_number}-delivery.pdf`, fileFolder, `إثبات تسليم ${i.tracking_number}`,
          { uid: i.delivered_by_uid || 'system', fullName: i.delivered_by_name || 'النظام' }, { docType: 'إثبات تسليم', category: 'إثبات تسليم', source: 'request-delivery', locked: true });
        await linkIntoFolder(docId, ...(m ? [m.sentTo] : []));
        await linkToRecord(docId, 'request', r.id, r.request_number);
      }
      for (const k of await q<{ code: string; pdf_bytes: Buffer; issued_by_uid: string; issued_by_name: string }>('SELECT code, pdf_bytes, issued_by_uid, issued_by_name FROM corr_issue_copies WHERE issue_id = $1 AND pdf_bytes IS NOT NULL ORDER BY issued_at, code', [i.id])) {
        const docId = await importFile('copy', k.code, k.pdf_bytes, `الخطاب المطبوع ${i.tracking_number}-${k.code}.pdf`, fileFolder, `نسخة مطبوعة من الخطاب ${i.tracking_number} (${k.code})`,
          { uid: k.issued_by_uid || 'system', fullName: k.issued_by_name || 'النظام' }, { docType: 'نسخة خطاب مطبوعة', category: 'خطاب مطبوع', source: 'request-copy', locked: true });
        await linkToRecord(docId, 'request', r.id, r.request_number);
      }
    }

    // 4) replies of the bodies (incoming letters registered against this request's letters or against the request): request folder, ministry «الوارد منها والردود», «الوارد»
    const replies = await q<{ document_id: string }>(`SELECT DISTINCT d.document_id FROM (
        SELECT rp.incoming_doc_id AS document_id FROM corr_replies rp JOIN corr_docs o ON o.document_id = rp.outgoing_doc_id WHERE o.request_id = $1
        UNION SELECT c.document_id FROM corr_docs c WHERE c.request_id = $1 AND c.direction = 'incoming' AND c.kind = 'letter' AND c.approved) d`, [r.id]);
    for (const x of replies) { await linkIntoFolder(x.document_id, fileFolder, incomingRoot, ...[...mins.values()].map((m) => m.receivedFrom)); await linkToRecord(x.document_id, 'request', r.id, r.request_number); }

    // 5) the step log (a new version after every new step; old versions stay) and, once the request is closed, the closing summary
    const steps = await q<Step>('SELECT step_key, kind, label, details, actor_name, occurred_at FROM request_steps WHERE request_id = $1 ORDER BY occurred_at, created_at, step_key', [r.id]);
    const minList = await q<{ ministry_name: string; dispatch_status: string }>('SELECT ministry_name, dispatch_status FROM request_ministries WHERE request_id = $1 ORDER BY created_at', [r.id]);
    const header = [
      { t: 'kv' as const, label: 'رقم الطلب', value: r.request_number }, { t: 'kv' as const, label: 'الاتجاه', value: r.direction }, { t: 'kv' as const, label: 'نوع الطلب', value: r.request_type },
      { t: 'kv' as const, label: 'المواطن', value: r.citizen_name }, { t: 'kv' as const, label: 'الجهة', value: minList.length ? minList.map((m) => m.ministry_name).join('، ') : r.ministry_name }, { t: 'kv' as const, label: 'الموضوع', value: r.title },
      { t: 'kv' as const, label: 'الحالة الحالية', value: r.status },
    ];
    const logFp = fingerprintOf('log', r.request_number, r.status, r.title, steps.map((s) => [s.step_key, s.label, s.details, s.actor_name, new Date(s.occurred_at).getTime()]));
    injectedFault('request-log');
    const stepBlocks = steps.flatMap((s, n) => [
      { t: 'text' as const, text: `${n + 1}. ${s.label}`, size: 28, color: '#142841' }, { t: 'text' as const, text: `${cairoText(s.occurred_at)} (توقيت القاهرة) — ${s.actor_name || 'النظام'}`, size: 22, color: '#555555' },
      ...(s.details ? [{ t: 'text' as const, text: s.details, size: 24 }] : []), { t: 'rule' as const },
    ]);
    const log = await storeAutoDoc({
      kind: 'request-log', ref: r.id, folder: fileFolder, name: LOG_NAME, title: `سجل خطوات الطلب ${r.request_number}`, fingerprint: logFp, docType: 'سجل خطوات', category: 'سجل طلب', note: `${steps.length} خطوة`,
      pdf: await renderPdf({ heading: 'سجل خطوات الطلب', subtitle: 'وثيقة آلية: تُضاف نسخة جديدة مع كل خطوة والنسخ القديمة محفوظة — التوقيت بتوقيت القاهرة', footer: r.request_number,
        blocks: [...header, { t: 'title', text: `الخطوات (${steps.length})` }, ...(stepBlocks.length ? stepBlocks : [{ t: 'text' as const, text: 'لا توجد خطوات مسجلة بعد.' }])] }),
    });
    if (log.changed) await audit(log.created ? 'إنشاء سجل خطوات طلب' : 'تحديث سجل خطوات طلب', 'request', r.id, `${r.request_number} ← ${log.archiveNo} (إصدار ${log.version}، ${steps.length} خطوة)`, opts.actor);
    await linkToRecord(log.documentId, 'request', r.id, r.request_number);

    if (CLOSED.includes(r.status)) {
      const finalFp = fingerprintOf('final', r.request_number, r.status, r.completion_date, r.official_response, minList, steps.length, steps.at(-1)?.step_key);
      const letters = issues.map((i) => i.tracking_number);
      const final = await storeAutoDoc({
        kind: 'request-final', ref: r.id, folder: fileFolder, name: FINAL_NAME, title: `الملخص الختامي للطلب ${r.request_number}`, fingerprint: finalFp, docType: 'ملخص ختامي', category: 'سجل طلب', note: `الحالة ${r.status}`,
        pdf: await renderPdf({ heading: 'الملخص الختامي للطلب', subtitle: 'وثيقة آلية تصدر عند إغلاق الطلب', footer: r.request_number,
          blocks: [...header, { t: 'kv', label: 'تاريخ التسجيل', value: r.submission_date }, { t: 'kv', label: 'تاريخ الإغلاق', value: r.completion_date || cairoText(steps.at(-1)?.occurred_at ?? new Date()).slice(0, 10) },
            { t: 'kv', label: 'النتيجة النهائية', value: r.status }, { t: 'kv', label: 'الرد الرسمي', value: r.official_response },
            { t: 'title', text: 'الجهات' }, ...(minList.length ? minList.map((m) => ({ t: 'text' as const, text: `${m.ministry_name} — ${m.dispatch_status}` })) : [{ t: 'text' as const, text: '—' }]),
            { t: 'title', text: 'الخطابات' }, ...(letters.length ? letters.map((t) => ({ t: 'text' as const, text: t })) : [{ t: 'text' as const, text: 'لا توجد خطابات رسمية.' }]),
            { t: 'kv', label: 'عدد الخطوات المسجلة', value: String(steps.length) }, { t: 'text', text: `آخر خطوة: ${steps.at(-1)?.label ?? '—'} (${steps.at(-1) ? cairoText(steps.at(-1)!.occurred_at) : '—'})`, size: 22, color: '#555555' }] }),
      });
      if (final.changed) await audit('إصدار ملخص ختامي لطلب', 'request', r.id, `${r.request_number} ← ${final.archiveNo}`, opts.actor);
      await linkToRecord(final.documentId, 'request', r.id, r.request_number);
    }
    await markArchived('request', r.id, { folderId: fileFolder.id, fingerprint: logFp, version: log.version, sha: pdfDoc ?? '' });
    return { folderId: fileFolder.id, logDocumentId: log.documentId, steps: steps.length, version: log.version };
  });
  return res.ok ? { status: 'archived', ...res.value } : { status: 'failed', error: res.error };
}

/** The route that did something to a request calls this: it records the explicit step (if any) and refreshes the file. */
export async function requestStep(requestId: string, step: { key: string; kind: string; label: string; details?: string; actor?: { uid?: string; fullName?: string } } | null, opts: SyncOpts = {}) {
  if (!archiveEnabled()) return;
  try { if (step) await recordStep(requestId, step.key, step.kind, step.label, step.details ?? '', step.actor ?? opts.actor ?? {}); } catch (e) { console.warn('[Archive structure] step not recorded:', (e as Error)?.message ?? e); }
  await syncRequestFile(requestId, opts);
}

/** A deleted request leaves the folders (its file folder and documents go to the archive's own recycle bin); restoring it brings the very same documents and history back. */
export async function suspendRequestFile(row: ReqRow, actor: Actor) {
  if (!archiveEnabled()) return;
  await recordStep(row.id, `deleted:${Date.now()}`, 'deleted', 'نقل الطلب إلى سلة المهملات', row.request_number, { uid: actor.uid, fullName: actor.fullName });
  await syncRequestFile(row.id, { actor, row });
  await hideTree('request', row.id);
}
export async function resumeRequestFile(requestId: string, actor: Actor) {
  if (!archiveEnabled()) return;
  await showTree('request', requestId);
  await archiveRequest(requestId, actor); // the request's own PDF comes back with the same document (request_archive: suspended → archived)
  await recordStep(requestId, `restored:${Date.now()}`, 'restored', 'استعادة الطلب من سلة المهملات', '', { uid: actor.uid, fullName: actor.fullName });
  await syncRequestFile(requestId, { actor });
}
/** Steps coming from the letter routes know only the letter: find the request it belongs to and refresh that file. */
export async function requestStepForIssue(issueId: string, actor?: Actor) {
  try { const r = (await q<{ request_id: string | null }>('SELECT c.request_id FROM corr_issues i JOIN corr_docs c ON c.document_id = i.document_id WHERE i.id = $1', [issueId]))[0]; if (r?.request_id) await syncRequestFile(r.request_id, { actor }); }
  catch (e) { console.warn('[Archive structure] letter step not archived:', (e as Error)?.message ?? e); }
}
export async function requestStepForDocument(documentId: string, actor?: Actor) {
  try { const r = (await q<{ request_id: string | null }>('SELECT request_id FROM corr_docs WHERE document_id = $1', [documentId]))[0]; if (r?.request_id) await syncRequestFile(r.request_id, { actor }); }
  catch (e) { console.warn('[Archive structure] correspondence step not archived:', (e as Error)?.message ?? e); }
}

// ------------------------------------------------------------------------------------------------ sweeps
/** Requests whose file is missing, failed, or out of date: a fact exists (history row, letter event, printed copy, reply, scan) that the step journal / folders do not show yet. */
export async function pendingRequestIds(limit: number, all = false): Promise<string[]> {
  return (await q<{ id: string }>(`SELECT r.id FROM requests r LEFT JOIN archive_items i ON i.kind = 'request' AND i.ref = r.id
    WHERE i.ref IS NULL OR (i.status IN ('pending','failed') AND (i.next_attempt_at <= now() OR $2::boolean)) OR (i.status = 'archived' AND (
         EXISTS (SELECT 1 FROM request_history h WHERE h.request_id = r.id AND NOT EXISTS (SELECT 1 FROM request_steps s WHERE s.request_id = r.id AND s.step_key = 'hist:' || h.id))
      OR (SELECT COALESCE(sum(1 + (x.sent_at IS NOT NULL)::int + (x.delivered_at IS NOT NULL)::int + (x.cancelled_at IS NOT NULL)::int + (x.follow_up_changed_at IS NOT NULL)::int), 0)
            FROM corr_issues x JOIN corr_docs c ON c.document_id = x.document_id WHERE c.request_id = r.id)
         > (SELECT count(*) FROM request_steps s WHERE s.request_id = r.id AND (s.step_key LIKE 'issue:%' OR s.step_key LIKE 'followup:%'))
      OR (SELECT count(*) FROM corr_issue_copies k JOIN corr_issues x ON x.id = k.issue_id JOIN corr_docs c ON c.document_id = x.document_id WHERE c.request_id = r.id)
         > (SELECT count(*) FROM request_steps s WHERE s.request_id = r.id AND s.step_key LIKE 'copy:%')
      OR (SELECT count(*) FROM corr_replies rp JOIN corr_docs o ON o.document_id = rp.outgoing_doc_id WHERE o.request_id = r.id)
         > (SELECT count(*) FROM request_steps s WHERE s.request_id = r.id AND s.step_key LIKE 'reply:%')
      OR i.sha256 <> COALESCE((SELECT ra.document_id FROM request_archive ra WHERE ra.request_id = r.id AND ra.status = 'archived'), '')
      OR EXISTS (SELECT 1 FROM archive_docs a WHERE a.request_id = r.id AND NOT EXISTS (SELECT 1 FROM archive_items x WHERE x.kind = 'attachment' AND x.ref = a.id))))
    ORDER BY r.created_at, r.id LIMIT $1`, [limit, all])).map((x) => x.id);
}
export type { CitizenFolders };
