// Print centre — REST routes (/api/print/*). Every permission is enforced here, on the server; an item the account may not see answers 404.
//   documents:   letters.design (write) · printing.execute may print / read final documents · linking needs requests.view / citizens.view / ministries.view · issuing also needs archive.view
//   templates, letterheads: read = letters.design or printing.execute, write = letters.templates
import crypto from 'node:crypto';
import type { Express, NextFunction, Request, Response } from 'express';
import type { ChatContext } from '../chat.ts';
import { hasPermission } from '../rbac.ts';
import { q, tx, type Emp } from '../dms/store.ts';
import { importLetterhead } from '../directory/letterhead.ts';
import { BUILT_IN_TEMPLATES, builtInTemplate } from '../../src/lib/printTemplates.ts';
import { FIELD_DEFS, FONT_FAMILIES, fieldLabel, replaceFields, sanitizePrintDoc, type PNode } from '../../src/lib/printDoc.ts';
import { audit, canUsePrint, cleanOverrides, docApi, fail, fieldValues, finalizeDoc, HttpError, letterheadById, listDocs, loadDoc, peekReference, printCopy, resolveLinks, searchText, str, UUID, type Links, type Who } from './core.ts';
import { renderPrintPdf, renderTestPage } from './render.ts';

const TEMPLATE_CATEGORIES = ['letter', 'memo', 'statement', 'certificate', 'custom'];
const PAPERS = ['digital', 'preprinted', 'plain'];

function cleanConfig(raw: unknown) {
  const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>; const out: Record<string, unknown> = {};
  const text = (k: string, max: number) => { if (typeof c[k] === 'string') out[k] = (c[k] as string).replace(/[\u0000-\u001F‪-‮⁦-⁩]/g, '').trim().slice(0, max); };
  text('officeName', 120); text('subtitle', 160); text('contact', 200);
  if (typeof c.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(c.color)) out.color = c.color;
  if (typeof c.font === 'string' && FONT_FAMILIES.some((f) => f.id === c.font)) out.font = c.font;
  const num = (k: string, lo: number, hi: number) => { const v = Number(c[k]); if (c[k] !== undefined && Number.isFinite(v)) out[k] = Math.max(lo, Math.min(hi, Math.round(v * 10) / 10)); };
  num('offsetXmm', -30, 30); num('offsetYmm', -30, 30); num('topExtraMm', 0, 120); num('bottomExtraMm', 0, 60);
  if (typeof c.showFooter === 'boolean') out.showFooter = c.showFooter;
  return out;
}

function imageBytes(b64: unknown, max: number): { bytes: Buffer; mime: string } | null {
  if (typeof b64 !== 'string' || b64.length > Math.ceil(max / 3) * 4 + 8 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 !== 0) return null;
  const bytes = Buffer.from(b64, 'base64'); if (bytes.length > max) return null;
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return { bytes, mime: 'image/png' };
  if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff') return { bytes, mime: 'image/jpeg' };
  return null;
}

export function registerPrintRoutes(app: Express, ctx: ChatContext) {
  const { requireAuth, asyncHandler } = ctx;
  const emp = (req: Request) => (req as Request & { employee: Emp }).employee;
  const who = (req: Request): Who => ({ emp: emp(req), ip: req.socket.remoteAddress ?? '', ua: String(req.headers['user-agent'] ?? '') });
  const any = (...perms: string[]) => (req: Request, res: Response, next: NextFunction) => {
    const e = emp(req);
    if (!e || !perms.some((p) => hasPermission(e, p))) { res.status(403).json({ error: 'لا تملك صلاحية استعمال هذه الخدمة' }); return; }
    next();
  };
  const use = [requireAuth, any('letters.design', 'printing.execute')];
  const design = [requireAuth, any('letters.design')];
  const manage = [requireAuth, any('letters.templates')];
  /** async handler that turns HttpError into the JSON answer */
  const h = (fn: (req: Request, res: Response) => Promise<unknown>) => asyncHandler(async (req, res) => {
    try { await fn(req, res); } catch (e) {
      if (e instanceof HttpError) { if (!res.headersSent) res.status(e.status).json({ error: e.message, ...e.extra }); return; }
      throw e;
    }
  });
  const pdfOut = (res: Response, pdf: Buffer, name: string, headers: Record<string, string> = {}) => {
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `inline; filename="${name}"`, ...headers }).type('application/pdf').send(pdf);
  };
  const id = (req: Request) => String(req.params.id ?? '').toLowerCase();

  // ------------------------------------------------------------------------------------------ screen state, fields
  app.get('/api/print/state', ...use, h(async (req, res) => {
    const [st] = await q<{ tour_done_at: Date | null }>('SELECT tour_done_at FROM print_user_state WHERE uid = $1', [emp(req).uid]);
    const e = emp(req);
    res.json({ tourDone: !!st?.tour_done_at, fields: FIELD_DEFS, fonts: FONT_FAMILIES, nextReference: await peekReference(),
      can: { design: hasPermission(e, 'letters.design'), templates: hasPermission(e, 'letters.templates'), print: hasPermission(e, 'printing.execute') || hasPermission(e, 'letters.design'),
        archive: hasPermission(e, 'archive.view'), requests: hasPermission(e, 'requests.view'), citizens: hasPermission(e, 'c360.view') || hasPermission(e, 'citizens.view'), ministries: hasPermission(e, 'ministries.view') || hasPermission(e, 'requests.view') } });
  }));
  app.post('/api/print/state/tour-done', ...use, h(async (req, res) => {
    await q('INSERT INTO print_user_state (uid, tour_done_at) VALUES ($1, now()) ON CONFLICT (uid) DO UPDATE SET tour_done_at = now(), updated_at = now()', [emp(req).uid]);
    res.json({ ok: true });
  }));
  app.delete('/api/print/state/tour-done', ...use, h(async (req, res) => {
    await q('UPDATE print_user_state SET tour_done_at = NULL, updated_at = now() WHERE uid = $1', [emp(req).uid]);
    res.json({ ok: true });
  }));

  // ------------------------------------------------------------------------------------------ lookups (for «مرتبط بملف»)
  const like = (t: string) => `%${t.trim().slice(0, 60).replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  app.get('/api/print/lookup/requests', ...design, h(async (req, res) => {
    if (!hasPermission(emp(req), 'requests.view')) return fail(403, 'تحتاج صلاحية عرض الطلبات');
    const t = str(req.query.q, 60);
    const rows = await q(`SELECT r.id, r.request_number, r.title, r.direction, r.citizen_name, r.ministry_name, r.status,
        coalesce((SELECT json_agg(json_build_object('id', m.id, 'ministryName', m.ministry_name) ORDER BY m.created_at) FROM request_ministries m WHERE m.request_id = r.id), '[]'::json) AS links
      FROM requests r WHERE ($1 = '' OR r.request_number ILIKE $2 OR r.title ILIKE $2 OR r.citizen_name ILIKE $2 OR r.ministry_name ILIKE $2) ORDER BY r.created_at DESC LIMIT 15`, [t, like(t)]);
    res.json(rows.map((r) => ({ id: r.id, requestNumber: r.request_number, title: r.title, direction: r.direction, citizenName: r.citizen_name, ministryName: r.ministry_name, status: r.status, links: r.links })));
  }));
  app.get('/api/print/lookup/citizens', ...design, h(async (req, res) => {
    if (!hasPermission(emp(req), 'c360.view') && !hasPermission(emp(req), 'citizens.view')) return fail(403, 'تحتاج صلاحية عرض المواطنين');
    const t = str(req.query.q, 60);
    const rows = await q(`SELECT id, full_name, national_id, registration_number FROM citizens WHERE ($1 = '' OR full_name ILIKE $2 OR national_id ILIKE $2 OR registration_number ILIKE $2) ORDER BY created_at DESC LIMIT 15`, [t, like(t)]);
    res.json(rows.map((r) => ({ id: r.id, fullName: r.full_name, nationalId: r.national_id, fileNumber: r.registration_number })));
  }));
  app.get('/api/print/lookup/ministries', ...design, h(async (req, res) => {
    if (!hasPermission(emp(req), 'ministries.view') && !hasPermission(emp(req), 'requests.view')) return fail(403, 'تحتاج صلاحية عرض الجهات');
    const t = str(req.query.q, 60);
    const rows = await q(`SELECT id, name FROM ministries WHERE is_active AND ($1 = '' OR name ILIKE $2) ORDER BY name LIMIT 15`, [t, like(t)]);
    res.json(rows.map((r) => ({ id: r.id, name: r.name })));
  }));
  /** The values the fields take for these links (what the side panel shows; permissions are checked like everywhere else). */
  app.get('/api/print/context', ...design, h(async (req, res) => {
    const c = await resolveLinks(emp(req), { requestId: str(req.query.requestId, 80), ministryLinkId: str(req.query.ministryLinkId, 80), citizenId: str(req.query.citizenId, 80), ministryId: str(req.query.ministryId, 80) });
    const values = await fieldValues(emp(req), c, undefined, await peekReference());
    const ministryLinks = c.request ? (await q('SELECT id, ministry_name FROM request_ministries WHERE request_id = $1 ORDER BY created_at, id', [c.request.id])).map((m) => ({ id: m.id, ministryName: m.ministry_name })) : [];
    res.json({ links: c.links, values, ministryLinks, labels: { request: c.request ? `${c.request.request_number} — ${c.request.title}` : '', citizen: c.citizen?.full_name ?? c.request?.citizen_name ?? '', ministry: c.ministryName } });
  }));

  // ------------------------------------------------------------------------------------------ templates
  const tplApi = (r: Record<string, any>, withContent = false) => ({ id: r.id, name: r.name, description: r.description, category: r.category, builtIn: false, letterheadId: r.letterhead_id, version: r.version, createdByName: r.created_by_name, updatedAt: new Date(r.updated_at).toISOString(), ...(withContent ? { content: r.content } : {}) });
  app.get('/api/print/templates', ...use, h(async (_req, res) => {
    const rows = await q(`SELECT id, name, description, category, letterhead_id, version, created_by_name, updated_at FROM print_templates WHERE deleted_at IS NULL ORDER BY updated_at DESC, id LIMIT 300`);
    res.json({ templates: [...BUILT_IN_TEMPLATES.map((t) => ({ id: t.id, name: t.name, description: t.description, category: t.category, builtIn: true, letterheadId: null, version: 1, createdByName: '', updatedAt: null })), ...rows.map((r) => tplApi(r))] });
  }));
  app.get('/api/print/templates/:id', ...use, h(async (req, res) => {
    const bi = builtInTemplate(String(req.params.id));
    if (bi) return res.json({ id: bi.id, name: bi.name, description: bi.description, category: bi.category, builtIn: true, letterheadId: null, version: 1, content: bi.content });
    if (!UUID.test(id(req))) return fail(404, 'القالب غير موجود');
    const [r] = await q('SELECT * FROM print_templates WHERE id = $1 AND deleted_at IS NULL', [id(req)]);
    if (!r) return fail(404, 'القالب غير موجود');
    res.json(tplApi(r, true));
  }));
  const tplBody = (req: Request) => {
    const name = str(req.body?.name, 120); if (!name) return fail(400, 'اكتب اسمًا للقالب');
    const content = sanitizePrintDoc(req.body?.content); if (!content.ok) return fail(400, content.error);
    const category = TEMPLATE_CATEGORIES.includes(req.body?.category) ? String(req.body.category) : 'custom';
    const lh = typeof req.body?.letterheadId === 'string' && UUID.test(req.body.letterheadId) ? req.body.letterheadId : null;
    return { name, description: str(req.body?.description, 300), category, content: content.doc, letterheadId: lh };
  };
  app.post('/api/print/templates', ...manage, h(async (req, res) => {
    const b = tplBody(req); const w = who(req); const newId = crypto.randomUUID();
    await q('INSERT INTO print_templates (id, name, description, category, content, letterhead_id, created_by_uid, created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [newId, b.name, b.description, b.category, JSON.stringify(b.content), b.letterheadId, w.emp.uid, w.emp.fullName]);
    await audit(w.emp, w.ip, w.ua, 'إنشاء قالب طباعة', 'print-template', newId, b.name);
    res.status(201).json({ id: newId });
  }));
  app.put('/api/print/templates/:id', ...manage, h(async (req, res) => {
    if (!UUID.test(id(req))) return fail(404, 'القالب غير موجود');
    const b = tplBody(req); const w = who(req); const version = Number(req.body?.version);
    if (!Number.isSafeInteger(version)) return fail(400, 'نسخة القالب غير معروفة. أعد فتحه');
    const rows = await q('UPDATE print_templates SET name=$2, description=$3, category=$4, content=$5, letterhead_id=$6, version=version+1, updated_at=now() WHERE id=$1 AND version=$7 AND deleted_at IS NULL RETURNING version',
      [id(req), b.name, b.description, b.category, JSON.stringify(b.content), b.letterheadId, version]);
    if (!rows.length) return fail(409, 'القالب اتغيّر أو اتحذف. أعد فتحه');
    await audit(w.emp, w.ip, w.ua, 'تعديل قالب طباعة', 'print-template', id(req), b.name);
    res.json({ ok: true, version: rows[0].version });
  }));
  app.post('/api/print/templates/:id/copy', ...manage, h(async (req, res) => {
    const w = who(req); const bi = builtInTemplate(String(req.params.id));
    let src: { name: string; description: string; category: string; content: PNode; letterhead_id: string | null } | undefined;
    if (bi) src = { name: bi.name, description: bi.description, category: bi.category, content: bi.content, letterhead_id: null };
    else if (UUID.test(id(req))) src = (await q('SELECT name, description, category, content, letterhead_id FROM print_templates WHERE id = $1 AND deleted_at IS NULL', [id(req)]))[0];
    if (!src) return fail(404, 'القالب غير موجود');
    const newId = crypto.randomUUID(); const name = `${src.name} (نسخة)`.slice(0, 120);
    await q('INSERT INTO print_templates (id, name, description, category, content, letterhead_id, created_by_uid, created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [newId, name, src.description, src.category, JSON.stringify(src.content), src.letterhead_id, w.emp.uid, w.emp.fullName]);
    await audit(w.emp, w.ip, w.ua, 'نسخ قالب طباعة', 'print-template', newId, `${name} ← ${req.params.id}`);
    res.status(201).json({ id: newId, name });
  }));
  app.delete('/api/print/templates/:id', ...manage, h(async (req, res) => {
    if (builtInTemplate(String(req.params.id))) return fail(409, 'القوالب الجاهزة لا تُحذف. انسخها وعدّل النسخة');
    if (!UUID.test(id(req))) return fail(404, 'القالب غير موجود');
    const w = who(req);
    const rows = await q('UPDATE print_templates SET deleted_at = now(), updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING name', [id(req)]);
    if (!rows.length) return fail(404, 'القالب غير موجود');
    await audit(w.emp, w.ip, w.ua, 'حذف قالب طباعة (حذف ناعم)', 'print-template', id(req), rows[0].name);
    res.json({ ok: true });
  }));

  // ------------------------------------------------------------------------------------------ letterheads
  const lhApi = (r: Record<string, any>) => ({ id: r.id, name: r.name, kind: r.kind, config: r.config, hasLogo: !!r.has_logo, hasArtwork: !!r.has_artwork, isDefault: r.is_default, version: r.version, updatedAt: new Date(r.updated_at).toISOString() });
  const LH_COLS = `id, name, kind, config, (logo IS NOT NULL) AS has_logo, (artwork IS NOT NULL) AS has_artwork, is_default, version, updated_at`;
  app.get('/api/print/letterheads', ...use, h(async (_req, res) => {
    res.json({ letterheads: (await q(`SELECT ${LH_COLS} FROM print_letterheads WHERE deleted_at IS NULL ORDER BY is_default DESC, name, id`)).map(lhApi) });
  }));
  app.get('/api/print/letterheads/:id/logo', ...use, h(async (req, res) => {
    const [r] = UUID.test(id(req)) ? await q<{ logo: Buffer | null; logo_mime: string }>('SELECT logo, logo_mime FROM print_letterheads WHERE id = $1 AND deleted_at IS NULL', [id(req)]) : [];
    if (!r?.logo) return fail(404, 'لا يوجد شعار');
    res.set({ 'Cache-Control': 'private, max-age=60', 'X-Content-Type-Options': 'nosniff' }).type(r.logo_mime || 'image/png').send(r.logo);
  }));
  const lhBody = async (req: Request, creating: boolean) => {
    const name = str(req.body?.name, 100); if (!name) return fail(400, 'اكتب اسمًا للترويسة');
    const kind = req.body?.kind === 'preprinted' ? 'preprinted' : 'digital';
    const config = cleanConfig(req.body?.config);
    let logo: { bytes: Buffer; mime: string } | null = null;
    if (req.body?.logo !== undefined && req.body.logo !== null) { logo = imageBytes(req.body.logo, 1_000_000); if (!logo) return fail(400, 'الشعار يجب أن يكون صورة PNG أو JPEG أقل من 1 ميجابايت'); }
    let artwork: Buffer | null = null;
    if (typeof req.body?.designPdf === 'string' && req.body.designPdf) {
      if (req.body.designPdf.length > 7_000_000) return fail(400, 'حجم ملف التصميم كبير');
      try { artwork = await importLetterhead(Buffer.from(req.body.designPdf, 'base64')); } catch { return fail(400, 'اختر PDF سليمًا من صفحة A4 واحدة بالطول'); }
    }
    if (creating && kind === 'digital' && !config.officeName) config.officeName = name;
    return { name, kind, config, logo, artwork };
  };
  app.post('/api/print/letterheads', ...manage, h(async (req, res) => {
    const b = await lhBody(req, true); const w = who(req); const newId = crypto.randomUUID();
    await tx(async (c) => {
      const makeDefault = req.body?.isDefault === true || !(await q('SELECT 1 FROM print_letterheads WHERE deleted_at IS NULL LIMIT 1', [], c)).length;
      if (makeDefault) await q('UPDATE print_letterheads SET is_default = false WHERE is_default', [], c);
      await q('INSERT INTO print_letterheads (id, name, kind, config, logo, logo_mime, artwork, is_default, created_by_uid, created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
        [newId, b.name, b.kind, JSON.stringify(b.config), b.logo?.bytes ?? null, b.logo?.mime ?? '', b.artwork, makeDefault, w.emp.uid, w.emp.fullName], c);
    });
    await audit(w.emp, w.ip, w.ua, 'إنشاء ترويسة طباعة', 'print-letterhead', newId, `${b.name} (${b.kind})`);
    res.status(201).json({ id: newId });
  }));
  app.put('/api/print/letterheads/:id', ...manage, h(async (req, res) => {
    if (!UUID.test(id(req))) return fail(404, 'الترويسة غير موجودة');
    const b = await lhBody(req, false); const w = who(req); const version = Number(req.body?.version);
    if (!Number.isSafeInteger(version)) return fail(400, 'نسخة الترويسة غير معروفة. أعد فتحها');
    const removeLogo = req.body?.removeLogo === true;
    const rows = await q(`UPDATE print_letterheads SET name=$2, kind=$3, config=$4, logo = CASE WHEN $5::boolean THEN NULL WHEN $6::bytea IS NOT NULL THEN $6 ELSE logo END,
        logo_mime = CASE WHEN $5::boolean THEN '' WHEN $6::bytea IS NOT NULL THEN $7 ELSE logo_mime END, artwork = coalesce($8::bytea, artwork), version = version + 1, updated_at = now()
      WHERE id = $1 AND version = $9 AND deleted_at IS NULL RETURNING version`, [id(req), b.name, b.kind, JSON.stringify(b.config), removeLogo, b.logo?.bytes ?? null, b.logo?.mime ?? '', b.artwork, version]);
    if (!rows.length) return fail(409, 'الترويسة اتغيّرت أو اتحذفت. أعد فتحها');
    await audit(w.emp, w.ip, w.ua, 'تعديل ترويسة طباعة', 'print-letterhead', id(req), b.name);
    res.json({ ok: true, version: rows[0].version });
  }));
  app.post('/api/print/letterheads/:id/default', ...manage, h(async (req, res) => {
    if (!UUID.test(id(req))) return fail(404, 'الترويسة غير موجودة');
    const w = who(req);
    const ok = await tx(async (c) => {
      if (!(await q('SELECT 1 FROM print_letterheads WHERE id = $1 AND deleted_at IS NULL', [id(req)], c)).length) return false;
      await q('UPDATE print_letterheads SET is_default = (id = $1) WHERE is_default OR id = $1', [id(req)], c); return true;
    });
    if (!ok) return fail(404, 'الترويسة غير موجودة');
    await audit(w.emp, w.ip, w.ua, 'تعيين الترويسة الافتراضية', 'print-letterhead', id(req), '');
    res.json({ ok: true });
  }));
  app.delete('/api/print/letterheads/:id', ...manage, h(async (req, res) => {
    if (!UUID.test(id(req))) return fail(404, 'الترويسة غير موجودة');
    const w = who(req);
    const rows = await q('UPDATE print_letterheads SET deleted_at = now(), is_default = false, updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING name', [id(req)]);
    if (!rows.length) return fail(404, 'الترويسة غير موجودة');
    await audit(w.emp, w.ip, w.ua, 'حذف ترويسة طباعة (حذف ناعم)', 'print-letterhead', id(req), rows[0].name);
    res.json({ ok: true });
  }));
  app.post('/api/print/letterheads/:id/test-page', ...manage, h(async (req, res) => {
    const lh = await letterheadById(id(req)); if (!lh) return fail(404, 'الترويسة غير موجودة');
    // the offsets typed on the screen are tried before they are saved
    if (req.body?.config && typeof req.body.config === 'object') lh.config = { ...lh.config, ...cleanConfig(req.body.config) };
    const w = who(req); await audit(w.emp, w.ip, w.ua, 'طباعة صفحة اختبار الورق', 'print-letterhead', id(req), '');
    pdfOut(res, await renderTestPage(lh), 'test-page.pdf');
  }));

  // ------------------------------------------------------------------------------------------ documents
  const linksOf = (b: Record<string, any> | undefined): Partial<Links> => ({ requestId: str(b?.requestId, 80), ministryLinkId: str(b?.ministryLinkId, 80), citizenId: str(b?.citizenId, 80), ministryId: str(b?.ministryId, 80) });
  const paperOf = async (e: Emp, letterheadId: unknown): Promise<{ id: string | null; paper: string }> => {
    if (typeof letterheadId !== 'string' || !letterheadId) return { id: null, paper: 'plain' };
    const lh = await letterheadById(letterheadId); if (!lh) return fail(400, 'الترويسة غير موجودة');
    return { id: letterheadId, paper: lh.kind === 'preprinted' ? 'preprinted' : 'digital' };
  };

  app.get('/api/print/documents', ...use, h(async (req, res) => {
    res.json(await listDocs(emp(req), { q: str(req.query.q, 80), status: str(req.query.status, 10), limit: Number(req.query.limit) || 50, offset: Number(req.query.offset) || 0,
      requestId: str(req.query.requestId, 80), citizenId: str(req.query.citizenId, 80), ministryId: str(req.query.ministryId, 80) }));
  }));

  app.post('/api/print/documents', ...design, h(async (req, res) => {
    const w = who(req); const b = req.body ?? {};
    let content: PNode; let templateId: string | null = null; let title = str(b.title, 180); let letterheadId = typeof b.letterheadId === 'string' ? b.letterheadId : '';
    if (typeof b.templateId === 'string' && b.templateId) {
      const bi = builtInTemplate(b.templateId);
      if (bi) { content = bi.content; title ||= bi.name; templateId = bi.id; }
      else if (UUID.test(b.templateId)) {
        const [t] = await q<{ name: string; content: PNode; letterhead_id: string | null }>('SELECT name, content, letterhead_id FROM print_templates WHERE id = $1 AND deleted_at IS NULL', [b.templateId]);
        if (!t) return fail(404, 'القالب غير موجود');
        content = t.content; title ||= t.name; templateId = b.templateId; letterheadId ||= t.letterhead_id ?? '';
      } else return fail(404, 'القالب غير موجود');
    } else content = b.content ?? { type: 'doc', content: [{ type: 'paragraph' }] };
    const parsed = sanitizePrintDoc(content); if (!parsed.ok) return fail(400, parsed.error);
    if (!letterheadId) letterheadId = (await q<{ id: string }>('SELECT id FROM print_letterheads WHERE is_default AND deleted_at IS NULL LIMIT 1'))[0]?.id ?? '';
    const lh = await paperOf(w.emp, letterheadId);
    const ctxLinks = await resolveLinks(w.emp, linksOf(b));
    const newId = typeof b.id === 'string' && UUID.test(b.id) ? b.id.toLowerCase() : crypto.randomUUID();
    const [row] = await q('INSERT INTO print_documents (id, title, content, search_text, template_id, letterhead_id, paper, request_id, ministry_link_id, citizen_id, ministry_id, field_overrides, created_by_uid, created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT (id) DO NOTHING RETURNING id',
      [newId, title || 'مستند جديد', JSON.stringify(parsed.doc), searchText(parsed.doc), templateId, lh.id, lh.paper, ctxLinks.links.requestId, ctxLinks.links.ministryLinkId, ctxLinks.citizen?.id ?? ctxLinks.links.citizenId, ctxLinks.ministryId, JSON.stringify(cleanOverrides(b.fieldOverrides)), w.emp.uid, w.emp.fullName]);
    if (row) await audit(w.emp, w.ip, w.ua, 'إنشاء مستند طباعة', 'print-document', newId, title || 'مستند جديد');
    const doc = await loadDoc(w.emp, newId); if (!doc) return fail(409, 'المعرّف مستعمل لمستند آخر');
    res.status(row ? 201 : 200).json(docApi(doc));
  }));

  app.get('/api/print/documents/:id', ...use, h(async (req, res) => {
    const doc = await loadDoc(emp(req), id(req)); if (!doc) return fail(404, 'المستند غير متاح');
    const copies = await q('SELECT copy_no, code, issued_by_name, issued_at FROM print_copies WHERE document_id = $1 ORDER BY copy_no DESC LIMIT 50', [doc.id]);
    res.json(docApi(doc, { copies: copies.map((c) => ({ copyNo: c.copy_no, code: c.code, issuedByName: c.issued_by_name, issuedAt: new Date(c.issued_at).toISOString() })), nextReference: doc.reference_number ?? await peekReference() }));
  }));

  /** Save (manual or automatic): a draft only, one writer (the version must match). Automatic saves are not audited one by one; manual saves are. */
  app.put('/api/print/documents/:id', ...design, h(async (req, res) => {
    const w = who(req); const b = req.body ?? {}; const version = Number(b.version);
    if (!Number.isSafeInteger(version)) return fail(400, 'نسخة المستند غير معروفة. أعد فتحه');
    const parsed = sanitizePrintDoc(b.content); if (!parsed.ok) return fail(400, parsed.error);
    const lh = await paperOf(w.emp, b.letterheadId);
    const ctxLinks = await resolveLinks(w.emp, linksOf(b));
    const manual = b.reason === 'manual';
    const out = await tx(async (c) => {
      const cur = await loadDoc(w.emp, id(req), c, true); if (!cur) return fail(404, 'المستند غير متاح');
      if (cur.status !== 'draft') return fail(409, 'المستند النهائي لا يُعدَّل. اعمل منه نسخة جديدة');
      if (cur.created_by_uid !== w.emp.uid) return fail(403, 'المسودة لصاحبها فقط');
      if (cur.version !== version) return fail(409, 'المستند اتغيّر من مكان آخر. أعد فتحه');
      const title = str(b.title, 180) || cur.title;
      const [upd] = await q<{ version: number; updated_at: Date }>(`UPDATE print_documents SET title=$2, content=$3, search_text=$4, letterhead_id=$5, paper=$6, request_id=$7, ministry_link_id=$8, citizen_id=$9, ministry_id=$10, field_overrides=$11,
          content_version = content_version + 1, version = version + 1, updated_at = now() WHERE id = $1 RETURNING version, updated_at`,
        [cur.id, title, JSON.stringify(parsed.doc), searchText(parsed.doc), lh.id, lh.paper, ctxLinks.links.requestId, ctxLinks.links.ministryLinkId, ctxLinks.citizen?.id ?? ctxLinks.links.citizenId, ctxLinks.ministryId, JSON.stringify(cleanOverrides(b.fieldOverrides))], c);
      // history: every manual save, and an automatic one at most every 5 minutes (the last 100 are kept)
      const [last] = await q<{ saved_at: Date; content: PNode }>('SELECT saved_at, content FROM print_document_versions WHERE document_id = $1 ORDER BY version DESC LIMIT 1', [cur.id], c);
      const changed = !last || JSON.stringify(last.content) !== JSON.stringify(parsed.doc);
      if (changed && (manual || !last || Date.now() - new Date(last.saved_at).getTime() > 5 * 60_000)) {
        await q('INSERT INTO print_document_versions (id, document_id, version, title, content, reason, saved_by_uid, saved_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [crypto.randomUUID(), cur.id, upd.version, title, JSON.stringify(parsed.doc), manual ? 'manual' : 'auto', w.emp.uid, w.emp.fullName], c);
        await q('DELETE FROM print_document_versions WHERE document_id = $1 AND version NOT IN (SELECT version FROM print_document_versions WHERE document_id = $1 ORDER BY version DESC LIMIT 100)', [cur.id], c);
      }
      if (manual) await audit(w.emp, w.ip, w.ua, 'حفظ مسودة مستند طباعة', 'print-document', cur.id, title, { client: c });
      return upd;
    });
    res.json({ ok: true, version: out.version, savedAt: new Date(out.updated_at).toISOString() });
  }));

  app.get('/api/print/documents/:id/versions', ...use, h(async (req, res) => {
    const doc = await loadDoc(emp(req), id(req)); if (!doc) return fail(404, 'المستند غير متاح');
    const rows = await q('SELECT version, title, reason, saved_by_name, saved_at FROM print_document_versions WHERE document_id = $1 ORDER BY version DESC LIMIT 100', [doc.id]);
    res.json({ versions: rows.map((r) => ({ version: r.version, title: r.title, reason: r.reason, savedByName: r.saved_by_name, savedAt: new Date(r.saved_at).toISOString() })) });
  }));
  app.get('/api/print/documents/:id/versions/:v', ...use, h(async (req, res) => {
    const doc = await loadDoc(emp(req), id(req)); if (!doc) return fail(404, 'المستند غير متاح');
    const [r] = await q('SELECT version, title, content, reason, saved_at FROM print_document_versions WHERE document_id = $1 AND version = $2', [doc.id, Number(req.params.v) || 0]);
    if (!r) return fail(404, 'هذا الإصدار غير موجود');
    res.json({ version: r.version, title: r.title, content: r.content, reason: r.reason, savedAt: new Date(r.saved_at).toISOString() });
  }));

  app.delete('/api/print/documents/:id', ...design, h(async (req, res) => {
    const w = who(req); const cur = await loadDoc(w.emp, id(req)); if (!cur) return fail(404, 'المستند غير متاح');
    if (cur.status !== 'draft') return fail(409, 'المستند النهائي محفوظ في الأرشيف ولا يُحذف من هنا');
    if (cur.created_by_uid !== w.emp.uid) return fail(403, 'المسودة لصاحبها فقط');
    await q("UPDATE print_documents SET deleted_at = now(), updated_at = now() WHERE id = $1 AND status = 'draft'", [cur.id]);
    await audit(w.emp, w.ip, w.ua, 'حذف مسودة مستند طباعة (حذف ناعم)', 'print-document', cur.id, cur.title, { required: true });
    res.json({ ok: true });
  }));

  /** A new draft from an existing document (the way to «edit» a final one). */
  app.post('/api/print/documents/:id/duplicate', ...design, h(async (req, res) => {
    const w = who(req); const cur = await loadDoc(w.emp, id(req)); if (!cur) return fail(404, 'المستند غير متاح');
    const content = cur.status === 'draft' ? cur.content : (cur.final_content ?? cur.content);
    const newId = crypto.randomUUID();
    // a final document had its fields replaced by their values: the copy is a plain editable letter
    await q('INSERT INTO print_documents (id, title, content, search_text, template_id, letterhead_id, paper, request_id, ministry_link_id, citizen_id, ministry_id, field_overrides, created_by_uid, created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)',
      [newId, `${cur.title} (نسخة)`.slice(0, 180), JSON.stringify(content), searchText(content), cur.template_id, cur.letterhead_id, cur.paper, cur.request_id, cur.ministry_link_id, cur.citizen_id, cur.ministry_id, JSON.stringify(cur.field_overrides ?? {}), w.emp.uid, w.emp.fullName]);
    await audit(w.emp, w.ip, w.ua, 'نسخ مستند طباعة إلى مسودة جديدة', 'print-document', newId, `${cur.reference_number ?? cur.title} ← ${cur.id}`);
    res.status(201).json({ id: newId });
  }));

  // finalise: «حفظ PDF في الأرشيف» (no printing) and «طباعة»
  app.post('/api/print/documents/:id/archive', ...design, h(async (req, res) => {
    const out = await finalizeDoc(who(req), id(req), { printed: false, allowBlank: req.body?.allowBlank === true });
    res.status(out.issuedNow ? 201 : 200).json({ ok: true, alreadyArchived: !out.issuedNow, referenceNumber: out.row.reference_number, archiveDocumentId: out.row.dms_document_id, status: out.row.status, version: out.row.version });
  }));
  app.post('/api/print/documents/:id/print', ...use, h(async (req, res) => {
    const out = await printCopy(who(req), id(req), { allowBlank: req.body?.allowBlank === true });
    pdfOut(res, out.pdf, `${out.row.reference_number}-${out.code}.pdf`, { 'X-Print-Reference': out.row.reference_number ?? '', 'X-Print-Copy': String(out.copyNo), 'X-Print-Code': out.code, 'X-Print-Issued': out.issuedNow ? '1' : '0', 'Access-Control-Expose-Headers': 'X-Print-Reference, X-Print-Copy, X-Print-Code, X-Print-Issued' });
  }));
  app.get('/api/print/documents/:id/copies/:code', ...use, h(async (req, res) => {
    const doc = await loadDoc(emp(req), id(req)); if (!doc) return fail(404, 'المستند غير متاح');
    const code = String(req.params.code).toUpperCase(); if (!/^[0-9A-F]{16}$/.test(code)) return fail(404, 'النسخة غير موجودة');
    const [c] = await q<{ pdf_bytes: Buffer | null; sha256: string }>('SELECT pdf_bytes, sha256 FROM print_copies WHERE document_id = $1 AND code = $2', [doc.id, code]);
    if (!c?.pdf_bytes) return fail(404, 'النسخة غير موجودة');
    if (crypto.createHash('sha256').update(c.pdf_bytes).digest('hex') !== c.sha256) return fail(409, 'بصمة النسخة المحفوظة غير مطابقة');
    const w = who(req); await audit(w.emp, w.ip, w.ua, 'استرجاع نسخة مطبوعة من مستند', 'print-document', doc.id, code);
    pdfOut(res, c.pdf_bytes, `${doc.reference_number}-${code}.pdf`);
  }));
  /** The archived PDF of a final document (the same bytes the archive stores). */
  app.get('/api/print/documents/:id/pdf', ...use, h(async (req, res) => {
    const w = who(req); const doc = await loadDoc(w.emp, id(req)); if (!doc || doc.status === 'draft') return fail(404, 'المستند غير متاح');
    const content = doc.final_content!; const lh = await letterheadById(doc.letterhead_id);
    const pdf = await renderPrintPdf(content, { letterhead: lh, reference: doc.reference_number ?? '' });
    await audit(w.emp, w.ip, w.ua, 'تنزيل PDF مستند طباعة', 'print-document', doc.id, doc.reference_number ?? '');
    pdfOut(res, pdf, `${doc.reference_number}.pdf`);
  }));
  /** The Word file is made in the browser (docx library, on demand); the server only records that it happened. */
  app.post('/api/print/documents/:id/export-word', ...use, h(async (req, res) => {
    const w = who(req); const doc = await loadDoc(w.emp, id(req)); if (!doc) return fail(404, 'المستند غير متاح');
    await audit(w.emp, w.ip, w.ua, 'تصدير مستند طباعة إلى Word', 'print-document', doc.id, doc.reference_number ?? doc.title);
    res.json({ ok: true });
  }));

  /** Preview of what is on the screen (nothing is saved or numbered): a PDF with the word «معاينة» over each page. A field without a value shows as ‹its name›. */
  app.post('/api/print/preview', ...design, h(async (req, res) => {
    const w = who(req); const b = req.body ?? {};
    const parsed = sanitizePrintDoc(b.content); if (!parsed.ok) return fail(400, parsed.error);
    const c = await resolveLinks(w.emp, linksOf(b));
    const reference = await peekReference();
    const values = await fieldValues(w.emp, c, cleanOverrides(b.fieldOverrides), reference);
    for (const f of FIELD_DEFS) if (!values[f.key]) values[f.key] = `‹${fieldLabel(f.key)}›`;
    const filled = replaceFields(parsed.doc, values);
    const lh = await letterheadById(typeof b.letterheadId === 'string' ? b.letterheadId : null);
    pdfOut(res, await renderPrintPdf(filled.doc, { letterhead: lh, reference, watermark: 'معاينة' }), 'preview.pdf');
  }));
}
