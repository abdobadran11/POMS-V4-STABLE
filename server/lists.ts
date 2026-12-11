// Server-side lists: the browser asks for ONE page of what a screen shows (search, filters, sort and totals decided by PostgreSQL) instead of receiving every record at login.
// Same permissions as the old all-in-one /api/data (citizens.view, requests.view, ministries.view, ...), same row shapes, parameterised SQL only.
// Routes (all GET unless noted, all need a signed-in employee):
//   /api/lists/citizens | requests | ministries     ?q&…filters&sort&dir&page&pageSize   → { items, total, page, pageSize }
//        add `ids=1` → { ids } of EVERY match (select-all-results);  add `all=1` → every matching row (export / PDF; capped at EXPORT_CAP)
//   POST /api/lists/{citizens|requests}/by-ids  { ids }                                   → { items }   (export of a selection)
//   /api/lists/requests/:id                                                               → { request, history, links }
//   /api/lists/lookup/citizens?q&ids                                                      → compact options for searchable pickers
//   /api/lists/counts                                                                     → numbers for the sidebar badges and totals
//   /api/lists/dashboard/role                                                             → everything the employee dashboards show, aggregated in SQL
import type { Express, Request, Response } from 'express';
import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { archiveDocs, auditLogs, citizens, employees, ministries, printedDocs, requestHistory, requestMinistries, requests, trashItems } from '../src/db/schema.ts';
import { hasPermission } from './rbac.ts';
import { mapCitizenRow, mapRequestRow } from './pgStore.ts';
import { sanitizeAttachmentForClient, sanitizeRequestForClient } from './sanitize.ts';
import type { ChatContext } from './chat.ts';

type Authed = Request & { employee?: { uid: string; role: string; permissions: string[]; status?: string } };

const PAGE_MAX = 200;
export const EXPORT_CAP = 100_000;
const DONE = sql`('مكتمل', 'مرفوض')`;
const OVERDUE = sql`(${requests.status} not in ${DONE} and ((${requests.deadlineDate} ~ '^\\d{4}-\\d{2}-\\d{2}$' and ${requests.deadlineDate}::date < current_date) or ${requests.createdAt} < now() - interval '7 days'))`;
const DELAYED7 = sql`(${requests.status} not in ${DONE} and ${requests.submissionDate} ~ '^\\d{4}-\\d{2}-\\d{2}$' and ${requests.submissionDate}::date < current_date - 7)`;

/** Arabic dictionary order whatever the database collation is: poms_key() folds alef/yaa/taa forms and maps letters to ASCII in alphabet order (see drizzle/0007); "C" keeps the comparison deterministic. */
const arKey = (col: unknown) => sql`public.poms_key(${col}) collate "C"`;
/** `%text%` for ILIKE with the LIKE wildcards of the user's text escaped. */
const like = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const num = (v: unknown, def: number, min: number, max: number) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def; };
const isAll = (v: string) => !v || v === 'الكل' || v === 'all';
const rowsOf = <T = Record<string, unknown>>(r: { rows: unknown[] }) => r.rows as T[];

interface Page { page: number; pageSize: number; offset: number }
const pageOf = (q: Request['query']): Page => { const pageSize = num(q.pageSize, 50, 1, PAGE_MAX); const page = num(q.page, 1, 1, 1_000_000); return { page, pageSize, offset: (page - 1) * pageSize }; };

export function registerListRoutes(app: Express, ctx: ChatContext) {
  const { requireAuth, requirePerm, asyncHandler } = ctx;

  // ------------------------------------------------------------------------------------------------ citizens
  const citizenSort = { seq: citizens.seqNumber, reg: citizens.registrationNumber, name: arKey(citizens.fullName), nid: citizens.nationalId, geo: arKey(citizens.governorate), status: arKey(citizens.reviewStatus), date: citizens.createdAt, age: citizens.age } as const;
  const citizenWhere = (q: Request['query']): SQL | undefined => {
    const f: SQL[] = []; const text = str(q.q);
    if (text) { const p = like(text); f.push(or(ilike(citizens.fullName, p), ilike(citizens.nationalId, p), ilike(citizens.phone, p), ilike(citizens.whatsapp, p), ilike(citizens.registrationNumber, p), ilike(citizens.governorate, p), ilike(citizens.center, p))!); }
    const status = str(q.status); if (!isAll(status)) f.push(eq(citizens.reviewStatus, status));
    const gov = str(q.governorate); if (!isAll(gov)) f.push(eq(citizens.governorate, gov));
    const source = str(q.source); if (!isAll(source)) f.push(eq(citizens.registrationSource, source));
    const age = str(q.age); if (age === '18-30') f.push(sql`${citizens.age} between 18 and 30`); else if (age === '31-50') f.push(sql`${citizens.age} between 31 and 50`); else if (age === '51+') f.push(sql`${citizens.age} >= 51`);
    if (str(q.pending) === '1') f.push(eq(citizens.reviewStatus, 'بانتظار المراجعة'));
    return f.length ? and(...f) : undefined;
  };
  const orderFor = (map: Record<string, unknown>, key: string, dir: string, fallback: unknown, tie: unknown): SQL[] => {
    const col = (map[key] ?? fallback) as Parameters<typeof asc>[0]; const d = dir === 'asc' ? asc : desc; return [d(col), d(tie as Parameters<typeof asc>[0])];
  };

  app.get('/api/lists/citizens', requireAuth, requirePerm('citizens.view'), asyncHandler(async (req, res) => {
    const where = citizenWhere(req.query); const order = orderFor(citizenSort, str(req.query.sort), str(req.query.dir), citizens.createdAt, citizens.id);
    if (str(req.query.ids) === '1') { const r = await db.select({ id: citizens.id }).from(citizens).where(where).orderBy(...order).limit(EXPORT_CAP); res.json({ ids: r.map((x) => x.id) }); return; }
    if (str(req.query.all) === '1') { const r = await db.select().from(citizens).where(where).orderBy(...order).limit(EXPORT_CAP); res.json({ items: r.map(mapCitizenRow), total: r.length }); return; }
    const { page, pageSize, offset } = pageOf(req.query);
    const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(citizens).where(where);
    const r = await db.select().from(citizens).where(where).orderBy(...order).limit(pageSize).offset(offset);
    res.json({ items: r.map(mapCitizenRow), total, page, pageSize });
  }));
  app.post('/api/lists/citizens/by-ids', requireAuth, requirePerm('citizens.view'), asyncHandler(async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? (req.body.ids as unknown[]).filter((x): x is string => typeof x === 'string').slice(0, EXPORT_CAP) : [];
    const r = ids.length ? await db.select().from(citizens).where(inArray(citizens.id, ids)).orderBy(desc(citizens.createdAt)) : [];
    res.json({ items: r.map(mapCitizenRow) });
  }));

  // compact options for searchable pickers (request form, letters): name / national id / phone / registration number
  app.get('/api/lists/lookup/citizens', requireAuth, requirePerm('citizens.view'), asyncHandler(async (req, res) => {
    const cols = { id: citizens.id, fullName: citizens.fullName, nationalId: citizens.nationalId, phone: citizens.phone, registrationNumber: citizens.registrationNumber };
    const ids = str(req.query.ids).split(',').map((s) => s.trim()).filter(Boolean).slice(0, 50);
    if (ids.length) { res.json({ items: await db.select(cols).from(citizens).where(inArray(citizens.id, ids)) }); return; }
    const text = str(req.query.q); const limit = num(req.query.limit, 50, 1, 100); const p = like(text);
    const where = text ? or(ilike(citizens.fullName, p), ilike(citizens.nationalId, p), ilike(citizens.phone, p), ilike(citizens.registrationNumber, p)) : undefined;
    const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(citizens).where(where);
    res.json({ items: await db.select(cols).from(citizens).where(where).orderBy(desc(citizens.createdAt), desc(citizens.id)).limit(limit), total });
  }));

  // ------------------------------------------------------------------------------------------------ requests
  const requestSort = { no: requests.requestNumber, type: arKey(requests.requestType), title: arKey(requests.title), citizen: arKey(requests.citizenName), ministry: arKey(requests.ministryName), status: arKey(requests.status), date: requests.submissionDate, created: requests.createdAt } as const;
  const requestWhere = (req: Authed): SQL | undefined => {
    const q = req.query; const f: SQL[] = []; const text = str(q.q);
    if (text) { const p = like(text); f.push(or(ilike(requests.requestNumber, p), ilike(requests.title, p), ilike(requests.citizenName, p), ilike(requests.citizenNationalId, p), ilike(requests.citizenPhone, p), ilike(requests.ministryName, p), ilike(requests.saderNumber, p), ilike(requests.waredNumber, p), ilike(requests.requestType, p))!); }
    const direction = str(q.direction); if (!isAll(direction)) f.push(eq(requests.direction, direction));
    const status = str(q.status); if (!isAll(status)) f.push(eq(requests.status, status));
    const type = str(q.type); if (!isAll(type)) f.push(eq(requests.requestType, type));
    const citizenId = str(q.citizenId); if (citizenId) f.push(eq(requests.citizenId, citizenId));
    const ministryId = str(q.ministryId); if (ministryId) f.push(sql`(${requests.ministryId} = ${ministryId} or exists (select 1 from request_ministries rm where rm.request_id = ${requests.id} and rm.ministry_id = ${ministryId}))`);
    const from = str(q.from); if (/^\d{4}-\d{2}-\d{2}$/.test(from)) f.push(sql`${requests.createdAt} >= ${from}::date`);
    const to = str(q.to); if (/^\d{4}-\d{2}-\d{2}$/.test(to)) f.push(sql`${requests.createdAt} < (${to}::date + 1)`);
    const emp = str(q.employeeUid); if (emp) f.push(sql`(${requests.assignedToUid} = ${emp} or ${requests.createdByUid} = ${emp})`);
    switch (str(q.preset)) {
      case 'open': f.push(sql`${requests.status} not in ${DONE}`); break;
      case 'overdue': f.push(OVERDUE); break;
      case 'urgent': f.push(sql`(${requests.status} not in ${DONE} and ${requests.priority} <> 'عادي')`); break;
      case 'delayed7': f.push(DELAYED7); break;
      case 'awaiting': f.push(eq(requests.status, 'بانتظار رد الوزارة')); break;
      case 'mine': f.push(eq(requests.assignedToUid, req.employee!.uid)); break;
      case 'todayIncoming': f.push(sql`(${requests.submissionDate} = to_char(current_date, 'YYYY-MM-DD') and ${requests.direction} = 'وارد')`); break;
      default: break;
    }
    return f.length ? and(...f) : undefined;
  };
  /** Request rows with the ministry links of each one (the WhatsApp ministry button needs them), attachments without storage paths. */
  const withLinks = async (rows: (typeof requests.$inferSelect)[], canSeeCitizens = false) => {
    const ids = rows.map((r) => r.id);
    // like the old client did: a request without its own phone / national id shows the citizen's (only for people allowed to see citizens)
    const cids = canSeeCitizens ? [...new Set(rows.filter((r) => !r.citizenPhone || !r.citizenNationalId).map((r) => r.citizenId))] : [];
    const cits = cids.length ? await db.select({ id: citizens.id, nid: citizens.nationalId, phone: citizens.phone, wa: citizens.whatsapp }).from(citizens).where(inArray(citizens.id, cids)) : [];
    const citById = new Map(cits.map((c) => [c.id, c])); const links = ids.length ? await db.select().from(requestMinistries).where(inArray(requestMinistries.requestId, ids)) : [];
    const by = new Map<string, unknown[]>(); for (const l of links) { const a = by.get(l.requestId) ?? []; a.push({ ...l, sentAt: l.sentAt ? l.sentAt.toISOString() : null, createdAt: l.createdAt.toISOString(), updatedAt: l.updatedAt.toISOString() }); by.set(l.requestId, a); }
    return rows.map((r) => { const c = citById.get(r.citizenId); const m = sanitizeRequestForClient(mapRequestRow(r)); return { ...m, citizenPhone: m.citizenPhone || c?.wa || c?.phone || '', citizenNationalId: m.citizenNationalId || c?.nid || '', ministryLinks: by.get(r.id) ?? [] }; });
  };

  app.get('/api/lists/requests', requireAuth, requirePerm('requests.view'), asyncHandler(async (req, res) => {
    const where = requestWhere(req); const order = orderFor(requestSort, str(req.query.sort), str(req.query.dir), requests.createdAt, requests.id);
    if (str(req.query.ids) === '1') { const r = await db.select({ id: requests.id }).from(requests).where(where).orderBy(...order).limit(EXPORT_CAP); res.json({ ids: r.map((x) => x.id) }); return; }
    if (str(req.query.all) === '1') { const r = await db.select().from(requests).where(where).orderBy(...order).limit(EXPORT_CAP); res.json({ items: r.map((x) => sanitizeRequestForClient(mapRequestRow(x))), total: r.length }); return; }
    const { page, pageSize, offset } = pageOf(req.query);
    const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(requests).where(where);
    const r = await db.select().from(requests).where(where).orderBy(...order).limit(pageSize).offset(offset);
    res.json({ items: await withLinks(r, hasPermission(req.employee!, 'citizens.view')), total, page, pageSize });
  }));
  app.post('/api/lists/requests/by-ids', requireAuth, requirePerm('requests.view'), asyncHandler(async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? (req.body.ids as unknown[]).filter((x): x is string => typeof x === 'string').slice(0, EXPORT_CAP) : [];
    const r = ids.length ? await db.select().from(requests).where(inArray(requests.id, ids)).orderBy(desc(requests.createdAt)) : [];
    res.json({ items: r.map((x) => sanitizeRequestForClient(mapRequestRow(x))) });
  }));
  // one request with its history and ministry links (details dialog, opened from a search hit or a dashboard card)
  app.get('/api/lists/requests/:id', requireAuth, requirePerm('requests.view'), asyncHandler(async (req, res) => {
    const id = String(req.params.id); const [row] = await db.select().from(requests).where(eq(requests.id, id)).limit(1);
    if (!row) { res.status(404).json({ error: 'الطلب غير موجود.' }); return; }
    const history = await db.select().from(requestHistory).where(eq(requestHistory.requestId, id)).orderBy(desc(requestHistory.createdAt));
    const [one] = await withLinks([row], hasPermission(req.employee!, 'citizens.view'));
    res.json({ request: one, history: history.map((h) => ({ ...h, createdAt: h.createdAt.toISOString() })), links: one.ministryLinks });
  }));

  // ------------------------------------------------------------------------------------------------ ministries (+ their request counts, computed in SQL)
  app.get('/api/lists/ministries', requireAuth, requirePerm('ministries.view'), asyncHandler(async (req, res) => {
    const q = req.query; const f: SQL[] = []; const text = str(q.q);
    if (text) { const p = like(text); f.push(or(ilike(ministries.name, p), ilike(ministries.code, p), ilike(ministries.sector, p), sql`${ministries.departments}::text ilike ${p}`)!); }
    const sector = str(q.sector); if (!isAll(sector)) f.push(eq(ministries.sector, sector));
    const where = f.length ? and(...f) : undefined;
    const sortKey = str(q.sort); const d = str(q.dir) === 'asc' ? sql`asc` : sql`desc`;
    const sortSql: Record<string, SQL> = { code: sql`m.code`, name: arKey(sql`m.name`), sector: arKey(sql`m.sector`), reqs: sql`coalesce(s.total, 0)`, status: sql`m.is_active` };
    const orderBy = sortSql[sortKey] ? sql`${sortSql[sortKey]} ${d}, m.id ${d}` : sql`m.created_at desc, m.id desc`;
    const { page, pageSize, offset } = pageOf(q); const all = str(q.all) === '1';
    const whereSql = where ? sql`where ${where}` : sql``;
    // the drizzle condition refers to "ministries"; alias-free subquery keeps it valid
    const base = sql`(select * from ministries ${whereSql}) m left join (select ministry_id, count(*)::int total, (count(*) filter (where status = 'مكتمل'))::int completed from requests group by ministry_id) s on s.ministry_id = m.id`;
    if (str(q.ids) === '1') { res.json({ ids: rowsOf<{ id: string }>(await db.execute(sql`select m.id from ${base} order by ${orderBy} limit ${EXPORT_CAP}`)).map((x) => x.id) }); return; }
    const [{ total }] = rowsOf<{ total: number }>(await db.execute(sql`select count(*)::int total from (select 1 from ministries ${whereSql}) x`));
    const r = rowsOf<Record<string, unknown>>(await db.execute(sql`select m.*, coalesce(s.total, 0) request_count, coalesce(s.completed, 0) completed_count from ${base} order by ${orderBy} ${all ? sql`limit ${EXPORT_CAP}` : sql`limit ${pageSize} offset ${offset}`}`));
    const sectors = rowsOf<{ sector: string }>(await db.execute(sql`select distinct sector from ministries where sector <> '' order by sector`)).map((x) => x.sector);
    const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v);
    res.json({
      items: r.map((m) => ({ id: m.id, code: m.code, name: m.name, sector: m.sector, contactPerson: m.contact_person, phone: m.phone, email: m.email, address: m.address, departments: m.departments, notes: m.notes, isActive: m.is_active, version: m.version, createdAt: iso(m.created_at), updatedAt: iso(m.updated_at), requestCount: m.request_count, completedCount: m.completed_count })),
      total, page: all ? 1 : page, pageSize: all ? total : pageSize, facets: { sectors },
    });
  }));

  // ------------------------------------------------------------------------------------------------ small numbers (sidebar badges, totals)
  app.get('/api/lists/counts', requireAuth, asyncHandler(async (req, res) => {
    const emp = req.employee!; const c = async (query: Promise<{ n: number }[]>) => (await query)[0]?.n ?? 0;
    const [citizensTotal, pendingReview, requestsTotal, pendingPrint, trash] = await Promise.all([
      hasPermission(emp, 'citizens.view') ? c(db.select({ n: sql<number>`count(*)::int` }).from(citizens)) : 0,
      hasPermission(emp, 'citizens.view') ? c(db.select({ n: sql<number>`count(*)::int` }).from(citizens).where(eq(citizens.reviewStatus, 'بانتظار المراجعة'))) : 0,
      hasPermission(emp, 'requests.view') ? c(db.select({ n: sql<number>`count(*)::int` }).from(requests)) : 0,
      c(db.select({ n: sql<number>`count(*)::int` }).from(printedDocs).where(eq(printedDocs.status, 'pending_print'))),
      emp.role === 'super_admin' || hasPermission(emp, 'trash.restore') ? c(db.select({ n: sql<number>`count(*)::int` }).from(trashItems)) : 0,
    ]);
    res.json({ citizens: citizensTotal, pendingReview, requests: requestsTotal, pendingPrint, trash });
  }));

  // ------------------------------------------------------------------------------------------------ employee dashboards (one aggregated answer, nothing computed from a page of data)
  app.get('/api/lists/dashboard/role', requireAuth, asyncHandler(async (req: Authed, res: Response) => {
    const emp = req.employee!; const canC = hasPermission(emp, 'citizens.view'); const canR = hasPermission(emp, 'requests.view'); const canAudit = emp.role === 'super_admin' || hasPermission(emp, 'settings.manage');
    const one = async <T,>(q: SQL, fallback: T): Promise<T> => (rowsOf<T>(await db.execute(q))[0] ?? fallback);
    const [cs, rs, byType, monthly, perEmp, portal, pending, delayed, awaiting, latest, printPending, printDone, audit] = await Promise.all([
      canC ? one(sql`select count(*)::int total, (count(*) filter (where review_status = 'بانتظار المراجعة'))::int pending_review, (count(*) filter (where review_status like 'ناقص%' or review_status = 'مطلوب استكمال بيانات'))::int missing from citizens`, { total: 0, pending_review: 0, missing: 0 }) : { total: 0, pending_review: 0, missing: 0 },
      canR ? one(sql`select count(*)::int total, (count(*) filter (where status not in ('مكتمل','مرفوض')))::int open, (count(*) filter (where status = 'مكتمل'))::int completed, (count(*) filter (where status = 'مرفوض'))::int rejected, (count(*) filter (where ${DELAYED7}))::int delayed, (count(*) filter (where status = 'بانتظار رد الوزارة'))::int awaiting, (count(*) filter (where assigned_to_uid = ${emp.uid}))::int mine, (count(*) filter (where submission_date = to_char(current_date, 'YYYY-MM-DD') and direction = 'وارد'))::int today_incoming from requests`, { total: 0, open: 0, completed: 0, rejected: 0, delayed: 0, awaiting: 0, mine: 0, today_incoming: 0 }) : { total: 0, open: 0, completed: 0, rejected: 0, delayed: 0, awaiting: 0, mine: 0, today_incoming: 0 },
      canR ? db.execute(sql`select request_type name, count(*)::int count from requests group by request_type`).then(rowsOf<{ name: string; count: number }>) : [],
      canR ? db.execute(sql`select left(submission_date, 7) as month, count(*)::int total, (count(*) filter (where status = 'مكتمل'))::int completed from requests where submission_date ~ '^\\d{4}-\\d{2}' group by 1 order by 1`).then(rowsOf<{ month: string; total: number; completed: number }>) : [],
      canR ? db.execute(sql`select assigned_to_uid uid, (count(*) filter (where status = 'مكتمل'))::int completed, (count(*) filter (where status not in ('مكتمل','مرفوض')))::int open from requests where assigned_to_uid <> '' group by 1`).then(rowsOf<{ uid: string; completed: number; open: number }>) : [],
      canC ? db.select().from(citizens).where(eq(citizens.registrationSource, 'بوابة المواطن')).orderBy(desc(citizens.createdAt)).limit(5) : [],
      canC ? db.select().from(citizens).where(eq(citizens.reviewStatus, 'بانتظار المراجعة')).orderBy(desc(citizens.createdAt)).limit(8) : [],
      canR ? db.select().from(requests).where(DELAYED7).orderBy(desc(requests.createdAt)).limit(8) : [],
      canR ? db.select().from(requests).where(eq(requests.status, 'بانتظار رد الوزارة')).orderBy(desc(requests.createdAt)).limit(8) : [],
      canR ? db.select().from(requests).orderBy(desc(requests.createdAt)).limit(8) : [],
      db.select().from(printedDocs).where(and(eq(printedDocs.status, 'pending_print'), sql`NOT EXISTS (SELECT 1 FROM corr_issues i WHERE i.id = ${printedDocs.id})`)).orderBy(desc(printedDocs.createdAt)).limit(100),
      db.select({ n: sql<number>`count(*)::int` }).from(printedDocs).where(eq(printedDocs.status, 'printed')),
      canAudit ? db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(6) : [],
    ]);
    const reqs = (rows: (typeof requests.$inferSelect)[]) => rows.map((r) => sanitizeRequestForClient(mapRequestRow(r)));
    res.json({
      citizens: { total: cs.total, pendingReview: cs.pending_review, missing: cs.missing },
      requests: { total: rs.total, open: rs.open, completed: rs.completed, rejected: rs.rejected, delayed: rs.delayed, awaiting: rs.awaiting, mine: rs.mine, todayIncoming: rs.today_incoming, completionRate: rs.total > 0 ? Math.round((rs.completed / rs.total) * 100) : 0 },
      byType, monthly, perEmployee: perEmp,
      latestSelfRegistered: portal.map(mapCitizenRow), pendingApprovals: pending.map(mapCitizenRow),
      delayedRequests: reqs(delayed), awaitingRequests: reqs(awaiting), latestRequests: reqs(latest),
      pendingPrint: printPending.map(({ renderedContent: _body, createdAt, updatedAt, ...p }) => ({ ...p, createdAt: createdAt.toISOString(), updatedAt: updatedAt.toISOString() })), donePrint: printDone[0]?.n ?? 0,
      audit: audit.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })),
    });
  }));

  // ------------------------------------------------------------------------------------------------ classic archive: documents index
  const archSort = { path: arKey(archiveDocs.archivePath), file: arKey(archiveDocs.fileName), ministry: arKey(archiveDocs.ministryName), type: arKey(archiveDocs.requestType), request: archiveDocs.requestNumber, month: archiveDocs.monthFolder, size: archiveDocs.fileSize, date: archiveDocs.createdAt } as const;
  const SRC = sql`coalesce(nullif(${archiveDocs.sourceType}, ''), 'manual')`;
  const archWhere = (q: Request['query']): SQL | undefined => {
    const f: SQL[] = []; const text = str(q.q);
    if (text) { const p = like(text); f.push(or(ilike(archiveDocs.fileName, p), ilike(archiveDocs.archivePath, p), ilike(archiveDocs.requestNumber, p), ilike(archiveDocs.ministryName, p), ilike(archiveDocs.monthFolder, p), ilike(archiveDocs.citizenName, p), ilike(archiveDocs.legacyBatchName, p), ilike(archiveDocs.relativeSubPath, p), ilike(archiveDocs.notes, p))!); }
    const source = str(q.source); if (!isAll(source)) f.push(sql`${SRC} = ${source}`);
    const type = str(q.type); if (!isAll(type)) f.push(eq(archiveDocs.requestType, type));
    const ministry = str(q.ministry); if (!isAll(ministry)) f.push(eq(archiveDocs.ministryName, ministry));
    const month = str(q.month); if (!isAll(month)) f.push(eq(archiveDocs.monthFolder, month));
    return f.length ? and(...f) : undefined;
  };
  const mapArchiveRow = (a: typeof archiveDocs.$inferSelect) => ({ ...a, createdAt: a.createdAt.toISOString() });
  app.get('/api/lists/archive-docs', requireAuth, requirePerm('archive.view'), asyncHandler(async (req, res) => {
    const where = archWhere(req.query); const order = orderFor(archSort, str(req.query.sort), str(req.query.dir), archiveDocs.createdAt, archiveDocs.id);
    if (str(req.query.ids) === '1') { const r = await db.select({ id: archiveDocs.id }).from(archiveDocs).where(where).orderBy(...order).limit(EXPORT_CAP); res.json({ ids: r.map((x) => x.id) }); return; }
    if (str(req.query.all) === '1') { const r = await db.select().from(archiveDocs).where(where).orderBy(...order).limit(EXPORT_CAP); res.json({ items: r.map(mapArchiveRow), total: r.length }); return; }
    const { page, pageSize, offset } = pageOf(req.query);
    const [{ n: total }] = await db.select({ n: sql<number>`count(*)::int` }).from(archiveDocs).where(where);
    const r = await db.select().from(archiveDocs).where(where).orderBy(...order).limit(pageSize).offset(offset);
    // filter menus and the "all (N)" label come from the whole index, not from the page
    const [months, mins, srcs] = await Promise.all([
      db.execute(sql`select distinct month_folder m from archive_docs where month_folder <> '' order by 1 desc`),
      db.execute(sql`select distinct ministry_name m from archive_docs where ministry_name <> '' order by 1`),
      db.execute(sql`select coalesce(nullif(source_type, ''), 'manual') s, count(*)::int n from archive_docs group by 1`),
    ]);
    const sourceCounts: Record<string, number> = {}; let all = 0; for (const x of rowsOf<{ s: string; n: number }>(srcs)) { sourceCounts[x.s] = x.n; all += x.n; }
    res.json({ items: r.map(mapArchiveRow), total, page, pageSize, facets: { months: rowsOf<{ m: string }>(months).map((x) => x.m), ministries: rowsOf<{ m: string }>(mins).map((x) => x.m), sourceCounts, all } });
  }));

  // ------------------------------------------------------------------------------------------------ ministry follow-up (request_ministries joined with the request)
  const linkSort: Record<string, SQL> = { no: sql`l.ministry_request_number`, ministry: arKey(sql`l.ministry_name`), status: sql`l.dispatch_status`, request: sql`r.request_number`, citizen: arKey(sql`r.citizen_name`), sent: sql`l.sent_at`, date: sql`l.created_at` };
  const linkFilter = (q: Request['query'], withStatus: boolean): SQL => {
    const f: SQL[] = [sql`true`]; const text = str(q.q);
    if (text) { const p = like(text); f.push(sql`(l.ministry_name ilike ${p} or l.ministry_request_number ilike ${p} or coalesce(l.official_response, '') ilike ${p} or coalesce(l.action_note, '') ilike ${p} or r.request_number ilike ${p} or r.title ilike ${p} or r.citizen_name ilike ${p})`); }
    const ministry = str(q.ministry); if (!isAll(ministry)) f.push(sql`l.ministry_name = ${ministry}`);
    const status = str(q.status); if (withStatus && !isAll(status)) f.push(sql`l.dispatch_status = ${status}`);
    return sql.join(f, sql` and `);
  };
  const mapLink = (x: Record<string, unknown>) => ({
    id: x.id, requestId: x.request_id, ministryId: x.ministry_id, ministryName: x.ministry_name, ministryRequestNumber: x.ministry_request_number, dispatchStatus: x.dispatch_status,
    sentAt: x.sent_at instanceof Date ? x.sent_at.toISOString() : x.sent_at ?? null, sentByUid: x.sent_by_uid, sentByName: x.sent_by_name, officialResponse: x.official_response, actionNote: x.action_note,
    replyAttachments: ((x.reply_attachments as unknown[]) ?? []).map(sanitizeAttachmentForClient), version: x.version,
    createdAt: x.created_at instanceof Date ? x.created_at.toISOString() : x.created_at, updatedAt: x.updated_at instanceof Date ? x.updated_at.toISOString() : x.updated_at,
    request: { id: x.request_id, requestNumber: x.r_number, title: x.r_title, citizenName: x.r_citizen },
  });
  const LINK_FROM = sql`request_ministries l join requests r on r.id = l.request_id`;
  app.get('/api/lists/ministry-links', requireAuth, requirePerm('requests.view'), asyncHandler(async (req, res) => {
    const q = req.query; const where = linkFilter(q, true); const d = str(q.dir) === 'asc' ? sql`asc` : sql`desc`;
    const sk = linkSort[str(q.sort)]; const orderBy = sk ? sql`${sk} ${d}, l.id ${d}` : sql`l.created_at desc, l.id desc`;
    const cols = sql`l.*, r.request_number r_number, r.title r_title, r.citizen_name r_citizen`;
    if (str(q.groups) === '1') { // folder view: how many follow-ups per status and ministry (the rows themselves load when a folder is opened)
      const g = rowsOf<{ status: string; ministry: string; n: number }>(await db.execute(sql`select l.dispatch_status status, l.ministry_name ministry, count(*)::int n from ${LINK_FROM} where ${linkFilter(q, false)} group by 1, 2`));
      const mins = rowsOf<{ m: string }>(await db.execute(sql`select distinct ministry_name m from request_ministries where ministry_name <> '' order by 1`)).map((x) => x.m);
      res.json({ groups: g, ministries: mins }); return;
    }
    if (str(q.all) === '1') { const r = rowsOf(await db.execute(sql`select ${cols} from ${LINK_FROM} where ${where} order by ${orderBy} limit ${EXPORT_CAP}`)); res.json({ items: r.map(mapLink), total: r.length }); return; }
    const { page, pageSize, offset } = pageOf(q);
    const total = rowsOf<{ n: number }>(await db.execute(sql`select count(*)::int n from ${LINK_FROM} where ${where}`))[0].n;
    const r = rowsOf(await db.execute(sql`select ${cols} from ${LINK_FROM} where ${where} order by ${orderBy} limit ${pageSize} offset ${offset}`));
    const mins = rowsOf<{ m: string }>(await db.execute(sql`select distinct ministry_name m from request_ministries where ministry_name <> '' order by 1`)).map((x) => x.m);
    const all = rowsOf<{ n: number }>(await db.execute(sql`select count(*)::int n from request_ministries`))[0].n;
    res.json({ items: r.map(mapLink), total, page, pageSize, facets: { ministries: mins, all } });
  }));

  // ------------------------------------------------------------------------------------------------ trash (super admin / trash.restore, like /api/data): rows WITHOUT their payload
  const canTrash = (e: NonNullable<Authed['employee']>) => e.role === 'super_admin' || hasPermission(e, 'trash.restore');
  app.get('/api/lists/trash', requireAuth, asyncHandler(async (req: Authed, res: Response) => {
    if (!canTrash(req.employee!)) { res.status(403).json({ error: 'لا تملك صلاحية سلة المهملات.' }); return; }
    const q = req.query; const f: SQL[] = []; const text = str(q.q);
    if (text) { const p = like(text); f.push(or(ilike(trashItems.id, p), ilike(trashItems.title, p), ilike(trashItems.subtitle, p), ilike(trashItems.deletedByName, p), ilike(trashItems.entityType, p))!); }
    const type = str(q.type); if (!isAll(type)) f.push(eq(trashItems.entityType, type));
    const where = f.length ? and(...f) : undefined; const d = str(q.dir) === 'asc' ? asc : desc;
    const cols = { id: trashItems.id, entityType: trashItems.entityType, entityId: trashItems.entityId, title: trashItems.title, subtitle: trashItems.subtitle, deletedByUid: trashItems.deletedByUid, deletedByName: trashItems.deletedByName, deletedByJobTitle: trashItems.deletedByJobTitle, deletedByRole: trashItems.deletedByRole, deletedAt: trashItems.deletedAt };
    const map = (x: { deletedAt: Date }) => ({ ...x, deletedAt: x.deletedAt.toISOString() });
    const { page, pageSize, offset } = pageOf(q);
    const [{ n: total }] = await db.select({ n: sql<number>`count(*)::int` }).from(trashItems).where(where);
    const r = await db.select(cols).from(trashItems).where(where).orderBy(d(trashItems.deletedAt), d(trashItems.id)).limit(pageSize).offset(offset);
    const byType: Record<string, number> = {}; let all = 0; for (const x of rowsOf<{ t: string; n: number }>(await db.execute(sql`select entity_type t, count(*)::int n from trash_items group by 1`))) { byType[x.t] = x.n; all += x.n; }
    res.json({ items: r.map(map), total, page, pageSize, facets: { byType, all } });
  }));

  // ------------------------------------------------------------------------------------------------ audit log (super admin / settings.manage, like /api/data)
  app.get('/api/lists/audit-logs', requireAuth, asyncHandler(async (req: Authed, res: Response) => {
    const emp = req.employee!; if (!(emp.role === 'super_admin' || hasPermission(emp, 'settings.manage'))) { res.status(403).json({ error: 'لا تملك صلاحية سجل التدقيق.' }); return; }
    const q = req.query; const f: SQL[] = []; const text = str(q.q);
    if (text) { const p = like(text); f.push(or(ilike(auditLogs.action, p), ilike(auditLogs.module, p), ilike(auditLogs.actorName, p), ilike(auditLogs.actorUsername, p), ilike(auditLogs.details, p), ilike(auditLogs.targetType, p))!); }
    const module = str(q.module); if (!isAll(module)) f.push(eq(auditLogs.module, module));
    const where = f.length ? and(...f) : undefined; const { page, pageSize, offset } = pageOf(q);
    const [{ n: total }] = await db.select({ n: sql<number>`count(*)::int` }).from(auditLogs).where(where);
    const r = await db.select().from(auditLogs).where(where).orderBy(desc(auditLogs.createdAt), desc(auditLogs.id)).limit(pageSize).offset(offset);
    const mods = rowsOf<{ m: string }>(await db.execute(sql`select distinct module m from audit_logs order by 1`)).map((x) => x.m);
    res.json({ items: r.map((a) => ({ id: a.id, actorUid: a.actorUid, actorUsername: a.actorUsername, actorName: a.actorName, action: a.action, module: a.module, targetType: a.targetType, targetId: a.targetId, details: a.details, ipAddress: a.ipAddress, createdAt: a.createdAt.toISOString() })), total, page, pageSize, facets: { modules: mods } });
  }));

  // ------------------------------------------------------------------------------------------------ employee performance (employees.manage): per employee, from the database
  app.get('/api/lists/employees/performance', requireAuth, requirePerm('employees.manage'), asyncHandler(async (req, res) => {
    const from = str(req.query.from); const to = str(req.query.to); const ok = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
    const rangeSql = sql`${ok(from) ? sql`and r.submission_date >= ${from}` : sql``} ${ok(to) ? sql`and r.submission_date <= ${to}` : sql``}`;
    const perf = rowsOf<Record<string, unknown>>(await db.execute(sql`
      select e.uid, count(r.id)::int received,
        (count(r.id) filter (where r.status = 'مكتمل'))::int completed,
        (count(r.id) filter (where r.status not in ('مكتمل', 'مرفوض')))::int pending,
        (count(r.id) filter (where r.status not in ('مكتمل', 'مرفوض') and r.submission_date ~ '^\\d{4}-\\d{2}-\\d{2}$' and r.submission_date::date < current_date - 7))::int overdue,
        avg(case when r.status = 'مكتمل' and r.completion_date ~ '^\\d{4}-\\d{2}-\\d{2}' and r.submission_date ~ '^\\d{4}-\\d{2}-\\d{2}$' then greatest(0, left(r.completion_date, 10)::date - r.submission_date::date) end)::float8 avg_days
      from employees e left join requests r on (r.assigned_to_uid = e.uid or r.created_by_uid = e.uid) ${rangeSql}
      group by e.uid`));
    const fu = new Map(rowsOf<{ uid: string; n: number }>(await db.execute(sql`select actor_uid uid, count(*)::int n from request_history group by 1`)).map((x) => [x.uid, x.n]));
    const pr = new Map(rowsOf<{ uid: string; n: number }>(await db.execute(sql`select printed_by_uid uid, count(*)::int n from printed_docs group by 1`)).map((x) => [x.uid, x.n]));
    res.json({ rows: perf.map((x) => ({ uid: x.uid, received: x.received, completed: x.completed, pending: x.pending, overdue: x.overdue, avgDays: x.avg_days == null ? null : Math.round(Number(x.avg_days) * 10) / 10, followups: fu.get(String(x.uid)) ?? 0, prints: pr.get(String(x.uid)) ?? 0 })) });
  }));

  // ------------------------------------------------------------------------------------------------ report rows (reports.view): one report at a time, paged or in full for export
  const REPORT_TYPES = ['requests', 'incoming', 'outgoing', 'overdue', 'citizens', 'ministries', 'employees'] as const;
  app.get('/api/lists/reports/rows', requireAuth, requirePerm('reports.view'), asyncHandler(async (req: Authed, res: Response) => {
    const emp = req.employee!; const type = str(req.query.type) as (typeof REPORT_TYPES)[number]; if (!REPORT_TYPES.includes(type)) { res.status(400).json({ error: 'نوع التقرير غير معروف.' }); return; }
    const all = str(req.query.all) === '1'; const { page, pageSize, offset } = pageOf(req.query); const empty = () => res.json({ items: [], total: 0, page: 1, pageSize });
    if (type === 'citizens') {
      if (!hasPermission(emp, 'citizens.view')) { empty(); return; }
      const [{ n: total }] = await db.select({ n: sql<number>`count(*)::int` }).from(citizens);
      const r = await (all ? db.select().from(citizens).orderBy(desc(citizens.createdAt), desc(citizens.id)).limit(EXPORT_CAP) : db.select().from(citizens).orderBy(desc(citizens.createdAt), desc(citizens.id)).limit(pageSize).offset(offset));
      res.json({ items: r.map(mapCitizenRow), total, page, pageSize }); return;
    }
    if (type === 'ministries') {
      if (!hasPermission(emp, 'ministries.view')) { empty(); return; }
      const canR = hasPermission(emp, 'requests.view');
      const rows = rowsOf<Record<string, unknown>>(await db.execute(sql`select m.id, m.code, m.name, ${canR ? sql`coalesce(s.total, 0)` : sql`0`}::int total, ${canR ? sql`coalesce(s.done, 0)` : sql`0`}::int done from ministries m ${canR ? sql`left join (select ministry_id, count(*)::int total, (count(*) filter (where status = 'مكتمل'))::int done from requests group by 1) s on s.ministry_id = m.id` : sql``} order by m.created_at desc, m.id`));
      res.json({ items: all ? rows : rows.slice(offset, offset + pageSize), total: rows.length, page, pageSize }); return;
    }
    if (type === 'employees') {
      const canR = hasPermission(emp, 'requests.view');
      const rows = rowsOf<Record<string, unknown>>(await db.execute(sql`select e.uid, ${canR ? sql`(count(r.id) filter (where r.status = 'مكتمل'))::int` : sql`0`} done from employees e ${canR ? sql`left join requests r on (r.assigned_to_uid = e.uid or r.created_by_uid = e.uid)` : sql``} group by e.uid`));
      res.json({ items: rows, total: rows.length, page: 1, pageSize: rows.length }); return;
    }
    if (!hasPermission(emp, 'requests.view')) { empty(); return; }
    const f: SQL | undefined = type === 'incoming' ? eq(requests.direction, 'وارد') : type === 'outgoing' ? eq(requests.direction, 'صادر') : type === 'overdue' ? DELAYED7 : undefined;
    const [{ n: total }] = await db.select({ n: sql<number>`count(*)::int` }).from(requests).where(f);
    const base = db.select().from(requests).where(f).orderBy(desc(requests.createdAt), desc(requests.id));
    const r = await (all ? base.limit(EXPORT_CAP) : base.limit(pageSize).offset(offset));
    res.json({ items: r.map((x) => sanitizeRequestForClient(mapRequestRow(x))), total, page, pageSize });
  }));
}
