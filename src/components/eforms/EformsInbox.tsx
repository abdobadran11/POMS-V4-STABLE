import { AlertTriangle, CheckCircle2, Download, FileSearch, Link2, RefreshCw, Search } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useToast } from '../../context/ToastContext';
import { apiRequest, downloadAuthorizedFile } from '../../lib/api';
import { listUrl, useServerList } from '../../lib/serverList';
import { Badge, Button, Combobox, DataTable, Drawer, EmptyState, Field, Input, Select, Textarea, type Column, type ComboOption } from '../../ui';
import { EF_STATUS_LABEL, EF_STATUS_TONE, fmtDateTime, type EfColumn, type EfDetail, type EfList, type EfRow, type EfStatus, type EfTypeOverview } from './types';
import { numLocale } from '../../lib/locale';
import { DateField } from '../common/DateField';

interface Props { type: EfTypeOverview; version: number; onChanged: () => void }

const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'تعذّر تنفيذ العملية.');

/** The review inbox of ONE form type. Search, filters, sort and paging are PostgreSQL's (server list); the permissions of the section are enforced by the server, the buttons here only follow them. */
export function EformsInbox({ type, version, onChanged }: Props) {
  const [q, setQ] = useState(''); const [status, setStatus] = useState(''); const [consent, setConsent] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [sort, setSort] = useState<{ id: string; dir: 'asc' | 'desc' } | null>(null); const [pg, setPg] = useState({ page: 1, size: 25 }); const [open, setOpen] = useState<string | null>(null);
  const [localVersion, setLocalVersion] = useState(0);
  const filters = { type: type.id, q: q.trim(), status, consent, from, to };
  const filterKey = JSON.stringify(filters);
  const list = useServerList<EfRow, { columns: EfColumn[] }>('/api/eforms/submissions', { ...filters, sort: sort?.id, dir: sort?.dir, page: pg.page, pageSize: pg.size }, version + localVersion);
  const columns = list.extra?.columns ?? [];
  const { showToast } = useToast();

  const refresh = useCallback(() => { setLocalVersion((n) => n + 1); onChanged(); }, [onChanged]);
  const exportCsv = async () => {
    try { await downloadAuthorizedFile(listUrl('/api/eforms/export', filters), `eforms-${type.key}.csv`); } catch (e) { showToast('تعذّر التصدير', 'error', errMsg(e)); }
  };

  const cols: Column<EfRow>[] = [
    ...columns.map((c, i): Column<EfRow> => ({
      id: `f:${c.key}`, header: c.label, sortKey: `f:${c.key}`, sort: () => 0,
      cell: (r) => <span className={c.title || i === 0 ? 'font-semibold text-ui-text' : 'text-ui-text'}>{r.fields[c.key] || '—'}</span>,
    })),
    { id: 'status', header: 'الحالة', sortKey: 'status', sort: () => 0, cell: (r) => (
      <span className="flex flex-wrap items-center gap-1">
        <Badge tone={EF_STATUS_TONE[r.status]}>{EF_STATUS_LABEL[r.status]}</Badge>
        {r.changedAfterReview && <Badge tone="warn" icon={AlertTriangle}>تغيّر بعد المراجعة</Badge>}
        {r.missing && <Badge tone="neutral">غير موجود بالملف</Badge>}
        {r.consentOk === false && <Badge tone="danger">بلا موافقة</Badge>}
        {r.linkedRequestNumber && <Badge tone="brand" icon={Link2}>{r.linkedRequestNumber}</Badge>}
      </span>
    ) },
    { id: 'imported', header: 'تاريخ الاستيراد', sortKey: 'imported', sort: () => 0, cell: (r) => <span className="font-mono-num text-xs text-ui-muted">{fmtDateTime(r.importedAt)}</span> },
  ];

  return (
    <div className="space-y-4" data-testid={`eforms-inbox-${type.key}`}>
      <div className="grid gap-3 rounded-ui-md border border-ui-border bg-ui-surface p-4 sm:grid-cols-2 lg:grid-cols-6">
        <Field label="بحث" className="lg:col-span-2">{(p) => (
          <div className="relative"><Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-ui-muted" aria-hidden="true" />
            <Input {...p} className="ps-9" type="search" value={q} onChange={(e) => { setQ(e.target.value); setPg((s) => ({ ...s, page: 1 })); }} placeholder="اسم، رقم قومي، هاتف…" data-testid="eforms-search" /></div>
        )}</Field>
        <Field label="الحالة">{(p) => (
          <Select {...p} value={status} onChange={(e) => { setStatus(e.target.value); setPg((s) => ({ ...s, page: 1 })); }} data-testid="eforms-filter-status">
            <option value="">الكل</option>{(Object.keys(EF_STATUS_LABEL) as EfStatus[]).map((s) => <option key={s} value={s}>{EF_STATUS_LABEL[s]}</option>)}
            <option value="changed">تغيّر بعد المراجعة</option><option value="missing">محذوف من الملف</option>
          </Select>
        )}</Field>
        <Field label="الموافقة">{(p) => (
          <Select {...p} value={consent} onChange={(e) => { setConsent(e.target.value); setPg((s) => ({ ...s, page: 1 })); }}>
            <option value="">الكل</option><option value="ok">وافق</option><option value="no">لم يوافق</option><option value="unknown">غير محددة</option>
          </Select>
        )}</Field>
        <Field label="من تاريخ">{(p) => <DateField {...p} value={from} onChange={(e) => { setFrom(e.target.value); setPg((s) => ({ ...s, page: 1 })); }} />}</Field>
        <Field label="إلى تاريخ">{(p) => <DateField {...p} value={to} onChange={(e) => { setTo(e.target.value); setPg((s) => ({ ...s, page: 1 })); }} />}</Field>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ui-muted" aria-live="polite">{list.total.toLocaleString(numLocale())} سجلًا مطابقًا</p>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={refresh} data-testid="eforms-reload"><RefreshCw className="size-4" aria-hidden="true" />تحديث</Button>
          {type.canExport && <Button variant="secondary" onClick={() => void exportCsv()} data-testid="eforms-export"><Download className="size-4" aria-hidden="true" />تصدير CSV</Button>}
        </div>
      </div>
      {list.error && <div role="alert" className="rounded-ui-md border border-ui-danger/40 bg-ui-danger/10 p-3 text-sm text-ui-danger">{list.error}</div>}
      <DataTable<EfRow>
        testId="eforms-table" rowTestId="eforms-row" caption={`سجلات ${type.label}`} rows={list.items} columns={cols} rowKey={(r) => r.id} resetKey={filterKey}
        loading={list.loading && list.items.length === 0} onRowClick={(r) => setOpen(r.id)} onRowActivate={(r) => setOpen(r.id)} pageSizes={[25, 50, 100]} defaultPageSize={25}
        remote={{ total: list.total, page: pg.page, pageSize: pg.size, sort, busy: list.loading, onPage: (p) => setPg((s) => ({ ...s, page: p })), onPageSize: (n) => setPg({ page: 1, size: n }), onSort: setSort }}
        empty={<EmptyState icon={FileSearch} title="لا توجد سجلات" description={list.total === 0 && !q && !status ? 'لم يُستورد شيء بعد. اطلب من مدير الاستمارات تشغيل المزامنة.' : 'لا توجد سجلات تطابق المرشّحات.'} />}
      />
      <EformsDetail id={open} type={type} onClose={() => setOpen(null)} onChanged={refresh} />
    </div>
  );
}

function EformsDetail({ id, type, onClose, onChanged }: { id: string | null; type: EfTypeOverview; onClose: () => void; onChanged: () => void }) {
  const { showToast } = useToast();
  const [d, setD] = useState<EfDetail | null>(null); const [err, setErr] = useState('');
  const [status, setStatus] = useState<EfStatus>('new'); const [note, setNote] = useState(''); const [busy, setBusy] = useState(false);
  const [citizen, setCitizen] = useState(''); const [priority, setPriority] = useState('عادي'); const [confirmConvert, setConfirmConvert] = useState(false);

  const load = useCallback(async (rid: string) => {
    setErr('');
    try { const r = await apiRequest<EfDetail>(`/api/eforms/submissions/${rid}`); setD(r); setStatus(r.status); setNote(r.reviewNote ?? ''); setCitizen(r.suggestedCitizen?.id ?? ''); }
    catch (e) { setErr(errMsg(e)); }
  }, []);
  useEffect(() => {
    if (!id) { setD(null); setErr(''); setConfirmConvert(false); return; }
    setD(null); void load(id);
  }, [id, load]);

  const searchCitizens = useCallback(async (text: string) => {
    const r = await apiRequest<{ items: { id: string; fullName: string; nationalId: string; phone: string; registrationNumber: string }[]; total: number }>(`/api/lists/lookup/citizens?q=${encodeURIComponent(text)}`);
    return { options: r.items.map((c): ComboOption => ({ value: c.id, label: c.fullName, hint: `${c.registrationNumber} · ${c.phone}`, search: `${c.nationalId} ${c.phone}` })), total: r.total ?? r.items.length };
  }, []);

  const save = async () => {
    if (!d) return; setBusy(true);
    try { await apiRequest(`/api/eforms/submissions/${d.id}`, { method: 'PATCH', body: JSON.stringify({ status, note, expectedVersion: d.version }) }); showToast('تم حفظ المراجعة', 'success'); await load(d.id); onChanged(); }
    catch (e) { showToast('تعذّر الحفظ', 'error', errMsg(e)); } finally { setBusy(false); }
  };
  const convert = async () => {
    if (!d) return; setBusy(true);
    try {
      const r = await apiRequest<{ requestNumber: string; alreadyConverted: boolean }>(`/api/eforms/submissions/${d.id}/convert`, { method: 'POST', body: JSON.stringify({ citizenId: citizen, priority }) });
      showToast(r.alreadyConverted ? `الشكوى محوّلة سابقًا إلى الطلب ${r.requestNumber}` : `أُنشئ الطلب ${r.requestNumber}`, 'success'); setConfirmConvert(false); await load(d.id); onChanged();
    } catch (e) { showToast('تعذّر التحويل', 'error', errMsg(e)); } finally { setBusy(false); }
  };

  const canConvert = !!d && d.section === 'complaints' && d.permissions.convert && d.status === 'approved' && !d.linkedRequest;
  return (
    <Drawer open={!!id} onClose={onClose} title={d ? `${d.typeLabel} · ${d.formName}` : 'السجل'} description={d ? `استُورد ${fmtDateTime(d.importedAt)} · الصف ${d.sourceRow} في الملف` : undefined} className="eforms-drawer" testId="eforms-detail"
      footer={d?.permissions.review ? <><Button variant="secondary" onClick={onClose}>إغلاق</Button><Button variant="primary" onClick={() => void save()} disabled={busy} data-testid="eforms-save">{busy ? 'جارٍ الحفظ…' : 'حفظ المراجعة'}</Button></> : <Button variant="secondary" onClick={onClose}>إغلاق</Button>}>
      {err && <div role="alert" className="rounded-ui-md border border-ui-danger/40 bg-ui-danger/10 p-3 text-sm text-ui-danger">{err}</div>}
      {!d && !err && <p className="text-sm text-ui-muted">جارٍ التحميل…</p>}
      {d && (
        <div className="space-y-5">
          <div className="flex flex-wrap gap-1.5">
            <Badge tone={EF_STATUS_TONE[d.status]}>{EF_STATUS_LABEL[d.status]}</Badge>
            {d.changedAfterReview && <Badge tone="warn" icon={AlertTriangle}>تغيّر في الملف بعد المراجعة — راجعه من جديد</Badge>}
            {d.missing && <Badge tone="neutral">لم يعد موجودًا في الملف (محفوظ هنا)</Badge>}
            {d.consentOk === true && <Badge tone="success" icon={CheckCircle2}>وافق صاحب البيانات</Badge>}
            {d.consentOk !== true && <Badge tone={d.requireConsent ? 'danger' : 'neutral'}>{d.consentOk === false ? 'لم يوافق' : 'الموافقة غير محددة'}</Badge>}
          </div>
          {d.purpose && <p className="rounded-ui-sm bg-ui-surface-2 p-3 text-xs text-ui-muted"><b>الغرض:</b> {d.purpose}{d.retentionDays > 0 && ` · مدة الاحتفاظ ${d.retentionDays} يومًا`}</p>}
          <dl className="grid gap-3 sm:grid-cols-2" data-testid="eforms-detail-fields">
            {d.fields.map((f) => (
              <div key={f.key} className={f.type === 'longtext' ? 'sm:col-span-2' : ''}>
                <dt className="text-xs font-semibold text-ui-muted">{f.label}{f.sensitive && <span className="ms-1 text-ui-warn">(حساس)</span>}</dt>
                <dd className="mt-0.5 whitespace-pre-wrap break-words text-sm text-ui-text">{f.value || '—'}</dd>
              </div>
            ))}
          </dl>
          {d.permissions.review && (
            <div className="space-y-3 rounded-ui-md border border-ui-border p-3">
              <h3 className="text-sm font-bold">المراجعة</h3>
              <Field label="الحالة">{(p) => <Select {...p} value={status} onChange={(e) => setStatus(e.target.value as EfStatus)} data-testid="eforms-status">{(Object.keys(EF_STATUS_LABEL) as EfStatus[]).map((s) => <option key={s} value={s}>{EF_STATUS_LABEL[s]}</option>)}</Select>}</Field>
              <Field label="ملاحظة المراجعة" hint="تُحفظ في سجل السجل؛ لا تكتب بيانات لا لزوم لها.">{(p) => <Textarea {...p} value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={1000} />}</Field>
              {d.section === 'graduates' && <p className="text-xs text-ui-muted">اعتماد طلب خريج لا يُنشئ ملف مواطن تلقائيًا.</p>}
              {d.section === 'memberships' && <p className="text-xs text-ui-muted">اعتماد طلب العضوية لا يضيف عضوًا ولا يشارك بياناته مع أي قسم آخر.</p>}
            </div>
          )}
          {d.section === 'complaints' && (
            <div className="space-y-3 rounded-ui-md border border-ui-border p-3" data-testid="eforms-convert">
              <h3 className="text-sm font-bold">تحويل إلى طلب رسمي</h3>
              {d.linkedRequest ? <p className="text-sm">حُوّلت إلى الطلب <b className="font-mono-num" data-testid="eforms-linked-request">{d.linkedRequest.requestNumber}</b> (لا يمكن تحويلها مرة أخرى).</p>
                : !d.permissions.convert ? <p className="text-xs text-ui-muted">لا تملك صلاحية تحويل الشكاوى وإنشاء الطلبات.</p>
                : d.status !== 'approved' ? <p className="text-xs text-ui-muted">اعتمد الشكوى أولًا (احفظ الحالة «معتمد») ثم حوّلها.</p>
                : <>
                  <Field label="المواطن صاحب الشكوى" hint={d.suggestedCitizen ? `اقتراح بنفس الرقم القومي: ${d.suggestedCitizen.fullName} (${d.suggestedCitizen.registrationNumber})` : 'اختر مواطنًا من السجل؛ لا يُنشأ ملف مواطن تلقائيًا.'} required>
                    {(p) => <Combobox {...p} value={citizen} onChange={(v) => setCitizen(v)} search={searchCitizens} placeholder="ابحث بالاسم أو الرقم القومي أو الهاتف" />}
                  </Field>
                  <Field label="الأولوية">{(p) => <Select {...p} value={priority} onChange={(e) => setPriority(e.target.value)}><option>عادي</option><option>عاجل</option><option>عاجل جداً</option></Select>}</Field>
                  {!confirmConvert ? <Button variant="accent" disabled={!canConvert || !citizen} onClick={() => setConfirmConvert(true)} data-testid="eforms-convert-btn">تحويل إلى طلب</Button>
                    : <div className="flex flex-wrap items-center gap-2 rounded-ui-sm bg-ui-warn/10 p-2 text-sm"><span>سيُنشأ طلب «شكوى / وارد» رسمي مرتبط بهذا السجل. متابعة؟</span>
                      <Button variant="primary" onClick={() => void convert()} disabled={busy} data-testid="eforms-convert-confirm">نعم، حوّل</Button><Button variant="secondary" onClick={() => setConfirmConvert(false)}>إلغاء</Button></div>}
                </>}
            </div>
          )}
          <div>
            <h3 className="mb-2 text-sm font-bold">سجل المراجعة</h3>
            {d.events.length === 0 ? <p className="text-xs text-ui-muted">لا توجد مراجعات بعد.</p> : (
              <ol className="space-y-2 text-xs">{d.events.map((ev, i) => (
                <li key={i} className="rounded-ui-sm bg-ui-surface-2 p-2"><span className="font-semibold">{ev.actor_name}</span> · <span className="font-mono-num text-ui-muted">{fmtDateTime(ev.at)}</span>
                  {ev.to_status && <> · {EF_STATUS_LABEL[(ev.from_status ?? 'new') as EfStatus] ?? ev.from_status} ← <b>{EF_STATUS_LABEL[ev.to_status as EfStatus] ?? ev.to_status}</b></>}{ev.note && <p className="mt-1 text-ui-muted">{ev.note}</p>}</li>
              ))}</ol>
            )}
          </div>
        </div>
      )}
    </Drawer>
  );
}
