import React, { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Input, Select } from '../../../ui';
import { TreeFolder, dms, fmtBytes, fmtDateTime } from './dmsApi';
import { FolderPicker } from './dialogs';
import { useToast } from '../../../context/ToastContext';

interface Settings { max_file_mb: number; blocked_extensions: string[]; watch_enabled: boolean; watch_dir: string; watch_folder_id: string | null; watermark_min_level: number; index_pause_ms: number; ocr_enabled: boolean }
interface Queue { jobs: { status: string; n: number }[]; failed: { id: string; name: string; archive_no: string; index_error: string }[] }
interface Integrity { checked: number; missing: string[]; corrupt: string[]; missingDocs: { id: string; name: string; archive_no: string }[]; corruptDocs: { id: string; name: string; archive_no: string }[]; at: string }

export function AdminPanel() {
  const { showToast } = useToast();
  const [st, setSt] = useState<Settings | null>(null);
  const [root, setRoot] = useState('');
  const [queue, setQueue] = useState<Queue | null>(null);
  const [integ, setInteg] = useState<Integrity | null>(null);
  const [target, setTarget] = useState('');
  const [tree, setTree] = useState<TreeFolder[]>([]);
  const [picker, setPicker] = useState(false);
  const [busy, setBusy] = useState('');
  const load = useCallback(async () => {
    const [s, q, t] = await Promise.all([dms.get<{ settings: Settings; storageRoot: string }>('settings'), dms.get<Queue>('queue'), dms.get<{ folders: TreeFolder[] }>('tree')]);
    setSt(s.settings); setRoot(s.storageRoot); setQueue(q); setTree(t.folders);
  }, []);
  useEffect(() => { void load().catch((e) => showToast(e.message, 'error')); const t = setInterval(() => void dms.get<Queue>('queue').then(setQueue).catch(() => undefined), 8000); return () => clearInterval(t); }, [load, showToast]);
  const run = async (label: string, fn: () => Promise<void>) => { setBusy(label); try { await fn(); } catch (e) { showToast(e instanceof Error ? e.message : 'تعذر التنفيذ', 'error'); } finally { setBusy(''); } };
  if (!st) return <div className="p-6 text-ui-muted">جارٍ التحميل…</div>;
  const set = (patch: Partial<Settings>) => setSt({ ...st, ...patch });
  const saveSettings = () => run('save', async () => { await dms.put('settings', { maxFileMb: st.max_file_mb, blockedExtensions: st.blocked_extensions, watchEnabled: st.watch_enabled, watchDir: st.watch_dir, watchFolderId: st.watch_folder_id, watermarkMinLevel: st.watermark_min_level, indexPauseMs: st.index_pause_ms, ocrEnabled: st.ocr_enabled }); showToast('تم حفظ الإعدادات', 'success'); });
  const q = (s: string) => queue?.jobs.find((j) => j.status === s)?.n ?? 0;
  return (
    <div className="space-y-3 text-[13px]" aria-label="إدارة الأرشيف">
      <div className="rounded-ui-md border border-ui-border bg-ui-surface p-3">
        <b>الإعدادات</b>
        <div className="grid gap-2 mt-2" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))' }}>
          <label className="text-[12px] text-ui-muted">أقصى حجم للملف (م.ب)<Input type="number" min={1} value={st.max_file_mb} onChange={(e) => set({ max_file_mb: Number(e.target.value) })} /></label>
          <label className="text-[12px] text-ui-muted">فاصل المعالجة بين الملفات (م.ث) — لحماية أداء الموظفين<Input type="number" min={0} max={10000} value={st.index_pause_ms} onChange={(e) => set({ index_pause_ms: Number(e.target.value) })} /></label>
          <label className="text-[12px] text-ui-muted">علامة مائية من درجة السرية<Select value={st.watermark_min_level} onChange={(e) => set({ watermark_min_level: Number(e.target.value) })}><option value={0}>كل المستندات</option><option value={1}>داخلي فأعلى</option><option value={2}>سري فأعلى</option><option value={3}>سري للغاية فقط</option><option value={4}>بدون علامة</option></Select></label>
          <label className="text-[12px] text-ui-muted">الأنواع الممنوعة (مفصولة بفاصلة)<Input dir="ltr" value={st.blocked_extensions.join(',')} onChange={(e) => set({ blocked_extensions: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} /></label>
        </div>
        <label className="flex items-center gap-2 mt-2"><input type="checkbox" checked={st.ocr_enabled} onChange={(e) => set({ ocr_enabled: e.target.checked })} />تفعيل OCR للصور (عربي + إنجليزي) — يستهلك معالجاً أكثر</label>
        <div className="mt-3 rounded-ui-md border border-ui-border bg-ui-surface p-2"><label className="flex items-center gap-2"><input type="checkbox" checked={st.watch_enabled} onChange={(e) => set({ watch_enabled: e.target.checked })} /><b>مجلد استيراد تلقائي (مراقبة)</b></label>
          <div className="grid gap-2 mt-2" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))' }}>
            <label className="text-[12px] text-ui-muted">مسار المجلد على جهاز الخادم<Input dir="ltr" placeholder="C:\Scans\Inbox أو /srv/scans" value={st.watch_dir} onChange={(e) => set({ watch_dir: e.target.value })} /></label>
            <label className="text-[12px] text-ui-muted">مجلد الأرشيف المستقبِل<Button variant="secondary" size="sm" className="w-full" onClick={() => setPicker(true)}>{st.watch_folder_id ? tree.find((f) => f.id === st.watch_folder_id)?.name ?? 'مجلد' : 'الجذر'}</Button></label></div>
          <div className="text-[11px] text-ui-muted mt-1">كل ملف جديد يُنسخ للأرشيف دون حذف الأصل أو تحريكه، ويُفحص كل 15 ثانية. الملفات التي ما زالت تُكتب تُؤجَّل.</div></div>
        <div className="mt-3"><Button variant="primary" size="sm" disabled={busy === 'save'} onClick={() => void saveSettings()}>حفظ الإعدادات</Button></div>
      </div>

      <div className="rounded-ui-md border border-ui-border bg-ui-surface p-3"><b>طابور المعالجة</b>
        <div className="flex flex-wrap gap-2 mt-2"><Badge>في الانتظار {q('queued')}</Badge><Badge>قيد التنفيذ {q('running')}</Badge><Badge>تم {q('done')}</Badge><Badge>فشل {q('failed')}</Badge></div>
        <div className="flex gap-2 mt-2"><Button variant="secondary" size="sm" onClick={() => void run('re', async () => { const r = await dms.post<{ queued: number }>('reindex', {}); showToast(`جُدولت إعادة فهرسة ${r.queued} مستند`, 'success'); await load(); })}>إعادة فهرسة الأرشيف كله</Button>
          <Button variant="secondary" size="sm" onClick={() => void run('rf', async () => { const r = await dms.post<{ queued: number }>('reindex', { mode: 'failed' }); showToast(`أُعيدت جدولة ${r.queued} مستند فاشل`, 'success'); await load(); })}>إعادة محاولة الفاشلة</Button></div>
        {queue && queue.failed.length > 0 && <div className="mt-2 max-h-40 overflow-auto">{queue.failed.map((f) => <div key={f.id} className="flex gap-2 py-0.5 text-[12px]"><span className="text-ui-muted">{f.archive_no}</span><span className="flex-1 truncate" dir="auto">{f.name}</span><span style={{ color: 'var(--ui-danger)' }}>{f.index_error}</span></div>)}</div>}</div>

      <div className="rounded-ui-md border border-ui-border bg-ui-surface p-3"><b>سلامة الملفات</b>
        <div className="mt-2"><Button variant="secondary" size="sm" disabled={busy === 'int'} onClick={() => void run('int', async () => setInteg(await dms.post<Integrity>('integrity', { deep: true })))}>{busy === 'int' ? 'جارٍ الفحص…' : 'فحص الملفات التالفة والمفقودة'}</Button></div>
        {integ && <div className="mt-2 text-[12px]"><div>تم فحص {integ.checked} ملف فعلي في {fmtDateTime(integ.at)}: <b style={{ color: integ.missing.length + integ.corrupt.length ? 'var(--ui-danger)' : 'var(--ui-success)' }}>{integ.missing.length} مفقود · {integ.corrupt.length} تالف</b></div>
          {[...integ.missingDocs.map((d) => ({ ...d, why: 'مفقود' })), ...integ.corruptDocs.map((d) => ({ ...d, why: 'تالف' }))].map((d) => <div key={d.id + d.why} className="flex gap-2" dir="auto"><span className="text-ui-muted">{d.archive_no}</span><span>{d.name}</span><span style={{ color: 'var(--ui-danger)' }}>{d.why}</span></div>)}</div>}</div>

      <div className="rounded-ui-md border border-ui-border bg-ui-surface p-3"><b>مكان التخزين</b><div className="text-[12px] text-ui-muted mt-1" dir="ltr">{root}</div>
        <div className="flex gap-2 mt-2"><Input dir="ltr" placeholder="مسار القرص الجديد، مثل D:\POMS-Archive أو /mnt/disk2/poms" value={target} onChange={(e) => setTarget(e.target.value)} />
          <Button variant="secondary" size="sm" disabled={!target.trim() || busy === 'mig'} onClick={() => { if (window.confirm('سيتم نسخ كل الملفات إلى المكان الجديد مع التحقق من كل ملف، ثم التحويل إليه. النسخة القديمة تبقى كما هي. متابعة؟')) void run('mig', async () => { const r = await dms.post<{ copied: number; target: string }>('storage/migrate', { targetDir: target.trim() }); showToast(`تم نقل ${r.copied} ملف والتحقق منها`, 'success'); await load(); }); }}>{busy === 'mig' ? 'جارٍ النقل…' : 'نقل مع التحقق'}</Button></div></div>
      {picker && <FolderPicker tree={tree} title="مجلد الاستيراد التلقائي" onClose={() => setPicker(false)} onPick={(id) => { set({ watch_folder_id: id }); setPicker(false); }} />}
      <div className="text-[11px] text-ui-muted">حجم الحد الأقصى الحالي {fmtBytes(st.max_file_mb * 1048576)}.</div>
    </div>
  );
}
