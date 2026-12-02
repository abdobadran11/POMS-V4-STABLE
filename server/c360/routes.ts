// Citizen 360 API (/api/c360/*): dynamic classifications, per-citizen values, unified profile + timeline, multi-dimension search, statistics (each citizen counted once),
// saved filters, export. Everything is enforced on the SERVER: hidden categories never appear in lists, filters, statistics, exports or timelines of users without the permission.
import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import type { ChatContext } from '../chat.ts';
import { appendAuditPg } from '../pgStore.ts';
import { hasPermission } from '../rbac.ts';
import { docScopeSql, q, scopeFor, tx, type Emp } from '../dms/store.ts';
import { ageOn, parseNid } from './nid.ts';

type R = Request & { employee: Emp };
export interface Cat { id: string; key: string; label: string; kind: 'single' | 'multi' | 'text' | 'number' | 'date'; group_name: string; builtin: boolean; required: boolean; active: boolean; sensitive: boolean; view_perm: string; edit_perm: string; in_filters: boolean; in_stats: boolean; derived: string; sort: number }
interface Opt { id: string; category_id: string; value: string; label: string; active: boolean; sort: number; meta: { min?: number; max?: number } }
const KEY = /^[a-z][a-z0-9_]{1,40}$/;
const id = () => crypto.randomUUID();
export const canViewCat = (e: Emp, c: Cat) => hasPermission(e, c.view_perm || (c.sensitive ? 'c360.sensitive' : 'c360.view'));
export const canEditCat = (e: Emp, c: Cat) => hasPermission(e, c.edit_perm || (c.sensitive ? 'c360.sensitive' : 'c360.edit'));
const str = (v: unknown, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const csvCell = (v: unknown) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export async function loadCats(e: Emp, opts: { all?: boolean } = {}): Promise<{ cats: Cat[]; options: Opt[] }> {
  const all = await q<Cat>('SELECT * FROM cz_categories ORDER BY sort, label'); const admin = hasPermission(e, 'c360.settings');
  const cats = all.filter((c) => (opts.all && admin) || (c.active && canViewCat(e, c)));
  const options = cats.length ? await q<Opt>('SELECT * FROM cz_options WHERE category_id = ANY($1) ORDER BY sort, label', [cats.map((c) => c.id)]) : [];
  return { cats, options };
}

/** Builds the WHERE of a citizens query from the filter body. Only categories the caller may view and that are active/filterable can be used (otherwise ignored: no side channel). */
export function buildWhere(e: Emp, body: any, cats: Cat[], optionsByCat: Map<string, Opt[]>, params: unknown[]): string[] {
  const w: string[] = ['TRUE']; const P = (v: unknown) => { params.push(v); return `$${params.length}`; };
  const text = str(body?.q, 100); if (text) { const p = P(`%${text.replace(/[%_\\]/g, '\\$&')}%`); w.push(`(c.full_name ILIKE ${p} OR c.national_id ILIKE ${p} OR c.phone ILIKE ${p} OR c.registration_number ILIKE ${p})`); }
  for (const [col, k] of [['governorate', 'governorate'], ['center', 'center'], ['village', 'village']] as const) { const v = str(body?.[k], 80); if (v) w.push(`c.${col} = ${P(v)}`); }
  if (str(body?.regionId, 60)) w.push(`p.region_id = ${P(str(body.regionId, 60))}`);
  const minA = Number(body?.ageMin); const maxA = Number(body?.ageMax);
  if (Number.isFinite(minA)) w.push(`p.birth_date IS NOT NULL AND date_part('year', age(p.birth_date)) >= ${P(minA)}`);
  if (Number.isFinite(maxA)) w.push(`p.birth_date IS NOT NULL AND date_part('year', age(p.birth_date)) <= ${P(maxA)}`);
  const byKey = new Map(cats.map((c) => [c.key, c] as const));
  for (const f of Array.isArray(body?.filters) ? body.filters.slice(0, 20) : []) {
    const c = byKey.get(String(f?.key)); if (!c || !c.in_filters) continue;
    if (f.missing === true) { w.push(c.derived === 'age_group' ? 'p.birth_date IS NULL' : `NOT EXISTS (SELECT 1 FROM cz_values v WHERE v.citizen_id = c.id AND v.category_id = ${P(c.id)})`); continue; }
    if (c.derived === 'age_group') { const sel = (optionsByCat.get(c.id) ?? []).filter((o) => (f.values ?? []).includes(o.value)); if (sel.length) w.push(`(${sel.map((o) => `(p.birth_date IS NOT NULL AND date_part('year', age(p.birth_date)) BETWEEN ${P(o.meta.min ?? 0)} AND ${P(o.meta.max ?? 150)})`).join(' OR ')})`); continue; }
    if (c.kind === 'single' || c.kind === 'multi') {
      const vals = (Array.isArray(f.values) ? f.values : []).map((x: unknown) => String(x)).slice(0, 50); if (!vals.length) continue;
      if (f.mode === 'all' && c.kind === 'multi') w.push(`(SELECT count(DISTINCT o.value) FROM cz_values v JOIN cz_options o ON o.id = v.option_id WHERE v.citizen_id = c.id AND v.category_id = ${P(c.id)} AND o.value = ANY(${P(vals)})) = ${vals.length}`);
      else if (f.mode === 'none') w.push(`NOT EXISTS (SELECT 1 FROM cz_values v JOIN cz_options o ON o.id = v.option_id WHERE v.citizen_id = c.id AND v.category_id = ${P(c.id)} AND o.value = ANY(${P(vals)}))`);
      else w.push(`EXISTS (SELECT 1 FROM cz_values v JOIN cz_options o ON o.id = v.option_id WHERE v.citizen_id = c.id AND v.category_id = ${P(c.id)} AND o.value = ANY(${P(vals)}))`);
    } else if (c.kind === 'text' && str(f.text, 100)) w.push(`EXISTS (SELECT 1 FROM cz_values v WHERE v.citizen_id = c.id AND v.category_id = ${P(c.id)} AND v.text_value ILIKE ${P(`%${str(f.text, 100).replace(/[%_\\]/g, '\\$&')}%`)})`);
    else if (c.kind === 'number') { const parts: string[] = []; if (Number.isFinite(Number(f.min)) && f.min !== '' && f.min != null) parts.push(`v.num_value >= ${P(Number(f.min))}`); if (Number.isFinite(Number(f.max)) && f.max !== '' && f.max != null) parts.push(`v.num_value <= ${P(Number(f.max))}`); if (parts.length) w.push(`EXISTS (SELECT 1 FROM cz_values v WHERE v.citizen_id = c.id AND v.category_id = ${P(c.id)} AND ${parts.join(' AND ')})`); }
    else if (c.kind === 'date') { const parts: string[] = []; if (/^\d{4}-\d{2}-\d{2}$/.test(String(f.from))) parts.push(`v.date_value >= ${P(f.from)}`); if (/^\d{4}-\d{2}-\d{2}$/.test(String(f.to))) parts.push(`v.date_value <= ${P(f.to)}`); if (parts.length) w.push(`EXISTS (SELECT 1 FROM cz_values v WHERE v.citizen_id = c.id AND v.category_id = ${P(c.id)} AND ${parts.join(' AND ')})`); }
  }
  if (body?.incomplete === true) { const req = cats.filter((c) => c.required && c.derived === ''); w.push(`(p.birth_date IS NULL${req.map((c) => ` OR NOT EXISTS (SELECT 1 FROM cz_values v WHERE v.citizen_id = c.id AND v.category_id = ${P(c.id)})`).join('')})`); }
  if (body?.hasOpenRequest === true) w.push(`EXISTS (SELECT 1 FROM requests r WHERE r.citizen_id = c.id AND r.status NOT IN ('مكتمل','مرفوض','ملغي'))`);
  return w;
}
const FROM = 'FROM citizens c LEFT JOIN cz_profile p ON p.citizen_id = c.id';

export function registerC360Routes(app: Express, ctx: ChatContext) {
  const { requireAuth, requirePerm } = ctx;
  const ah = (fn: (req: R, res: Response) => Promise<unknown>) => ctx.asyncHandler(async (req, res) => { await fn(req as R, res); });
  const E = (r: Request) => (r as R).employee;
  const audit = (req: Request, action: string, targetId: string, details = '') => appendAuditPg({ actorUid: E(req).uid, actorUsername: E(req).username, actorName: E(req).fullName, action, module: 'citizens360', targetType: 'citizen', targetId, details: details.slice(0, 500), ipAddress: req.socket.remoteAddress ?? '', userAgent: String(req.headers['user-agent'] ?? '') });
  const need = (k: string) => requirePerm(k);
  const base = [requireAuth, need('citizens.view'), need('c360.view')];
  const optMap = (options: Opt[]) => { const m = new Map<string, Opt[]>(); for (const o of options) (m.get(o.category_id) ?? m.set(o.category_id, []).get(o.category_id)!).push(o); return m; };

  // ------------------------------------------------------------------ classification administration (settings screen)
  app.get('/api/c360/categories', requireAuth, need('c360.view'), ah(async (req, res) => { const { cats, options } = await loadCats(E(req), { all: req.query.all === '1' }); const m = optMap(options); const used = await q<{ category_id: string; n: string }>('SELECT category_id, count(*) AS n FROM cz_values GROUP BY 1'); const u = new Map(used.map((x) => [x.category_id, Number(x.n)]));
    res.json({ categories: cats.map((c) => ({ ...c, options: (m.get(c.id) ?? []).filter((o) => o.active || req.query.all === '1'), usage: u.get(c.id) ?? 0, canEdit: canEditCat(E(req), c) })) }); }));
  app.post('/api/c360/categories', requireAuth, need('c360.settings'), ah(async (req, res) => {
    const b = req.body ?? {}; const label = str(b.label, 80); const kind = String(b.kind); if (!label || !['single', 'multi', 'text', 'number', 'date'].includes(kind)) return res.status(400).json({ error: 'الاسم والنوع مطلوبان' });
    const key = b.key ? String(b.key) : `cf_${crypto.randomBytes(4).toString('hex')}`; if (!KEY.test(key)) return res.status(400).json({ error: 'مفتاح غير صالح (حروف إنجليزية صغيرة وأرقام و _)' });
    if ((await q('SELECT 1 FROM cz_categories WHERE key = $1', [key])).length) return res.status(409).json({ error: 'المفتاح مستخدم' });
    const sort = Number((await q<{ m: number }>('SELECT coalesce(max(sort),0) + 1 AS m FROM cz_categories'))[0].m); const cid = `cat_${key}`;
    await q('INSERT INTO cz_categories (id, key, label, kind, group_name, required, sensitive, view_perm, edit_perm, in_filters, in_stats, sort) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)', [cid, key, label, kind, str(b.group, 60) || 'تصنيفات إضافية', !!b.required, !!b.sensitive, str(b.viewPerm, 60), str(b.editPerm, 60), b.inFilters !== false, b.inStats !== false, sort]);
    await audit(req, 'إضافة تصنيف مواطنين', cid, label); res.json({ id: cid, key });
  }));
  app.put('/api/c360/categories/:id', requireAuth, need('c360.settings'), ah(async (req, res) => {
    const b = req.body ?? {}; const cur = (await q<Cat>('SELECT * FROM cz_categories WHERE id = $1', [req.params.id]))[0]; if (!cur) return res.status(404).json({ error: 'غير موجود' });
    await q('UPDATE cz_categories SET label = $2, group_name = $3, required = $4, active = $5, sensitive = $6, view_perm = $7, edit_perm = $8, in_filters = $9, in_stats = $10, updated_at = now() WHERE id = $1',
      [cur.id, str(b.label, 80) || cur.label, b.group != null ? str(b.group, 60) : cur.group_name, b.required ?? cur.required, b.active ?? cur.active, b.sensitive ?? cur.sensitive, b.viewPerm != null ? str(b.viewPerm, 60) : cur.view_perm, b.editPerm != null ? str(b.editPerm, 60) : cur.edit_perm, b.inFilters ?? cur.in_filters, b.inStats ?? cur.in_stats]);
    await audit(req, 'تعديل تصنيف مواطنين', cur.id, cur.label); res.json({ ok: true });
  }));
  app.post('/api/c360/categories/reorder', requireAuth, need('c360.settings'), ah(async (req, res) => { const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids.map(String).slice(0, 200) : []; await tx(async (c) => { for (let i = 0; i < ids.length; i++) await q('UPDATE cz_categories SET sort = $2 WHERE id = $1', [ids[i], i + 1], c); }); res.json({ ok: true }); }));
  app.delete('/api/c360/categories/:id', requireAuth, need('c360.settings'), ah(async (req, res) => {
    const cur = (await q<Cat>('SELECT * FROM cz_categories WHERE id = $1', [req.params.id]))[0]; if (!cur) return res.status(404).json({ error: 'غير موجود' });
    if (cur.builtin) return res.status(409).json({ error: 'تصنيف أساسي لا يُحذف، يمكن تعطيله.' });
    if ((await q('SELECT 1 FROM cz_values WHERE category_id = $1 LIMIT 1', [cur.id])).length) return res.status(409).json({ error: 'التصنيف مرتبط ببيانات قائمة ولا يمكن حذفه، عطّله بدلاً من ذلك.' });
    await tx(async (c) => { await q('DELETE FROM cz_options WHERE category_id = $1', [cur.id], c); await q('DELETE FROM cz_categories WHERE id = $1', [cur.id], c); }); await audit(req, 'حذف تصنيف مواطنين', cur.id, cur.label); res.json({ ok: true });
  }));
  app.post('/api/c360/categories/:id/options', requireAuth, need('c360.settings'), ah(async (req, res) => {
    const c = (await q<Cat>('SELECT * FROM cz_categories WHERE id = $1', [req.params.id]))[0]; if (!c || !['single', 'multi'].includes(c.kind)) return res.status(404).json({ error: 'تصنيف غير صالح للاختيارات' });
    const label = str(req.body?.label, 80); if (!label) return res.status(400).json({ error: 'اسم الاختيار مطلوب' }); const value = str(req.body?.value, 40) || `o_${crypto.randomBytes(4).toString('hex')}`;
    if ((await q('SELECT 1 FROM cz_options WHERE category_id = $1 AND (value = $2 OR label = $3)', [c.id, value, label])).length) return res.status(409).json({ error: 'الاختيار موجود' });
    const sort = Number((await q<{ m: number }>('SELECT coalesce(max(sort),0) + 1 AS m FROM cz_options WHERE category_id = $1', [c.id]))[0].m); const oid = `opt_${c.key}_${value}`;
    await q('INSERT INTO cz_options (id, category_id, value, label, sort, meta) VALUES ($1,$2,$3,$4,$5,$6)', [oid, c.id, value, label, sort, JSON.stringify(req.body?.meta && typeof req.body.meta === 'object' ? req.body.meta : {})]); res.json({ id: oid, value });
  }));
  app.put('/api/c360/options/:id', requireAuth, need('c360.settings'), ah(async (req, res) => { const o = (await q<Opt>('SELECT * FROM cz_options WHERE id = $1', [req.params.id]))[0]; if (!o) return res.status(404).json({ error: 'غير موجود' });
    await q('UPDATE cz_options SET label = $2, active = $3, sort = $4 WHERE id = $1', [o.id, str(req.body?.label, 80) || o.label, req.body?.active ?? o.active, Number.isFinite(Number(req.body?.sort)) ? Number(req.body.sort) : o.sort]); res.json({ ok: true }); }));
  app.delete('/api/c360/options/:id', requireAuth, need('c360.settings'), ah(async (req, res) => { if ((await q('SELECT 1 FROM cz_values WHERE option_id = $1 LIMIT 1', [req.params.id])).length) return res.status(409).json({ error: 'الاختيار مرتبط ببيانات قائمة، عطّله بدلاً من حذفه.' });
    await q('DELETE FROM cz_options WHERE id = $1', [req.params.id]); res.json({ ok: true }); }));

  // ------------------------------------------------------------------ national ID suggestion (reviewed by the user)
  /** Duplicate check for the registration wizard: same national ID (blocks), same phone or same normalized name (warns). Needs both view and create. */
  app.get('/api/c360/dup-check', requireAuth, need('citizens.view'), need('citizens.create'), ah(async (req, res) => {
    const nid = str(req.query.nationalId, 20).replace(/\D/g, ''); const phone = str(req.query.phone, 20).replace(/\D/g, ''); const name = str(req.query.name, 120);
    const pick = (r: any) => ({ id: r.id, registrationNumber: r.registration_number, fullName: r.full_name });
    const byNid = /^\d{14}$/.test(nid) ? (await q('SELECT id, registration_number, full_name FROM citizens WHERE national_id = $1 LIMIT 1', [nid]))[0] : null;
    const byPhone = /^\d{11}$/.test(phone) ? await q('SELECT id, registration_number, full_name FROM citizens WHERE phone = $1 OR whatsapp = $1 ORDER BY created_at LIMIT 5', [phone]) : [];
    const byName = name.length >= 6 ? await q('SELECT id, registration_number, full_name FROM citizens WHERE public.poms_key(full_name) = public.poms_key($1) LIMIT 5', [name]) : [];
    res.json({ nationalId: byNid ? pick(byNid) : null, phone: byPhone.map(pick), name: byName.map(pick) });
  }));
  app.get('/api/c360/nid/:nid', ...base, ah(async (req, res) => { const r = parseNid(String(req.params.nid)); res.json({ ...r, age: r.valid ? ageOn(r.birthDate) : null }); }));

  // ------------------------------------------------------------------ per-citizen data
  const citizenOr404 = async (req: R, res: Response) => { const c = (await q<any>('SELECT * FROM citizens WHERE id = $1', [req.params.id]))[0]; if (!c) { res.status(404).json({ error: 'المواطن غير موجود' }); return null; } return c; };
  app.get('/api/c360/citizens/:id', ...base, ah(async (req, res) => {
    const c = await citizenOr404(req, res); if (!c) return; const e = E(req); const { cats, options } = await loadCats(e); const m = optMap(options);
    const prof = (await q<any>('SELECT * FROM cz_profile WHERE citizen_id = $1', [c.id]))[0] ?? null; const vals = await q<any>('SELECT v.category_id, v.option_id, v.text_value, v.num_value, v.date_value, v.source FROM cz_values v WHERE v.citizen_id = $1', [c.id]);
    const byCat = new Map<string, any[]>(); for (const v of vals) (byCat.get(v.category_id) ?? byCat.set(v.category_id, []).get(v.category_id)!).push(v);
    const age = ageOn(prof?.birth_date ? String(prof.birth_date instanceof Date ? prof.birth_date.toISOString() : prof.birth_date) : null);
    const values = cats.filter((x) => x.derived === '').map((cat) => { const rows = byCat.get(cat.id) ?? []; const opts = m.get(cat.id) ?? []; const sel = rows.map((r) => opts.find((o) => o.id === r.option_id)?.value).filter(Boolean);
      return { key: cat.key, label: cat.label, kind: cat.kind, group: cat.group_name, required: cat.required, sensitive: cat.sensitive, canEdit: canEditCat(e, cat), value: cat.kind === 'multi' ? sel : cat.kind === 'single' ? sel[0] ?? null : cat.kind === 'text' ? rows[0]?.text_value ?? null : cat.kind === 'number' ? rows[0]?.num_value ?? null : rows[0]?.date_value ?? null, source: rows[0]?.source ?? '' }; });
    const ageCat = cats.find((x) => x.derived === 'age_group'); const ageGroup = ageCat && age != null ? (m.get(ageCat.id) ?? []).find((o) => age >= (o.meta.min ?? 0) && age <= (o.meta.max ?? 150))?.label ?? null : null;
    const missing = [...(prof?.birth_date ? [] : ['تاريخ الميلاد']), ...values.filter((v) => v.required && (v.value == null || (Array.isArray(v.value) && !v.value.length))).map((v) => v.label)];
    const nid = parseNid(c.national_id); const counts = (await q<any>(`SELECT (SELECT count(*) FROM requests WHERE citizen_id = $1)::int AS requests, (SELECT count(*) FROM cz_events WHERE citizen_id = $1)::int AS events`, [c.id]))[0];
    const sens = values.some((v) => v.sensitive && v.value != null); if (sens) await audit(req, 'اطلاع على ملف مواطن (بيانات حساسة)', c.id, c.registration_number);
    res.json({ citizen: { id: c.id, registrationNumber: c.registration_number, fullName: c.full_name, nationalId: c.national_id, phone: c.phone, whatsapp: c.whatsapp, governorate: c.governorate, center: c.center, village: c.village, address: c.detailed_address, createdAt: c.created_at },
      profile: { birthDate: prof?.birth_date ? String(prof.birth_date instanceof Date ? prof.birth_date.toISOString().slice(0, 10) : prof.birth_date).slice(0, 10) : null, birthSource: prof?.birth_source ?? '', regionId: prof?.region_id ?? null, area: prof?.area ?? '', notes: prof?.notes ?? '' },
      age, ageGroup, values, missing, nidSuggestion: nid.valid ? { birthDate: nid.birthDate, gender: nid.gender } : null, counts });
  }));
  app.put('/api/c360/citizens/:id/profile', requireAuth, need('citizens.view'), need('c360.edit'), ah(async (req, res) => {
    const c = await citizenOr404(req, res); if (!c) return; const b = req.body ?? {}; const bd = b.birthDate === null || b.birthDate === '' ? null : String(b.birthDate);
    if (bd && (!/^\d{4}-\d{2}-\d{2}$/.test(bd) || Number.isNaN(Date.parse(bd)) || new Date(bd) > new Date())) return res.status(400).json({ error: 'تاريخ الميلاد غير صحيح' });
    await q(`INSERT INTO cz_profile (citizen_id, birth_date, birth_source, region_id, area, notes, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (citizen_id) DO UPDATE SET birth_date = EXCLUDED.birth_date, birth_source = EXCLUDED.birth_source, region_id = EXCLUDED.region_id, area = EXCLUDED.area, notes = EXCLUDED.notes, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [c.id, bd, bd ? (b.fromNid === true ? 'national_id' : 'manual') : '', str(b.regionId, 60) || null, str(b.area, 100), str(b.notes, 1000), E(req).uid]); await audit(req, 'تعديل بيانات أساسية لملف المواطن', c.id, c.registration_number); res.json({ ok: true });
  }));
  app.put('/api/c360/citizens/:id/values', requireAuth, need('citizens.view'), need('c360.edit'), ah(async (req, res) => {
    const c = await citizenOr404(req, res); if (!c) return; const e = E(req); const { cats, options } = await loadCats(e); const m = optMap(options); const input = req.body?.values && typeof req.body.values === 'object' ? req.body.values : {}; const changed: string[] = [];
    await tx(async (cl) => {
      for (const [key, raw] of Object.entries(input)) {
        const cat = cats.find((x) => x.key === key); if (!cat) { const known = (await q('SELECT 1 FROM cz_categories WHERE key = $1', [key], cl)).length; const err: any = new Error(known ? 'forbidden' : `تصنيف غير معروف: ${key}`); err.status = known ? 403 : 400; throw err; } if (cat.derived) continue; if (!canEditCat(e, cat)) { const err: any = new Error('forbidden'); err.status = 403; throw err; }
        await q('DELETE FROM cz_values WHERE citizen_id = $1 AND category_id = $2', [c.id, cat.id], cl);
        const ins = (optionId: string | null, t: string | null, n: number | null, d: string | null) => q('INSERT INTO cz_values (id, citizen_id, category_id, option_id, text_value, num_value, date_value, source, updated_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [id(), c.id, cat.id, optionId, t, n, d, str((req.body as any)?.source, 20) || 'manual', e.uid], cl);
        if (raw === null || raw === '' || (Array.isArray(raw) && !raw.length)) { changed.push(`${cat.label}: مسح`); continue; }
        if (cat.kind === 'single' || cat.kind === 'multi') { const vals = (cat.kind === 'multi' ? (Array.isArray(raw) ? raw : [raw]) : [raw]).map(String); const opts = (m.get(cat.id) ?? []).filter((o) => o.active);
          for (const v of [...new Set(vals)]) { const o = opts.find((x) => x.value === v); if (!o) { const err: any = new Error(`اختيار غير صالح في ${cat.label}`); err.status = 400; throw err; } await ins(o.id, null, null, null); } }
        else if (cat.kind === 'text') await ins(null, str(raw, 500), null, null);
        else if (cat.kind === 'number') { const n = Number(raw); if (!Number.isFinite(n)) { const err: any = new Error(`قيمة رقمية غير صالحة في ${cat.label}`); err.status = 400; throw err; } await ins(null, null, n, null); }
        else { const d = String(raw); if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d))) { const err: any = new Error(`تاريخ غير صالح في ${cat.label}`); err.status = 400; throw err; } await ins(null, null, null, d); }
        changed.push(cat.label);
      }
    }).catch((err: any) => { if (err?.status) { res.status(err.status).json({ error: err.status === 403 ? 'لا تملك صلاحية تعديل هذا التصنيف' : err.message }); return 'sent'; } throw err; }).then(async (r) => { if (r === 'sent') return; await audit(req, 'تعديل تصنيفات مواطن', c.id, changed.join('، ')); res.json({ ok: true, changed }); });
  }));

  // ------------------------------------------------------------------ tabs
  app.get('/api/c360/citizens/:id/requests', ...base, ah(async (req, res) => { const c = await citizenOr404(req, res); if (!c) return;
    const rows = await q('SELECT id, request_number, direction, sader_number, wared_number, request_type, title, status, priority, ministry_id, ministry_name, org_id, submission_date, completion_date FROM requests WHERE citizen_id = $1 ORDER BY submission_date DESC, created_at DESC LIMIT 300', [c.id]); res.json({ requests: rows }); }));
  app.get('/api/c360/citizens/:id/documents', ...base, ah(async (req, res) => { const c = await citizenOr404(req, res); if (!c) return; const s = await scopeFor(E(req)); const params: unknown[] = [c.id]; const scope = docScopeSql(s, params, 'd');
    const rows = await q(`SELECT DISTINCT d.id, d.archive_no, d.title, d.name, d.doc_type, d.doc_date, d.created_at FROM dms_documents d JOIN dms_links l ON l.document_id = d.id WHERE d.deleted_at IS NULL AND l.target_type = 'citizen' AND l.target_id = $1 AND ${scope} ORDER BY d.created_at DESC LIMIT 200`, params); res.json({ documents: rows }); }));
  app.get('/api/c360/citizens/:id/orgs', ...base, ah(async (req, res) => { const c = await citizenOr404(req, res); if (!c) return; const rows = await q(`SELECT o.id, o.uid, o.name, o.verification, count(DISTINCT r.id)::int AS requests, max(r.submission_date) AS last_at FROM dir_orgs o JOIN requests r ON r.citizen_id = $1 AND (r.org_id = o.id OR (o.ministry_id IS NOT NULL AND r.ministry_id = o.ministry_id)) GROUP BY o.id ORDER BY max(r.submission_date) DESC LIMIT 100`, [c.id]); res.json({ orgs: rows }); }));
  app.get('/api/c360/citizens/:id/events', ...base, ah(async (req, res) => { const c = await citizenOr404(req, res); if (!c) return; const k = str(req.query.kind, 20); res.json({ events: await q(`SELECT * FROM cz_events WHERE citizen_id = $1 ${k ? 'AND kind = $2' : ''} ORDER BY at DESC LIMIT 300`, k ? [c.id, k] : [c.id]) }); }));
  app.post('/api/c360/citizens/:id/events', requireAuth, need('citizens.view'), need('c360.edit'), ah(async (req, res) => { const c = await citizenOr404(req, res); if (!c) return; const b = req.body ?? {}; const title = str(b.title, 200);
    if (!title || !['visit', 'appointment', 'followup', 'complaint', 'suggestion'].includes(String(b.kind))) return res.status(400).json({ error: 'النوع والعنوان مطلوبان' }); const at = b.at && !Number.isNaN(Date.parse(String(b.at))) ? new Date(String(b.at)) : new Date();
    const eid = id(); await q('INSERT INTO cz_events (id, citizen_id, kind, title, notes, at, status, org_id, request_id, created_by_uid, created_by_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', [eid, c.id, b.kind, title, str(b.notes, 2000), at, str(b.status, 20) || 'open', str(b.orgId, 60) || null, str(b.requestId, 60) || null, E(req).uid, E(req).fullName]); await audit(req, 'إضافة حدث لملف مواطن', c.id, `${b.kind}: ${title}`); res.json({ id: eid }); }));
  app.put('/api/c360/events/:id', requireAuth, need('c360.edit'), ah(async (req, res) => { await q('UPDATE cz_events SET status = coalesce($2, status), notes = coalesce($3, notes) WHERE id = $1', [req.params.id, str(req.body?.status, 20) || null, req.body?.notes != null ? str(req.body.notes, 2000) : null]); res.json({ ok: true }); }));
  app.get('/api/c360/citizens/:id/family', requireAuth, need('citizens.view'), need('c360.sensitive'), ah(async (req, res) => { const c = await citizenOr404(req, res); if (!c) return; await audit(req, 'اطلاع على بيانات الأسرة', c.id);
    const rows = await q<any>('SELECT f.id, f.relation, f.name, f.consent, f.consent_note, f.related_citizen_id, rc.full_name AS related_name, rc.registration_number AS related_regno FROM cz_family f LEFT JOIN citizens rc ON rc.id = f.related_citizen_id WHERE f.citizen_id = $1', [c.id]);
    res.json({ family: rows.map((r) => (r.consent ? r : { ...r, related_name: null, related_regno: null, name: r.name ? `${r.name.split(' ')[0]} …` : '' })) }); }));
  app.post('/api/c360/citizens/:id/family', requireAuth, need('citizens.view'), need('c360.sensitive'), need('c360.edit'), ah(async (req, res) => { const c = await citizenOr404(req, res); if (!c) return; const b = req.body ?? {}; if (!str(b.relation, 40)) return res.status(400).json({ error: 'صلة القرابة مطلوبة' });
    await q('INSERT INTO cz_family (id, citizen_id, related_citizen_id, relation, name, consent, consent_note, created_by_uid) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [id(), c.id, str(b.relatedCitizenId, 60) || null, str(b.relation, 40), str(b.name, 120), b.consent === true, str(b.consentNote, 300), E(req).uid]); await audit(req, 'إضافة صلة أسرية', c.id, str(b.relation, 40)); res.json({ ok: true }); }));

  // Timeline: everything the office did for/with the citizen, newest first. Sensitive items need c360.sensitive.
  app.get('/api/c360/citizens/:id/timeline', ...base, ah(async (req, res) => { const c = await citizenOr404(req, res); if (!c) return; const e = E(req); const items: any[] = [{ at: c.created_at, kind: 'registered', title: 'تسجيل الملف', detail: c.registration_number }];
    for (const r of await q<any>('SELECT id, request_number, direction, title, status, submission_date, completion_date, request_type FROM requests WHERE citizen_id = $1 ORDER BY submission_date DESC LIMIT 200', [c.id])) { items.push({ at: r.submission_date, kind: r.direction === 'صادر' ? 'outgoing' : 'incoming', title: `${r.direction === 'صادر' ? 'صادر' : 'وارد/طلب'}: ${r.title}`, detail: `${r.request_number} · ${r.status}`, ref: { type: 'request', id: r.id } }); if (r.completion_date) items.push({ at: r.completion_date, kind: 'completed', title: `اكتمل: ${r.title}`, detail: r.request_number, ref: { type: 'request', id: r.id } }); }
    for (const v of await q<any>('SELECT * FROM cz_events WHERE citizen_id = $1 ORDER BY at DESC LIMIT 200', [c.id])) items.push({ at: v.at, kind: v.kind, title: v.title, detail: v.notes, status: v.status });
    if (hasPermission(e, 'c360.sensitive')) for (const h of await q<any>('SELECT h.number, h.status, h.created_at, k.label FROM health_requests h LEFT JOIN health_kinds k ON k.key = h.kind_key WHERE h.citizen_id = $1', [c.id])) items.push({ at: h.created_at, kind: 'health', title: `طلب صحي: ${h.label ?? ''}`, detail: `${h.number} · ${h.status}` });
    const s = await scopeFor(e); const params: unknown[] = [c.id]; const scope = docScopeSql(s, params, 'd');
    for (const d of await q<any>(`SELECT DISTINCT d.id, d.title, d.name, d.created_at FROM dms_documents d JOIN dms_links l ON l.document_id = d.id WHERE d.deleted_at IS NULL AND l.target_type = 'citizen' AND l.target_id = $1 AND ${scope}`, params)) items.push({ at: d.created_at, kind: 'document', title: `مستند: ${d.title || d.name}`, detail: '', ref: { type: 'document', id: d.id } });
    if (hasPermission(e, 'employees.manage') || hasPermission(e, 'settings.manage')) for (const a of await q<any>(`SELECT action, actor_name, created_at FROM audit_logs WHERE target_type = 'citizen' AND target_id = $1 ORDER BY created_at DESC LIMIT 100`, [c.id])) items.push({ at: a.created_at, kind: 'audit', title: a.action, detail: a.actor_name });
    items.sort((x, y) => new Date(y.at).getTime() - new Date(x.at).getTime()); res.json({ timeline: items.slice(0, 500) }); }));

  // Electronic card: file number + QR payload. The QR carries only an app link with the FILE NUMBER; opening it needs a signed-in user with permission.
  app.get('/api/c360/card/:regno', ...base, ah(async (req, res) => { const c = (await q<any>('SELECT id, registration_number, full_name, governorate, center FROM citizens WHERE registration_number = $1', [String(req.params.regno)]))[0]; if (!c) return res.status(404).json({ error: 'غير موجود' });
    res.json({ fileNumber: c.registration_number, fullName: c.full_name, governorate: c.governorate, center: c.center, qrPath: `/#c360/${encodeURIComponent(c.registration_number)}`, citizenId: c.id }); }));

  // ------------------------------------------------------------------ search, statistics, export, saved filters
  const prepared = async (req: R) => { const e = E(req); const { cats, options } = await loadCats(e); const m = optMap(options); const params: unknown[] = []; const where = buildWhere(e, req.body, cats, m, params); return { e, cats, options, m, params, where }; };
  const SORTS: Record<string, string> = { name: 'c.full_name', regno: 'c.registration_number', created: 'c.created_at', governorate: 'c.governorate', age: 'p.birth_date' };
  app.post('/api/c360/search', ...base, ah(async (req, res) => {
    const { cats, options, m, params, where } = await prepared(req); const page = Math.max(1, Number(req.body?.page) || 1); const size = Math.min(100, Math.max(5, Number(req.body?.pageSize) || 25)); const sortCol = SORTS[String(req.body?.sort)] ?? 'c.created_at'; const dir = req.body?.dir === 'asc' ? 'ASC' : 'DESC';
    const total = Number((await q<{ n: string }>(`SELECT count(*) AS n ${FROM} WHERE ${where.join(' AND ')}`, params))[0].n);
    const rows = await q<any>(`SELECT c.id, c.registration_number, c.full_name, c.phone, c.governorate, c.center, c.village, c.created_at, p.birth_date, (p.citizen_id IS NULL OR p.birth_date IS NULL) AS no_birth ${FROM} WHERE ${where.join(' AND ')} ORDER BY ${sortCol} ${dir} NULLS LAST, c.id LIMIT ${size} OFFSET ${(page - 1) * size}`, params);
    const ids = rows.map((r) => r.id); const vals = ids.length ? await q<any>('SELECT v.citizen_id, v.category_id, v.option_id, v.text_value, v.num_value, v.date_value FROM cz_values v WHERE v.citizen_id = ANY($1) AND v.category_id = ANY($2)', [ids, cats.map((c) => c.id)]) : [];
    const optLabel = new Map(options.map((o) => [o.id, o.label] as const)); const byC = new Map<string, any[]>(); for (const v of vals) (byC.get(v.citizen_id) ?? byC.set(v.citizen_id, []).get(v.citizen_id)!).push(v);
    res.json({ total, page, pageSize: size, rows: rows.map((r) => ({ id: r.id, regno: r.registration_number, name: r.full_name, phone: r.phone, governorate: r.governorate, center: r.center, village: r.village, age: ageOn(r.birth_date ? String(r.birth_date instanceof Date ? r.birth_date.toISOString() : r.birth_date) : null), incomplete: r.no_birth,
      values: Object.fromEntries(cats.filter((c) => !c.derived).map((c) => { const vs = (byC.get(r.id) ?? []).filter((v) => v.category_id === c.id); return [c.key, c.kind === 'single' || c.kind === 'multi' ? vs.map((v) => optLabel.get(v.option_id)).filter(Boolean) : vs.map((v) => v.text_value ?? v.num_value ?? (v.date_value ? String(v.date_value instanceof Date ? v.date_value.toISOString() : v.date_value).slice(0, 10) : null)).filter((x) => x != null)]; })) })) });
    void m;
  }));
  app.post('/api/c360/stats', requireAuth, need('citizens.view'), need('c360.stats'), ah(async (req, res) => {
    const { e, cats, options, m, params, where } = await prepared(req); const by = String(req.body?.by ?? ''); const w = where.join(' AND '); const total = Number((await q<{ n: string }>(`SELECT count(*) AS n ${FROM} WHERE ${w}`, params))[0].n);
    const noBirth = Number((await q<{ n: string }>(`SELECT count(*) AS n ${FROM} WHERE ${w} AND p.birth_date IS NULL`, params))[0].n); let groups: { value: string; label: string; count: number }[] = []; let missing = 0;
    if (['governorate', 'center', 'village'].includes(by)) { const rows = await q<any>(`SELECT coalesce(nullif(c.${by}, ''), '') AS v, count(*)::int AS n ${FROM} WHERE ${w} GROUP BY 1 ORDER BY 2 DESC LIMIT 200`, params); groups = rows.filter((r) => r.v).map((r) => ({ value: r.v, label: r.v, count: r.n })); missing = rows.find((r) => !r.v)?.n ?? 0; }
    else if (by === 'service') { const rows = await q<any>(`SELECT r.status AS v, count(DISTINCT r.id)::int AS n, count(DISTINCT r.citizen_id)::int AS citizens FROM requests r WHERE r.citizen_id IN (SELECT c.id ${FROM} WHERE ${w}) GROUP BY 1 ORDER BY 2 DESC`, params); groups = rows.map((r) => ({ value: r.v, label: r.v, count: r.n, citizens: r.citizens } as any)); }
    else { const cat = cats.find((c) => c.key === by && c.in_stats); if (!cat) return res.status(400).json({ error: 'تصنيف غير متاح للإحصاء' });
      if (cat.derived === 'age_group') { for (const o of m.get(cat.id) ?? []) { const p2 = [...params, o.meta.min ?? 0, o.meta.max ?? 150]; groups.push({ value: o.value, label: o.label, count: Number((await q<{ n: string }>(`SELECT count(*) AS n ${FROM} WHERE ${w} AND p.birth_date IS NOT NULL AND date_part('year', age(p.birth_date)) BETWEEN $${p2.length - 1} AND $${p2.length}`, p2))[0].n) }); } missing = noBirth; }
      else if (cat.kind === 'single' || cat.kind === 'multi') { const rows = await q<any>(`SELECT o.value, o.label, count(DISTINCT v.citizen_id)::int AS n FROM cz_values v JOIN cz_options o ON o.id = v.option_id WHERE v.category_id = '${cat.id.replace(/'/g, '')}' AND v.citizen_id IN (SELECT c.id ${FROM} WHERE ${w}) GROUP BY o.value, o.label, o.sort ORDER BY o.sort`, params); const have = new Map(rows.map((r) => [r.value, r.n])); groups = (m.get(cat.id) ?? []).filter((o) => o.active || have.has(o.value)).map((o) => ({ value: o.value, label: o.label, count: have.get(o.value) ?? 0 }));
        missing = total - Number((await q<{ n: string }>(`SELECT count(DISTINCT v.citizen_id) AS n FROM cz_values v WHERE v.category_id = '${cat.id.replace(/'/g, '')}' AND v.citizen_id IN (SELECT c.id ${FROM} WHERE ${w})`, params))[0].n); }
      else return res.status(400).json({ error: 'هذا النوع لا يدعم الإحصاء' }); }
    void e; res.json({ by, total, missing, incompleteBirth: noBirth, groups, note: 'كل مواطن يُحتسب مرة واحدة في الإجمالي؛ التصنيفات المتعددة قد يزيد مجموع اختياراتها عن الإجمالي.' });
  }));
  app.post('/api/c360/export', requireAuth, need('citizens.view'), need('c360.export'), ah(async (req, res) => {
    const { e, cats, options, params, where } = await prepared(req); const optLabel = new Map(options.map((o) => [o.id, o.label] as const)); const exportCats = cats.filter((c) => !c.derived);
    const rows = await q<any>(`SELECT c.id, c.registration_number, c.full_name, c.phone, c.governorate, c.center, c.village, p.birth_date ${FROM} WHERE ${where.join(' AND ')} ORDER BY c.registration_number LIMIT 20000`, params);
    const vals = rows.length ? await q<any>('SELECT citizen_id, category_id, option_id, text_value, num_value, date_value FROM cz_values WHERE citizen_id = ANY($1) AND category_id = ANY($2)', [rows.map((r) => r.id), exportCats.map((c) => c.id)]) : []; const byC = new Map<string, any[]>(); for (const v of vals) (byC.get(v.citizen_id) ?? byC.set(v.citizen_id, []).get(v.citizen_id)!).push(v);
    const header = ['رقم الملف', 'الاسم', 'الهاتف', 'المحافظة', 'المركز', 'القرية', 'العمر', ...exportCats.map((c) => c.label)];
    const lines = [header.map(csvCell).join(',')]; for (const r of rows) { const vs = byC.get(r.id) ?? []; lines.push([r.registration_number, r.full_name, r.phone, r.governorate, r.center, r.village, ageOn(r.birth_date ? String(r.birth_date instanceof Date ? r.birth_date.toISOString() : r.birth_date) : null) ?? '', ...exportCats.map((c) => vs.filter((v) => v.category_id === c.id).map((v) => optLabel.get(v.option_id) ?? v.text_value ?? v.num_value ?? (v.date_value ? String(v.date_value instanceof Date ? v.date_value.toISOString() : v.date_value).slice(0, 10) : '')).join('؛ '))].map(csvCell).join(',')); }
    await audit(req, 'تصدير بيانات مواطنين', 'export', `${rows.length} سجل · ${JSON.stringify(req.body?.filters ?? []).slice(0, 200)}`); void e;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', 'attachment; filename="citizens-360.csv"'); res.send(`﻿${lines.join('\r\n')}`);
  }));
  app.get('/api/c360/saved-filters', ...base, ah(async (req, res) => { res.json({ filters: await q('SELECT id, name, filter, columns, shared, owner_uid = $1 AS mine FROM cz_saved_filters WHERE owner_uid = $1 OR shared ORDER BY name', [E(req).uid]) }); }));
  app.post('/api/c360/saved-filters', ...base, ah(async (req, res) => { const name = str(req.body?.name, 80); if (!name) return res.status(400).json({ error: 'اسم الفلتر مطلوب' }); const fid = id();
    await q('INSERT INTO cz_saved_filters (id, owner_uid, name, filter, columns, shared) VALUES ($1,$2,$3,$4,$5,$6)', [fid, E(req).uid, name, JSON.stringify(req.body?.filter ?? {}), JSON.stringify(Array.isArray(req.body?.columns) ? req.body.columns.slice(0, 40) : []), req.body?.shared === true && hasPermission(E(req), 'c360.settings')]); res.json({ id: fid }); }));
  app.delete('/api/c360/saved-filters/:id', ...base, ah(async (req, res) => { await q('DELETE FROM cz_saved_filters WHERE id = $1 AND owner_uid = $2', [req.params.id, E(req).uid]); res.json({ ok: true }); }));
}
