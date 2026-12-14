// «المستندات»: start from a ready template (first thing on the screen), then find any document (search + filters: مسودة / نهائي / مطبوع).
import { FilePlus2, FileText, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useToast } from '../../context/ToastContext';
import { EmptyState, Button, Skeleton } from '../../ui';
import { api, dateText, errMsg, STATUS_LABEL, type DocStatus, type DocSummary, type PrintState, type TemplateSummary } from './api';

type Filter = '' | DocStatus;
interface Props { state: PrintState; onOpen: (id: string) => void; refreshKey: number }

export function DocumentsTab({ state, onOpen, refreshKey }: Props) {
  const { showToast } = useToast();
  const [templates, setTemplates] = useState<TemplateSummary[] | null>(null); const [docs, setDocs] = useState<DocSummary[] | null>(null); const [total, setTotal] = useState(0);
  const [q, setQ] = useState(''); const [status, setStatus] = useState<Filter>(''); const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => { api<{ templates: TemplateSummary[] }>('/api/print/templates').then((r) => setTemplates(r.templates)).catch((e) => setErr(errMsg(e))); }, [refreshKey]);
  useEffect(() => {
    let on = true; const t = setTimeout(() => {
      api<{ documents: DocSummary[]; total: number }>(`/api/print/documents?q=${encodeURIComponent(q)}&status=${status}&limit=100`).then((r) => { if (on) { setDocs(r.documents); setTotal(r.total); } }).catch((e) => { if (on) setErr(errMsg(e)); });
    }, q ? 250 : 0);
    return () => { on = false; clearTimeout(t); };
  }, [q, status, refreshKey]);

  async function create(templateId?: string, name?: string) {
    setBusy(templateId ?? 'blank');
    try { const d = await api<{ id: string }>('/api/print/documents', 'POST', { templateId, title: name }); onOpen(d.id); } catch (e) { showToast(errMsg(e), 'error'); } finally { setBusy(''); }
  }
  const chips: [Filter, string][] = [['', 'الكل'], ['draft', 'مسودة'], ['final', 'نهائي'], ['printed', 'مطبوع']];

  return (
    <div>
      {state.can.design && (
        <section aria-labelledby="start-title">
          <h2 id="start-title" className="pc-section-title" style={{ marginTop: '0.5rem' }}>ابدأ مستندًا جديدًا</h2>
          <p className="pc-hint" style={{ marginBottom: '1rem' }}>اختر قالبًا جاهزًا وسيفتح لك على صفحة A4 تكتب عليها مباشرة.</p>
          {!templates ? <Skeleton className="h-32" /> : (
            <div className="pc-hero" data-testid="start-templates">
              {templates.slice(0, 8).map((t) => (
                <button key={t.id} type="button" className="pc-card pc-card-btn ui-focus" disabled={!!busy} onClick={() => void create(t.id, t.name)} data-testid="start-template" data-template={t.id}>
                  <FileText className="size-7 text-ui-link" aria-hidden="true" /><h3>{t.name}</h3><p>{t.description || 'قالب من عندك'}</p>
                </button>
              ))}
              <button type="button" className="pc-card pc-card-btn ui-focus" disabled={!!busy} onClick={() => void create()} data-testid="start-blank">
                <FilePlus2 className="size-7 text-ui-link" aria-hidden="true" /><h3>ورقة بيضاء</h3><p>ابدأ من صفحة فارغة واكتب ما تريد.</p>
              </button>
            </div>
          )}
        </section>
      )}

      <h2 className="pc-section-title">مستنداتك</h2>
      <div className="pc-row" style={{ marginBottom: '1rem' }}>
        <div style={{ position: 'relative', flex: 1, minWidth: '14rem' }}>
          <label className="sr-only" htmlFor="doc-search">ابحث في المستندات</label>
          <Search className="size-5 text-ui-muted" aria-hidden="true" style={{ position: 'absolute', insetInlineStart: '0.75rem', top: '0.75rem' }} />
          <input id="doc-search" className="pc-input" style={{ paddingInlineStart: '2.5rem' }} placeholder="ابحث بالعنوان أو الرقم المرجعي أو اسم المواطن أو الجهة" value={q} onChange={(e) => setQ(e.target.value)} data-testid="doc-search" />
        </div>
        <div className="pc-row" role="group" aria-label="تصفية بالحالة" style={{ gap: '0.5rem' }}>
          {chips.map(([v, l]) => <button key={v || 'all'} type="button" className="pc-chip ui-focus" aria-pressed={status === v} onClick={() => setStatus(v)} data-testid={`filter-${v || 'all'}`}>{l}</button>)}
        </div>
      </div>
      {err && <p role="alert" className="pe-error">{err}</p>}
      {!docs ? <Skeleton className="h-40" /> : docs.length === 0 ? (
        <div className="pc-card" data-testid="docs-empty"><EmptyState icon={FileText} title={q || status ? 'ما لقينا مستندًا بهذا البحث' : 'لسه ما كتبتش أي مستند'} description={q || status ? 'جرّب كلمة أخرى أو اضغط «الكل».' : state.can.design ? 'اختر قالبًا من الأعلى وابدأ. أول خطاب بياخد دقيقة.' : 'عندما يكتب زملاؤك ويُصدرون مستندات ستظهر هنا.'} action={state.can.design && !q && !status ? <Button onClick={() => void create('built-in:official-letter', 'خطاب رسمي')}>اكتب أول خطاب</Button> : undefined} /></div>
      ) : (
        <div className="pc-card pc-scroll" style={{ padding: 0 }}>
          <table className="pc-table" data-testid="docs-table">
            <caption className="sr-only">مستنداتك</caption>
            <thead><tr><th>العنوان</th><th>الرقم المرجعي</th><th>الحالة</th><th>مرتبط بـ</th><th>آخر تعديل</th><th><span className="sr-only">فتح</span></th></tr></thead>
            <tbody>
              {docs.map((d) => (
                <tr key={d.id} data-testid="doc-row" data-status={d.status}>
                  <td><button type="button" className="ui-focus text-ui-link font-semibold underline" onClick={() => onOpen(d.id)} data-testid="doc-open">{d.title || 'بدون عنوان'}</button></td>
                  <td>{d.referenceNumber ?? '—'}</td>
                  <td><span className="pc-pill">{STATUS_LABEL[d.status]}</span></td>
                  <td>{[d.requestNumber, d.citizenName, d.ministryName].filter(Boolean).join(' · ') || '—'}</td>
                  <td>{dateText(d.updatedAt)}{d.createdByName ? ` — ${d.createdByName}` : ''}</td>
                  <td><Button variant="secondary" onClick={() => onOpen(d.id)}>{d.status === 'draft' ? 'متابعة الكتابة' : 'فتح'}</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="pc-hint" style={{ padding: '0.75rem' }}>{total} مستند</p>
        </div>
      )}
    </div>
  );
}
