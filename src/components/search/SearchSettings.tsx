import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api';
import { useToast } from '../../context/ToastContext';

interface S { voice_enabled: boolean; language: string; model: string; max_seconds: number; max_concurrent: number; rate_per_min: number; disabled_sources: string[] }
interface Admin { engine: boolean; modelDir: string; models: { file: string; sizeMb: number; label: string; note: string }[]; selected: string; recommend: string; stats: { runs: number; failures: number; lastMs: number; lastRssMb: number; peakRssMb: number; active: number; load1: number; cpus: number; serverRssMb: number; busy429: number } }
const SOURCES: [string, string][] = [['citizens', 'المواطنون'], ['requests', 'الطلبات والشكاوى'], ['correspondence', 'الصادر والوارد'], ['ministries', 'الوزارات والجهات'], ['letters', 'الخطابات'], ['documents', 'مستندات الأرشيف'], ['folders', 'مجلدات الأرشيف'], ['archive_legacy', 'الأرشيف التقليدي'], ['employees', 'الموظفون'], ['secretariats', 'الأمانات'], ['chats', 'المحادثات'], ['notifications', 'الإشعارات والمهام'], ['audit', 'سجل التدقيق'], ['pages', 'الصفحات والتقارير']];

/** Admin screen of the global search: voice on/off, language, local model (size + status), limits, sources, live resource use and index state. */
export function SearchSettings() {
  const { showToast } = useToast(); const [s, setS] = useState<S | null>(null); const [a, setA] = useState<Admin | null>(null); const [idx, setIdx] = useState<{ docsPending: number; docsFailed: number; queued: number } | null>(null); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const [x, y] = await Promise.all([apiRequest<{ settings: S }>('/api/search/settings'), apiRequest<Admin>('/api/voice/admin')]); setS(x.settings); setA(y);
    try { const q = await apiRequest<{ jobs: { status: string; n: number }[]; failed: unknown[] }>('/api/dms/queue'); const n = (st: string) => q.jobs.find((j) => j.status === st)?.n ?? 0; setIdx({ docsPending: n('queued') + n('running'), docsFailed: q.failed.length, queued: n('queued') }); } catch { setIdx(null); }
  }, []);
  useEffect(() => { void load().catch(() => undefined); const t = setInterval(() => void load().catch(() => undefined), 10000); return () => clearInterval(t); }, [load]);
  if (!s || !a) return null;
  const save = async (patch: Record<string, unknown>) => { setBusy(true); try { const r = await apiRequest<{ settings: S }>('/api/search/settings', { method: 'PUT', body: JSON.stringify(patch) }); setS(r.settings); showToast('تم حفظ إعدادات البحث', 'success'); } catch (e) { showToast(e instanceof Error ? e.message : 'تعذر الحفظ', 'error'); } finally { setBusy(false); } };
  const reindex = async () => { if (!window.confirm('إعادة بناء فهرس مستندات الأرشيف (النص وOCR) في الخلفية. متابعة؟')) return; setBusy(true); try { const r = await apiRequest<{ queued: number }>('/api/dms/reindex', { method: 'POST', body: JSON.stringify({}) }); showToast(`جُدولت إعادة فهرسة ${r.queued} مستند`, 'success'); void load(); } catch (e) { showToast(e instanceof Error ? e.message : 'تعذر التنفيذ', 'error'); } finally { setBusy(false); } };
  return (
    <div className="bg-ui-surface border border-ui-border rounded-ui-md p-6 lg:col-span-2" aria-label="إعدادات البحث">
      <h2 className="text-base font-bold text-ui-link border-b border-ui-border pb-3 mb-4">البحث الشامل والبحث الصوتي</h2>
      <div className="grid gap-4 md:grid-cols-2 text-xs">
        <div className="space-y-3">
          <label className="flex items-center gap-2"><input type="checkbox" checked={s.voice_enabled} disabled={busy} onChange={(e) => void save({ voiceEnabled: e.target.checked })} /><b>تشغيل البحث الصوتي</b> <span className="text-ui-muted">(يعمل محلياً على الخادم، دون إنترنت، ولا يُحتفظ بالتسجيلات)</span></label>
          <label className="block">لغة التعرف على الصوت<select className="w-full border rounded-ui-sm p-2 mt-1" value={s.language} onChange={(e) => void save({ language: e.target.value })}><option value="ar">العربية (تشمل اللهجة المصرية)</option><option value="en">English</option><option value="auto">تلقائي</option></select></label>
          <label className="block">النموذج المحلي<select className="w-full border rounded-ui-sm p-2 mt-1" value={s.model || a.selected} onChange={(e) => void save({ model: e.target.value })}>{a.models.map((m) => <option key={m.file} value={m.file}>{m.label} — {m.sizeMb} MB</option>)}{!a.models.length && <option>لا توجد نماذج</option>}</select></label>
          <div className="text-ui-muted">{a.engine ? 'محرك whisper.cpp: مثبت' : 'محرك whisper.cpp: غير مثبت'} · {a.models.length ? a.models.map((m) => `${m.label}: ${m.note}`).join(' · ') : 'ثبّت نموذجاً بـ tools/voice/install.sh'}<br />{a.recommend}</div>
          <div className="grid grid-cols-3 gap-2">
            <label>أقصى مدة تسجيل (ث)<input type="number" min={3} max={60} className="w-full border rounded-ui-sm p-2 mt-1" defaultValue={s.max_seconds} onBlur={(e) => void save({ maxSeconds: Number(e.target.value) })} /></label>
            <label>طلبات صوت متزامنة<input type="number" min={1} max={8} className="w-full border rounded-ui-sm p-2 mt-1" defaultValue={s.max_concurrent} onBlur={(e) => void save({ maxConcurrent: Number(e.target.value) })} /></label>
            <label>حد الطلبات/دقيقة<input type="number" min={1} max={300} className="w-full border rounded-ui-sm p-2 mt-1" defaultValue={s.rate_per_min} onBlur={(e) => void save({ ratePerMin: Number(e.target.value) })} /></label>
          </div>
        </div>
        <div className="space-y-3">
          <div><b>الأقسام المتاحة للبحث</b><div className="grid grid-cols-2 gap-1 mt-1">{SOURCES.map(([k, l]) => <label key={k} className="flex items-center gap-1"><input type="checkbox" checked={!s.disabled_sources.includes(k)} disabled={busy} onChange={(e) => void save({ disabledSources: e.target.checked ? s.disabled_sources.filter((x) => x !== k) : [...s.disabled_sources, k] })} />{l}</label>)}</div><div className="text-ui-muted mt-1">القسم المتاح يظل خاضعاً لصلاحيات كل مستخدم.</div></div>
          <div className="rounded-ui-sm bg-ui-surface-2 p-3 space-y-1"><b>استهلاك الموارد</b>
            <div>الخادم: ذاكرة {a.stats.serverRssMb} MB · حمل المعالج {a.stats.load1.toFixed(2)} ({a.stats.cpus} أنوية)</div>
            <div>الصوت: {a.stats.runs} عملية · آخر زمن {a.stats.lastMs} م.ث · ذاكرة آخر تشغيل {a.stats.lastRssMb} MB · الذروة {a.stats.peakRssMb} MB · نشطة الآن {a.stats.active} · مرفوضة لانشغال المحرك {a.stats.busy429} · فشل {a.stats.failures}</div></div>
          <div className="rounded-ui-sm bg-ui-surface-2 p-3 space-y-1"><b>الفهرسة</b>
            <div>{idx ? `مستندات قيد الفهرسة: ${idx.docsPending} · فاشلة: ${idx.docsFailed}` : 'حالة الفهرسة غير متاحة (تحتاج صلاحية الأرشيف)'}</div>
            <div className="text-ui-muted">بقية الأقسام تُبحث مباشرة من قاعدة البيانات بفهارس pg_trgm، ومستندات الأرشيف بفهرسها الحالي دون تكرار.</div>
            <button type="button" disabled={busy} onClick={() => void reindex()} className="px-3 py-1.5 rounded-ui-sm bg-ui-brand text-ui-on-brand font-semibold">إعادة بناء فهرس الأرشيف</button></div>
        </div>
      </div>
    </div>
  );
}
