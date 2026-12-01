import React, { useCallback, useEffect, useState } from 'react';
import { CONF_LABELS, DmsDoc, dms } from './dmsApi';
import { useToast } from '../../../context/ToastContext';

interface Sug { title: string; docType: string; ministryName: string; ministryId: string | null; docDate: string | null; issueNo: string; keywords: string[]; category: string; confidentiality: number; requestNumber: string | null; citizenName: string | null; summary: string; reasons: string[] }
interface Row extends DmsDoc { suggestion: Sug; confidence: number }

export function ClassifyReview({ onChanged }: { onChanged: () => void }) {
  const { showToast } = useToast();
  const [rows, setRows] = useState<Row[]>([]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [edits, setEdits] = useState<Record<string, Partial<Sug>>>({});
  const [min, setMin] = useState(0.5);
  const load = useCallback(async () => { try { setRows((await dms.get<{ items: Row[] }>('classifications')).items); } catch (e) { showToast(e instanceof Error ? e.message : 'تعذر التحميل', 'error'); } }, [showToast]);
  useEffect(() => { void load(); }, [load]);
  const run = async (kind: 'apply' | 'reject', ids: string[]) => { if (!ids.length) return; try { const r = await dms.post<{ applied?: number }>(`classifications/${kind}`, { ids, overrides: edits }); showToast(kind === 'apply' ? `تم اعتماد ${r.applied} مستند (بدون نقل أي ملف)` : 'تم الرفض', 'success'); setSel(new Set()); await load(); onChanged(); } catch (e) { showToast(e instanceof Error ? e.message : 'تعذر التنفيذ', 'error'); } };
  const eff = (r: Row): Sug => ({ ...r.suggestion, ...(edits[r.id] ?? {}) });
  const set = (id: string, patch: Partial<Sug>) => setEdits({ ...edits, [id]: { ...(edits[id] ?? {}), ...patch } });
  return (
    <div className="space-y-3">
      <div className="dms-panel p-3 flex flex-wrap gap-2 items-center text-[13px]">
        <b>التصنيف الذكي المحلي</b><span className="dms-muted">اقتراحات من محتوى المستند فقط، ولا ينتقل أي ملف ولا يتغير تصنيفه إلا باعتمادك. لا تُرسل بيانات لأي خدمة خارجية.</span>
        <span className="flex-1" />
        <label className="flex items-center gap-1">الثقة ≥ <select className="dms-input" style={{ width: 80 }} value={min} onChange={(e) => setMin(Number(e.target.value))}>{[0, 0.33, 0.5, 0.67, 0.83].map((v) => <option key={v} value={v}>{Math.round(v * 100)}%</option>)}</select></label>
        <button className="dms-btn" onClick={() => setSel(new Set(rows.filter((r) => r.confidence >= min).map((r) => r.id)))}>تحديد المطابقة للنسبة</button>
        <button className="dms-btn dms-btn-primary" disabled={!sel.size} onClick={() => void run('apply', [...sel])}>اعتماد المحدد ({sel.size})</button>
        <button className="dms-btn dms-btn-danger" disabled={!sel.size} onClick={() => void run('reject', [...sel])}>رفض المحدد</button>
      </div>
      {rows.length === 0 && <div className="dms-panel p-8 text-center dms-muted">لا توجد اقتراحات قيد المراجعة. تظهر الاقتراحات تلقائياً بعد فهرسة المستندات.</div>}
      {rows.map((r) => { const e = eff(r); return (
        <div key={r.id} className="dms-panel p-3 text-[13px]">
          <div className="flex items-center gap-2"><input type="checkbox" aria-label="تحديد" checked={sel.has(r.id)} onChange={(ev) => { const n = new Set(sel); ev.target.checked ? n.add(r.id) : n.delete(r.id); setSel(n); }} />
            <b className="flex-1 truncate" dir="auto">{r.name}</b><span className="dms-chip">ثقة {Math.round(r.confidence * 100)}%</span></div>
          <div className="grid gap-2 mt-2" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))' }}>
            <label className="text-[12px] dms-muted">العنوان<input className="dms-input" value={e.title} onChange={(ev) => set(r.id, { title: ev.target.value })} /></label>
            <label className="text-[12px] dms-muted">النوع / التصنيف<input className="dms-input" value={e.docType} onChange={(ev) => set(r.id, { docType: ev.target.value, category: ev.target.value })} /></label>
            <label className="text-[12px] dms-muted">التاريخ<input type="date" className="dms-input" value={e.docDate ?? ''} onChange={(ev) => set(r.id, { docDate: ev.target.value || null })} /></label>
            <label className="text-[12px] dms-muted">رقم الصادر/الوارد<input className="dms-input" value={e.issueNo} onChange={(ev) => set(r.id, { issueNo: ev.target.value })} /></label>
            <label className="text-[12px] dms-muted">السرية المقترحة<select className="dms-input" value={e.confidentiality} onChange={(ev) => set(r.id, { confidentiality: Number(ev.target.value) })}>{CONF_LABELS.map((l, i) => <option key={l} value={i}>{l}</option>)}</select></label>
            <label className="text-[12px] dms-muted">الكلمات المفتاحية<input className="dms-input" value={e.keywords.join('، ')} onChange={(ev) => set(r.id, { keywords: ev.target.value.split(/[,،]/).map((k) => k.trim()).filter(Boolean) })} /></label>
          </div>
          <div className="flex flex-wrap gap-1 mt-2">{r.suggestion.ministryName && <span className="dms-chip">الجهة: {r.suggestion.ministryName}</span>}{r.suggestion.requestNumber && <span className="dms-chip">طلب {r.suggestion.requestNumber}</span>}{r.suggestion.citizenName && <span className="dms-chip">مواطن: {r.suggestion.citizenName}</span>}</div>
          {r.suggestion.summary && <div className="dms-muted text-[12px] mt-2" dir="auto">الملخص: {r.suggestion.summary}</div>}
          <div className="flex gap-2 mt-2"><button className="dms-btn dms-btn-primary" onClick={() => void run('apply', [r.id])}>اعتماد</button><button className="dms-btn" onClick={() => void run('reject', [r.id])}>رفض</button></div>
        </div>); })}
    </div>
  );
}
