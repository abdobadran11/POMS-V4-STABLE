import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import type { ChatContext } from '../chat.ts';
import { appendAuditPg } from '../pgStore.ts';
import { hasPermission } from '../rbac.ts';
import { requestStepForIssue } from '../archive/index.ts';
import { createDocument, createFolder, docScopeSql, folderWritable, putBlob, q, scopeFor, tmpDir, tx, type Emp } from '../dms/store.ts';
import { kickQueue } from '../dms/jobs.ts';
import { letterForm, validateLetterFields, withLetterFields } from '../../src/lib/letterForms.ts';
import { renderOfficialLetter, type OfficialLetter } from './letter-pdf.ts';

import { importLetterhead } from './letterhead.ts';

const input = (value: unknown, length: number) => typeof value === 'string' ? value.trim().slice(0, length) : '';
const cairoDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

const issueIdFor = (uid: string, key: string) => crypto.createHash('sha256').update(JSON.stringify([uid, key])).digest('hex');
const DRAFT_KEY = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const DRAFT_FIELDS = {
  requestId: 80, ministryLinkId: 80, ministry: 150, templateId: 120, referenceNumber: 100,
  title: 180, bodyTemplate: 16000, officeTitle: 120, deputyName: 120, signatureTitle: 120, footer: 250,
};

export interface LetterIssue { id: string; letter: OfficialLetter; tracking_number: string }

export async function sendTrackedLetterCopy(req: Request, res: Response, issue: LetterIssue, emp: Emp, inline = false) {
  const code = crypto.randomBytes(8).toString('hex').toUpperCase();
  const mode = req.query.paper;
  if (mode !== undefined && mode !== 'stock' && mode !== 'gray' && mode !== 'color' && mode !== 'none')
    return res.status(400).json({ error: 'نوع الورق غير صالح' });
  const layout = { ...issue.letter };
  if (mode === 'none') delete layout.letterhead;
  else if (mode === 'stock' || mode === 'gray' || mode === 'color') {
    layout.letterhead ??= 'office-a4';
    layout.paper = mode;
  }
  const pdf = await renderOfficialLetter(layout, code);
  const sha = crypto.createHash('sha256').update(pdf).digest('hex');
  const stored = await tx(async (client) => {
    const live = await q('SELECT id FROM corr_issues WHERE id=$1 AND ($2::boolean OR cancelled_at IS NULL) FOR UPDATE', [issue.id, inline], client);
    if (!live.length) return false;
    await q('INSERT INTO corr_issue_copies (code, issue_id, sha256, issued_by_uid, issued_by_name, pdf_bytes) VALUES ($1,$2,$3,$4,$5,$6)',
      [code, issue.id, sha, emp.uid, emp.fullName, pdf], client);
    await appendAuditPg({
      actorUid: emp.uid, actorUsername: emp.username, actorName: emp.fullName, action: inline ? 'معاينة نسخة خطاب برقم تتبع' : 'إصدار نسخة PDF للتسليم',
      module: 'letters', targetType: 'correspondence', targetId: issue.id, details: code,
      ipAddress: req.socket.remoteAddress ?? '', userAgent: String(req.headers['user-agent'] ?? ''),
    }, { client, required: true });
    return true;
  });
  if (!stored) return res.status(409).json({ error: 'الخطاب ملغي' });
  await requestStepForIssue(issue.id, emp);
  const name = `${issue.tracking_number}-${code}.pdf`;
  res.set('Cache-Control', 'private, no-store').set('X-Content-Type-Options', 'nosniff').type('application/pdf');
  if (inline) res.set('Content-Disposition', `inline; filename="${name}"`);
  else res.attachment(name);
  return res.send(pdf);
}

export function registerLetterIssues(app: Express, ctx: ChatContext) {
  const { requireAuth, requirePerm } = ctx;
  const employee = (req: Request) => (req as Request & { employee: Emp }).employee;
  const auth = [requireAuth, requirePerm('archive.view')];
  const handle = (fn: (req: Request, res: Response) => Promise<unknown>) => ctx.asyncHandler(async (req, res) => { await fn(req, res); });
  const issueFor = async (req: Request) => {
    const args: unknown[] = [req.params.id];
    const scope = docScopeSql(await scopeFor(employee(req)), args);
    return (await q<LetterIssue>(
      `SELECT i.id, i.letter, i.tracking_number FROM corr_issues i JOIN dms_documents d ON d.id::text = i.document_id
        WHERE i.id = $1 AND ${scope}`, args))[0];
  };
  const audit = (req: Request, action: string, id: string, details: string, required = false) => {
    const emp = employee(req);
    return appendAuditPg({ actorUid: emp.uid, actorUsername: emp.username, actorName: emp.fullName, action, module: 'letters', targetType: 'correspondence', targetId: id, details, ipAddress: req.socket.remoteAddress ?? '', userAgent: String(req.headers['user-agent'] ?? '') }, { required });
  };

  const draftAuth = [...auth, requirePerm('letters.design')];
  app.get('/api/letterheads', ...auth, handle(async (_req, res) => {
    res.json(await q('SELECT id,name FROM corr_letterheads ORDER BY name,id'));
  }));
  app.post('/api/letterheads', ...auth, requirePerm('letters.templates'), handle(async (req, res) => {
    const name = input(req.body?.name, 100);
    const data = req.body?.pdf;
    if (!name || typeof data !== 'string' || data.length > 7_000_000) return res.status(400).json({ error: 'اسم أو حجم ملف غير صالح' });
    let artwork: Buffer;
    try { artwork = await importLetterhead(Buffer.from(data, 'base64')); }
    catch { return res.status(400).json({ error: 'اختر PDF سليمًا من صفحة A4 واحدة بالطول' }); }
    const id = crypto.createHash('sha256').update(artwork).update(name).digest('hex');
    await q('INSERT INTO corr_letterheads(id,name,artwork) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [id,name,artwork]);
    res.json({ id,name });
  }));
  app.get('/api/letter-drafts', ...draftAuth, handle(async (req, res) => {
    const emp = employee(req);
    res.json({ drafts: await q(`SELECT id, version, updated_at, content FROM corr_letter_drafts
      WHERE owner_uid=$1 AND ($2::boolean OR coalesce(content->>'requestId','')='')
      ORDER BY updated_at DESC, id`, [emp.uid, hasPermission(emp, 'requests.view')]) });
  }));

  app.put('/api/letter-drafts/:id', ...draftAuth, handle(async (req, res) => {
    const emp = employee(req);
    const id = String(req.params.id).toLowerCase();
    const data = req.body?.content;
    const version = req.body?.version;
    if (!DRAFT_KEY.test(id) || !Number.isSafeInteger(version) || version < 0 || !data || typeof data !== 'object' ||
        !Object.entries(DRAFT_FIELDS).every(([key, limit]) => typeof data[key] === 'string' && data[key].length <= limit)) {
      return res.status(400).json({ error: 'بيانات المسودة غير صالحة أو تجاوزت الحد المسموح' });
    }
    const content = Object.fromEntries(Object.keys(DRAFT_FIELDS).map((key) => [key, data[key]]));
    if (typeof data.letterhead === 'string') content.letterhead = input(data.letterhead, 80);
    if (['stock','color','gray'].includes(data.paper)) content.paper = data.paper;
    if (data.formValues !== undefined) {
      const form = letterForm(content.templateId);
      if (!form) return res.status(400).json({ error: 'الفورم غير متاح' });
      const values = validateLetterFields(form, data.formValues, false);
      if (values.error) return res.status(400).json({ error: values.error });
      content.formValues = values.fields;
    }
    if (content.requestId) {
      if (!hasPermission(emp, 'requests.view')) return res.status(403).json({ error: 'ربط الخطاب يتطلب صلاحية عرض الطلبات' });
      if (!(await q('SELECT 1 FROM requests WHERE id=$1', [content.requestId])).length) return res.status(404).json({ error: 'الطلب غير متاح' });
    }
    if (content.ministryLinkId && !(await q('SELECT 1 FROM request_ministries WHERE id=$1 AND request_id=$2', [content.ministryLinkId, content.requestId])).length) {
      return res.status(400).json({ error: 'الجهة غير مرتبطة بهذا الطلب' });
    }
    const [row] = await tx(async (client) => {
      const issueId = issueIdFor(emp.uid, id);
      await q('SELECT pg_advisory_xact_lock(hashtext($1))', [issueId], client);
      if ((await q('SELECT 1 FROM corr_issues WHERE id=$1', [issueId], client)).length) return [];
      if (version === 0) return q(`INSERT INTO corr_letter_drafts (owner_uid,id,content)
        VALUES ($1,$2,$3) ON CONFLICT (owner_uid,id) DO NOTHING RETURNING id, version, updated_at, content`, [emp.uid, id, JSON.stringify(content)], client);
      return q(`UPDATE corr_letter_drafts SET content=$3, version=version+1, updated_at=now()
        WHERE owner_uid=$1 AND id=$2 AND version=$4 RETURNING id,version,updated_at,content`, [emp.uid, id, JSON.stringify(content), version], client);
    });
    if (!row) return res.status(409).json({ error: 'المسودة اتغيّرت أو اتصدرت. حدّث قائمة المسودات قبل المحاولة' });
    res.json(row);
  }));

  app.post('/api/letter-issues', ...auth, requirePerm('letters.design'), handle(async (req, res) => {
    const b = req.body ?? {};
    const emp = employee(req);
    const nonce = input(b.issueKey, 80).toLowerCase();
    const draftVersion = b.draftVersion;
    const title = input(b.title, 180);
    const body = input(b.body, 16000);
    const form = letterForm(b.formId);
    const reqId = input(b.requestId, 80);
    const linkId = input(b.ministryLinkId, 80);
    if (!/^[0-9a-f-]{36}$/i.test(nonce) || (draftVersion !== undefined && (!DRAFT_KEY.test(nonce) || !Number.isSafeInteger(draftVersion) || draftVersion < 1)) || !title || !body || b.body.length > 16000 || (linkId && !reqId)) {
      return res.status(400).json({ error: 'بيانات إصدار الخطاب غير مكتملة' });
    }
    if (b.formId !== undefined && !form) return res.status(400).json({ error: 'الفورم غير متاح' });
    const values = form ? validateLetterFields(form, b.formValues, true) : { fields: {} };
    if ('error' in values && values.error) return res.status(400).json({ error: values.error });
    const completeBody = withLetterFields(body, form, values.fields);
    if (completeBody.length > 16000) return res.status(400).json({ error: 'محتوى الخطاب والحقول تجاوز الحد المسموح' });
    if (reqId && !hasPermission(emp, 'requests.view')) return res.status(403).json({ error: 'ربط الخطاب يتطلب صلاحية عرض الطلبات' });
    const issueId = issueIdFor(emp.uid, nonce);
    const date = cairoDate();
    const tracking = `SAD-${date.slice(0, 4)}-${issueId.slice(0, 20).toUpperCase()}`;
    const request = reqId ? (await q<{ citizen_id: string; citizen_name: string; request_number: string; ministry_name: string }>(
      'SELECT citizen_id, citizen_name, request_number, ministry_name FROM requests WHERE id = $1', [reqId]))[0] : null;
    if (reqId && !request) return res.status(404).json({ error: 'الطلب غير متاح' });
    const links = reqId ? await q<{ id: string; ministry_id: string; ministry_name: string }>(
      'SELECT id, ministry_id, ministry_name FROM request_ministries WHERE request_id = $1', [reqId]) : [];
    const link = links.find((row) => row.id === linkId);
    if ((links.length || linkId) && !link) return res.status(400).json({ error: 'اختر جهة مرتبطة بهذا الطلب' });
    const ministry = link?.ministry_name || request?.ministry_name || input(b.ministry, 150);
    if (!ministry) return res.status(400).json({ error: 'حدد الجهة المرسل إليها الخطاب' });

    const scope = await scopeFor(emp);
    const root = await createFolder(null, 'المستندات الآلية', 'system');
    const folder = await createFolder(root.id, 'الخطابات الصادرة', 'system');
    if (!folderWritable(scope, folder.path)) return res.status(403).json({ error: 'مجلد الخطابات للقراءة فقط' });
    const letter: OfficialLetter = {
      title, body: completeBody.replaceAll('{{reference_number}}', tracking), officeTitle: input(b.officeTitle, 120),
      deputyName: input(b.deputyName, 120), signatureTitle: input(b.signatureTitle, 120),
      footer: input(b.footer, 250), tracking, ministry, date,
    };
    if (b.letterhead) {
      if (typeof b.letterhead !== 'string' || !['stock','color','gray'].includes(b.paper) ||
          !(await q('SELECT id FROM corr_letterheads WHERE id=$1', [b.letterhead])).length)
        return res.status(400).json({ error: 'اختيار ورق الخطاب غير صالح' });
      letter.letterhead = b.letterhead;
      letter.paper = b.paper;
    }
    const prior = (await q('SELECT id, tracking_number, document_id FROM corr_issues WHERE id=$1', [issueId]))[0];
    if (prior) return res.json(prior);
    const pdf = await renderOfficialLetter(letter);
    const sha = crypto.createHash('sha256').update(pdf).digest('hex');
    const tmp = path.join(tmpDir(), `letter-${crypto.randomUUID()}`);
    try { await fs.writeFile(tmp, pdf); await putBlob(tmp, sha, pdf.length, 'application/pdf'); }
    finally { await fs.rm(tmp, { force: true }); }
    const result = await tx(async (client) => {
      await q('SELECT pg_advisory_xact_lock(hashtext($1))', [issueId], client);
      const existing = (await q('SELECT id, tracking_number, document_id FROM corr_issues WHERE id = $1', [issueId], client))[0];
      if (existing) return { row: existing, created: false };
      if (DRAFT_KEY.test(nonce)) {
        const [draft] = await q<{ version: number; content: { requestId: string; ministryLinkId: string; templateId?: string; formValues?: Record<string, string> } }>(
          'SELECT version, content FROM corr_letter_drafts WHERE owner_uid=$1 AND id=$2', [emp.uid, nonce], client);
        if (draft?.version !== draftVersion || (draft && (draft.content.requestId !== reqId || draft.content.ministryLinkId !== linkId || (draft.content.formValues && draft.content.templateId !== b.formId)))) return null;
        if (draft) await q('DELETE FROM corr_letter_drafts WHERE owner_uid=$1 AND id=$2', [emp.uid, nonce], client);
      }
      const doc = await createDocument({
        folderId: folder.id, name: `${tracking}.pdf`, sha256: sha, size: pdf.length, emp,
        title, source: 'system', status: 'final', locked: true, confidentiality: 1,
        ministryId: link?.ministry_id, category: 'خطاب صادر', docType: 'خطاب رسمي',
      }, client);
      await q(`INSERT INTO corr_docs (document_id, direction, approved, request_id, citizen_id, corr_number, corr_date, approved_by_uid, approved_at)
        VALUES ($1,'outgoing',true,$2,$3,$4,$5,$6,now())`, [doc.id, reqId || null, request?.citizen_id || null, tracking, date, emp.uid], client);
      for (const [type, id] of [['request', reqId], ['citizen', request?.citizen_id], ['ministry', link?.ministry_id], ['outgoing', tracking]]) {
        if (id) await q('INSERT INTO dms_links (id, document_id, target_type, target_id, label, created_by_uid) VALUES ($1,$2,$3,$4,$5,$6)',
          [crypto.randomUUID(), doc.id, type, id, tracking, emp.uid], client);
      }
      await q(`INSERT INTO printed_docs (id, reference_number, title, request_id, request_number, citizen_name, ministry_name,
        rendered_content, office_title, deputy_name, signature_title, footer_text, created_by_uid, created_by_name)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [issueId, tracking, title, reqId, request?.request_number || '', request?.citizen_name || '', ministry, letter.body,
        letter.officeTitle, letter.deputyName, letter.signatureTitle, letter.footer, emp.uid, emp.fullName], client);
      await q('UPDATE employees SET letters_created_count = letters_created_count + 1 WHERE uid = $1', [emp.uid], client);
      const [row] = await q(`INSERT INTO corr_issues (id, tracking_number, document_id, ministry_link_id, ministry_name, letter, issued_by_uid, issued_by_name)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, tracking_number, document_id`,
      [issueId, tracking, doc.id, link?.id || null, ministry, JSON.stringify(letter), emp.uid, emp.fullName], client);
      return { row, created: true };
    });
    if (!result) return res.status(409).json({ error: 'المسودة اتغيّرت. افتح أحدث نسخة قبل إصدار الخطاب' });
    if (result.created) { kickQueue(); await audit(req, 'إصدار خطاب رسمي', issueId, tracking); await requestStepForIssue(issueId, emp); }
    res.status(result.created ? 201 : 200).json(result.row);
  }));

  app.put('/api/letter-issues/:id/follow-up', ...auth, requirePerm('requests.update'), handle(async (req, res) => {
    const issue = await issueFor(req);
    if (!issue) return res.status(404).json({ error: 'الخطاب غير متاح' });
    const dueOn = req.body?.dueOn;
    if (dueOn !== null) {
      const date = typeof dueOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dueOn) && !dueOn.startsWith('0000')
        ? new Date(`${dueOn}T00:00:00Z`) : null;
      if (!date || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== dueOn) {
        return res.status(400).json({ error: 'أدخل تاريخ متابعة صحيحًا' });
      }
    }
    const emp = employee(req);
    const changed = await q(`UPDATE corr_issues SET follow_up_due_on=$2, follow_up_changed_at=now(),
      follow_up_changed_by_uid=$3, follow_up_changed_by_name=$4
      WHERE id=$1 AND cancelled_at IS NULL RETURNING id`, [issue.id, dueOn, emp.uid, emp.fullName]);
    if (!changed.length) return res.status(409).json({ error: 'لا يمكن تغيير موعد متابعة خطاب ملغي' });
    await audit(req, 'تعديل موعد متابعة خطاب', issue.id, dueOn ?? 'إزالة الموعد');
    await requestStepForIssue(issue.id, emp);
    res.json({ ok: true });
  }));

  app.post('/api/letter-issues/:id/dispatch', ...auth, requirePerm('requests.update'), handle(async (req, res) => {
    const issue = await issueFor(req);
    if (!issue) return res.status(404).json({ error: 'الخطاب غير متاح' });
    const method = input(req.body?.method, 80);
    if (!method) return res.status(400).json({ error: 'اختر وسيلة الإرسال' });
    const emp = employee(req);
    const rows = await tx(async (client) => {
      const updated = await q<{ ministry_link_id: string | null; sent_at: Date }>(`UPDATE corr_issues
        SET sent_at=now(), sent_method=$2, sent_note=$3, sent_by_uid=$4, sent_by_name=$5
        WHERE id=$1 AND sent_at IS NULL AND cancelled_at IS NULL RETURNING ministry_link_id, sent_at`,
      [issue.id, method, input(req.body?.note, 500), emp.uid, emp.fullName], client);
      if (updated[0]?.ministry_link_id) await q(`UPDATE request_ministries SET
        dispatch_status=CASE WHEN dispatch_status='not_sent' THEN 'waiting_reply' ELSE dispatch_status END,
        sent_at=coalesce(sent_at,$2), sent_by_uid=coalesce(sent_by_uid,$3),
        sent_by_name=coalesce(sent_by_name,$4), updated_at=now(), version=version+1 WHERE id=$1`,
      [updated[0].ministry_link_id, updated[0].sent_at, emp.uid, emp.fullName], client);
      return updated;
    });
    if (!rows.length) return res.status(409).json({ error: 'الخطاب ملغي أو تم تسجيل إرساله مسبقًا' });
    await audit(req, 'تسجيل إرسال خطاب', issue.id, method);
    await requestStepForIssue(issue.id, emp);
    res.json({ ok: true });
  }));

  app.post('/api/letter-issues/:id/cancel', ...auth, requirePerm('dashboard.manager'), requirePerm('requests.update'), handle(async (req, res) => {
    const issue = await issueFor(req);
    if (!issue) return res.status(404).json({ error: 'الخطاب غير متاح' });
    const reason = input(req.body?.reason, 500);
    if (!reason) return res.status(400).json({ error: 'أدخل سبب الإلغاء' });
    const emp = employee(req);
    const changed = await tx(async (client) => {
      const rows = await q(`UPDATE corr_issues SET cancelled_at=now(), cancelled_by_uid=$2, cancelled_by_name=$3, cancellation_reason=$4
        WHERE id=$1 AND cancelled_at IS NULL RETURNING id`, [issue.id, emp.uid, emp.fullName, reason], client);
      if (rows.length) await q("UPDATE printed_docs SET status='cancelled', updated_at=now(), version=version+1 WHERE id=$1", [issue.id], client);
      return rows;
    });
    if (!changed.length) return res.status(409).json({ error: 'الخطاب ملغي بالفعل' });
    await audit(req, 'إلغاء خطاب رسمي', issue.id, reason);
    await requestStepForIssue(issue.id, emp);
    res.json({ ok: true });
  }));

  app.post('/api/letter-issues/:id/delivery', ...auth, requirePerm('requests.update'), handle(async (req, res) => {
    const issue = await issueFor(req);
    if (!issue) return res.status(404).json({ error: 'الخطاب غير متاح' });
    const encoded = req.body?.file;
    const maxBytes = 4 * 1024 * 1024;
    if (typeof encoded !== 'string' || encoded.length > Math.ceil(maxBytes / 3) * 4 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 !== 0) {
      return res.status(400).json({ error: 'أرفق PDF أو PNG أو JPEG بحجم لا يزيد عن 4 ميجابايت' });
    }
    const bytes = Buffer.from(encoded, 'base64');
    if (bytes.length > maxBytes) return res.status(413).json({ error: 'الملف أكبر من 4 ميجابايت' });
    let mime = '';
    if (bytes.subarray(0, 5).toString() === '%PDF-') mime = 'application/pdf';
    else if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') mime = 'image/png';
    else if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff') mime = 'image/jpeg';
    if (!mime) return res.status(415).json({ error: 'صيغة إثبات التسليم غير مدعومة' });
    const name = `${issue.tracking_number}-delivery.${mime.split('/')[1]}`;
    const emp = employee(req);
    const changed = await q(`UPDATE corr_issues SET delivered_at=now(), delivered_by_uid=$2, delivered_by_name=$3,
      delivery_name=$4, delivery_mime=$5, delivery_bytes=$6
      WHERE id=$1 AND sent_at IS NOT NULL AND cancelled_at IS NULL AND delivered_at IS NULL RETURNING id`,
      [issue.id, emp.uid, emp.fullName, name, mime, bytes]);
    if (!changed.length) return res.status(409).json({ error: 'سجّل الإرسال أولاً. الخطاب الملغي أو المثبت تسليمه لا يقبل إثباتاً جديداً' });
    await audit(req, 'تسجيل إثبات تسليم خطاب', issue.id, name);
    await requestStepForIssue(issue.id, emp);
    res.json({ ok: true });
  }));

  app.get('/api/letter-issues/:id/delivery', ...auth, requirePerm('archive.download'), handle(async (req, res) => {
    const issue = await issueFor(req);
    if (!issue) return res.status(404).json({ error: 'الخطاب غير متاح' });
    const [proof] = await q<{ delivery_name: string; delivery_mime: string; delivery_bytes: Buffer }>(
      'SELECT delivery_name, delivery_mime, delivery_bytes FROM corr_issues WHERE id=$1 AND delivered_at IS NOT NULL', [issue.id]);
    if (!proof) return res.status(404).json({ error: 'لا يوجد إثبات تسليم لهذا الخطاب' });
    res.set('Cache-Control', 'private, no-store').set('X-Content-Type-Options', 'nosniff')
      .attachment(proof.delivery_name).type(proof.delivery_mime).send(proof.delivery_bytes);
  }));

  app.post('/api/letter-issues/:id/copies', ...auth, requirePerm('archive.download'), handle(async (req, res) => {
    const issue = await issueFor(req);
    if (!issue) return res.status(404).json({ error: 'الخطاب غير متاح' });
    return sendTrackedLetterCopy(req, res, issue, employee(req));
  }));

  app.get('/api/letter-copy-register/:code', ...auth, requirePerm('dashboard.manager'), handle(async (req, res) => {
    const code = String(req.params.code).trim().toUpperCase();
    const args: unknown[] = [code];
    const scope = docScopeSql(await scopeFor(employee(req)), args);
    const [copy] = /^[A-F0-9]{16}$/.test(code) ? await q(`SELECT c.code,c.issue_id,c.issued_by_name,c.issued_at,
      c.pdf_bytes IS NOT NULL AS available,i.tracking_number,i.document_id,d.title FROM corr_issue_copies c
      JOIN corr_issues i ON i.id=c.issue_id JOIN dms_documents d ON d.id::text=i.document_id
      WHERE c.code=$1 AND ${scope}`, args) : [];
    if (!copy) return res.status(404).json({error:'النسخة غير متاحة'});
    res.set('Cache-Control','private, no-store').json(copy);
  }));
  app.get('/api/letter-issues/:id/copies', ...auth, requirePerm('dashboard.manager'), handle(async (req, res) => {
    const issue = await issueFor(req);
    if (!issue) return res.status(404).json({ error: 'الخطاب غير متاح' });
    const events = await q(`SELECT created_at,actor_name,action,details FROM audit_logs WHERE
      (module='letters' AND target_type='correspondence' AND target_id=$1 AND action IN
        ('معاينة نسخة خطاب برقم تتبع','إصدار نسخة PDF للتسليم','استرجاع نسخة PDF للتسليم'))
      OR (module='archive' AND target_type='document' AND target_id=(SELECT document_id FROM corr_issues WHERE id=$1)
        AND action IN ('print','download')) ORDER BY created_at DESC LIMIT 200`, [issue.id]);
    res.json({ events, copies: await q('SELECT code, sha256, issued_by_name, issued_at, pdf_bytes IS NOT NULL AS available FROM corr_issue_copies WHERE issue_id=$1 ORDER BY issued_at DESC LIMIT 200', [issue.id]) });
  }));
  app.get('/api/letter-issues/:id/copies/:code', ...auth, requirePerm('dashboard.manager'), requirePerm('archive.download'), handle(async (req, res) => {
    const issue = await issueFor(req);
    if (!issue) return res.status(404).json({ error: 'الخطاب غير متاح' });
    const code = String(req.params.code).trim().toUpperCase();
    if (!/^[0-9A-F]{16}$/.test(code)) return res.status(404).json({ error: 'كود النسخة غير موجود' });
    const [copy] = await q<{ sha256: string; pdf_bytes: Buffer | null }>(
      'SELECT sha256, pdf_bytes FROM corr_issue_copies WHERE issue_id=$1 AND code=$2', [issue.id, code]);
    if (!copy) return res.status(404).json({ error: 'كود النسخة غير موجود' });
    if (!copy.pdf_bytes) return res.status(410).json({ error: 'هذه النسخة صدرت قبل تفعيل حفظ ملفات النسخ' });
    if (crypto.createHash('sha256').update(copy.pdf_bytes).digest('hex') !== copy.sha256) {
      return res.status(409).json({ error: 'بصمة الملف المحفوظ غير مطابقة لسجل النسخة' });
    }
    await audit(req, 'استرجاع نسخة PDF للتسليم', issue.id, code, true);
    res.set('Cache-Control', 'private, no-store').attachment(`${issue.tracking_number}-${code}.pdf`).type('application/pdf').send(copy.pdf_bytes);
  }));
}
