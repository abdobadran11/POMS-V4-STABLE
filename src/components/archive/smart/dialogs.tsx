import React, { useEffect, useMemo, useState } from 'react';
import { itemClass } from './explorerStyles';
import { Badge, Button, IconButton, Input, Modal as UiModal, Select } from '../../../ui';
import { Folder, Plus, X } from 'lucide-react';
import { TreeFolder, dms } from './dmsApi';
import { useToast } from '../../../context/ToastContext';

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children?: React.ReactNode; wide?: boolean }) {
  return <UiModal open={open} onClose={onClose} title={title} className={wide ? 'w-[min(100%-2rem,48rem)]' : 'w-[min(100%-2rem,26rem)]'}>{children}</UiModal>;
}

export function PromptDialog({ title, label, initial = '', onOk, onClose }: { title: string; label: string; initial?: string; onOk: (v: string) => void; onClose: () => void }) {
  const [v, setV] = useState(initial);
  return (
    <Modal open onClose={onClose} title={title}>
      <form onSubmit={(e) => { e.preventDefault(); if (v.trim()) onOk(v.trim()); }}>
        <label className="text-[13px] text-ui-muted">{label}</label>
        <Input className="mt-1" autoFocus value={v} onChange={(e) => setV(e.target.value)} onFocus={(e) => e.target.select()} maxLength={200} />
        <div className="flex gap-2 mt-4 justify-end"><Button variant="secondary" size="sm" onClick={onClose}>إلغاء</Button><Button type="submit" variant="primary" size="sm" disabled={!v.trim()}>موافق</Button></div>
      </form>
    </Modal>
  );
}

export function FolderPicker({ tree, title, onPick, onClose }: { tree: TreeFolder[]; title: string; onPick: (id: string | null) => void; onClose: () => void }) {
  const [cur, setCur] = useState<string | null>(null);
  const byParent = useMemo(() => { const m = new Map<string | null, TreeFolder[]>(); for (const f of tree) m.set(f.parent_id, [...(m.get(f.parent_id) ?? []), f]); return m; }, [tree]);
  const node = (f: TreeFolder, d: number): React.ReactNode => (
    <div key={f.id}><div className={`${itemClass(cur === f.id)} flex items-center gap-1 py-1 text-[13px] cursor-pointer`} style={{ paddingInlineStart: 6 + d * 16 }} onClick={() => setCur(f.id)}><Folder size={14} className="text-ui-accent" />{f.name}</div>{(byParent.get(f.id) ?? []).map((k) => node(k, d + 1))}</div>);
  return (
    <Modal open onClose={onClose} title={title}>
      <div className="rounded-ui-md border border-ui-border bg-ui-surface p-1 overflow-auto" style={{ maxHeight: 320 }}>
        <div className={`${itemClass(cur === null)} flex items-center gap-1 py-1 px-1.5 text-[13px] cursor-pointer`} onClick={() => setCur(null)}><Folder size={14} />الأرشيف (الجذر)</div>
        {(byParent.get(null) ?? []).map((f) => node(f, 1))}
      </div>
      <div className="flex gap-2 mt-4 justify-end"><Button variant="secondary" size="sm" onClick={onClose}>إلغاء</Button><Button variant="primary" size="sm" onClick={() => onPick(cur)}>اختيار</Button></div>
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
      <p className="text-[12px] text-ui-muted mb-2">عند إضافة أي قاعدة يصبح المجلد (وما بداخله) مقصوراً على المذكورين فقط، ومدير الأرشيف يرى الكل. بدون قواعد: يتبع المجلد صلاحيات الأرشيف العامة.</p>
      {entries.map((e, i) => (
        <div key={i} className="flex items-center gap-2 py-1 text-[13px]"><Badge>{e.subjectType === 'role' ? 'دور' : 'مستخدم'}</Badge><span className="flex-1 truncate" dir="ltr">{e.subject}</span>
          <Select style={{ width: 90 }} value={e.level} onChange={(ev) => setEntries(entries.map((x, j) => (j === i ? { ...x, level: ev.target.value as 'view' | 'edit' } : x)))}><option value="view">اطلاع</option><option value="edit">تعديل</option></Select>
          <IconButton label="حذف" variant="secondary" size="sm" onClick={() => setEntries(entries.filter((_, j) => j !== i))}><X size={13} /></IconButton></div>))}
      <div className="flex gap-2 mt-3">
        <Select style={{ width: 90 }} value={type} onChange={(e) => setType(e.target.value as 'role' | 'user')}><option value="role">دور</option><option value="user">مستخدم (uid)</option></Select>
        <Input dir="ltr" placeholder={type === 'role' ? 'employee / manager …' : 'معرّف المستخدم'} value={subject} onChange={(e) => setSubject(e.target.value)} />
        <Select style={{ width: 90 }} value={level} onChange={(e) => setLevel(e.target.value as 'view' | 'edit')}><option value="view">اطلاع</option><option value="edit">تعديل</option></Select>
        <Button variant="secondary" size="sm" onClick={() => { if (subject.trim()) { setEntries([...entries, { subjectType: type, subject: subject.trim(), level }]); setSubject(''); } }}><Plus size={14} /></Button>
      </div>
      <div className="flex gap-2 mt-4 justify-end"><Button variant="secondary" size="sm" onClick={onClose}>إلغاء</Button><Button variant="primary" size="sm" onClick={() => void save()}>حفظ</Button></div>
    </Modal>
  );
}
