// Central search engine API. One entry point (`searchAll`) fans a query out to registered providers (documents, citizens, requests, ministries ...);
// every provider applies the caller's permissions itself, so results, snippets and counts never include what the user may not see.
// The input is plain text (already normalised Arabic or not), so a future voice layer only has to turn speech into text and call it.
import { hasPermission } from '../rbac.ts';
import { DOC_COLS_SQL } from './sql.ts';
import { docScopeSql, normalizeArabic, q, scopeFor, type Emp } from './store.ts';

export interface SearchFilters { folderPath?: string; types?: string[]; category?: string; ministryId?: string; from?: string; to?: string; maxConf?: number }
export interface SearchQuery extends SearchFilters { q: string; limit?: number }
export interface SearchHit { source: string; id: string; title: string; subtitle?: string; snippet?: string; where?: { page: number; label: string } | null; score: number; ref?: Record<string, unknown> }
export interface SearchProvider { name: string; label: string; permission: string; search: (emp: Emp, query: SearchQuery) => Promise<SearchHit[]> }

const AR_CLASSES: Record<string, string> = { 'ا': '[اأإآٱ]', 'ي': '[يى]', 'ه': '[هة]', 'و': '[وؤ]' };
const loose = (tok: string) => [...tok].map((c) => (AR_CLASSES[c] ?? c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) + '[\\u064B-\\u065F\\u0670\\u0640]*').join('');
export const tokensOf = (raw: string) => normalizeArabic(raw).split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 8);
const snippetOf = (text: string, tokens: string[]) => {
  for (const t of tokens) { const m = new RegExp(loose(t), 'u').exec(text); if (m) { const a = Math.max(0, m.index - 70); return (a ? '…' : '') + text.slice(a, m.index + m[0].length + 110).replace(/\s+/g, ' ') + '…'; } }
  return text.slice(0, 160);
};
/** SQL expression that applies the same Arabic normalisation as `normalizeArabic` to a text column. */
export const normSql = (expr: string) => `regexp_replace(translate(lower(${expr}), 'أإآٱىةؤئ', 'اااايهوي'), '[\\u064B-\\u065F\\u0670\\u0640]', '', 'g')`;
const likes = (tokens: string[]) => tokens.map((t) => `%${t.replace(/[%_\\]/g, '\\$&')}%`);

// ------------------------------------------------------------------------------------------------ documents (full text + metadata)
export async function searchDocuments(emp: Emp, f: SearchQuery) {
  const tokens = tokensOf(f.q); if (!tokens.length) return [];
  const s = await scopeFor(emp); const p: unknown[] = []; let where = docScopeSql(s, p);
  if (f.maxConf !== undefined && Number.isInteger(f.maxConf)) { p.push(f.maxConf); where += ` AND d.confidentiality <= $${p.length}`; }
  if (f.folderPath) { p.push(`${f.folderPath}%`); where += ` AND d.folder_path LIKE $${p.length}`; }
  if (f.types?.length) { p.push(f.types); where += ` AND d.ext = ANY($${p.length}::text[])`; }
  if (f.category) { p.push(f.category); where += ` AND d.category = $${p.length}`; }
  if (f.ministryId) { p.push(f.ministryId); where += ` AND d.ministry_id = $${p.length}`; }
  if (f.from) { p.push(f.from); where += ` AND COALESCE(d.doc_date::timestamptz, d.created_at) >= $${p.length}::timestamptz`; }
  if (f.to) { p.push(f.to); where += ` AND COALESCE(d.doc_date::timestamptz, d.created_at) <= $${p.length}::timestamptz`; }
  p.push(likes(tokens)); const li = p.length;
  p.push(tokens.map((t) => `${t.replace(/[^\p{L}\p{N}]/gu, '')}:*`).filter((t) => t.length > 2).join(' & ') || tokens[0].replace(/[^\p{L}\p{N}]/gu, '') + ':*'); const ti = p.length;
  const metaNorm = normSql(`coalesce(d.name,'') || ' ' || coalesce(d.title,'') || ' ' || coalesce(d.description,'') || ' ' || d.archive_no || ' ' || d.issue_no || ' ' || array_to_string(d.keywords, ' ')`);
  p.push(Math.min(Math.max(f.limit ?? 200, 1), 500));
  const rows = await q<any>(`SELECT ${DOC_COLS_SQL}, (${metaNorm} ILIKE ALL($${li})) AS meta_hit,
      (SELECT jsonb_build_object('page_no', pg.page_no, 'label', pg.label, 'text', pg.text) FROM dms_pages pg WHERE pg.document_id = d.id AND (pg.norm ILIKE ALL($${li}) OR to_tsvector('simple', pg.norm) @@ to_tsquery('simple', $${ti})) ORDER BY pg.page_no LIMIT 1) AS hit
    FROM dms_documents d WHERE ${where} AND ((${metaNorm} ILIKE ALL($${li})) OR EXISTS (SELECT 1 FROM dms_pages pg WHERE pg.document_id = d.id AND (pg.norm ILIKE ALL($${li}) OR to_tsvector('simple', pg.norm) @@ to_tsquery('simple', $${ti}))))
    ORDER BY (${metaNorm} ILIKE ALL($${li})) DESC, d.created_at DESC LIMIT $${p.length}`, p);
  return rows.map(({ hit, meta_hit, ...d }) => ({ ...d, nameMatch: meta_hit, snippet: hit ? snippetOf(hit.text, tokens) : '', where: hit ? { page: hit.page_no, label: hit.label } : null }));
}
const documentsProvider: SearchProvider = { name: 'documents', label: 'مستندات الأرشيف', permission: 'archive.view', async search(emp, query) {
  return (await searchDocuments(emp, query)).map((d: any) => ({ source: 'documents', id: d.id, title: d.title || d.name, subtitle: `${d.archive_no} · ${d.name}`, snippet: d.snippet, where: d.where, score: d.nameMatch ? 2 : 1, ref: { section: 'archive', documentId: d.id, folderId: d.folder_id } }));
} };

// ------------------------------------------------------------------------------------------------ other sections (metadata only, each guarded by its own permission)
function simpleProvider(name: string, label: string, permission: string, table: string, idCol: string, cols: string[], titleCol: string, subCol: string, section: string): SearchProvider {
  return { name, label, permission, async search(_emp, query) {
    const tokens = tokensOf(query.q); if (!tokens.length) return [];
    const hay = normSql(cols.map((c) => `coalesce(${c}::text,'')`).join(` || ' ' || `));
    const rows = await q<any>(`SELECT ${idCol} AS id, ${titleCol} AS title, ${subCol} AS sub FROM ${table} WHERE ${hay} ILIKE ALL($1) LIMIT ${Math.min(query.limit ?? 50, 100)}`, [likes(tokens)]);
    return rows.map((r) => ({ source: name, id: r.id, title: String(r.title ?? ''), subtitle: String(r.sub ?? ''), score: 1, ref: { section, id: r.id } }));
  } };
}
const providers = new Map<string, SearchProvider>();
export const registerSearchProvider = (p: SearchProvider) => { providers.set(p.name, p); };
for (const p of [documentsProvider,
  simpleProvider('citizens', 'المواطنون', 'citizens.view', 'citizens', 'id', ['full_name', 'national_id', 'phone', 'registration_number'], 'full_name', 'registration_number', 'citizens'),
  simpleProvider('requests', 'الطلبات', 'requests.view', 'requests', 'id', ['request_number', 'title', 'citizen_name', 'sader_number', 'wared_number'], 'title', 'request_number', 'requests'),
  simpleProvider('ministries', 'الوزارات والجهات', 'ministries.view', 'ministries', 'id', ['name', 'code'], 'name', 'code', 'ministries')]) registerSearchProvider(p);

export const listSearchSources = (emp: Emp) => [...providers.values()].filter((p) => hasPermission(emp, p.permission)).map((p) => ({ name: p.name, label: p.label }));
/** Unified search: only providers the user is allowed to use run; a failing provider never breaks the others. */
export async function searchAll(emp: Emp, query: SearchQuery & { sources?: string[] }) {
  const allowed = [...providers.values()].filter((p) => hasPermission(emp, p.permission) && (!query.sources?.length || query.sources.includes(p.name)));
  const out: Record<string, { label: string; hits: SearchHit[]; error?: string }> = {};
  await Promise.all(allowed.map(async (p) => { try { out[p.name] = { label: p.label, hits: await p.search(emp, query) }; } catch (e: any) { out[p.name] = { label: p.label, hits: [], error: 'تعذر البحث في هذا المصدر' }; console.warn(`[search] ${p.name}:`, e?.message); } }));
  return { query: query.q, tokens: tokensOf(query.q), sources: out, total: Object.values(out).reduce((n, s) => n + s.hits.length, 0) };
}
