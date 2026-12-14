// «القوالب»: ready-made ones (cannot be changed: copy them) and the office's own (create / edit / copy / soft delete).
import { Copy, FilePlus2, Pencil, Trash2 } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useToast } from '../../context/ToastContext';
import type { PNode } from '../../lib/printDoc';
import { Button, ConfirmDialog, EmptyState, Input, Skeleton, SkeletonText } from '../../ui';
import { api, errMsg, type Letterhead, type PrintState, type TemplateSummary } from './api';
import type { A4EditorHandle } from './A4Editor';

const A4Editor = lazy(() => import('./A4Editor').then((m) => ({ default: m.A4Editor })));
const CATEGORIES: [string, string][] = [['letter', 'خطاب'], ['memo', 'مذكرة'], ['statement', 'إفادة'], ['certificate', 'شهادة'], ['custom', 'أخرى']];
const catLabel = (c: string) => CATEGORIES.find(([k]) => k === c)?.[1] ?? 'أخرى';

function TemplateEditor({ id, onDone }: { id: string | null; onDone: () => void }) {
  const { showToast } = useToast(); const ed = useRef<A4EditorHandle>(null);
  const [tpl, setTpl] = useState<{ name: string; description: string; category: string; letterheadId: string | null; version: number; content: PNode } | null>(null);
  const [name, setName] = useState(''); const [description, setDescription] = useState(''); const [category, setCategory] = useState('custom'); const [letterheadId, setLetterheadId] = useState('');
  const [heads, setHeads] = useState<Letterhead[]>([]); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  useEffect(() => {
    api<{ letterheads: Letterhead[] }>('/api/print/letterheads').then((r) => setHeads(r.letterheads)).catch(() => undefined);
    if (!id) { setTpl({ name: '', description: '', category: 'custom', letterheadId: null, version: 0, content: { type: 'doc', content: [{ type: 'paragraph' }] } }); return; }
    api<typeof tpl & { name: string }>(`/api/print/templates/${id}`).then((t) => { if (!t) return; setTpl(t); setName(t.name); setDescription(t.description); setCategory(t.category); setLetterheadId(t.letterheadId ?? ''); }).catch((e) => setErr(errMsg(e)));
  }, [id]);
  async function save() {
    if (!name.trim()) { setErr('اكتب اسمًا للقالب'); return; }
    setBusy(true); setErr('');
    try {
      const body = { name: name.trim(), description, category, letterheadId: letterheadId || null, content: ed.current?.getJSON() };
      if (id) await api(`/api/print/templates/${id}`, 'PUT', { ...body, version: tpl?.version }); else await api('/api/print/templates', 'POST', body);
      showToast('تم حفظ القالب', 'success'); onDone();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  }
  if (!tpl) return err ? <p role="alert" className="pe-error">{err}</p> : <SkeletonText lines={6} />;
  return (
    <div className="print-app" data-testid="template-editor">
      <div className="pc-card" style={{ marginBottom: '1rem' }}>
        <div className="pc-row" style={{ alignItems: 'end' }}>
          <div style={{ flex: 2, minWidth: '14rem' }}><label className="pc-label" htmlFor="te-name">اسم القالب</label><Input id="te-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} data-testid="tpl-name" /></div>
          <div style={{ flex: 3, minWidth: '14rem' }}><label className="pc-label" htmlFor="te-desc">وصف قصير (اختياري)</label><Input id="te-desc" value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} /></div>
          <div><label className="pc-label" htmlFor="te-cat">النوع</label><select id="te-cat" className="pc-input" value={category} onChange={(e) => setCategory(e.target.value)}>{CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
          <div><label className="pc-label" htmlFor="te-lh">الترويسة</label><select id="te-lh" className="pc-input" value={letterheadId} onChange={(e) => setLetterheadId(e.target.value)}><option value="">بدون</option>{heads.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</select></div>
        </div>
        {err && <p role="alert" className="pe-error">{err}</p>}
        <div className="pc-row" style={{ marginTop: '1rem' }}><Button size="lg" loading={busy} onClick={() => void save()} data-testid="tpl-save">حفظ القالب</Button><Button size="lg" variant="secondary" onClick={onDone}>إلغاء</Button></div>
      </div>
      <Suspense fallback={<SkeletonText lines={8} />}><A4Editor ref={ed} initial={tpl.content} editable onChange={() => undefined} /></Suspense>
    </div>
  );
}

export function TemplatesTab({ state, onUse }: { state: PrintState; onUse: (templateId: string, name: string) => void }) {
  const { showToast } = useToast();
  const [list, setList] = useState<TemplateSummary[] | null>(null); const [tick, setTick] = useState(0); const [editing, setEditing] = useState<string | null | undefined>(undefined);
  const [del, setDel] = useState<TemplateSummary | null>(null); const [err, setErr] = useState('');
  useEffect(() => { api<{ templates: TemplateSummary[] }>('/api/print/templates').then((r) => setList(r.templates)).catch((e) => setErr(errMsg(e))); }, [tick]);
  const copy = async (t: TemplateSummary) => { try { const r = await api<{ id: string }>(`/api/print/templates/${t.id}/copy`, 'POST', {}); showToast('تم عمل نسخة. عدّلها كما تريد', 'success'); setTick((x) => x + 1); setEditing(r.id); } catch (e) { showToast(errMsg(e), 'error'); } };
  const remove = async () => { if (!del) return; try { await api(`/api/print/templates/${del.id}`, 'DELETE'); showToast('تم حذف القالب', 'success'); setTick((x) => x + 1); } catch (e) { showToast(errMsg(e), 'error'); } setDel(null); };
  if (editing !== undefined) return <TemplateEditor id={editing} onDone={() => { setEditing(undefined); setTick((x) => x + 1); }} />;
  const mine = list?.filter((t) => !t.builtIn) ?? []; const ready = list?.filter((t) => t.builtIn) ?? [];
  const card = (t: TemplateSummary) => (
    <div key={t.id} className="pc-card" data-testid="template-card" data-template={t.id}>
      <div className="pc-row" style={{ justifyContent: 'space-between' }}><h3>{t.name}</h3><span className="pc-pill">{t.builtIn ? 'جاهز' : catLabel(t.category)}</span></div>
      <p>{t.description || (t.builtIn ? '' : 'قالب من عندك')}</p>
      <div className="pc-row" style={{ marginTop: '0.5rem' }}>
        {state.can.design && <Button onClick={() => onUse(t.id, t.name)} data-testid="tpl-use">استعمل</Button>}
        {state.can.templates && <Button variant="secondary" icon={<Copy className="size-4" />} onClick={() => void copy(t)} data-testid="tpl-copy">نسخ</Button>}
        {state.can.templates && !t.builtIn && <Button variant="secondary" icon={<Pencil className="size-4" />} onClick={() => setEditing(t.id)} data-testid="tpl-edit">تعديل</Button>}
        {state.can.templates && !t.builtIn && <Button variant="ghost" icon={<Trash2 className="size-4" />} onClick={() => setDel(t)} data-testid="tpl-delete">حذف</Button>}
      </div>
    </div>
  );
  return (
    <div className="print-app">
      <div className="pc-row" style={{ justifyContent: 'space-between' }}>
        <h2 className="pc-section-title" style={{ margin: 0 }}>القوالب الجاهزة</h2>
        {state.can.templates && <Button icon={<FilePlus2 className="size-5" />} onClick={() => setEditing(null)} data-testid="tpl-new">قالب جديد</Button>}
      </div>
      {err && <p role="alert" className="pe-error">{err}</p>}
      {!list ? <Skeleton className="h-32" /> : <div className="pc-hero" style={{ marginTop: '1rem' }}>{ready.map(card)}</div>}
      <h2 className="pc-section-title">قوالبك</h2>
      {list && mine.length === 0 ? <div className="pc-card"><EmptyState icon={FilePlus2} title="لا توجد قوالب من عندك بعد" description={state.can.templates ? 'انسخ قالبًا جاهزًا وعدّله، أو اضغط «قالب جديد».' : 'يضيف المسؤول قوالب المكتب من هنا.'} /></div> : <div className="pc-hero">{mine.map(card)}</div>}
      <ConfirmDialog open={!!del} onClose={() => setDel(null)} onConfirm={() => void remove()} danger title={`حذف قالب «${del?.name ?? ''}»؟`} message="القالب هيختفي من القائمة. المستندات التي كُتبت منه قبل كده لا تتأثر." confirmLabel="نعم، احذفه" cancelLabel="لا، ابقِه" />
    </div>
  );
}
