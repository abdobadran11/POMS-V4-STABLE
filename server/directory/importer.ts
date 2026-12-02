// Directory import engine (used by the API and by tools/directory/seed.mts, so a seed run is idempotent). Rules:
//  - rows match an existing organisation by uid, else by normalised name + region + parent (the same unique key that blocks duplicates in the database);
//  - an existing organisation is only FILLED where a field is empty; when a non-empty field differs the proposed value is stored in `conflicts` for review and
//    the record is marked "conflict" (nothing is overwritten automatically);
//  - nothing is ever deleted by an import; every change is logged per batch so the whole batch can be rolled back.
import crypto from 'node:crypto';
import { normalizeArabic, q, tx } from '../dms/store.ts';

export const nameKey = (s: string) => normalizeArabic(s).replace(/^(ال)/, '').replace(/[^\p{L}\p{N}]+/gu, '');
export interface Chan { type: string; value: string; label?: string; source?: string }
export interface InRow { uid?: string; name?: string; aliases?: string | string[]; kind?: string; sector?: string | string[]; type?: string; region?: string; parent?: string; scope?: string; address?: string; lat?: number | string; lng?: number | string;
  phones?: string | string[]; email?: string; website?: string; whatsapp?: string | string[]; facebook?: string; hours?: string; source_name?: string; source_url?: string; verified_at?: string; verification?: string; notes?: string; services?: string | string[]; channels?: Chan[]; ministry?: string }
export interface RowResult { index: number; action: 'create' | 'update' | 'unchanged' | 'conflict' | 'duplicate_in_file' | 'error'; name: string; message?: string; orgId?: string; fields?: string[] }
const list = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[;؛|\n]/) : []).map((x) => String(x).trim()).filter(Boolean);
const num = (v: unknown) => { const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v); return Number.isFinite(n) && v !== '' && v != null ? n : null; };
const cleanPhone = (p: string) => p.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[^\d+]/g, '');

interface Lookups { regions: { id: string; name: string; parent_id: string | null; kind: string }[]; sectors: { id: string; key: string; label: string }[]; types: { id: string; sector_id: string; label: string }[] }
async function lookups(): Promise<Lookups> { const [regions, sectors, types] = await Promise.all([q<any>('SELECT id, name, parent_id, kind FROM dir_regions'), q<any>('SELECT id, key, label FROM dir_sectors'), q<any>('SELECT id, sector_id, label FROM dir_org_types')]); return { regions, sectors, types }; }
function findRegion(L: Lookups, path: string): string | null { // "الجيزة > مركز الحوامدية > مدينة الحوامدية" or just the name when it is unique
  const parts = path.split(/\s*[>/،]\s*/).map((s) => s.trim()).filter(Boolean); if (!parts.length) return null; let parent: string | null | undefined; let cur: string | null = null;
  for (const p of parts) { const k = normalizeArabic(p); const strip = (x: string) => normalizeArabic(x).replace(/^(محافظه|مركز|مدينه|قريه|حي|منطقه)\s+/, ''); const exact = L.regions.filter((r) => normalizeArabic(r.name) === k); const cands = exact.length ? exact : L.regions.filter((r) => strip(r.name) === strip(p));
    const scoped: typeof cands = parent === undefined ? cands : cands.filter((r) => r.parent_id === parent); const pick = scoped.length === 1 ? scoped[0] : parent === undefined && cands.length === 1 ? cands[0] : null; if (!pick) return null; cur = pick.id; parent = pick.id; }
  return cur;
}
function channelsOf(r: InRow): Chan[] { const out: Chan[] = [...(Array.isArray(r.channels) ? r.channels.filter((c) => c?.type && c?.value).map((c) => ({ type: String(c.type), value: String(c.value), label: c.label ? String(c.label) : '', source: c.source ? String(c.source) : '' })) : [])];
  for (const p of list(r.phones)) out.push({ type: 'phone', value: cleanPhone(p) }); if (r.email) out.push({ type: 'email', value: String(r.email).trim().toLowerCase() }); if (r.website) out.push({ type: 'website', value: String(r.website).trim() });
  for (const w of list(r.whatsapp)) out.push({ type: 'whatsapp', value: w }); if (r.facebook) out.push({ type: 'facebook', value: String(r.facebook).trim() });
  const seen = new Set<string>(); return out.filter((c) => c.value && !seen.has(`${c.type}|${c.value}`) && seen.add(`${c.type}|${c.value}`)); }

interface Plan { row: InRow; res: RowResult; norm?: any; existing?: any }
/** Validates and plans every row without touching the database. */
export async function planImport(rows: InRow[], opts: { allowCreateRegions?: boolean } = {}): Promise<{ results: RowResult[]; plans: Plan[] }> {
  const L = await lookups(); const plans: Plan[] = []; const seen = new Map<string, number>(); const existingAll = await q<any>('SELECT * FROM dir_orgs'); const secMap = new Map((await q<any>('SELECT org_id, array_agg(sector_id) AS s FROM dir_org_sectors GROUP BY 1')).map((x) => [x.org_id, x.s as string[]] as const)); for (const o of existingAll) o._sectors = secMap.get(o.id) ?? [];
  const byUid = new Map(existingAll.map((o) => [o.uid, o] as const)); const byKey = new Map<string, any>(); for (const o of existingAll) byKey.set(`${o.name_key}|${o.region_id ?? ''}|${o.parent_org_id ?? ''}|${o.org_kind}`, o);
  const byName = new Map<string, any>(); for (const o of existingAll) if (o.org_kind === 'institution') byName.set(`${o.name_key}|${o.region_id ?? ''}`, o);
  rows.forEach((row, index) => {
    const name = String(row.name ?? '').trim(); const res: RowResult = { index, action: 'create', name }; const p: Plan = { row, res }; plans.push(p);
    if (name.length < 3) { res.action = 'error'; res.message = 'الاسم مطلوب'; return; }
    const regionId = row.region ? findRegion(L, String(row.region)) : null; if (row.region && !regionId) { res.action = 'error'; res.message = `منطقة غير معروفة: ${row.region}`; return; }
    const sectors = list(row.sector).map((s) => L.sectors.find((x) => x.key === s || normalizeArabic(x.label) === normalizeArabic(s))); if (list(row.sector).length && sectors.some((s) => !s)) { res.action = 'error'; res.message = `قطاع غير معروف: ${list(row.sector).join('، ')}`; return; }
    const sectorIds = sectors.filter(Boolean).map((s) => s!.id); let typeId: string | null = null;
    if (row.type) { const t = L.types.find((x) => normalizeArabic(x.label) === normalizeArabic(String(row.type)) && (!sectorIds.length || sectorIds.includes(x.sector_id))); if (!t) { res.action = 'error'; res.message = `نوع مؤسسة غير معروف: ${row.type}`; return; } typeId = t.id; if (!sectorIds.length) sectorIds.push(t.sector_id); }
    const kind = ['institution', 'branch', 'department'].includes(String(row.kind)) ? String(row.kind) : 'institution'; let parentId: string | null = null;
    if (row.parent) { const par = [...byName.values()].filter((o) => o.name_key === nameKey(String(row.parent))); if (par.length !== 1) { res.action = 'error'; res.message = `الجهة الأم غير معروفة أو غير محددة: ${row.parent}`; return; } parentId = par[0].id; }
    if (row.verification && !['verified', 'needs_review', 'unverified', 'conflict'].includes(String(row.verification))) { res.action = 'error'; res.message = 'حالة تحقق غير معروفة'; return; }
    const lat = num(row.lat); const lng = num(row.lng); if ((lat != null && (lat < -90 || lat > 90)) || (lng != null && (lng < -180 || lng > 180))) { res.action = 'error'; res.message = 'إحداثيات غير صحيحة'; return; }
    const key = nameKey(name); const dupKey = `${key}|${regionId ?? ''}|${parentId ?? ''}|${kind}`; if (seen.has(dupKey)) { res.action = 'duplicate_in_file'; res.message = `مكرر مع الصف ${seen.get(dupKey)! + 1}`; return; } seen.set(dupKey, index);
    const norm = { uid: row.uid ? String(row.uid) : '', name, aliases: [...new Set(list(row.aliases))], name_key: key, org_kind: kind, type_id: typeId, parent_org_id: parentId, region_id: regionId, scope: row.scope === 'outside' ? 'outside' : 'local', address: String(row.address ?? '').trim(), lat, lng, channels: channelsOf(row), hours: String(row.hours ?? '').trim(),
      source_name: String(row.source_name ?? '').trim(), source_url: String(row.source_url ?? '').trim(), verified_at: row.verified_at && /^\d{4}-\d{2}-\d{2}$/.test(String(row.verified_at)) ? String(row.verified_at) : null, verification: row.verification ? String(row.verification) : 'unverified', notes: String(row.notes ?? '').trim(), sectorIds, services: list(row.services), ministry: row.ministry ? String(row.ministry) : '' };
    p.norm = norm; const ex = (norm.uid && byUid.get(norm.uid)) || byKey.get(dupKey) || (kind === 'institution' && !parentId ? byName.get(`${key}|${regionId ?? ''}`) : undefined); if (!ex) { res.action = 'create'; return; }
    p.existing = ex; res.orgId = ex.id; const fields: string[] = []; let conflict = false;
    for (const f of ['address', 'hours', 'type_id', 'region_id', 'lat', 'lng'] as const) { const cur = ex[f]; const nv = (norm as any)[f]; if (nv == null || nv === '') continue; if (cur == null || cur === '') fields.push(f); else if (String(cur) !== String(nv)) { conflict = true; fields.push(`${f}!`); } }
    const curCh: Chan[] = ex.channels ?? []; const newCh = norm.channels.filter((c: Chan) => !curCh.some((x) => x.type === c.type && x.value === c.value)); if (newCh.length) { const sameTypeExisting = newCh.some((c: Chan) => ['phone', 'email', 'website'].includes(c.type) && curCh.some((x) => x.type === c.type)); if (sameTypeExisting) { conflict = true; fields.push('channels!'); } else fields.push('channels'); }
    const newAl = norm.aliases.filter((a: string) => !(ex.aliases ?? []).includes(a)); if (newAl.length) fields.push('aliases'); for (const s of sectorIds) if (!p.existing._sectors?.includes(s)) { fields.push('sectors'); break; }
    if (norm.source_url && !ex.source_url) fields.push('source'); res.fields = fields; res.action = conflict ? 'conflict' : fields.length ? 'update' : 'unchanged';
  });
  return { results: plans.map((p) => p.res), plans };
}

export interface ImportSummary { batchId: string | null; created: number; updated: number; conflicts: number; unchanged: number; duplicates: number; errors: number; results: RowResult[] }
async function applyPass(rows: InRow[], by: { uid: string; fileName?: string; format?: string }, regions: { name: string; kind: string; parent?: string; lat?: number; lng?: number; source_name?: string; source_url?: string }[], batchId: string): Promise<ImportSummary> {
  const today = new Date().toISOString().slice(0, 10);
  // regions first (idempotent: same parent + name is never duplicated)
  for (const r of regions) { const L = await lookups(); const parent = r.parent ? findRegion(L, r.parent) : null; if (r.parent && !parent) continue; const ex = L.regions.find((x) => x.parent_id === parent && normalizeArabic(x.name) === normalizeArabic(r.name));
    if (!ex) await q('INSERT INTO dir_regions (id, name, kind, parent_id, lat, lng, source_name, source_url) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)', [`reg_${crypto.randomBytes(5).toString('hex')}`, r.name, r.kind, parent, r.lat ?? null, r.lng ?? null, r.source_name ?? '', r.source_url ?? '']); }
  const sectorsOf = await q<any>('SELECT org_id, array_agg(sector_id) AS s FROM dir_org_sectors GROUP BY 1'); const sm = new Map(sectorsOf.map((x) => [x.org_id, x.s]));
  // orgs are inserted in file order inside one transaction so a parent row can precede its branches; plan is recomputed once per pass for parents created in this file
  const first = await planImport(rows); const summary: ImportSummary = { batchId, created: 0, updated: 0, conflicts: 0, unchanged: 0, duplicates: 0, errors: 0, results: [] };
  await tx(async (c) => {
    await q('INSERT INTO dir_import_batches (id, file_name, format, created_by_uid) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING', [batchId, by.fileName ?? '', by.format ?? '', by.uid], c);
    for (const p of first.plans) {
      const r = p.res; const n = p.norm;
      if (r.action === 'error' && /الجهة الأم/.test(r.message ?? '') && p.row.parent) { const par = (await q<any>('SELECT id FROM dir_orgs WHERE name_key = $1 AND org_kind = $2', [nameKey(String(p.row.parent)), 'institution'], c)); if (par.length === 1) { const again = await planImport([p.row]); Object.assign(p, again.plans[0]); } }
      const res = p.res; summary.results.push(res);
      if (res.action === 'error') { summary.errors++; continue; } if (res.action === 'duplicate_in_file') { summary.duplicates++; continue; }
      const nn = p.norm; const uid = nn.uid || `ORG-${String(Number((await q<{ n: string }>("SELECT nextval('dir_org_seq') AS n", [], c))[0].n)).padStart(6, '0')}`;
      if (res.action === 'create') {
        const oid = crypto.randomUUID(); let ministryId: string | null = null; if (nn.ministry) { const m = (await q<any>('SELECT id FROM ministries WHERE name = $1', [nn.ministry], c))[0]; ministryId = m?.id ?? null; }
        await q(`INSERT INTO dir_orgs (id, uid, name, aliases, name_key, org_kind, type_id, parent_org_id, ministry_id, region_id, scope, address, lat, lng, channels, hours, verification, source_name, source_url, verified_at, notes, import_batch_id, created_by_uid)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)`, [oid, uid, nn.name, nn.aliases, nn.name_key, nn.org_kind, nn.type_id, nn.parent_org_id, ministryId, nn.region_id, nn.scope, nn.address, nn.lat, nn.lng, JSON.stringify(nn.channels), nn.hours, nn.verification === 'unverified' && !nn.source_url ? 'needs_review' : nn.verification, nn.source_name, nn.source_url, nn.verified_at, nn.notes, batchId, by.uid], c);
        let first1 = true; for (const s of nn.sectorIds) { await q('INSERT INTO dir_org_sectors (org_id, sector_id, is_primary) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [oid, s, first1], c); first1 = false; }
        for (const sv of nn.services) await q('INSERT INTO dir_services (id, org_id, name, source_name, source_url, verified_at) VALUES ($1,$2,$3,$4,$5,$6)', [crypto.randomUUID(), oid, sv, nn.source_name, nn.source_url, nn.verified_at], c);
        await q("INSERT INTO dir_import_log (batch_id, org_id, action) VALUES ($1,$2,'created')", [batchId, oid], c); res.orgId = oid; summary.created++; continue;
      }
      const ex = p.existing; if (!ex) { summary.errors++; continue; } const before = { ...ex, _sectors: sm.get(ex.id) ?? [], _services: (await q<any>('SELECT id FROM dir_services WHERE org_id = $1', [ex.id], c)).map((x) => x.id) };
      if (res.action === 'unchanged') { summary.unchanged++; continue; }
      const sets: string[] = []; const vals: unknown[] = [ex.id]; const S = (col: string, v: unknown) => { vals.push(v); sets.push(`${col} = $${vals.length}`); }; const conflicts: any[] = [...(ex.conflicts ?? [])];
      for (const f of ['address', 'hours', 'type_id', 'region_id', 'lat', 'lng'] as const) { const nv = nn[f]; if (nv == null || nv === '') continue; const cur = ex[f]; if (cur == null || cur === '') S(f, nv); else if (String(cur) !== String(nv)) conflicts.push({ field: f, current: cur, proposed: nv, source_name: nn.source_name, source_url: nn.source_url, at: today, batch: batchId }); }
      const curCh: Chan[] = ex.channels ?? []; const add = nn.channels.filter((cc: Chan) => !curCh.some((x) => x.type === cc.type && x.value === cc.value)); const keep: Chan[] = []; for (const cc of add) { if (['phone', 'email', 'website'].includes(cc.type) && curCh.some((x) => x.type === cc.type)) conflicts.push({ field: 'channels', current: curCh.filter((x) => x.type === cc.type).map((x) => x.value).join(' | '), proposed: `${cc.type}: ${cc.value}`, source_name: nn.source_name, source_url: nn.source_url, at: today, batch: batchId }); else keep.push(cc); }
      if (keep.length) S('channels', JSON.stringify([...curCh, ...keep])); const newAl = nn.aliases.filter((a: string) => !(ex.aliases ?? []).includes(a)); if (newAl.length) S('aliases', [...(ex.aliases ?? []), ...newAl]);
      if (nn.source_url && !ex.source_url) { S('source_url', nn.source_url); S('source_name', nn.source_name); if (nn.verified_at) S('verified_at', nn.verified_at); }
      if (conflicts.length > (ex.conflicts ?? []).length) { S('conflicts', JSON.stringify(conflicts)); S('verification', 'conflict'); }
      S('import_batch_id', batchId); sets.push('updated_at = now()', 'version = version + 1'); await q(`UPDATE dir_orgs SET ${sets.join(', ')} WHERE id = $1`, vals, c);
      for (const s of nn.sectorIds) await q('INSERT INTO dir_org_sectors (org_id, sector_id, is_primary) VALUES ($1,$2,false) ON CONFLICT DO NOTHING', [ex.id, s], c);
      for (const sv of nn.services) if (!(await q('SELECT 1 FROM dir_services WHERE org_id = $1 AND name = $2', [ex.id, sv], c)).length) await q('INSERT INTO dir_services (id, org_id, name, source_name, source_url, verified_at) VALUES ($1,$2,$3,$4,$5,$6)', [crypto.randomUUID(), ex.id, sv, nn.source_name, nn.source_url, nn.verified_at], c);
      await q("INSERT INTO dir_import_log (batch_id, org_id, action, before) VALUES ($1,$2,'updated',$3)", [batchId, ex.id, JSON.stringify(before)], c); if (res.action === 'conflict') summary.conflicts++; else summary.updated++;
    }
    await q('UPDATE dir_import_batches SET summary = $2 WHERE id = $1', [batchId, JSON.stringify({ created: summary.created, updated: summary.updated, conflicts: summary.conflicts, unchanged: summary.unchanged, duplicates: summary.duplicates, errors: summary.errors })], c);
  });
  return summary;
}

type RegionIn = { name: string; kind: string; parent?: string; lat?: number; lng?: number; source_name?: string; source_url?: string };
/** Applies rows in one batch. Rows that name a parent organisation (branches, schools of an education office…) are applied in a second pass so the parent can come from the same file. */
export async function applyImport(rows: InRow[], by: { uid: string; fileName?: string; format?: string }, regions: RegionIn[] = []): Promise<ImportSummary> {
  const batchId = crypto.randomUUID(); const idx = rows.map((_, i) => i); const first = idx.filter((i) => !rows[i].parent); const second = idx.filter((i) => rows[i].parent);
  if (!second.length || !first.length) return applyPass(rows, by, regions, batchId);
  const a = await applyPass(first.map((i) => rows[i]), by, regions, batchId); const b = await applyPass(second.map((i) => rows[i]), by, [], batchId);
  const results = [...a.results.map((r, k) => ({ ...r, index: first[k] })), ...b.results.map((r, k) => ({ ...r, index: second[k] }))].sort((x, y) => x.index - y.index);
  const sum: ImportSummary = { batchId, created: a.created + b.created, updated: a.updated + b.updated, conflicts: a.conflicts + b.conflicts, unchanged: a.unchanged + b.unchanged, duplicates: a.duplicates + b.duplicates, errors: a.errors + b.errors, results };
  await q('UPDATE dir_import_batches SET summary = $2 WHERE id = $1', [batchId, JSON.stringify({ created: sum.created, updated: sum.updated, conflicts: sum.conflicts, unchanged: sum.unchanged, duplicates: sum.duplicates, errors: sum.errors })]); return sum;
}

/** Undoes a batch: created organisations are removed (only when nothing references them), updated ones return to their previous values. */
export async function rollbackBatch(batchId: string): Promise<{ removed: number; restored: number; skipped: string[] }> {
  const b = (await q<any>('SELECT * FROM dir_import_batches WHERE id = $1', [batchId]))[0]; if (!b) throw Object.assign(new Error('الدفعة غير موجودة'), { status: 404 }); if (b.status === 'rolled_back') throw Object.assign(new Error('تم التراجع عن هذه الدفعة سابقاً'), { status: 409 });
  let removed = 0; let restored = 0; const skipped: string[] = [];
  await tx(async (c) => {
    for (const l of await q<any>('SELECT * FROM dir_import_log WHERE batch_id = $1 ORDER BY action DESC', [batchId], c)) {
      if (l.action === 'created') { const used = (await q('SELECT 1 FROM requests WHERE org_id = $1 UNION ALL SELECT 1 FROM dir_orgs WHERE parent_org_id = $1 UNION ALL SELECT 1 FROM health_availability WHERE org_id = $1 LIMIT 1', [l.org_id], c)).length; if (used) { skipped.push(l.org_id); continue; } await q('DELETE FROM dir_orgs WHERE id = $1', [l.org_id], c); removed++; }
      else { const o = l.before; await q(`UPDATE dir_orgs SET address = $2, hours = $3, type_id = $4, region_id = $5, lat = $6, lng = $7, channels = $8, aliases = $9, source_name = $10, source_url = $11, verified_at = $12, verification = $13, conflicts = $14, import_batch_id = $15, updated_at = now() WHERE id = $1`,
        [l.org_id, o.address, o.hours, o.type_id, o.region_id, o.lat, o.lng, JSON.stringify(o.channels ?? []), o.aliases ?? [], o.source_name, o.source_url, o.verified_at, o.verification, JSON.stringify(o.conflicts ?? []), o.import_batch_id], c);
        await q('DELETE FROM dir_org_sectors WHERE org_id = $1 AND sector_id <> ALL($2)', [l.org_id, o._sectors ?? []], c); await q('DELETE FROM dir_services WHERE org_id = $1 AND id <> ALL($2)', [l.org_id, o._services ?? []], c); restored++; }
    }
    await q("UPDATE dir_import_batches SET status = 'rolled_back' WHERE id = $1", [batchId], c);
  });
  return { removed, restored, skipped };
}

/** Mirrors the existing ministries table into the directory (idempotent; the ministries table stays the source for requests and is never changed). */
export async function syncMinistries(): Promise<number> {
  const rows = await q<any>('SELECT m.id, m.name, m.phone, m.email, m.address FROM ministries m WHERE NOT EXISTS (SELECT 1 FROM dir_orgs o WHERE o.ministry_id = m.id)'); let n = 0;
  for (const m of rows) { const key = nameKey(m.name); if ((await q('SELECT 1 FROM dir_orgs WHERE name_key = $1 AND region_id IS NULL AND parent_org_id IS NULL AND org_kind = $2', [key, 'institution'])).length) continue;
    const uid = `ORG-${String(Number((await q<{ n: string }>("SELECT nextval('dir_org_seq') AS n"))[0].n)).padStart(6, '0')}`; const ch: Chan[] = []; if (m.phone) ch.push({ type: 'phone', value: cleanPhone(m.phone), source: 'سجل الوزارات في النظام' }); if (m.email) ch.push({ type: 'email', value: m.email });
    await q(`INSERT INTO dir_orgs (id, uid, name, name_key, type_id, ministry_id, scope, address, channels, verification, source_name, notes) VALUES ($1,$2,$3,$4,(SELECT id FROM dir_org_types WHERE sector_id = 'sec_government' AND label = 'وزارة'),$5,'outside',$6,$7,'needs_review','سجل الوزارات والجهات في النظام','مستورد من قسم الوزارات الحالي')`, [crypto.randomUUID(), uid, m.name, key, m.id, m.address ?? '', JSON.stringify(ch)]);
    await q("INSERT INTO dir_org_sectors (org_id, sector_id, is_primary) SELECT id, 'sec_government', true FROM dir_orgs WHERE uid = $1 ON CONFLICT DO NOTHING", [uid]); n++; }
  return n;
}
