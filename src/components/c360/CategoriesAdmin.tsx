import React, { useState } from 'react';
import { api, useLoad, useNotify } from './ui';

export interface CatOpt { id: string; value: string; label: string; active: boolean; meta?: { min?: number; max?: number } }
export interface CatDef { id: string; key: string; label: string; kind: 'single' | 'multi' | 'text' | 'number' | 'date'; group_name: string; builtin: boolean; required: boolean; active: boolean; sensitive: boolean; view_perm: string; edit_perm: string; in_filters: boolean; in_stats: boolean; derived: string; options: CatOpt[]; usage: number; canEdit: boolean }
const KINDS: [string, string][] = [['single', 'اختيار واحد'], ['multi', 'اختيارات متعددة'], ['text', 'نص'], ['number', 'رقم'], ['date', 'تاريخ']];

/** Settings screen for classifications: add categories / custom fields, edit options, required/optional, order, enable/disable, view/edit permissions. No code change needed for any of it. */
export function CategoriesAdmin({ onChanged }: { onChanged: () => void }) {
  const { data, reload } = useLoad<{ categories: CatDef[] }>('/api/c360/categories?all=1'); const n = useNotify();
  const [form, setForm] = useState({ label: '', kind: 'single', group: '', required: false, sensitive: false, viewPerm: '', editPerm: '' }); const [optText, setOptText] = useState<Record<string, string>>({});
  const run = async (fn: () => Promise<unknown>, msg = 'تم الحفظ') => { try { await fn(); n.ok(msg); reload(); onChanged(); } catch (e) { n.bad(e); } };
  const move = (i: number, d: number) => { const ids = data!.categories.map((c) => c.id); const j = i + d; if (j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j], ids[i]]; void run(() => api('/api/c360/categories/reorder', 'POST', { ids }), 'تم الترتيب'); };
  if (!data) return <div className="c3-muted">جارٍ التحميل…</div>;
  return (
    <div data-testid="cat-admin">
      <div className="c3-card" style={{ marginBottom: 12 }}>
        <b>إضافة تصنيف أو حقل مخصص</b>
        <div className="c3-bar" style={{ marginTop: 8 }}>
          <input type="text" placeholder="اسم التصنيف" aria-label="اسم التصنيف" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
          <select aria-label="نوع الحقل" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <input type="text" aria-label="المجموعة (اختياري)" placeholder="المجموعة (اختياري)" value={form.group} onChange={(e) => setForm({ ...form, group: e.target.value })} />
          <label><input type="checkbox" checked={form.required} onChange={(e) => setForm({ ...form, required: e.target.checked })} /> مطلوب</label>
          <label><input type="checkbox" checked={form.sensitive} onChange={(e) => setForm({ ...form, sensitive: e.target.checked })} /> بيانات حساسة</label>
          <input type="text" aria-label="صلاحية الاطلاع (اختياري)" placeholder="صلاحية الاطلاع (اختياري)" value={form.viewPerm} onChange={(e) => setForm({ ...form, viewPerm: e.target.value })} />
          <input type="text" aria-label="صلاحية التعديل (اختياري)" placeholder="صلاحية التعديل (اختياري)" value={form.editPerm} onChange={(e) => setForm({ ...form, editPerm: e.target.value })} />
          <button type="button" className="c3-btn pri" data-testid="cat-add" disabled={!form.label.trim()} onClick={() => void run(async () => { await api('/api/c360/categories', 'POST', form); setForm({ ...form, label: '' }); })}>إضافة</button>
        </div>
        <div className="c3-muted">البيانات الإضافية اختيارية. التصنيف الجديد يظهر تلقائياً في نموذج التسجيل والملف والبحث والفلاتر والإحصائيات (حسب الصلاحيات). مجموعة «الاحتياجات» تظهر في مرحلة الخدمات المطلوبة، والمجموعات الأخرى في مرحلة البيانات الاجتماعية.</div>
      </div>
      {data.categories.map((c, i) => (
        <div key={c.id} className="c3-card" style={{ marginBottom: 10, opacity: c.active ? 1 : 0.6 }} data-testid="cat-row">
          <div className="c3-bar" style={{ marginBottom: 6 }}>
            <b>{c.label}</b> <span className="c3-chip">{KINDS.find((k) => k[0] === c.kind)?.[1]}</span>{c.builtin && <span className="c3-chip">أساسي</span>}{c.sensitive && <span className="c3-chip warn">حساس</span>}{c.derived && <span className="c3-chip">محسوب تلقائياً</span>}<span className="c3-muted">({c.usage} سجل)</span><span style={{ flex: 1 }} />
            <button type="button" className="c3-btn" aria-label="أعلى" onClick={() => move(i, -1)}>▲</button><button type="button" className="c3-btn" aria-label="أسفل" onClick={() => move(i, 1)}>▼</button>
            <label><input type="checkbox" checked={c.active} onChange={(e) => void run(() => api(`/api/c360/categories/${c.id}`, 'PUT', { active: e.target.checked }))} /> مفعّل</label>
            <label><input type="checkbox" checked={c.required} onChange={(e) => void run(() => api(`/api/c360/categories/${c.id}`, 'PUT', { required: e.target.checked }))} /> مطلوب</label>
            <label><input type="checkbox" checked={c.in_filters} onChange={(e) => void run(() => api(`/api/c360/categories/${c.id}`, 'PUT', { inFilters: e.target.checked }))} /> في الفلاتر</label>
            <label><input type="checkbox" checked={c.in_stats} onChange={(e) => void run(() => api(`/api/c360/categories/${c.id}`, 'PUT', { inStats: e.target.checked }))} /> في الإحصائيات</label>
            <button type="button" className="c3-btn bad" disabled={c.builtin || c.usage > 0} title={c.builtin ? 'تصنيف أساسي' : c.usage ? 'مرتبط ببيانات قائمة: عطّله بدلاً من الحذف' : ''} onClick={() => { if (window.confirm('حذف التصنيف؟')) void run(() => api(`/api/c360/categories/${c.id}`, 'DELETE'), 'تم الحذف'); }}>حذف</button>
          </div>
          <div className="c3-bar" style={{ marginBottom: 6 }}>
            <span className="c3-muted">اطلاع:</span><input type="text" defaultValue={c.view_perm} aria-label="الافتراضي" placeholder="الافتراضي" style={{ width: 150 }} onBlur={(e) => { if (e.target.value !== c.view_perm) void run(() => api(`/api/c360/categories/${c.id}`, 'PUT', { viewPerm: e.target.value })); }} />
            <span className="c3-muted">تعديل:</span><input type="text" defaultValue={c.edit_perm} aria-label="الافتراضي" placeholder="الافتراضي" style={{ width: 150 }} onBlur={(e) => { if (e.target.value !== c.edit_perm) void run(() => api(`/api/c360/categories/${c.id}`, 'PUT', { editPerm: e.target.value })); }} />
          </div>
          {(c.kind === 'single' || c.kind === 'multi') && (
            <div>
              {c.options.map((o) => <span key={o.id} className="c3-chip" style={{ opacity: o.active ? 1 : 0.5 }}>{o.label}
                <button type="button" aria-label={o.active ? `تعطيل ${o.label}` : `تفعيل ${o.label}`} style={{ border: 0, background: 'none', cursor: 'pointer' }} onClick={() => void run(() => api(`/api/c360/options/${o.id}`, 'PUT', { active: !o.active }))}>{o.active ? '⏸' : '▶'}</button>
                <button type="button" aria-label={`حذف ${o.label}`} style={{ border: 0, background: 'none', cursor: 'pointer' }} onClick={() => void run(() => api(`/api/c360/options/${o.id}`, 'DELETE'), 'تم الحذف')}>✕</button></span>)}
              {!c.derived && <span className="c3-bar" style={{ display: 'inline-flex', marginTop: 6 }}><input type="text" placeholder="اختيار جديد" aria-label={`اختيار جديد في ${c.label}`} value={optText[c.id] ?? ''} onChange={(e) => setOptText({ ...optText, [c.id]: e.target.value })} /><button type="button" className="c3-btn" disabled={!(optText[c.id] ?? '').trim()} onClick={() => void run(async () => { await api(`/api/c360/categories/${c.id}/options`, 'POST', { label: optText[c.id] }); setOptText({ ...optText, [c.id]: '' }); })}>إضافة اختيار</button></span>}
            </div>)}
        </div>))}
    </div>
  );
}
