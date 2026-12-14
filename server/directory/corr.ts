// Outgoing / incoming correspondence over the Smart Archive (/api/corr/*). Suggestions are local rules + OCR text; NOTHING is linked until a person approves the classification.
// Files are never copied: documents are content-addressed by the archive (same SHA-256 = one stored blob) and the duplicate is reported at suggestion time.
import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import type { ChatContext } from '../chat.ts';
import { hasPermission } from '../rbac.ts';
import { appendAuditPg } from '../pgStore.ts';
import { normalizeArabic, docScopeSql, q, scopeFor, tx, type Emp } from '../dms/store.ts';
import { requestStepForDocument } from '../archive/index.ts';
import { nameKey } from './importer.ts';

type R = Request & { employee: Emp };
const str = (v: unknown, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const OUT = ['صادر رقم', 'صادر برقم', 'نرجو التكرم', 'تحيه طيبه وبعد', 'مرفق طيه', 'ارجو التكرم'].map(normalizeArabic); const IN = ['وارد رقم', 'وارد برقم', 'ورد الينا', 'بالاشاره الي كتابكم', 'بالاشاره الى كتابكم', 'ردا علي خطابكم'].map(normalizeArabic);
const CORRESPONDENCE_FIELDS = `d.id, d.archive_no, d.title, d.name, d.ext, c.direction, c.kind, c.corr_number, c.corr_date,
  coalesce(i.ministry_name,o.name,nullif(r.ministry_name,'')) AS org_name, r.id AS request_ref, r.status AS request_status, i.id AS issue_id, i.issued_at, i.issued_by_name,
  i.sent_at, i.sent_method, i.sent_by_name, i.sent_note, i.cancelled_at, i.cancelled_by_name, i.cancellation_reason,
  i.delivered_at, i.delivered_by_name, i.delivery_name, i.follow_up_due_on::text AS follow_up_due_on,
  i.follow_up_changed_at, i.follow_up_changed_by_name, r.request_number, ci.full_name AS citizen_name`;
const CORRESPONDENCE_FROM = `FROM corr_docs c JOIN dms_documents d ON d.id::text = c.document_id
  LEFT JOIN dir_orgs o ON o.id = c.org_id LEFT JOIN corr_issues i ON i.document_id = c.document_id
  LEFT JOIN requests r ON r.id = c.request_id LEFT JOIN citizens ci ON ci.id = c.citizen_id`;

const readyForDispatch = "c.direction='outgoing' AND i.id IS NOT NULL AND i.cancelled_at IS NULL AND i.sent_at IS NULL";
function hasVisibleReply(replyScope: string) {
  return `EXISTS (SELECT 1 FROM corr_replies x JOIN dms_documents linked ON linked.id::text=x.incoming_doc_id
    JOIN corr_docs reply ON reply.document_id=x.incoming_doc_id AND reply.approved AND reply.direction='incoming'
    WHERE x.outgoing_doc_id=i.document_id AND ${replyScope})`;
}
const awaitingReply = (replyScope: string) =>
  `c.direction='outgoing' AND i.cancelled_at IS NULL AND i.sent_at IS NOT NULL AND NOT ${hasVisibleReply(replyScope)}`;
const overdueReply = (replyScope: string) =>
  `${awaitingReply(replyScope)} AND i.follow_up_due_on < (now() AT TIME ZONE 'Africa/Cairo')::date`;
function followUpStatus(replyScope: string) {
  return `CASE WHEN i.id IS NULL THEN NULL WHEN i.cancelled_at IS NOT NULL THEN 'cancelled'
    WHEN ${readyForDispatch} THEN 'ready' WHEN ${overdueReply(replyScope)} THEN 'overdue'
    WHEN ${awaitingReply(replyScope)} THEN 'awaiting_reply' ELSE 'replied' END AS follow_up_status`;
}

export function registerCorrRoutes(app: Express, ctx: ChatContext) {
  const { requireAuth, requirePerm } = ctx; const E = (r: Request) => (r as R).employee; const ah = (fn: (req: R, res: Response) => Promise<unknown>) => ctx.asyncHandler(async (req, res) => { await fn(req as R, res); });
  const audit = (req: Request, action: string, targetId: string, details = '') => appendAuditPg({ actorUid: E(req).uid, actorUsername: E(req).username, actorName: E(req).fullName, action, module: 'correspondence', targetType: 'document', targetId, details: details.slice(0, 300), ipAddress: req.socket.remoteAddress ?? '', userAgent: String(req.headers['user-agent'] ?? '') });
  const view = [requireAuth, requirePerm('archive.view')]; const edit = [requireAuth, requirePerm('archive.view'), requirePerm('archive.edit'), requirePerm('requests.update')];
  const visible = async (req: R, id: string) => { const s = await scopeFor(E(req)); const p: unknown[] = [id]; return (await q<any>(`SELECT d.id, d.archive_no, d.title, d.name, d.sha256, d.doc_type, d.doc_date, d.issue_no, d.ministry_id FROM dms_documents d WHERE d.id::text = $1 AND ${docScopeSql(s, p, 'd')}`, p))[0]; };
  app.get('/api/corr/list', ...view, ah(async (req, res) => { const dir = ['outgoing', 'incoming', 'general'].includes(String(req.query.direction)) ? String(req.query.direction) : ''; const s = await scopeFor(E(req)); const p: unknown[] = []; const scope = docScopeSql(s, p, 'd'); const w = [scope, 'c.approved'];
    if (dir) { p.push(dir); w.push(`c.direction = $${p.length}`); } const t = str(req.query.q, 80); if (t) { p.push(`%${t.replace(/[%_\\]/g, '\\$&')}%`); w.push(`(d.title ILIKE $${p.length} OR d.name ILIKE $${p.length} OR c.corr_number ILIKE $${p.length} OR r.wared_number ILIKE $${p.length} OR r.sader_number ILIKE $${p.length} OR EXISTS (SELECT 1 FROM corr_issue_copies cp WHERE cp.issue_id = i.id AND cp.code ILIKE $${p.length}))`); }
    const kind = str(req.query.kind, 10); if (kind === 'letter' || kind === 'request') { p.push(kind); w.push(`c.kind = $${p.length}`); }
    const requestId = str(req.query.requestId, 80);
    if (requestId) {
      if (!hasPermission(E(req), 'requests.view')) return res.status(403).json({ error: 'لا تملك صلاحية عرض الطلبات' });
      p.push(requestId); w.push(`c.request_id=$${p.length}`);
    }
    const linkedScope = docScopeSql(s, p, 'linked');
    const followUp = typeof req.query.followUp === 'string' ? req.query.followUp : '';
    if (followUp === 'ready') w.push(readyForDispatch);
    if (followUp === 'awaiting_reply') w.push(awaitingReply(linkedScope));
    if (followUp === 'overdue') w.push(overdueReply(linkedScope));
    const dueOrder = followUp === 'awaiting_reply' || followUp === 'overdue' ? 'i.follow_up_due_on ASC NULLS LAST, ' : '';
    res.json({ items: await q(`SELECT ${CORRESPONDENCE_FIELDS}, ${followUpStatus(linkedScope)}, c.org_id, c.request_id, c.citizen_id,
      (SELECT count(*) FROM corr_replies x JOIN dms_documents linked ON linked.id::text=x.incoming_doc_id
       JOIN corr_docs target ON target.document_id=x.incoming_doc_id AND target.approved AND target.direction='incoming'
       WHERE x.outgoing_doc_id=d.id::text AND ${linkedScope})::int AS replies,
      sources.count AS reply_to, sources.items AS outgoing_links
      ${CORRESPONDENCE_FROM}
      LEFT JOIN LATERAL (
        SELECT count(*)::int AS count, coalesce(jsonb_agg(jsonb_build_object(
          'id', linked.id, 'number', coalesce(nullif(target.corr_number,''), linked.archive_no))
          ORDER BY target.corr_number, linked.id), '[]'::jsonb) AS items
        FROM corr_replies x JOIN dms_documents linked ON linked.id::text=x.outgoing_doc_id
        JOIN corr_docs target ON target.document_id=x.outgoing_doc_id AND target.approved AND target.direction='outgoing'
        WHERE x.incoming_doc_id=d.id::text AND ${linkedScope}
      ) sources ON true
      WHERE ${w.join(' AND ')} ORDER BY ${dueOrder}coalesce(c.corr_date, d.created_at::date) DESC, d.created_at DESC LIMIT 300`, p) }); }));
  app.get('/api/corr/file', ...view, ah(async (req, res) => {
    const documentId = str(req.query.documentId, 60);
    const tracking = str(req.query.tracking, 80).toUpperCase();
    if (!documentId && !tracking) return res.status(400).json({ error: 'أدخل رقم التتبع أو اختر الخطاب' });
    const params: unknown[] = [documentId || tracking];
    const scope = await scopeFor(E(req));
    const filter = docScopeSql(scope, params);
    const replyScope = docScopeSql(scope, params, 'linked');
    const [item] = await q<{ id: string }>(`SELECT ${CORRESPONDENCE_FIELDS}, ${followUpStatus(replyScope)} ${CORRESPONDENCE_FROM}
      WHERE c.approved AND c.direction='outgoing' AND ${documentId ? 'c.document_id' : 'i.tracking_number'}=$1 AND ${filter}`, params);
    if (!item) return res.status(404).json({ error: 'ملف الخطاب غير متاح' });
    res.json({ item });
  }));
  app.get('/api/corr/pending', ...view, ah(async (req, res) => { const s = await scopeFor(E(req)); const p: unknown[] = []; const scope = docScopeSql(s, p, 'd'); res.json({ items: await q(`SELECT d.id, d.archive_no, d.title, d.name, d.created_at, c.suggested FROM dms_documents d LEFT JOIN corr_docs c ON c.document_id = d.id::text WHERE ${scope} AND (c.document_id IS NULL OR NOT c.approved) ORDER BY d.created_at DESC LIMIT 100`, p) }); }));
  app.get('/api/corr/stats', ...view, ah(async (req, res) => {
    const s = await scopeFor(E(req)); const p: unknown[] = [];
    const scope = docScopeSql(s, p, 'd');
    const replyScope = docScopeSql(s, p, 'linked');
    const [r] = await q(`SELECT count(*) FILTER (WHERE c.approved AND c.direction = 'outgoing')::int AS outgoing,
      count(*) FILTER (WHERE c.approved AND c.direction = 'incoming')::int AS incoming,
      count(*) FILTER (WHERE c.approved AND c.direction = 'general')::int AS general,
      count(*) FILTER (WHERE c.document_id IS NULL OR NOT c.approved)::int AS pending,
      count(*) FILTER (WHERE c.approved AND ${readyForDispatch})::int AS ready,
      count(*) FILTER (WHERE c.approved AND ${awaitingReply(replyScope)})::int AS awaiting_reply,
      count(*) FILTER (WHERE c.approved AND ${overdueReply(replyScope)})::int AS overdue
      FROM dms_documents d LEFT JOIN corr_docs c ON c.document_id = d.id::text
      LEFT JOIN corr_issues i ON i.document_id=d.id::text WHERE ${scope}`, p);
    res.json(r);
  }));
  app.post('/api/corr/suggest', ...edit, ah(async (req, res) => { const d = await visible(req, str(req.body?.documentId, 60)); if (!d) return res.status(404).json({ error: 'المستند غير متاح' });
    const text = normalizeArabic((await q<{ t: string }>('SELECT string_agg(norm, \' \') AS t FROM dms_pages WHERE document_id = $1', [d.id]))[0]?.t ?? '').slice(0, 30000) + ' ' + normalizeArabic(`${d.title} ${d.name}`); const reasons: string[] = [];
    const so = OUT.filter((k) => text.includes(k)).length; const si = IN.filter((k) => text.includes(k)).length; const direction = so > si ? 'outgoing' : si > so ? 'incoming' : 'general'; if (direction !== 'general') reasons.push(direction === 'outgoing' ? 'عبارات صادر في النص' : 'عبارات وارد في النص');
    let org: any = null; for (const o of await q<any>('SELECT id, name, name_key FROM dir_orgs')) { if (o.name_key.length >= 6 && nameKey(text).includes(o.name_key)) { org = { id: o.id, name: o.name }; break; } } if (org) reasons.push(`مؤسسة: ${org.name}`);
    const rn = /\b(\d{4}-\d{3,6}|REQ-[\w-]+)\b/i.exec(text); const reqRow = rn ? (await q<any>('SELECT id, request_number FROM requests WHERE request_number = $1', [rn[1]]))[0] : null; if (reqRow) reasons.push(`طلب: ${reqRow.request_number}`);
    const nid = /\b([23]\d{13})\b/.exec(text.replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660))); const cit = nid ? (await q<any>('SELECT id, full_name FROM citizens WHERE national_id = $1', [nid[1]]))[0] : null; if (cit) reasons.push('مواطن مطابق للرقم القومي في النص');
    const dups = await q<any>('SELECT id, archive_no, name FROM dms_documents WHERE sha256 = $1 AND id::text <> $2 AND deleted_at IS NULL LIMIT 5', [d.sha256, d.id]); const suggested = { direction, org, request: reqRow ? { id: reqRow.id, number: reqRow.request_number } : null, citizen: cit ? { id: cit.id, name: cit.full_name } : null, reasons, duplicates: dups };
    await q(`INSERT INTO corr_docs (document_id, direction, approved, suggested) VALUES ($1,$2,false,$3) ON CONFLICT (document_id) DO UPDATE SET suggested = EXCLUDED.suggested WHERE NOT corr_docs.approved`, [d.id, direction, JSON.stringify(suggested)]); res.json({ document: { id: d.id, title: d.title, archiveNo: d.archive_no }, suggested, needsApproval: true }); }));
  app.post('/api/corr/approve', ...edit, ah(async (req, res) => { const b = req.body ?? {}; const d = await visible(req, str(b.documentId, 60)); if (!d) return res.status(404).json({ error: 'المستند غير متاح' }); const direction = String(b.direction); if (!['outgoing', 'incoming', 'general'].includes(direction)) return res.status(400).json({ error: 'التصنيف مطلوب' });
    const org = str(b.orgId, 60) || null; let reqId = str(b.requestId, 60) || null; let cit = str(b.citizenId, 60) || null; if ((org && !(await q('SELECT 1 FROM dir_orgs WHERE id = $1', [org])).length) || (reqId && !(await q('SELECT 1 FROM requests WHERE id = $1', [reqId])).length) || (cit && !(await q('SELECT 1 FROM citizens WHERE id = $1', [cit])).length)) return res.status(400).json({ error: 'ارتباط غير صحيح' });
    if ((await q('SELECT 1 FROM corr_issues WHERE document_id=$1', [d.id])).length) return res.status(409).json({ error: 'تصنيف الخطاب الصادر الرسمي ثابت' });
    if ((await q("SELECT 1 FROM corr_docs WHERE document_id=$1 AND kind='request'", [d.id])).length) return res.status(409).json({ error: 'تصنيف نسخة تسجيل الطلب ثابت' });
    const tracking = str(b.replyTracking, 80).toUpperCase();
    const targets = Array.isArray(b.replyToOutgoing) ? b.replyToOutgoing.slice(0, 20).map(String) : [];
    if (tracking) {
      const match = (await q<{ document_id: string; request_id: string | null; citizen_id: string | null }>("SELECT i.document_id, c.request_id, c.citizen_id FROM corr_issues i JOIN corr_docs c ON c.document_id=i.document_id WHERE i.tracking_number=$1", [tracking]))[0];
      if (!match) return res.status(404).json({ error: 'رقم التتبع غير متاح' });
      targets.push(match.document_id);
      reqId = match.request_id ?? reqId;
      cit = match.citizen_id ?? cit;
    }
    const received = b.receivedAt ? new Date(String(b.receivedAt)) : null;
    if (received && (!Number.isFinite(received.getTime()) || received.getTime() > Date.now())) {
      return res.status(400).json({ error: 'تاريخ الوصول غير صالح' });
    }
    if (tracking && !received) return res.status(400).json({ error: 'أدخل تاريخ وصول الرد' });
    for (const id of targets) {
      if (direction !== 'incoming' || id === d.id || !(await visible(req, id)) ||
          !(await q("SELECT 1 FROM corr_docs WHERE document_id=$1 AND approved AND direction='outgoing' AND kind='letter'", [id])).length) {
        return res.status(404).json({ error: 'الخطاب الصادر غير متاح' });
      }
    }
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date)) ? String(b.date) : d.doc_date ? String(d.doc_date instanceof Date ? d.doc_date.toISOString() : d.doc_date).slice(0, 10) : null;
    await tx(async (c) => { await q(`INSERT INTO corr_docs (document_id, direction, approved, org_id, request_id, citizen_id, corr_number, corr_date, approved_by_uid, approved_at) VALUES ($1,$2,true,$3,$4,$5,$6,$7,$8,now()) ON CONFLICT (document_id) DO UPDATE SET direction = $2, approved = true, org_id = $3, request_id = $4, citizen_id = $5, corr_number = $6, corr_date = $7, approved_by_uid = $8, approved_at = now()`, [d.id, direction, org, reqId, cit, str(b.number, 80) || d.issue_no || '', date, E(req).uid], c);
      for (const [t, id] of [['org', org], ['request', reqId], ['citizen', cit]] as const) if (id) await q('INSERT INTO dms_links (id, document_id, target_type, target_id, label, created_by_uid) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING', [crypto.randomUUID(), d.id, t, id, direction === 'outgoing' ? 'صادر' : direction === 'incoming' ? 'وارد' : '', E(req).uid], c);
      for (const o of targets) await q(`INSERT INTO corr_replies (outgoing_doc_id, incoming_doc_id, received_at, registered_at, registered_by_uid, registered_by_name)
        VALUES ($1,$2,$3,now(),$4,$5) ON CONFLICT DO NOTHING`, [o, d.id, received, E(req).uid, E(req).fullName], c); });
    await audit(req, 'اعتماد تصنيف مراسلة', d.id, direction); if (reqId) await requestStepForDocument(d.id, E(req)); res.json({ ok: true }); }));
  app.post('/api/corr/replies', ...edit, ah(async (req, res) => { const o = str(req.body?.outgoingDocId, 60); const ins: string[] = Array.isArray(req.body?.incomingDocIds) ? req.body.incomingDocIds.slice(0, 50).map(String) : []; if (!(await visible(req, o)) || !(await q("SELECT 1 FROM corr_docs WHERE document_id=$1 AND approved AND direction='outgoing' AND kind='letter'", [o])).length) return res.status(404).json({ error: 'الخطاب الصادر غير متاح' });
    for (const i of ins) { if (i === o || !(await visible(req, i)) || !(await q("SELECT 1 FROM corr_docs WHERE document_id=$1 AND approved AND direction='incoming' AND kind='letter'", [i])).length) continue; await q('INSERT INTO corr_replies (outgoing_doc_id, incoming_doc_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [o, i]); } await requestStepForDocument(o, E(req)); res.json({ ok: true }); }));
  app.get('/api/corr/:id/replies', ...view, ah(async (req, res) => { if (!(await visible(req, String(req.params.id)))) return res.sendStatus(404); const s = await scopeFor(E(req)); const p: unknown[] = [String(req.params.id)]; const scope = docScopeSql(s, p, 'd'); res.json({ replies: await q(`SELECT d.id, d.archive_no, d.title, d.name, x.received_at, x.registered_at, x.registered_by_name FROM corr_replies x JOIN dms_documents d ON d.id::text = x.incoming_doc_id JOIN corr_docs c ON c.document_id=x.incoming_doc_id AND c.approved AND c.direction='incoming' WHERE x.outgoing_doc_id = $1 AND ${scope}`, p) }); }));
}
