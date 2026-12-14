// One document: the A4 editor, its side panel (paper, linked file, status, reference, field values, buttons) and the save-as-you-type logic.
// Autosave: every 20 seconds while there are changes; the indicator says «تم الحفظ» only after the server answered.
import { ArrowRight, Archive, FileDown, FilePlus2, Eye, Printer, Save, Trash2 } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '../../context/ToastContext';
import { fieldLabel, docFieldKeys, replaceFields, FIELD_DEFS, type FieldValues, type PNode } from '../../lib/printDoc';
import { Button, ConfirmDialog, Input, Modal, SkeletonText } from '../../ui';
import { LookupPicker, type Picked } from './LookupPicker';
import { PdfDialog } from './PdfDialog';
import { api, dateTimeText, errMsg, pdfRequest, STATUS_LABEL, type ContextAnswer, type Letterhead, type Links, type LookupRequest, type PrintDoc, type PrintState } from './api';
import type { A4EditorHandle } from './A4Editor';
import './print.css';

const A4Editor = lazy(() => import('./A4Editor').then((m) => ({ default: m.A4Editor })));
const AUTOSAVE_MS = 20_000;
type SaveState = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict';
const EMPTY_LINKS: Links = { requestId: '', ministryLinkId: '', citizenId: '', ministryId: '' };

interface Props { docId: string; state: PrintState; onClose: () => void; onOpen: (id: string) => void; onGoLetterheads: () => void }
interface Labels { request: string; citizen: string; ministry: string }
interface LinkOption { id: string; ministryName: string }

export function EditorScreen({ docId, state, onClose, onOpen, onGoLetterheads }: Props) {
  const { showToast } = useToast();
  const [doc, setDoc] = useState<PrintDoc | null>(null); const [loadErr, setLoadErr] = useState('');
  const [title, setTitle] = useState(''); const [letterheadId, setLetterheadId] = useState(''); const [links, setLinks] = useState<Links>(EMPTY_LINKS); const [overrides, setOverrides] = useState<FieldValues>({});
  const [labels, setLabels] = useState<Labels>({ request: '', citizen: '', ministry: '' }); const [ministryOptions, setMinistryOptions] = useState<LinkOption[]>([]);
  const [heads, setHeads] = useState<Letterhead[]>([]); const [ctxValues, setCtxValues] = useState<FieldValues>({}); const [usedKeys, setUsedKeys] = useState<string[]>([]);
  const [saveState, setSaveState] = useState<SaveState>('saved'); const [savedAt, setSavedAt] = useState<Date | null>(null); const [saveErr, setSaveErr] = useState('');
  const [showValues, setShowValues] = useState(false); const [busy, setBusy] = useState(''); const [pages, setPages] = useState(1);
  const [pdf, setPdf] = useState<{ blob: Blob; title: string; name: string; note?: string; auto?: boolean } | null>(null);
  const [missing, setMissing] = useState<string[] | null>(null); const [confirmDelete, setConfirmDelete] = useState(false); const [tplOpen, setTplOpen] = useState(false); const [tplName, setTplName] = useState('');

  const editor = useRef<A4EditorHandle>(null); const content = useRef<PNode | null>(null);
  const dirty = useRef(false); const version = useRef(0); const chain = useRef<Promise<unknown>>(Promise.resolve());
  const live = useRef({ title: '', letterheadId: '', links: EMPTY_LINKS, overrides: {} as FieldValues });
  live.current = { title, letterheadId, links, overrides };
  const readOnly = doc ? doc.status !== 'draft' : true;

  // ------------------------------------------------------------------------------------------ load
  useEffect(() => {
    let on = true;
    api<PrintDoc>(`/api/print/documents/${docId}`).then((d) => {
      if (!on) return;
      setDoc(d); setTitle(d.title); setLetterheadId(d.letterheadId ?? ''); setLinks({ requestId: d.requestId, ministryLinkId: d.ministryLinkId, citizenId: d.citizenId, ministryId: d.ministryId }); setOverrides(d.fieldOverrides ?? {});
      content.current = d.content; version.current = d.version; setUsedKeys(docFieldKeys(d.content)); setSavedAt(new Date(d.updatedAt));
    }).catch((e) => { if (on) setLoadErr(errMsg(e)); });
    api<{ letterheads: Letterhead[] }>('/api/print/letterheads').then((r) => { if (on) setHeads(r.letterheads); }).catch(() => undefined);
    return () => { on = false; };
  }, [docId]);

  // the values the fields take for the linked file (what «عرض القيم» shows and what the panel lists)
  useEffect(() => {
    if (!doc) return; let on = true;
    const qs = new URLSearchParams({ requestId: links.requestId, ministryLinkId: links.ministryLinkId, citizenId: links.citizenId, ministryId: links.ministryId });
    api<ContextAnswer & { ministryLinks?: LinkOption[] }>(`/api/print/context?${qs}`).then((c) => { if (!on) return; setCtxValues(c.values); setLabels(c.labels); setMinistryOptions(c.ministryLinks ?? []); }).catch(() => { if (on) { setCtxValues({}); } });
    return () => { on = false; };
  }, [doc?.id, links.requestId, links.ministryLinkId, links.citizenId, links.ministryId]); // eslint-disable-line react-hooks/exhaustive-deps

  const values = useMemo<FieldValues>(() => ({ ...ctxValues, ...Object.fromEntries(Object.entries(overrides).filter(([, v]) => v && v.trim())) }), [ctxValues, overrides]);
  useEffect(() => { editor.current?.setFieldValues(values, showValues); }, [values, showValues, doc?.id, usedKeys.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  // ------------------------------------------------------------------------------------------ saving
  const doSave = useCallback(async (reason: 'auto' | 'manual'): Promise<boolean> => {
    if (!content.current || readOnly) return true;
    if (!dirty.current && reason === 'auto') return true;
    const snap = { ...live.current }; dirty.current = false; setSaveState('saving'); setSaveErr('');
    try {
      const r = await api<{ version: number; savedAt: string }>(`/api/print/documents/${docId}`, 'PUT', { version: version.current, content: content.current, title: snap.title, letterheadId: snap.letterheadId, ...snap.links, fieldOverrides: snap.overrides, reason });
      version.current = r.version; setSavedAt(new Date(r.savedAt)); setSaveState(dirty.current ? 'dirty' : 'saved'); return true;
    } catch (e) {
      dirty.current = true; const status = (e as { status?: number }).status; setSaveErr(errMsg(e)); setSaveState(status === 409 ? 'conflict' : 'error'); return false;
    }
  }, [docId, readOnly]);
  const save = useCallback((reason: 'auto' | 'manual') => { const run = chain.current.then(() => doSave(reason)); chain.current = run.catch(() => undefined); return run; }, [doSave]);
  const touch = useCallback(() => { dirty.current = true; setSaveState((s) => (s === 'conflict' ? s : 'dirty')); }, []);

  useEffect(() => { if (readOnly || !doc) return; const t = setInterval(() => { if (dirty.current) void save('auto'); }, AUTOSAVE_MS); return () => clearInterval(t); }, [readOnly, doc, save]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty.current) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn);
  }, []);
  const leave = async () => {
    if (dirty.current && !(await save('auto'))) { showToast('تعذر حفظ تعديلاتك، فلم نغلق المستند حتى لا تضيع. راجع الرسالة أعلى الصفحة وأعد المحاولة.', 'error'); return; }
    onClose();
  };

  const onContent = useCallback((d: PNode) => { content.current = d; setUsedKeys(docFieldKeys(d)); touch(); }, [touch]);
  const changeLinks = (next: Links, nextLabels?: Partial<Labels>) => { setLinks(next); if (nextLabels) setLabels((l) => ({ ...l, ...nextLabels })); touch(); };

  // ------------------------------------------------------------------------------------------ actions
  const effective = useMemo(() => { const v: FieldValues = { ...values }; for (const f of FIELD_DEFS) if (!v[f.key]) v[f.key] = `‹${f.label}›`; return v; }, [values]);
  const missingKeys = usedKeys.filter((k) => !values[k] && k !== 'reference');

  async function printNow(allowBlank = false) {
    setBusy('print'); setMissing(null);
    try {
      if (!(await save('auto'))) { showToast('تعذر حفظ التعديلات قبل الطباعة. راجع الرسالة وأعد المحاولة', 'error'); return; }
      const r = await pdfRequest(`/api/print/documents/${docId}/print`, 'POST', { allowBlank });
      const ref = r.headers.get('X-Print-Reference') ?? ''; const copy = r.headers.get('X-Print-Copy') ?? '1'; const issued = r.headers.get('X-Print-Issued') === '1';
      setPdf({ blob: r.blob, title: `طباعة ${ref}`, name: `${ref}-${copy}.pdf`, auto: true, note: issued ? `تم إصدار المستند برقم ${ref} وحُفظ في الأرشيف. اضغط «اطبع الآن» لو لم تظهر نافذة الطباعة.` : `نسخة رقم ${copy} من ${ref}. الرقم المرجعي نفسه، والأرشيف يحتفظ بمستند واحد.` });
      const fresh = await api<PrintDoc>(`/api/print/documents/${docId}`); setDoc(fresh); version.current = fresh.version;
    } catch (e) {
      const m = (e as { missing?: string[] }).missing; if (m?.length) setMissing(m); else showToast(errMsg(e), 'error');
    } finally { setBusy(''); }
  }
  async function archiveNow(allowBlank = false) {
    setBusy('archive'); setMissing(null);
    try {
      if (!(await save('auto'))) { showToast('تعذر حفظ التعديلات قبل الإصدار', 'error'); return; }
      const r = await api<{ referenceNumber: string; alreadyArchived: boolean }>(`/api/print/documents/${docId}/archive`, 'POST', { allowBlank });
      showToast(r.alreadyArchived ? `المستند محفوظ في الأرشيف من قبل برقم ${r.referenceNumber}` : `تم حفظ PDF في الأرشيف برقم ${r.referenceNumber}`, 'success');
      const fresh = await api<PrintDoc>(`/api/print/documents/${docId}`); setDoc(fresh); version.current = fresh.version;
    } catch (e) { const m = (e as { missing?: string[] }).missing; if (m?.length) setMissing(m); else showToast(errMsg(e), 'error'); }
    finally { setBusy(''); }
  }
  async function previewNow() {
    setBusy('preview');
    try {
      const r = await pdfRequest('/api/print/preview', 'POST', { content: editor.current?.getJSON() ?? content.current, letterheadId, ...links, fieldOverrides: overrides });
      setPdf({ blob: r.blob, title: 'معاينة المستند', name: 'preview.pdf', note: 'هذه معاينة فقط: لم يُحفظ شيء ولم يُعطَ المستند رقمًا. كلمة «معاينة» لن تظهر في النسخة المطبوعة.' });
    } catch (e) { showToast(errMsg(e), 'error'); } finally { setBusy(''); }
  }
  async function wordNow() {
    setBusy('word');
    try {
      const src = (readOnly ? doc?.content : (editor.current?.getJSON() ?? content.current)) as PNode;
      const out = readOnly ? src : replaceFields(src, effective).doc;
      const { buildDocx, saveBlob } = await import('./exportDocx');
      saveBlob(await buildDocx(out, title), `${doc?.referenceNumber ?? (title || 'مستند')}.docx`);
      await api(`/api/print/documents/${docId}/export-word`, 'POST', {}).catch(() => undefined);
      showToast('تم تنزيل ملف Word', 'success');
    } catch (e) { showToast(errMsg(e), 'error'); } finally { setBusy(''); }
  }
  async function saveAsTemplate() {
    if (!tplName.trim()) return; setBusy('template');
    try {
      await api('/api/print/templates', 'POST', { name: tplName.trim(), content: editor.current?.getJSON() ?? content.current, letterheadId: letterheadId || null, category: 'custom' });
      setTplOpen(false); showToast('تم حفظ القالب. تلاقيه في تبويب «القوالب»', 'success');
    } catch (e) { showToast(errMsg(e), 'error'); } finally { setBusy(''); }
  }
  async function removeDraft() {
    try { await api(`/api/print/documents/${docId}`, 'DELETE'); dirty.current = false; showToast('تم حذف المسودة', 'success'); onClose(); } catch (e) { showToast(errMsg(e), 'error'); }
    setConfirmDelete(false);
  }
  async function duplicate() {
    try { const r = await api<{ id: string }>(`/api/print/documents/${docId}/duplicate`, 'POST', {}); showToast('تم عمل نسخة جديدة قابلة للتعديل', 'success'); onOpen(r.id); } catch (e) { showToast(errMsg(e), 'error'); }
  }

  if (loadErr) return <div role="alert" className="pc-card"><h3>تعذر فتح المستند</h3><p>{loadErr}</p><div><Button variant="secondary" onClick={onClose}>رجوع للمستندات</Button></div></div>;
  if (!doc) return <SkeletonText lines={6} />;

  const indicator = saveState === 'saved' ? `تم الحفظ${savedAt ? ` — ${savedAt.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}` : ''}` : saveState === 'saving' ? 'جارٍ الحفظ…' : saveState === 'dirty' ? 'تعديلات لم تُحفظ بعد (تُحفظ تلقائيًا كل 20 ثانية)' : saveState === 'conflict' ? 'المستند اتغيّر من مكان آخر. افتحه من جديد' : 'تعذر الحفظ. سنعيد المحاولة';
  const head = heads.find((h) => h.id === letterheadId);

  return (
    <div className="print-app" dir="rtl" data-testid="editor-screen" data-doc-status={doc.status}>
      <div className="pc-row" style={{ marginBottom: '1rem', justifyContent: 'space-between' }}>
        <div className="pc-row" style={{ flex: 1, minWidth: '16rem' }}>
          <Button variant="secondary" icon={<ArrowRight className="size-5" />} onClick={() => void leave()} data-testid="back-to-list">رجوع للمستندات</Button>
          <div style={{ flex: 1, minWidth: '12rem' }}>
            <label className="sr-only" htmlFor="doc-title">عنوان المستند</label>
            <Input id="doc-title" value={title} maxLength={180} disabled={readOnly} data-testid="doc-title" placeholder="اكتب عنوانًا يساعدك على إيجاده بعدين" onChange={(e) => { setTitle(e.target.value); touch(); }} className="text-base font-bold" />
          </div>
        </div>
        <span className="pc-saved" data-state={saveState === 'saved' ? 'saved' : saveState === 'error' || saveState === 'conflict' ? 'error' : 'busy'} role="status" aria-live="polite" data-testid="save-indicator">{indicator}</span>
      </div>
      {saveErr && saveState !== 'saved' && <p role="alert" className="pe-error" data-testid="save-error">{saveErr}</p>}
      {readOnly && (
        <p className="mb-3 rounded-ui-sm bg-ui-info-soft px-4 py-3 text-sm font-semibold text-ui-info" role="status" data-testid="final-banner">
          هذا المستند {doc.status === 'printed' ? 'مطبوع' : 'نهائي'} ومحفوظ في الأرشيف برقم {doc.referenceNumber}، ولا يمكن تعديله. تقدر تطبع نسخة أخرى منه أو تعمل «نسخة جديدة للتعديل».
        </p>
      )}
      <div className="pc-split">
        <div>
          <Suspense fallback={<SkeletonText lines={8} />}>
            <A4Editor ref={editor} initial={doc.content} editable={!readOnly} onChange={onContent} onPages={setPages} fieldsInDoc={usedKeys} />
          </Suspense>
        </div>
        <aside className="pc-panel" aria-label="إعدادات المستند" data-testid="doc-panel">
          <section aria-labelledby="pp-actions">
            <h3 id="pp-actions">ماذا تريد أن تفعل؟</h3>
            <div style={{ display: 'grid', gap: '0.5rem' }}>
              {state.can.print && <Button size="lg" icon={<Printer className="size-5" />} loading={busy === 'print'} onClick={() => void printNow()} data-testid="btn-print">{readOnly ? 'طباعة نسخة أخرى' : 'طباعة'}</Button>}
              <Button variant="secondary" size="lg" icon={<Eye className="size-5" />} loading={busy === 'preview'} onClick={() => void previewNow()} disabled={readOnly} data-testid="btn-preview">معاينة قبل الطباعة</Button>
              {!readOnly && state.can.archive && <Button variant="secondary" size="lg" icon={<Archive className="size-5" />} loading={busy === 'archive'} onClick={() => void archiveNow()} data-testid="btn-archive">حفظ PDF في الأرشيف</Button>}
              <Button variant="secondary" size="lg" icon={<FileDown className="size-5" />} loading={busy === 'word'} onClick={() => void wordNow()} data-testid="btn-word">تصدير Word</Button>
              {!readOnly && <Button variant="secondary" size="lg" icon={<Save className="size-5" />} onClick={() => void save('manual').then((ok) => ok && showToast('تم حفظ المسودة', 'success'))} data-testid="btn-save">حفظ مسودة</Button>}
              {state.can.templates && <Button variant="ghost" size="lg" icon={<FilePlus2 className="size-5" />} onClick={() => { setTplName(title); setTplOpen(true); }} data-testid="btn-save-template">حفظ كقالب</Button>}
              {readOnly && state.can.design && <Button variant="ghost" size="lg" onClick={() => void duplicate()} data-testid="btn-duplicate">نسخة جديدة للتعديل</Button>}
              {!readOnly && <Button variant="ghost" size="lg" icon={<Trash2 className="size-5" />} onClick={() => setConfirmDelete(true)} data-testid="btn-delete">حذف المسودة</Button>}
            </div>
          </section>

          <section aria-labelledby="pp-status">
            <h3 id="pp-status">الحالة والرقم</h3>
            <p className="pc-row" style={{ gap: '0.5rem' }}><span className="pc-pill" data-testid="doc-status">{STATUS_LABEL[doc.status]}</span>{doc.printCount > 0 && <span className="pc-hint">طُبع {doc.printCount} مرة</span>}</p>
            <p className="pc-hint" data-testid="doc-reference">{doc.referenceNumber ? <>الرقم المرجعي: <strong>{doc.referenceNumber}</strong></> : <>الرقم المرجعي يُعطى تلقائيًا عند الإصدار (التالي: {doc.nextReference ?? state.nextReference})</>}</p>
            <p className="pc-hint">عدد الصفحات: {pages}</p>
          </section>

          <section aria-labelledby="pp-paper">
            <h3 id="pp-paper">الورق</h3>
            <label className="pc-label" htmlFor="pp-letterhead">الترويسة</label>
            <select id="pp-letterhead" className="pc-input" value={letterheadId} disabled={readOnly} data-testid="paper-select" onChange={(e) => { setLetterheadId(e.target.value); touch(); }}>
              <option value="">ورق عادي (بدون ترويسة)</option>
              {heads.map((h) => <option key={h.id} value={h.id}>{h.name} — {h.kind === 'preprinted' ? 'ورق مطبوع مسبقًا' : 'ترويسة رقمية'}</option>)}
            </select>
            {head?.kind === 'preprinted' && <p className="pc-hint">الترويسة مطبوعة على الورق نفسه، فالنظام يترك لها مكانها ويطبع الكلام فقط. لو الكلام لمس الترويسة اضبط الإزاحة من تبويب «الترويسات». <button type="button" className="ui-focus text-ui-link underline" onClick={onGoLetterheads}>افتح الترويسات</button></p>}
            {!heads.length && <p className="pc-hint">لم تُضف ترويسة بعد. أضف واحدة من تبويب «الترويسات» أو اطبع على ورق عادي.</p>}
          </section>

          <section aria-labelledby="pp-links">
            <h3 id="pp-links">مرتبط بملف</h3>
            <div style={{ display: 'grid', gap: '0.75rem' }}>
              {state.can.requests && (
                <LookupPicker label="الطلب (صادر أو وارد)" kind="requests" testId="pick-request" disabled={readOnly} value={links.requestId ? { id: links.requestId, label: labels.request || 'الطلب المختار' } : null}
                  onPick={(p, raw) => { const r = raw as LookupRequest; changeLinks({ requestId: p.id, ministryLinkId: r.links.length === 1 ? r.links[0].id : '', citizenId: '', ministryId: '' }, { request: p.label }); setMinistryOptions(r.links); }}
                  onClear={() => changeLinks({ ...EMPTY_LINKS }, { request: '', citizen: '', ministry: '' })} />
              )}
              {links.requestId && ministryOptions.length > 1 && (
                <div><label className="pc-label" htmlFor="pp-min-link">الجهة المرسل إليها</label>
                  <select id="pp-min-link" className="pc-input" value={links.ministryLinkId} disabled={readOnly} data-testid="pick-ministry-link" onChange={(e) => changeLinks({ ...links, ministryLinkId: e.target.value })}>
                    <option value="">كل الجهات (الجهة الأساسية للطلب)</option>{ministryOptions.map((m) => <option key={m.id} value={m.id}>{m.ministryName}</option>)}
                  </select></div>
              )}
              {!links.requestId && state.can.citizens && (
                <LookupPicker label="المواطن" kind="citizens" testId="pick-citizen" disabled={readOnly} value={links.citizenId ? { id: links.citizenId, label: labels.citizen || 'المواطن المختار' } : null}
                  onPick={(p) => changeLinks({ ...links, citizenId: p.id }, { citizen: p.label })} onClear={() => changeLinks({ ...links, citizenId: '' }, { citizen: '' })} />
              )}
              {!links.requestId && state.can.ministries && (
                <LookupPicker label="الوزارة أو الجهة" kind="ministries" testId="pick-ministry" disabled={readOnly} value={links.ministryId ? { id: links.ministryId, label: labels.ministry || 'الجهة المختارة' } : null}
                  onPick={(p) => changeLinks({ ...links, ministryId: p.id }, { ministry: p.label })} onClear={() => changeLinks({ ...links, ministryId: '' }, { ministry: '' })} />
              )}
            </div>
            <p className="pc-hint">عند الإصدار يُحفظ المستند مرة واحدة في ملف الطلب، ويظهر بالرابط في مجلد المواطن ومجلد الجهة.</p>
          </section>

          <section aria-labelledby="pp-values">
            <h3 id="pp-values">قيم الحقول</h3>
            {usedKeys.length === 0 ? <p className="pc-hint">لم تُدرج حقولًا بعد. اضغط «إدراج حقل» في الأعلى لإضافة اسم المواطن أو الرقم القومي بنقرة.</p> : (
              <>
                <label className="pc-row" style={{ gap: '0.5rem', marginBottom: '0.5rem' }}><input type="checkbox" checked={showValues} onChange={(e) => setShowValues(e.target.checked)} data-testid="show-values" /> <span>اعرض القيم داخل الصفحة</span></label>
                <ul style={{ display: 'grid', gap: '0.5rem', margin: 0, padding: 0, listStyle: 'none' }} data-testid="values-list">
                  {usedKeys.map((k) => (
                    <li key={k}>
                      <label className="pc-label" htmlFor={`ov-${k}`}>{fieldLabel(k)}{k === 'reference' ? ' (يُعطى عند الإصدار)' : ''}</label>
                      {k === 'reference' ? <p className="pc-hint">{doc.referenceNumber ?? 'سيُعطى تلقائيًا'}</p> : (
                        <Input id={`ov-${k}`} value={overrides[k] ?? ''} placeholder={ctxValues[k] || 'ناقص: اربط بملف أو اكتبه هنا'} disabled={readOnly} data-testid={`ov-${k}`} onChange={(e) => { setOverrides((o) => ({ ...o, [k]: e.target.value })); touch(); }} />
                      )}
                    </li>
                  ))}
                </ul>
                {missingKeys.length > 0 && <p className="pc-hint" role="status" style={{ color: 'var(--ui-warn)' }} data-testid="missing-hint">ينقص: {missingKeys.map(fieldLabel).join('، ')}</p>}
              </>
            )}
          </section>

          {doc.copies && doc.copies.length > 0 && (
            <section aria-labelledby="pp-copies">
              <h3 id="pp-copies">النسخ المطبوعة</h3>
              <ul style={{ margin: 0, paddingInlineStart: '1.25rem' }} data-testid="copies-list">{doc.copies.map((c) => <li key={c.code} className="pc-hint">نسخة {c.copyNo} — {dateTimeText(c.issuedAt)} — {c.issuedByName}</li>)}</ul>
            </section>
          )}
        </aside>
      </div>

      <PdfDialog open={!!pdf} onClose={() => setPdf(null)} blob={pdf?.blob ?? null} title={pdf?.title ?? ''} fileName={pdf?.name ?? 'document.pdf'} note={pdf?.note} autoPrint={pdf?.auto} />
      <ConfirmDialog open={confirmDelete} onClose={() => setConfirmDelete(false)} onConfirm={() => void removeDraft()} danger title="حذف هذه المسودة؟" message="المسودة هتختفي من القائمة. الحذف ناعم: مدير النظام يقدر يسترجعها من قاعدة البيانات. المستندات النهائية في الأرشيف لا تتأثر." confirmLabel="نعم، احذفها" cancelLabel="لا، ابقِها" />
      <Modal open={tplOpen} onClose={() => setTplOpen(false)} title="حفظ كقالب" description="يصير هذا المستند قالبًا تبدأ منه خطابات جديدة (الحقول المُدرجة تبقى حقولًا)." testId="template-dialog"
        footer={<><Button onClick={() => void saveAsTemplate()} loading={busy === 'template'} disabled={!tplName.trim()} data-testid="template-save">حفظ القالب</Button><Button variant="secondary" onClick={() => setTplOpen(false)}>إلغاء</Button></>}>
        <label className="pc-label" htmlFor="tpl-name">اسم القالب</label>
        <Input id="tpl-name" data-autofocus value={tplName} maxLength={120} onChange={(e) => setTplName(e.target.value)} data-testid="template-name" />
      </Modal>
      <Modal open={!!missing} onClose={() => setMissing(null)} title="ينقص بعض البيانات" testId="missing-dialog"
        footer={<><Button onClick={() => setMissing(null)} data-testid="missing-fill">سأكتبها الآن</Button><Button variant="secondary" onClick={() => void (busy === 'archive' ? archiveNow(true) : printNow(true))} data-testid="missing-blank">أكمل وأترك نقاطًا مكانها</Button></>}>
        <p>هذه الحقول ليس لها قيمة: <strong>{(missing ?? []).map(fieldLabel).join('، ')}</strong>.</p>
        <p className="pc-hint">اربط المستند بالطلب أو المواطن من اللوحة الجانبية، أو اكتب القيمة بيدك في «قيم الحقول».</p>
      </Modal>
    </div>
  );
}
