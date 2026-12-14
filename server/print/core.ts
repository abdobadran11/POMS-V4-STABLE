// Print centre — data access: documents, templates, letterheads; links to a request / citizen / ministry; field values; reference numbers; finalising (the ONE archive copy, its folders and the request's step) and printing copies.
import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import { appendAuditPg } from '../pgStore.ts';
import { hasPermission } from '../rbac.ts';
import { archiveEnabled, requestStep, syncCitizen, syncMinistry, syncRequestFile } from '../archive/index.ts';
import { linkIntoFolder, linkToRecord, storeAutoDoc, sub } from '../archive/core.ts';
import { createFolder, getFolder, q, SYSTEM_ARCHIVE_FOLDER, tx, type Emp, type FolderRow } from '../dms/store.ts';
import { cairoToday, dmy, docPlainText, fieldLabel, formatReference, replaceFields, sanitizePrintDoc, type FieldValues, type PNode } from '../../src/lib/printDoc.ts';
import { renderPrintPdf, type PdfOut, type PrintLetterhead } from './render.ts';

export class HttpError extends Error { constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) { super(message); } }
export const fail = (status: number, message: string, extra?: Record<string, unknown>): never => { throw new HttpError(status, message, extra); };
export const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const PRINT_FOLDER = 'مستندات الطباعة';
export const canUsePrint = (e: Emp) => hasPermission(e, 'letters.design') || hasPermission(e, 'printing.execute');

// ------------------------------------------------------------------------------------------------ audit
export function audit(emp: Emp, ip: string, ua: string, action: string, targetType: string, targetId: string, details: string, opts: { client?: PoolClient; required?: boolean } = {}) {
  return appendAuditPg({ actorUid: emp.uid, actorUsername: emp.username, actorName: emp.fullName, action, module: 'letters', targetType, targetId, details: details.slice(0, 900), ipAddress: ip, userAgent: ua }, { client: opts.client, required: opts.required });
}
export interface Who { emp: Emp; ip: string; ua: string }
const aud = (w: Who, action: string, type: string, id: string, details: string, o: { client?: PoolClient; required?: boolean } = {}) => audit(w.emp, w.ip, w.ua, action, type, id, details, o);

// ------------------------------------------------------------------------------------------------ rows
export interface DocRow {
  id: string; reference_number: string | null; title: string; status: 'draft' | 'final' | 'printed'; content: PNode; content_version: number; search_text: string; template_id: string | null; letterhead_id: string | null; paper: string;
  request_id: string; ministry_link_id: string; citizen_id: string; ministry_id: string; field_overrides: FieldValues; final_content: PNode | null; final_sha256: string; final_size: number;
  dms_document_id: string | null; dms_folder_id: string | null; print_count: number; last_printed_at: Date | null; created_by_uid: string; created_by_name: string; finalized_by_name: string; finalized_at: Date | null;
  version: number; created_at: Date; updated_at: Date; deleted_at: Date | null;
}
const LIST_COLS = `d.id, d.reference_number, d.title, d.status, d.paper, d.request_id, d.citizen_id, d.ministry_id, d.print_count, d.last_printed_at, d.created_by_uid, d.created_by_name, d.finalized_at, d.version, d.created_at, d.updated_at`;
const visibleSql = (emp: Emp, params: unknown[], a = 'd') => {
  params.push(emp.uid, hasPermission(emp, 'requests.view'));
  return `${a}.deleted_at IS NULL AND (${a}.created_by_uid = $${params.length - 1} OR (${a}.status <> 'draft' AND ($${params.length}::boolean OR ${a}.request_id = '')))`;
};

export async function loadDoc(emp: Emp, id: string, client?: PoolClient, lock = false): Promise<DocRow | undefined> {
  if (!UUID.test(id)) return undefined;
  const params: unknown[] = [id];
  const vis = visibleSql(emp, params);
  return (await q<DocRow>(`SELECT d.* FROM print_documents d WHERE d.id = $1 AND ${vis}${lock ? ' FOR UPDATE' : ''}`, params, client))[0];
}

export async function listDocs(emp: Emp, f: { q?: string; status?: string; limit?: number; offset?: number; requestId?: string; citizenId?: string; ministryId?: string }) {
  const params: unknown[] = []; const conds: string[] = [visibleSql(emp, params)];
  if (f.status && ['draft', 'final', 'printed'].includes(f.status)) { params.push(f.status); conds.push(`d.status = $${params.length}`); }
  if (f.requestId) { params.push(f.requestId); conds.push(`d.request_id = $${params.length}`); }
  if (f.citizenId) { params.push(f.citizenId); conds.push(`d.citizen_id = $${params.length}`); }
  if (f.ministryId) { params.push(f.ministryId); conds.push(`d.ministry_id = $${params.length}`); }
  const text = (f.q ?? '').trim().slice(0, 80);
  if (text) {
    params.push(`%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`); const n = params.length;
    conds.push(`(d.title ILIKE $${n} OR d.reference_number ILIKE $${n} OR d.search_text ILIKE $${n} OR r.request_number ILIKE $${n} OR c.full_name ILIKE $${n} OR m.name ILIKE $${n})`);
  }
  params.push(Math.max(1, Math.min(f.limit ?? 50, 200)), Math.max(0, f.offset ?? 0));
  const rows = await q(`SELECT ${LIST_COLS}, r.request_number, c.full_name AS citizen_name, m.name AS ministry_name, count(*) OVER()::int AS total
      FROM print_documents d LEFT JOIN requests r ON r.id = NULLIF(d.request_id, '') LEFT JOIN citizens c ON c.id = NULLIF(d.citizen_id, '') LEFT JOIN ministries m ON m.id = NULLIF(d.ministry_id, '')
     WHERE ${conds.join(' AND ')} ORDER BY d.updated_at DESC, d.id LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  return { total: rows[0]?.total ?? 0, documents: rows.map(listApi) };
}

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
function listApi(r: Record<string, any>) {
  return { id: r.id, referenceNumber: r.reference_number, title: r.title, status: r.status, paper: r.paper, requestId: r.request_id, requestNumber: r.request_number ?? '', citizenId: r.citizen_id, citizenName: r.citizen_name ?? '',
    ministryId: r.ministry_id, ministryName: r.ministry_name ?? '', printCount: r.print_count, lastPrintedAt: iso(r.last_printed_at), createdByUid: r.created_by_uid, createdByName: r.created_by_name, finalizedAt: iso(r.finalized_at), version: r.version, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at) };
}
export function docApi(r: DocRow, extra: Record<string, unknown> = {}) {
  return { id: r.id, referenceNumber: r.reference_number, title: r.title, status: r.status, content: r.status === 'draft' ? r.content : (r.final_content ?? r.content), templateId: r.template_id, letterheadId: r.letterhead_id, paper: r.paper,
    requestId: r.request_id, ministryLinkId: r.ministry_link_id, citizenId: r.citizen_id, ministryId: r.ministry_id, fieldOverrides: r.field_overrides ?? {}, printCount: r.print_count, lastPrintedAt: iso(r.last_printed_at),
    createdByUid: r.created_by_uid, createdByName: r.created_by_name, finalizedAt: iso(r.finalized_at), finalizedByName: r.finalized_by_name, archiveDocumentId: r.dms_document_id, version: r.version, createdAt: iso(r.created_at), updatedAt: iso(r.updated_at), ...extra };
}

// ------------------------------------------------------------------------------------------------ links and field values
export interface Links { requestId: string; ministryLinkId: string; citizenId: string; ministryId: string }
interface ReqInfo { id: string; request_number: string; title: string; citizen_id: string; citizen_name: string; citizen_national_id: string; citizen_phone: string; ministry_id: string; ministry_name: string; submission_date: string; direction: string }
interface CitInfo { id: string; full_name: string; national_id: string; phone: string; registration_number: string }
export interface LinkCtx { links: Links; request?: ReqInfo; citizen?: CitInfo; ministryId: string; ministryName: string }

export async function resolveLinks(emp: Emp, raw: Partial<Links> | undefined, client?: PoolClient): Promise<LinkCtx> {
  const requestId = str(raw?.requestId, 80); const linkId = str(raw?.ministryLinkId, 80);
  let request: ReqInfo | undefined;
  if (requestId) {
    if (!hasPermission(emp, 'requests.view')) fail(403, 'ربط المستند بطلب يتطلب صلاحية عرض الطلبات');
    request = (await q<ReqInfo>(`SELECT id, request_number, title, citizen_id, citizen_name, citizen_national_id, citizen_phone, ministry_id, ministry_name, submission_date, direction FROM requests WHERE id = $1`, [requestId], client))[0];
    if (!request) fail(404, 'الطلب غير متاح');
  }
  let link: { ministry_id: string; ministry_name: string } | undefined;
  if (linkId) {
    if (!request) fail(400, 'اختر الطلب أولًا ثم الجهة');
    link = (await q<{ ministry_id: string; ministry_name: string }>('SELECT ministry_id, ministry_name FROM request_ministries WHERE id = $1 AND request_id = $2', [linkId, requestId], client))[0];
    if (!link) fail(400, 'هذه الجهة غير مرتبطة بالطلب');
  }
  let citizenId = request?.citizen_id ?? str(raw?.citizenId, 80); let citizen: CitInfo | undefined;
  if (citizenId) {
    if (!request && !hasPermission(emp, 'c360.view') && !hasPermission(emp, 'citizens.view')) fail(403, 'ربط المستند بمواطن يتطلب صلاحية عرض المواطنين');
    citizen = (await q<CitInfo>('SELECT id, full_name, national_id, phone, registration_number FROM citizens WHERE id = $1', [citizenId], client))[0];
    if (!citizen && !request) fail(404, 'المواطن غير متاح');
    if (!citizen) citizenId = request!.citizen_id;
  }
  let ministryId = link?.ministry_id ?? ''; let ministryName = link?.ministry_name ?? '';
  if (!ministryId && !request) {
    const raw2 = str(raw?.ministryId, 80);
    if (raw2) {
      if (!hasPermission(emp, 'ministries.view') && !hasPermission(emp, 'requests.view')) fail(403, 'ربط المستند بجهة يتطلب صلاحية عرض الجهات');
      const m = (await q<{ id: string; name: string }>('SELECT id, name FROM ministries WHERE id = $1', [raw2], client))[0];
      if (!m) fail(404, 'الجهة غير متاحة');
      ministryId = m!.id; ministryName = m!.name;
    }
  }
  if (!ministryId && request) { ministryId = request.ministry_id; ministryName = request.ministry_name; }
  if (ministryId && !ministryName) ministryName = (await q<{ name: string }>('SELECT name FROM ministries WHERE id = $1', [ministryId], client))[0]?.name ?? '';
  return { links: { requestId, ministryLinkId: linkId, citizenId, ministryId }, request, citizen, ministryId, ministryName };
}

export async function fieldValues(emp: Emp, ctx: LinkCtx, overrides: FieldValues | undefined, reference: string, now = new Date()): Promise<FieldValues> {
  const [me] = await q<{ job_title: string }>('SELECT job_title FROM employees WHERE uid = $1', [emp.uid]);
  const [office] = await q<{ office_name: string }>('SELECT office_name FROM office_settings LIMIT 1');
  const r = ctx.request; const c = ctx.citizen;
  const base: FieldValues = {
    citizen_name: c?.full_name ?? r?.citizen_name ?? '', national_id: c?.national_id ?? r?.citizen_national_id ?? '', citizen_phone: c?.phone ?? r?.citizen_phone ?? '', file_number: c?.registration_number ?? '',
    ministry_name: ctx.ministryName, request_number: r?.request_number ?? '', request_title: r?.title ?? '', request_date: r?.submission_date ? dmy(r.submission_date) : '',
    date: dmy(cairoToday(now)), reference, employee_name: emp.fullName, employee_title: me?.job_title ?? '', office_name: office?.office_name ?? '',
  };
  for (const [k, v] of Object.entries(overrides ?? {})) if (typeof v === 'string' && v.trim() && k in base) base[k] = v.trim().slice(0, 300);
  return base;
}

/** Overrides typed in the side panel: only known keys, bounded text. */
export function cleanOverrides(raw: unknown): FieldValues {
  const out: FieldValues = {}; if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === 'string' && v.trim() && ['citizen_name', 'national_id', 'citizen_phone', 'file_number', 'ministry_name', 'request_number', 'request_title', 'request_date', 'date', 'employee_name', 'employee_title', 'office_name'].includes(k)) out[k] = v.trim().slice(0, 300);
  return out;
}

// ------------------------------------------------------------------------------------------------ reference numbers
export async function nextReference(client: PoolClient, now = new Date()): Promise<string> {
  const year = Number(cairoToday(now).slice(0, 4));
  const [row] = await q<{ last_value: number }>('INSERT INTO print_counters (year, last_value) VALUES ($1, 1) ON CONFLICT (year) DO UPDATE SET last_value = print_counters.last_value + 1 RETURNING last_value', [year], client);
  return formatReference(year, row.last_value);
}
export async function peekReference(now = new Date()): Promise<string> {
  const year = Number(cairoToday(now).slice(0, 4));
  const [row] = await q<{ last_value: number }>('SELECT last_value FROM print_counters WHERE year = $1', [year]);
  return formatReference(year, (row?.last_value ?? 0) + 1);
}

// ------------------------------------------------------------------------------------------------ letterheads
export async function letterheadById(id: string | null | undefined, client?: PoolClient): Promise<PrintLetterhead | null> {
  if (!id || !UUID.test(id)) return null;
  const [r] = await q<{ kind: 'digital' | 'preprinted'; config: PrintLetterhead['config']; logo: Buffer | null; artwork: Buffer | null }>('SELECT kind, config, logo, artwork FROM print_letterheads WHERE id = $1 AND deleted_at IS NULL', [id], client);
  return r ? { kind: r.kind, config: r.config ?? {}, logo: r.logo, artwork: r.artwork } : null;
}

// ------------------------------------------------------------------------------------------------ archive placement
interface Placement { primary: FolderRow; also: FolderRow[] }
/** Where the one stored copy goes (the request's file folder, else «المستندات الآلية / مستندات الطباعة») and the folders that only show it by a link: the citizen's, the ministry's «الصادر إليها» and «الصادر / <الجهة>». */
async function placementFor(emp: Emp, ctx: LinkCtx): Promise<Placement> {
  let primary: FolderRow | null = null; const also: FolderRow[] = [];
  if (archiveEnabled()) {
    if (ctx.request) {
      const r = await syncRequestFile(ctx.request.id, { actor: emp });
      if (r.status === 'archived' && r.folderId) primary = await getFolder(r.folderId);
    }
    const cit = ctx.citizen ? await syncCitizen(ctx.citizen.id) : null;
    if (cit) also.push(ctx.request ? cit.requests : cit.folder);
    const min = ctx.ministryId ? await syncMinistry(ctx.ministryId) : null;
    if (min) also.push(min.sentTo, min.outRoot);
  }
  if (!primary) primary = await sub(await createFolder(null, SYSTEM_ARCHIVE_FOLDER, 'system'), PRINT_FOLDER);
  return { primary, also: also.filter((f) => f.id !== primary!.id) };
}

// ------------------------------------------------------------------------------------------------ finalise and print
export interface FinalizeOut { row: DocRow; issuedNow: boolean; pdf?: PdfOut }

/** Draft → final, exactly once: reference number, one archive document (in the request's file folder, linked in the citizen's and ministry's folders), the step «إصدار الخطاب» in the request's log. A document that is already final is returned as it is (no second archive copy). */
export async function finalizeDoc(w: Who, id: string, o: { printed: boolean; allowBlank: boolean }): Promise<FinalizeOut> {
  const emp = w.emp;
  const first = await loadDoc(emp, id);
  if (!first) return fail(404, 'المستند غير متاح');
  if (first.status !== 'draft') return { row: first, issuedNow: false };
  if (first.created_by_uid !== emp.uid) return fail(403, 'مسودة غيرك لا تُصدَر إلا من صاحبها');
  if (!hasPermission(emp, 'letters.design')) return fail(403, 'إصدار المستند يتطلب صلاحية مصمم الخطابات');
  if (!hasPermission(emp, 'archive.view')) return fail(403, 'إصدار المستند يتطلب صلاحية الأرشيف');
  const parsed = sanitizePrintDoc(first.content);
  if (!parsed.ok) return fail(400, parsed.error);
  const ctx = await resolveLinks(emp, { requestId: first.request_id, ministryLinkId: first.ministry_link_id, citizenId: first.citizen_id, ministryId: first.ministry_id });
  const where = await placementFor(emp, ctx);
  const letterhead = await letterheadById(first.letterhead_id);

  const out = await tx(async (client) => {
    const row = await loadDoc(emp, id, client, true);
    if (!row) return fail(404, 'المستند غير متاح');
    if (row.status !== 'draft') return { row, issuedNow: false } as FinalizeOut;
    if (row.version !== first.version) return fail(409, 'المستند تغيّر أثناء الإصدار. افتحه من جديد ثم أعد المحاولة');
    const ref = await nextReference(client);
    const values = await fieldValues(emp, ctx, row.field_overrides, ref);
    const filled = replaceFields(parsed.doc, values, o.allowBlank ? '..........' : undefined);
    if (filled.missing.length && !o.allowBlank) return fail(409, `هذه البيانات ناقصة: ${filled.missing.map(fieldLabel).join('، ')}. اربط المستند بالملف أو اكتبها في اللوحة الجانبية.`, { missing: filled.missing });
    const pdf = await renderPrintPdf(filled.doc, { letterhead, reference: ref });
    const sha = crypto.createHash('sha256').update(pdf).digest('hex');
    const stored = await storeAutoDoc({ kind: 'print', ref: row.id, folder: where.primary, name: `${ref}.pdf`, title: row.title || ref, pdf, fingerprint: sha, docType: 'مستند مطبوع', category: 'مطبوعات', ministryId: ctx.ministryId || null, actor: { uid: emp.uid, username: emp.username, fullName: emp.fullName } });
    const [upd] = await q<DocRow>(`UPDATE print_documents SET status = 'final', reference_number = $2, final_content = $3, final_sha256 = $4, final_size = $5, dms_document_id = $6, dms_folder_id = $7,
        finalized_by_uid = $8, finalized_by_name = $9, finalized_at = now(), citizen_id = $10, ministry_id = $11, version = version + 1, updated_at = now() WHERE id = $1 RETURNING *`,
      [row.id, ref, JSON.stringify(filled.doc), sha, pdf.length, stored.documentId, where.primary.id, emp.uid, emp.fullName, ctx.citizen?.id ?? row.citizen_id, ctx.ministryId || row.ministry_id], client);
    await q(`INSERT INTO print_document_versions (id, document_id, version, title, content, reason, saved_by_uid, saved_by_name) VALUES ($1,$2,$3,$4,$5,'final',$6,$7) ON CONFLICT DO NOTHING`,
      [crypto.randomUUID(), row.id, upd.version, upd.title, JSON.stringify(parsed.doc), emp.uid, emp.fullName], client);
    await aud(w, o.printed ? 'إصدار مستند مطبوع وطباعته' : 'إصدار مستند وحفظه في الأرشيف', 'print-document', row.id, `${ref} — ${row.title}`, { client, required: true });
    return { row: upd, issuedNow: true, pdf } as FinalizeOut;
  });

  if (out.issuedNow) await afterIssue(w, out.row, ctx, where, o.printed ? 'إصدار الخطاب وطباعته' : 'إصدار الخطاب وحفظه في الأرشيف');
  return out;
}

/** Links of the one archive document into the other folders + the step in the request's log. Idempotent: it can run again (a reprint, a retry) without adding anything twice. */
async function afterIssue(w: Who, row: DocRow, ctx: LinkCtx, where: Placement, label: string) {
  const docId = row.dms_document_id!;
  await linkIntoFolder(docId, ...where.also);
  if (ctx.request) await linkToRecord(docId, 'request', ctx.request.id, ctx.request.request_number);
  if (ctx.citizen) await linkToRecord(docId, 'citizen', ctx.citizen.id, row.reference_number ?? '');
  if (ctx.ministryId) await linkToRecord(docId, 'ministry', ctx.ministryId, row.reference_number ?? '');
  if (ctx.request) await requestStep(ctx.request.id, { key: `print:${row.id}:issued`, kind: 'letter', label, details: `${row.reference_number} — ${row.title}${ctx.ministryName ? ` — إلى ${ctx.ministryName}` : ''}`, actor: { uid: w.emp.uid, fullName: w.emp.fullName } }, { actor: w.emp });
}

/** A printed copy of a final document: same reference number, a new copy number and code (printed in its footer). The archive keeps the one document; each copy is recorded (and, for a request, one step). */
export async function printCopy(w: Who, id: string, o: { allowBlank?: boolean } = {}): Promise<{ row: DocRow; pdf: PdfOut; code: string; copyNo: number; issuedNow: boolean }> {
  const emp = w.emp;
  const issued = await finalizeDoc(w, id, { printed: true, allowBlank: !!o.allowBlank });
  let row = issued.row;
  if (!canUsePrint(emp)) return fail(403, 'الطباعة تتطلب صلاحية الطباعة');
  const content = row.final_content; if (!content) return fail(409, 'المستند لا يحوي نسخة نهائية');
  const letterhead = await letterheadById(row.letterhead_id);
  const code = crypto.randomBytes(8).toString('hex').toUpperCase();
  const pdf = await renderPrintPdf(content, { letterhead, reference: row.reference_number ?? '', copyCode: code });
  const sha = crypto.createHash('sha256').update(pdf).digest('hex');
  const copyNo = await tx(async (client) => {
    const locked = await loadDoc(emp, id, client, true); if (!locked) return fail(404, 'المستند غير متاح');
    const [n] = await q<{ n: number }>('SELECT coalesce(max(copy_no), 0)::int + 1 AS n FROM print_copies WHERE document_id = $1', [id], client);
    await q('INSERT INTO print_copies (id, document_id, copy_no, code, sha256, pdf_bytes, issued_by_uid, issued_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [crypto.randomUUID(), id, n.n, code, sha, pdf, emp.uid, emp.fullName], client);
    const [upd] = await q<DocRow>(`UPDATE print_documents SET status = 'printed', print_count = print_count + 1, last_printed_at = now(), updated_at = now(), version = version + 1 WHERE id = $1 RETURNING *`, [id], client);
    row = upd;
    await aud(w, 'طباعة نسخة من مستند', 'print-document', id, `${row.reference_number} — نسخة ${n.n} — كود ${code}`, { client, required: true });
    return n.n;
  });
  if (!issued.issuedNow && row.request_id) {
    await requestStep(row.request_id, { key: `print:${id}:copy:${code}`, kind: 'printed', label: 'طباعة نسخة من الخطاب', details: `${row.reference_number} — نسخة ${copyNo} — كود ${code}`, actor: { uid: emp.uid, fullName: emp.fullName } }, { actor: emp });
  }
  return { row, pdf, code, copyNo, issuedNow: issued.issuedNow };
}

export const searchText = (doc: PNode) => docPlainText(doc).slice(0, 20000);
