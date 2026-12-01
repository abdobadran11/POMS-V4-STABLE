import React, { useEffect, useMemo, useState } from 'react';
import { Folder, Plus, X } from 'lucide-react';
import { TreeFolder, dms } from './dmsApi';
import { useToast } from '../../../context/ToastContext';

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children?: React.ReactNode; wide?: boolean }) {
  useEffect(() => { if (!open) return; const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="dms-modal" onClick={onClose}>
      <div className="dms-panel p-4 w-full max-h-[90vh] overflow-auto" style={{ maxWidth: wide ? 760 : 420 }} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center mb-3"><h3 className="font-bold flex-1">{title}</h3><button className="dms-btn" aria-label="إغلاق" onClick={onClose}><X size={14} /></button></div>
        {children}
      </div>
    </div>
  );
}

export function PromptDialog({ title, label, initial = '', onOk, onClose }: { title: string; label: string; initial?: string; onOk: (v: string) => void; onClose: () => void }) {
  const [v, setV] = useState(initial);
  return (
    <Modal open onClose={onClose} title={title}>
      <form onSubmit={(e) => { e.preventDefault(); if (v.trim()) onOk(v.trim()); }}>
        <label className="text-[13px] dms-muted">{label}</label>
        <input className="dms-input mt-1" autoFocus value={v} onChange={(e) => setV(e.target.value)} onFocus={(e) => e.target.select()} maxLength={200} />
        <div className="flex gap-2 mt-4 justify-end"><button type="button" className="dms-btn" onClick={onClose}>إلغاء</button><button type="submit" className="dms-btn dms-btn-primary" disabled={!v.trim()}>موافق</button></div>
      </form>
    </Modal>
  );
}

export function FolderPicker({ tree, title, onPick, onClose }: { tree: TreeFolder[]; title: string; onPick: (id: string | null) => void; onClose: () => void }) {
  const [cur, setCur] = useState<string | null>(null);
  const byParent = useMemo(() => { const m = new Map<string | null, TreeFolder[]>(); for (const f of tree) m.set(f.parent_id, [...(m.get(f.parent_id) ?? []), f]); return m; }, [tree]);
  const node = (f: TreeFolder, d: number): React.ReactNode => (
    <div key={f.id}><div className={`dms-item flex items-center gap-1 py-1 text-[13px] cursor-pointer ${cur === f.id ? 'sel' : ''}`} style={{ paddingInlineStart: 6 + d * 16 }} onClick={() => setCur(f.id)}><Folder size={14} className="text-[var(--d-gold)]" />{f.name}</div>{(byParent.get(f.id) ?? []).map((k) => node(k, d + 1))}</div>);
  return (
    <Modal open onClose={onClose} title={title}>
      <div className="dms-panel p-1 overflow-auto" style={{ maxHeight: 320 }}>
        <div className={`dms-item flex items-center gap-1 py-1 px-1.5 text-[13px] cursor-pointer ${cur === null ? 'sel' : ''}`} onClick={() => setCur(null)}><Folder size={14} />الأرشيف (الجذر)</div>
        {(byParent.get(null) ?? []).map((f) => node(f, 1))}
      </div>
      <div className="flex gap-2 mt-4 justify-end"><button className="dms-btn" onClick={onClose}>إلغاء</button><button className="dms-btn dms-btn-primary" onClick={() => onPick(cur)}>اختيار</button></div>
    </Modal>
  );
}

interface AclEntry { subjectType: 'role' | 'user'; subject: string; level: 'view' | 'edit' }
export function AclDialog({ folderId, name, onClose }: { folderId: string; name: string; onClose: () => void }) {
  const { showToast } = useToast();
  const [entries, setEntries] = useState<AclEntry[]>([]);
  const [type, setType] = useState<'role' | 'user'>('role');
  const [subject, setSubject] = useState('');
  const [level, setLevel] = useState<'view' | 'edit'>('view');
  useEffect(() => { void dms.get<{ entries: { subject_type: 'role' | 'user'; subject: string; level: 'view' | 'edit' }[] }>(`acl?folderId=${folderId}`).then((r) => setEntries(r.entries.map((e) => ({ subjectType: e.subject_type, subject: e.subject, level: e.level })))).catch(() => undefined); }, [folderId]);
  const save = async () => { try { await dms.put('acl', { folderId, entries }); showToast('تم حفظ الصلاحيات', 'success'); onClose(); } catch (e) { showToast(e instanceof Error ? e.message : 'تعذر الحفظ', 'error'); } };
  return (
    <Modal open onClose={onClose} title={`صلاحيات المجلد: ${name}`}>
      <p className="text-[12px] dms-muted mb-2">عند إضافة أي قاعدة يصبح المجلد (وما بداخله) مقصوراً على المذكورين فقط، ومدير الأرشيف يرى الكل. بدون قواعد: يتبع المجلد صلاحيات الأرشيف العامة.</p>
      {entries.map((e, i) => (
        <div key={i} className="flex items-center gap-2 py-1 text-[13px]"><span className="dms-chip">{e.subjectType === 'role' ? 'دور' : 'مستخدم'}</span><span className="flex-1 truncate" dir="ltr">{e.subject}</span>
          <select className="dms-input" style={{ width: 90 }} value={e.level} onChange={(ev) => setEntries(entries.map((x, j) => (j === i ? { ...x, level: ev.target.value as 'view' | 'edit' } : x)))}><option value="view">اطلاع</option><option value="edit">تعديل</option></select>
          <button className="dms-btn" aria-label="حذف" onClick={() => setEntries(entries.filter((_, j) => j !== i))}><X size={13} /></button></div>))}
      <div className="flex gap-2 mt-3">
        <select className="dms-input" style={{ width: 90 }} value={type} onChange={(e) => setType(e.target.value as 'role' | 'user')}><option value="role">دور</option><option value="user">مستخدم (uid)</option></select>
        <input className="dms-input" dir="ltr" placeholder={type === 'role' ? 'employee / manager …' : 'معرّف المستخدم'} value={subject} onChange={(e) => setSubject(e.target.value)} />
        <select className="dms-input" style={{ width: 90 }} value={level} onChange={(e) => setLevel(e.target.value as 'view' | 'edit')}><option value="view">اطلاع</option><option value="edit">تعديل</option></select>
        <button className="dms-btn" onClick={() => { if (subject.trim()) { setEntries([...entries, { subjectType: type, subject: subject.trim(), level }]); setSubject(''); } }}><Plus size={14} /></button>
      </div>
      <div className="flex gap-2 mt-4 justify-end"><button className="dms-btn" onClick={onClose}>إلغاء</button><button className="dms-btn dms-btn-primary" onClick={() => void save()}>حفظ</button></div>
    </Modal>
  );
}
