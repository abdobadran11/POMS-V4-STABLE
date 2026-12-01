// Voice search endpoints. The browser sends a short 16 kHz mono WAV; the server transcribes it locally and returns TEXT only. The user always sees and can
// edit the text before anything is searched. Voice is for search/view/navigation only (enforced by server/search/nlu.ts, not here).
import express, { type Express, type Response } from 'express';
import type { ChatContext } from '../chat.ts';
import { hasPermission } from '../rbac.ts';
import { getSearchSettings, rateLimited } from '../search/routes.ts';
import type { Emp } from '../dms/store.ts';
import { q } from '../dms/store.ts';
import { postProcess } from './post.ts';
import { BASE_PROMPT_AR, checkWav, listModels, modelDir, resolveModel, sttStats, transcribe, whisperBin } from './stt.ts';

// Local context for the recogniser: the office's own vocabulary (most-used ministries) and the full ministry list for snapping. Cached for 5 minutes; names of citizens are never included.
let ctxCache: { at: number; prompt: string; ministries: string[] } | null = null;
async function voiceContext() {
  if (ctxCache && Date.now() - ctxCache.at < 300000) return ctxCache;
  let top: string[] = []; let all: string[] = [];
  try { top = (await q<{ n: string }>(`SELECT ministry_name AS n FROM requests WHERE coalesce(ministry_name,'') <> '' GROUP BY 1 ORDER BY count(*) DESC LIMIT 6`)).map((r) => r.n); } catch { /* table may be empty */ }
  try { all = (await q<{ name: string }>('SELECT name FROM ministries ORDER BY name LIMIT 600')).map((r) => r.name); } catch { /* none */ }
  if (top.length < 4) top = [...top, ...all.filter((n) => !top.includes(n))].slice(0, 6);
  const prompt = `${BASE_PROMPT_AR} ${top.join('. ')}.`.slice(0, 330);
  ctxCache = { at: Date.now(), prompt, ministries: all }; return ctxCache;
}
export function registerVoiceRoutes(app: Express, ctx: ChatContext) {
  const { requireAuth, requirePerm } = ctx;
  const ah = (fn: (req: any, res: Response) => Promise<unknown>) => ctx.asyncHandler(async (req, res) => { await fn(req, res); });
  const emp = (r: any) => r.employee as Emp;
  app.get('/api/voice/status', requireAuth, ah(async (_req, res) => {
    const st = await getSearchSettings(); const model = resolveModel(st.model);
    res.json({ enabled: st.voice_enabled, available: !!(whisperBin() && model), model, language: st.language, maxSeconds: st.max_seconds, reason: !st.voice_enabled ? 'disabled' : !whisperBin() ? 'engine-missing' : !model ? 'model-missing' : null });
  }));
  app.post('/api/voice/transcribe', requireAuth, express.raw({ type: () => true, limit: '3mb' }), ah(async (req, res) => {
    const st = await getSearchSettings();
    if (!st.voice_enabled) return res.status(403).json({ error: 'البحث الصوتي متوقف من الإدارة. استخدم البحث الكتابي.' });
    if (rateLimited(emp(req).uid, 'voice', st.rate_per_min)) return res.status(429).json({ error: 'طلبات صوتية كثيرة، انتظر قليلاً.' });
    const wav = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0); const info = checkWav(wav, st.max_seconds);
    if (!info.ok) return res.status(400).json({ error: info.error });
    try { const vc = await voiceContext(); const useCtx = st.language !== 'en'; const r = await transcribe(wav, { model: st.model, language: st.language, maxConcurrent: st.max_concurrent, seconds: info.seconds, prompt: useCtx ? vc.prompt : undefined });
      const pp = postProcess(r.text, { ministries: vc.ministries, prompt: useCtx ? vc.prompt : undefined }); res.json({ text: pp.text, raw: pp.raw, changes: pp.changes, ms: r.ms, seconds: Math.round(info.seconds * 10) / 10 }); }
    catch (e: any) {
      const m = e?.message; if (m === 'BUSY') return res.status(429).json({ error: 'محرك الصوت مشغول، حاول بعد لحظات أو اكتب بحثك.' });
      if (m === 'UNAVAILABLE') return res.status(503).json({ error: 'محرك التعرف على الصوت أو النموذج غير مثبت. استخدم البحث الكتابي.' });
      return res.status(500).json({ error: 'تعذر التعرف على الصوت. اكتب بحثك أو أعد المحاولة.' }); // nothing about the audio or text is logged
    }
  }));
  app.get('/api/voice/admin', requireAuth, requirePerm('settings.manage'), ah(async (_req, res) => { // model status/size and resource usage for the admin screen
    const st = await getSearchSettings(); res.json({ engine: !!whisperBin(), modelDir: modelDir(), models: listModels(), selected: resolveModel(st.model), stats: sttStats(), recommend: 'base-q5_1 لأغلب أجهزة المكتب (4 أنوية/8GB)، و small-q5_1 للدقة الأعلى إن توفر معالج أقوى.' });
  }));
  void hasPermission;
}
