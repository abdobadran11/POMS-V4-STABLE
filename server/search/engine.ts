// Global search engine: one query → many sections. Every provider enforces its own server-side permissions, so hits, snippets, counts and suggestions
// never include what the caller may not see. Two-phase matching: exact/partial words first (trigram-indexed ILIKE on poms_norm), then a typo-tolerant
// pass (pg_trgm word_similarity) only when few results were found. Ranking: title/number matches first, then newest.
import type { PoolClient } from 'pg';
import { hasPermission } from '../rbac.ts';
import { searchDocuments, tokensOf } from '../dms/searchEngine.ts';
import { docScopeSql, folderAllowed, pool, scopeFor, type Emp } from '../dms/store.ts';
import { FUZZY_HAY, HAY, norm, toKey } from './hay.ts';

export interface SearchFilters { category?: string; status?: string[]; type?: string[]; direction?: string; ministry?: string; from?: string; to?: string; noReply?: boolean; today?: boolean }
export interface SearchRequest extends SearchFilters { q: string; sources?: string[]; limit?: number; offset?: number; browse?: boolean }
export interface Hit { source: string; id: string; title: string; subtitle?: string; snippet?: string; where?: { page: number; label: string } | null; score: number; fuzzy?: boolean; date?: string; ref: Record<string, unknown> }
export interface SectionResult { label: string; section: string; total: number; capped: boolean; hits: Hit[]; error?: string }
export interface Provider { name: string; label: string; section: string; allowed: (e: Emp) => boolean; search: (e: Emp, r: SearchRequest, tokens: string[]) => Promise<{ hits: Hit[]; total: number; capped: boolean }> }
const CAP = 1000; const TIMEOUT_MS = Number(process.env.POMS_SEARCH_TIMEOUT_MS || 4000);

/** Runs one read query with a hard statement timeout (no unbounded heavy queries). */
export async function qs<T = any>(sql: string, params: unknown[]): Promise<T[]> {
  const c: PoolClient = await pool().connect();
  try { await c.query('BEGIN READ ONLY'); await c.query(`SET LOCAL statement_timeout = ${TIMEOUT_MS}`); const r = await c.query(sql, params as any[]); await c.query('COMMIT'); return r.rows as T[]; }
  catch (e) { await c.query('ROLLBACK').catch(() => undefined); throw e; } finally { c.release(); }
}
const AR: Record<string, string> = { 'ا': '[اأإآٱ]', 'ي': '[يى]', 'ه': '[هة]', 'و': '[وؤ]' };
const loose = (t: string) => [...t].map((ch) => (AR[ch] ?? ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) + '[\\u064B-\\u065F\\u0670\\u0640]*').join('');
export const snippetOf = (text: string, tokens: string[]) => {
  const t = String(text ?? ''); for (const tok of tokens) { const m = new RegExp(loose(tok), 'u').exec(t); if (m) { const a = Math.max(0, m.index - 60); return (a ? '…' : '') + t.slice(a, m.index + m[0].length + 100).replace(/\s+/g, ' ') + (m.index + m[0].length + 100 < t.length ? '…' : ''); } }
  return t.replace(/\s+/g, ' ').slice(0, 140);
};
const likes = (tokens: string[]) => tokens.map((t) => `%${t.replace(/[%_\\]/g, '\\$&')}%`);

interface TableDef {
  name: string; label: string; section: string; table: string; hay: string; fuzzy?: string; onlyWhen?: (r: SearchRequest) => boolean; id: string; title: string; sub: string; titleNorm?: string; date?: string; textCol?: string;
  perm?: string | ((e: Emp) => boolean); where?: (e: Emp, p: unknown[]) => string; filters?: (f: SearchRequest, p: unknown[]) => string[]; ref: (r: any) => Record<string, unknown>; extra?: string;
}
/** Every token must be within 1 edit (4–5 letters) or 2 edits (6+) of some word of the short fields; fewer than 4 letters are never fuzzy. */
const fuzzyCond = (d: TableDef, tokensParam: string) => `(${d.fuzzy ? `(SELECT bool_and(EXISTS (SELECT 1 FROM unnest(string_to_array(${norm(d.fuzzy)}, ' ')) w WHERE abs(length(w) - length(t)) <= 2 AND levenshtein_less_equal(w, t, CASE WHEN length(t) >= 6 THEN 2 ELSE 1 END) <= CASE WHEN length(t) >= 6 THEN 2 ELSE 1 END)) FROM unnest(${tokensParam}::text[]) t WHERE length(t) >= 4)` : 'false'})`;
function tableProvider(d: TableDef): Provider {
  const allowed = (e: Emp) => (typeof d.perm === 'function' ? d.perm(e) : d.perm ? hasPermission(e, d.perm) : true);
  return { name: d.name, label: d.label, section: d.section, allowed, async search(e, r, tokens0) {
    if (d.onlyWhen && !d.onlyWhen(r)) return { hits: [], total: 0, capped: false }; // would only repeat the Requests section
    const tokens = tokens0.map(toKey); // SQL works on ASCII keys; `tokens0` (Arabic) is kept for snippets and highlighting
    const limit = Math.min(Math.max(r.limit ?? 8, 1), 50); const offset = Math.max(r.offset ?? 0, 0);
    const run = async (fuzzy: boolean) => {
      const p: unknown[] = []; const conds: string[] = ['true'];
      if (fuzzy) { p.push(tokens); conds.push(fuzzyCond(d, `$${p.length}`)); } else for (const l of likes(tokens)) { p.push(l); conds.push(`${norm(d.hay)} ILIKE $${p.length}`); } // AND of ILIKEs: usable by the trigram index
      if (d.where) conds.push(d.where(e, p)); if (d.filters) conds.push(...d.filters(r, p));
      const w = conds.join(' AND '); const tn = norm(d.titleNorm ?? d.title);
      p.push(likes(tokens)); const li = p.length; p.push(limit, offset);
      // rank only the newest matches (cheap): inner query limits by date, outer query orders by title-match score then date
      const inner = Math.min(offset + limit + 150, 600);
      const cols = `${d.id} AS id, ${d.title} AS title, ${d.sub} AS sub, ${d.date ? `${d.date}::text` : 'NULL'} AS date, ${d.textCol ? `left(${d.textCol}, 3000)` : 'NULL'} AS txt, ${d.extra ?? 'NULL'} AS extra, ${tn} AS tn`;
      if (fuzzy) {
        // the typo-tolerant filter is the expensive part (levenshtein over every row): scan ONCE and take the hits and the capped count from the same pass (page 1 only, see below)
        const rows = await qs<any>(`WITH f AS MATERIALIZED (SELECT ${cols} FROM ${d.table} WHERE ${w} ORDER BY ${d.date ?? '1'} DESC NULLS LAST LIMIT ${CAP + 1}) SELECT *, (CASE WHEN tn ILIKE ALL($${li}) THEN 2 ELSE 1 END) AS score, (SELECT count(*)::int FROM f) AS cnt_all FROM (SELECT * FROM f ORDER BY ${d.date ? 'date' : '1'} DESC NULLS LAST LIMIT ${inner}) m ORDER BY score DESC, date DESC NULLS LAST LIMIT $${p.length - 1} OFFSET $${p.length}`, p);
        return { rows, cnt: rows.length ? Number(rows[0].cnt_all) : 0, fuzzy };
      }
      const rows = await qs(`SELECT *, (CASE WHEN tn ILIKE ALL($${li}) THEN 2 ELSE 1 END) AS score FROM (SELECT ${cols} FROM ${d.table} WHERE ${w} ORDER BY ${d.date ?? '1'} DESC NULLS LAST LIMIT ${inner}) m ORDER BY score DESC, date DESC NULLS LAST LIMIT $${p.length - 1} OFFSET $${p.length}`, p);
      const cparams: unknown[] = []; const cc: string[] = ['true']; for (const l of likes(tokens)) { cparams.push(l); cc.push(`${norm(d.hay)} ILIKE $${cparams.length}`); }
      if (d.where) cc.push(d.where(e, cparams)); if (d.filters) cc.push(...d.filters(r, cparams));
      const cnt = (await qs<{ n: number }>(`SELECT count(*)::int AS n FROM (SELECT 1 FROM ${d.table} WHERE ${cc.join(' AND ')} LIMIT ${CAP + 1}) x`, cparams))[0].n;
      return { rows, cnt, fuzzy };
    };
    let res = await run(false);
    if (res.cnt < 3 && offset === 0 && d.fuzzy && tokens.some((t) => t.length >= 4)) { const f = await run(true); if (f.cnt > res.cnt) res = f; }
    return { total: Math.min(res.cnt, CAP), capped: res.cnt > CAP, hits: res.rows.map((x: any) => ({ source: d.name, id: String(x.id), title: String(x.title ?? ''), subtitle: x.sub ? String(x.sub) : undefined,
      snippet: x.txt ? snippetOf(x.txt, tokens0) : undefined, score: Number(x.score) - (res.fuzzy ? 0.5 : 0), fuzzy: res.fuzzy || undefined, date: x.date ?? undefined, ref: d.ref(x) })) };
  } };
}
const dateFilters = (col: string) => (f: SearchRequest, p: unknown[]) => { const o: string[] = []; if (f.from) { p.push(f.from); o.push(`${col} >= $${p.length}::timestamptz`); } if (f.to) { p.push(f.to); o.push(`${col} < $${p.length}::timestamptz`); } return o; };
const anyAuth = () => true;
const isAdmin = (e: Emp) => e.role === 'super_admin' || hasPermission(e, 'settings.manage');

const requestFilters = (f: SearchRequest, p: unknown[]) => {
  const o = dateFilters('created_at')(f, p);
  if (f.status?.length) { p.push(f.status); o.push(`status = ANY($${p.length}::text[])`); }
  if (f.type?.length) { p.push(f.type); o.push(`request_type = ANY($${p.length}::text[])`); }
  if (f.direction) { p.push(f.direction); o.push(`direction = $${p.length}`); }
  if (f.ministry) { p.push(`%${toKey(f.ministry)}%`); o.push(`${norm('ministry_name')} ILIKE $${p.length}`); }
  if (f.noReply) o.push(`coalesce(official_response,'') = '' AND status NOT IN ('مكتمل','مرفوض')`);
  return o;
};
const reqRef = (r: any) => ({ section: 'requests', openRequestId: r.id, query: r.sub });
const providers: Provider[] = [];
export const registerProvider = (p: Provider) => { const i = providers.findIndex((x) => x.name === p.name); if (i >= 0) providers[i] = p; else providers.push(p); };
const T = (d: TableDef) => registerProvider(tableProvider(d));

T({ name: 'citizens', label: 'المواطنون', section: 'citizens', table: 'citizens', hay: HAY.citizens, fuzzy: FUZZY_HAY.citizens, id: 'id', title: 'full_name', sub: `registration_number || ' · ' || governorate || ' · ' || phone`, titleNorm: `full_name || ' ' || national_id`, date: 'created_at', perm: 'citizens.view',
  filters: dateFilters('created_at'), ref: (r) => ({ section: 'citizens', query: r.title }) });
T({ name: 'requests', label: 'الطلبات والشكاوى', section: 'requests', table: 'requests', hay: HAY.requests, fuzzy: FUZZY_HAY.requests, id: 'id', title: 'title', sub: 'request_number', titleNorm: `request_number || ' ' || title || ' ' || citizen_name`, date: 'created_at', textCol: `description || ' ' || coalesce(official_response, '')`, perm: 'requests.view', filters: requestFilters,
  extra: `status || ' · ' || request_type || ' · ' || ministry_name`, ref: reqRef });
T({ name: 'correspondence', label: 'الصادر والوارد', section: 'requests', onlyWhen: (r) => !!r.direction || !!r.sources?.includes('correspondence') || /\d/.test(r.q), table: 'requests', hay: HAY.requests, fuzzy: FUZZY_HAY.requests, id: 'id', title: `title`, sub: `CASE WHEN direction = 'صادر' THEN 'صادر ' || coalesce(sader_number,'') ELSE 'وارد ' || coalesce(wared_number,'') END`, titleNorm: `coalesce(sader_number,'') || ' ' || coalesce(wared_number,'') || ' ' || title`, date: 'created_at',
  perm: 'requests.view', where: () => `(coalesce(sader_number,'') <> '' OR coalesce(wared_number,'') <> '')`, filters: requestFilters, ref: (r) => ({ section: 'requests', openRequestId: r.id, query: String(r.sub).split(' ')[1] ?? r.title }) });
T({ name: 'ministries', label: 'الوزارات والجهات', section: 'ministries', table: 'ministries', hay: HAY.ministries, fuzzy: FUZZY_HAY.ministries, id: 'id', title: 'name', sub: `code || ' · ' || sector`, perm: 'ministries.view', ref: (r) => ({ section: 'ministries', query: r.title }) });
T({ name: 'directory', label: 'دليل المؤسسات', section: 'directory', table: 'dir_orgs', hay: HAY.dir_orgs, fuzzy: FUZZY_HAY.dir_orgs, id: 'id', title: 'name', sub: `uid || ' · ' || address`, perm: 'directory.view', ref: (r) => ({ section: 'directory', query: r.title }) });
T({ name: 'letters', label: 'الخطابات', section: 'letters', table: 'printed_docs', hay: HAY.printed_docs, fuzzy: FUZZY_HAY.printed_docs, id: 'id', title: 'title', sub: `reference_number || ' · ' || status`, titleNorm: `title || ' ' || reference_number`, date: 'created_at', textCol: 'rendered_content', perm: (e) => hasPermission(e, 'letters.design') || hasPermission(e, 'printing.execute'), where: () => 'NOT EXISTS (SELECT 1 FROM corr_issues i WHERE i.id = printed_docs.id)', filters: (f, p) => { const o = dateFilters('created_at')(f, p); if (f.ministry) { p.push(`%${toKey(f.ministry)}%`); o.push(`${norm('ministry_name')} ILIKE $${p.length}`); } return o; }, ref: (r) => ({ section: 'letters', query: String(r.sub).split(' · ')[0] }) });
T({ name: 'employees', label: 'الموظفون', section: 'employees', table: 'employees', hay: HAY.employees, fuzzy: FUZZY_HAY.employees, id: 'uid', title: 'full_name', sub: `coalesce(job_title,'') || ' · ' || coalesce(department,'')`, perm: anyAuth, where: () => `status = 'active'`, ref: (r) => ({ section: 'employees', query: r.title }) });
T({ name: 'secretariats', label: 'الأمانات', section: 'employees', table: 'secretariats', hay: HAY.secretariats, fuzzy: FUZZY_HAY.secretariats, id: 'id', title: 'name', sub: `code`, perm: anyAuth, ref: (r) => ({ section: 'employees', query: r.title }) });
T({ name: 'notifications', label: 'الإشعارات والمهام', section: 'dashboard', table: 'notifications', hay: HAY.notifications, fuzzy: FUZZY_HAY.notifications, id: 'id', title: 'title', sub: `category || ' · ' || sender_name`, date: 'created_at', textCol: 'message', perm: anyAuth, where: (e, p) => { p.push(e.uid); return `recipient_uid = $${p.length}`; }, filters: dateFilters('created_at'), ref: (r) => ({ section: 'dashboard', query: r.title }) });
T({ name: 'chats', label: 'المحادثات', section: 'messenger', table: 'chat_messages m JOIN chat_members cm ON cm.conversation_id = m.conversation_id', hay: `coalesce(m.body, '')`, fuzzy: `coalesce(m.body, '')`, id: 'm.id', title: `m.sender_name`, sub: `'محادثة'`, titleNorm: `m.body`, date: 'm.created_at', textCol: 'm.body',
  perm: (e) => hasPermission(e, 'chat.use'), where: (e, p) => { p.push(e.uid); return `cm.employee_uid = $${p.length} AND m.deleted_at IS NULL AND m.kind = 'text'`; }, filters: dateFilters('m.created_at'), extra: 'm.conversation_id', ref: (r) => ({ section: 'messenger', conversationId: r.extra }) });
T({ name: 'audit', label: 'سجل التدقيق', section: 'settings', table: 'audit_logs', hay: HAY.audit_logs, fuzzy: FUZZY_HAY.audit_logs, id: 'id', title: 'action', sub: `actor_name || ' · ' || module`, date: 'created_at', textCol: 'details', perm: isAdmin, filters: dateFilters('created_at'), ref: () => ({ section: 'settings', tab: 'audit' }) });
T({ name: 'archive_legacy', label: 'الأرشيف التقليدي', section: 'archive', table: 'archive_docs', hay: HAY.archive_docs, fuzzy: FUZZY_HAY.archive_docs, id: 'id', title: 'file_name', sub: `coalesce(ministry_name,'') || ' · ' || coalesce(request_number,'')`, date: 'created_at', perm: 'archive.view', filters: dateFilters('created_at'), ref: (r) => ({ section: 'archive', query: r.title }) });

// Archive documents (full text + OCR, scope/ACL/confidentiality aware) reuse the existing DMS index: no second index is built.
registerProvider({ name: 'documents', label: 'مستندات الأرشيف', section: 'archive', allowed: (e) => hasPermission(e, 'archive.view'), async search(e, r) {
  const rows = await searchDocuments(e, { q: r.q, types: r.type, category: r.category, ministryId: undefined, from: r.from, to: r.to, limit: Math.min((r.limit ?? 8) + (r.offset ?? 0), 100) });
  const sl = rows.slice(r.offset ?? 0, (r.offset ?? 0) + (r.limit ?? 8));
  return { total: rows.length, capped: rows.length >= 100, hits: sl.map((d: any) => ({ source: 'documents', id: d.id, title: d.title || d.name, subtitle: `${d.archive_no}${d.confidentiality ? ' · سري' : ''}`, snippet: d.snippet || undefined, where: d.where, score: d.nameMatch ? 2 : 1, date: d.created_at, ref: { section: 'archive', documentId: d.id, folderId: d.folder_id } })) };
} });
registerProvider({ name: 'folders', label: 'مجلدات الأرشيف', section: 'archive', allowed: (e) => hasPermission(e, 'archive.view'), async search(e, r, tokens) {
  const s = await scopeFor(e); const rows = await qs<any>(`SELECT id, name, path FROM dms_folders WHERE deleted_at IS NULL AND ${norm('name')} ILIKE ALL($1) ORDER BY name LIMIT 60`, [likes(tokens.map(toKey))]);
  const vis = rows.filter((f) => folderAllowed(s, f.path)).slice(0, r.limit ?? 8);
  return { total: vis.length, capped: false, hits: vis.map((f) => ({ source: 'folders', id: f.id, title: f.name, subtitle: 'مجلد', score: 1.5, ref: { section: 'archive', folderId: f.id } })) };
} });
// Navigation targets (pages, reports, settings screens): a static catalogue gated by the same permissions as the screens themselves.
const PAGES: { id: string; title: string; kw: string; section: string; perm?: string }[] = [
  { id: 'dashboard', title: 'لوحة التحكم', kw: 'الرئيسية dashboard لوحة القيادة', section: 'dashboard' }, { id: 'citizens', title: 'المواطنون', kw: 'قاعدة بيانات المواطنين', section: 'citizens', perm: 'citizens.view' },
  { id: 'requests', title: 'الطلبات والشكاوى', kw: 'الطلبات الصادر الوارد', section: 'requests', perm: 'requests.view' }, { id: 'ministries', title: 'الوزارات والجهات', kw: 'الجهات', section: 'ministries', perm: 'ministries.view' },
  { id: 'archive', title: 'الأرشيف الإلكتروني', kw: 'الأرشيف المستندات الملفات', section: 'archive', perm: 'archive.view' }, { id: 'letters', title: 'الخطابات والطباعة', kw: 'الخطابات التزكيات الطباعة', section: 'letters' },
  { id: 'employees', title: 'الموظفون والأداء', kw: 'الموظفين الأمانات', section: 'employees' }, { id: 'reports', title: 'التقارير والتصدير', kw: 'التقارير تصدير excel', section: 'reports', perm: 'reports.view' },
  { id: 'messenger', title: 'الدردشة الداخلية', kw: 'المحادثات الرسائل', section: 'messenger', perm: 'chat.use' }, { id: 'whatsapp', title: 'إعدادات واتساب', kw: 'واتساب مجموعات', section: 'whatsapp', perm: 'whatsapp.view' },
  { id: 'settings', title: 'الإعدادات والتدقيق', kw: 'الإعدادات سجل التدقيق النسخ الاحتياطي', section: 'settings', perm: 'settings.manage' }, { id: 'trash', title: 'سلة المهملات', kw: 'المحذوفات', section: 'trash', perm: 'trash.restore' } ];
registerProvider({ name: 'pages', label: 'الصفحات والتقارير', section: 'dashboard', allowed: anyAuthP, async search(e, r, tokens) {
  if (!tokens.length) return { total: 0, capped: false, hits: [] };
  const hit = PAGES.filter((pg) => (!pg.perm || hasPermission(e, pg.perm)) && tokens.every((t) => norm0(`${pg.title} ${pg.kw}`).includes(t)));
  return { total: hit.length, capped: false, hits: hit.slice(0, r.limit ?? 8).map((pg) => ({ source: 'pages', id: pg.id, title: pg.title, subtitle: 'انتقال سريع', score: 3, ref: { section: pg.section } })) };
} });
function anyAuthP() { return true; }
import { normalizeArabic } from '../dms/store.ts';
function norm0(s: string) { return normalizeArabic(s); }

export const listSources = (e: Emp, disabled: string[] = []) => providers.filter((p) => p.allowed(e) && !disabled.includes(p.name)).map((p) => ({ name: p.name, label: p.label, section: p.section }));
/** Fans the query out to every permitted provider in parallel; a failing provider never breaks the others. `isAborted` lets the caller stop work for stale requests. */
export async function searchAll(e: Emp, r: SearchRequest, opts: { disabled?: string[]; isAborted?: () => boolean } = {}) {
  const tokens = tokensOf(r.q); const out: Record<string, SectionResult> = {};
  if (!tokens.length && !r.browse) return { query: r.q, tokens, sections: out, total: 0 };
  const run = providers.filter((p) => p.allowed(e) && !opts.disabled?.includes(p.name) && (!r.sources?.length || r.sources.includes(p.name)));
  await Promise.all(run.map(async (p) => {
    if (opts.isAborted?.()) return;
    try { const x = await p.search(e, r, tokens); if (x.hits.length || x.total) out[p.name] = { label: p.label, section: p.section, total: x.total, capped: x.capped, hits: x.hits.sort((a, b) => b.score - a.score) }; }
    catch (err: any) { out[p.name] = { label: p.label, section: p.section, total: 0, capped: false, hits: [], error: 'تعذر البحث في هذا القسم' }; console.warn(`[search:${p.name}]`, err?.code ?? err?.message); }
  }));
  const ordered = Object.fromEntries(Object.entries(out).sort((a, b) => Math.max(0, ...b[1].hits.map((h) => h.score)) - Math.max(0, ...a[1].hits.map((h) => h.score))));
  return { query: r.q, tokens, sections: ordered, total: Object.values(ordered).reduce((n, s) => n + s.total, 0) };
}
void docScopeSql;
