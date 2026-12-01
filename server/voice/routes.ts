// Voice search endpoints. The browser sends a short 16 kHz mono WAV; the server transcribes it locally and returns TEXT only. The user always sees and can
// edit the text before anything is searched. Voice is for search/view/navigation only (enforced by server/search/nlu.ts, not here).
import express, { type Express, type Response } from 'express';
import type { ChatContext } from '../chat.ts';
import { hasPermission } from '../rbac.ts';
import { getSearchSettings, rateLimited } from '../search/routes.ts';
import type { Emp } from '../dms/store.ts';
import { checkWav, listModels, modelDir, resolveModel, sttStats, transcribe, whisperBin } from './stt.ts';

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
    try { const r = await transcribe(wav, { model: st.model, language: st.language, maxConcurrent: st.max_concurrent, seconds: info.seconds }); res.json({ text: r.text, ms: r.ms, seconds: Math.round(info.seconds * 10) / 10 }); }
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
