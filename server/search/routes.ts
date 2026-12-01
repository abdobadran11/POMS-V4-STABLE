// Global search REST API: /api/search (results by section), /api/search/suggest, /api/search/interpret (natural-language commands, read-only),
// /api/search/sources and the admin settings. Permissions are enforced inside each provider; the voice endpoints live in server/voice.
import type { Express, Request, Response } from 'express';
import type { ChatContext } from '../chat.ts';
import { hasPermission } from '../rbac.ts';
import { appendAuditPg } from '../pgStore.ts';
import { q, type Emp } from '../dms/store.ts';
import { listSources, searchAll, type SearchRequest } from './engine.ts';
import { interpret } from './nlu.ts';

export interface SearchSettings { voice_enabled: boolean; language: string; model: string; max_seconds: number; max_concurrent: number; rate_per_min: number; disabled_sources: string[] }
let cache: { at: number; v: SearchSettings } | null = null;
export async function getSearchSettings(force = false): Promise<SearchSettings> {
  if (!cache || force || Date.now() - cache.at > 5000) cache = { at: Date.now(), v: (await q<SearchSettings>('SELECT * FROM search_settings WHERE id = 1'))[0] };
  return cache.v;
}
const hits = new Map<string, number[]>();
/** Per-employee sliding-window rate limit (requests per minute from the admin setting). */
export function rateLimited(uid: string, bucket: string, perMin: number): boolean {
  const k = `${bucket}:${uid}`; const now = Date.now(); const arr = (hits.get(k) ?? []).filter((t) => now - t < 60000);
  if (arr.length >= perMin) { hits.set(k, arr); return true; } arr.push(now); hits.set(k, arr); return false;
}
const csv = (v: unknown) => (typeof v === 'string' && v ? v.split(',').map((x) => x.trim()).filter(Boolean) : undefined);
const iso = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : undefined);

export function registerSearchRoutes(app: Express, ctx: ChatContext) {
  const { requireAuth, requirePerm } = ctx;
  const ah = (fn: (req: any, res: Response) => Promise<unknown>) => ctx.asyncHandler(async (req, res) => { await fn(req, res); });
  const emp = (r: Request) => (r as Request & { employee: Emp }).employee;
  const parse = (req: Request): SearchRequest => ({ q: String(req.query.q ?? '').slice(0, 200).trim(), sources: csv(req.query.sources), status: csv(req.query.status), type: csv(req.query.type), direction: req.query.direction ? String(req.query.direction) : undefined, category: req.query.category ? String(req.query.category).slice(0, 120) : undefined,
    ministry: req.query.ministry ? String(req.query.ministry).slice(0, 80) : undefined, from: iso(req.query.from), to: iso(req.query.to), noReply: req.query.noReply === '1', today: req.query.today === '1', browse: req.query.browse === '1',
    limit: Math.min(Math.max(Number(req.query.limit) || 8, 1), 50), offset: Math.min(Math.max(Number(req.query.offset) || 0, 0), 500) });
  const run = async (req: Request, res: Response, r: SearchRequest) => {
    const st = await getSearchSettings();
    if (rateLimited(emp(req).uid, 'search', st.rate_per_min * 6)) return res.status(429).json({ error: 'طلبات بحث كثيرة، انتظر قليلاً.' });
    let aborted = false; res.on('close', () => { if (!res.writableEnded) aborted = true; });
    const out = await searchAll(emp(req), r, { disabled: st.disabled_sources, isAborted: () => aborted });
    if (!aborted) res.json(out);
  };
  app.get('/api/search/sources', requireAuth, ah(async (req, res) => { const st = await getSearchSettings(); res.json({ sources: listSources(emp(req), st.disabled_sources), voice: { enabled: st.voice_enabled && true, maxSeconds: st.max_seconds, language: st.language } }); }));
  app.get('/api/search', requireAuth, ah(async (req, res) => {
    const r = parse(req); if (r.q.length < 2 && !r.browse) return res.status(400).json({ error: 'اكتب حرفين على الأقل للبحث' }); await run(req, res, r);
  }));
  app.get('/api/search/suggest', requireAuth, ah(async (req, res) => { // fast: 3 hits per section
    const r = parse(req); if (r.q.length < 2) return res.json({ sections: {}, total: 0, tokens: [] }); r.limit = 3; r.offset = 0; await run(req, res, r);
  }));
  app.post('/api/search/interpret', requireAuth, ah(async (req, res) => {
    const text = String(req.body?.text ?? '').slice(0, 300); const ms = await q<{ name: string }>('SELECT name FROM ministries');
    const it = interpret(text, { ministries: ms });
    if (it.kind === 'refused') void appendAuditPg({ actorUid: emp(req).uid, actorUsername: emp(req).username, actorName: emp(req).fullName, action: 'رفض أمر بحث غير مسموح', module: 'search', targetType: 'command', targetId: 'refused', details: 'command refused (text not logged)', ipAddress: ctx.getClientIp(req), userAgent: ctx.getUserAgent(req) }).catch(() => undefined);
    if (it.navigate && !hasNavPermission(emp(req), it.navigate)) return res.json({ ...it, kind: 'refused', refusal: 'لا تملك صلاحية فتح هذا القسم.' });
    res.json(it);
  }));
  app.get('/api/search/settings', ...[requireAuth, requirePerm('settings.manage')], ah(async (_req, res) => { res.json({ settings: await getSearchSettings(true) }); }));
  app.put('/api/search/settings', ...[requireAuth, requirePerm('settings.manage')], ah(async (req, res) => {
    const b = req.body ?? {}; const sets: string[] = []; const p: unknown[] = []; const set = (c: string, v: unknown) => { p.push(v); sets.push(`${c} = $${p.length}`); };
    if (typeof b.voiceEnabled === 'boolean') set('voice_enabled', b.voiceEnabled);
    if (['ar', 'en', 'auto'].includes(b.language)) set('language', b.language);
    if (typeof b.model === 'string' && /^[A-Za-z0-9._-]{0,80}$/.test(b.model)) set('model', b.model);
    if (Number.isInteger(b.maxSeconds) && b.maxSeconds >= 3 && b.maxSeconds <= 60) set('max_seconds', b.maxSeconds);
    if (Number.isInteger(b.maxConcurrent) && b.maxConcurrent >= 1 && b.maxConcurrent <= 8) set('max_concurrent', b.maxConcurrent);
    if (Number.isInteger(b.ratePerMin) && b.ratePerMin >= 1 && b.ratePerMin <= 300) set('rate_per_min', b.ratePerMin);
    if (Array.isArray(b.disabledSources)) set('disabled_sources', b.disabledSources.filter((x: unknown) => typeof x === 'string' && /^[a-z_]{2,30}$/.test(x)));
    if (!sets.length) return res.status(400).json({ error: 'لا توجد تعديلات' });
    await q(`UPDATE search_settings SET ${sets.join(', ')}, updated_at = now() WHERE id = 1`, p);
    void appendAuditPg({ actorUid: emp(req).uid, actorUsername: emp(req).username, actorName: emp(req).fullName, action: 'تعديل إعدادات البحث', module: 'search', targetType: 'settings', targetId: 'search', details: Object.keys(b).join(','), ipAddress: ctx.getClientIp(req), userAgent: ctx.getUserAgent(req) }).catch(() => undefined);
    res.json({ settings: await getSearchSettings(true) });
  }));
}
const NAV_PERM: Record<string, string | undefined> = { citizens: 'citizens.view', requests: 'requests.view', ministries: 'ministries.view', archive: 'archive.view', reports: 'reports.view', messenger: 'chat.use', whatsapp: 'whatsapp.view', settings: 'settings.manage', trash: 'trash.restore' };
const hasNavPermission = (e: Emp, section: string) => !NAV_PERM[section] || hasPermission(e, NAV_PERM[section]!);
