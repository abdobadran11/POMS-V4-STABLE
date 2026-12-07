import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Plus,
  Search,
  Edit3,
  Power,
  Trash2,
  Upload,
  X,
  FileSpreadsheet,
  FileDown,
  Download,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiRequest, downloadAuthorizedFile } from '../../lib/api';
import { Ministry } from '../../types/poms';
import { fetchAllIds, fetchAllRows, useServerList, type ListParams } from '../../lib/serverList';
import { exportRowsToExcel, toIsoDate } from '../../utils/formatters';
import { exportTableToArabicPdf } from '../../utils/pdfExport';
import { StatusTag } from '../common/StatusTag';
import { ConfirmDialog, DataTable, Field, Input, useDirty, useDiscardGuard, useFieldErrors, type Column, Button, Modal } from '../../ui';
import { MinistryWhatsAppPanelButton } from '../whatsapp/MinistryWhatsAppPanel';

/** A ministry with its request totals, computed by the database. */
type MinistryRow = Ministry & { requestCount?: number; completedCount?: number };

interface MinistriesViewProps {
  /** Reference list (names for pickers and the default code); the table itself comes from the server. */
  ministries: Ministry[];
  dataVersion: number;
  loading: boolean;
  openCreateInitially?: boolean;
  onConsumeOpenCreate?: () => void;
  initialSearchQuery?: string;
  onRefresh: () => Promise<void>;
}

export function MinistriesView({
  ministries,
  dataVersion,
  loading,
  openCreateInitially,
  onConsumeOpenCreate,
  initialSearchQuery,
  onRefresh,
}: MinistriesViewProps) {
  const { hasPermission } = useAuth();
  const { showToast } = useToast();

  const [searchQuery, setSearchQuery] = useState(initialSearchQuery || '');
  const [sectorFilter, setSectorFilter] = useState<string>('all');
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<Ministry | null>(null);

  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [sector, setSector] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [departmentsText, setDepartmentsText] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  // typed work is protected: Esc, the backdrop and «إلغاء» ask before discarding a changed form (nothing is saved until the form is submitted)
  const guard = useDiscardGuard(useDirty(showModal, [name, code, sector, contactPerson, phone, email, address, departmentsText, notes]), saving, () => setShowModal(false));
  const { errors, setErrors, clear, reset: resetErrors, focusFirst } = useFieldErrors();
  const [seedingOfficial, setSeedingOfficial] = useState(false);

  useEffect(() => {
    if (initialSearchQuery !== undefined && initialSearchQuery !== '') {
      setSearchQuery(initialSearchQuery);
    }
  }, [initialSearchQuery]);

  useEffect(() => {
    if (openCreateInitially) {
      openCreate();
      onConsumeOpenCreate?.();
    }
  }, [openCreateInitially]);

  const canManage = hasPermission('ministries.manage');
  const canViewWhatsApp = hasPermission('whatsapp.view');
  const canDelete = hasPermission('ministries.manage') || hasPermission('employees.manage');

  const sectors = useMemo(() => {
    const set = new Set<string>();
    for (const m of ministries) {
      if (m.sector) set.add(m.sector);
    }
    return Array.from(set);
  }, [ministries]);

  // The database searches, filters, sorts and counts (including each ministry's request totals); the browser receives one page.
  const [sort, setSort] = useState<{ id: string; dir: 'asc' | 'desc' } | null>(null);
  const [pg, setPg] = useState({ page: 1, size: 50, key: '' });
  const filters: ListParams = { q: searchQuery.trim(), sector: sectorFilter === 'all' ? '' : sectorFilter };
  const filterKey = JSON.stringify([filters, sort]);
  const page = pg.key === filterKey ? pg.page : 1;
  const list = useServerList<MinistryRow>('/api/lists/ministries', { ...filters, sort: sort?.id, dir: sort?.dir, page, pageSize: pg.size }, dataVersion);
  const filtered = list.items;


  const openCreate = () => {
    resetErrors();
    setEditing(null);
    setName('');
    setCode('');
    setSector('خدمات عامة');
    setContactPerson('');
    setPhone('');
    setEmail('');
    setAddress('');
    setDepartmentsText('');
    setNotes('');
    setShowModal(true);
  };

  const openEdit = (m: Ministry) => {
    resetErrors();
    setEditing(m);
    setName(m.name);
    setCode(m.code);
    setSector(m.sector);
    setContactPerson(m.contactPerson || '');
    setPhone(m.phone || '');
    setEmail(m.email || '');
    setAddress(m.address || '');
    setDepartmentsText(m.departments.join('، '));
    setNotes(m.notes || '');
    setShowModal(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || saving) return;

    const trimmedName = name.trim();
    const found: Record<string, string> = {};
    if (trimmedName.length < 2) found.name = 'يرجى إدخال اسم الوزارة / الجهة.';
    if (!code.trim()) found.code = 'يرجى إدخال الكود المختصر.';
    if (!sector.trim()) found.sector = 'يرجى إدخال القطاع.';
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) found.email = 'صيغة البريد الإلكتروني غير صحيحة.';
    if (Object.keys(found).length > 0) {
      setErrors(found);
      showToast('يرجى تصحيح الحقول المحددة بالأحمر.', 'warning');
      focusFirst(e.currentTarget as HTMLElement);
      return;
    }
    setErrors({});
    const departments = departmentsText
      .split(/[,،]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 30);

    setSaving(true);
    try {
      const payload = {
        name: trimmedName,
        code: code.trim() || editing?.code || `MIN-${ministries.length + 1}`,
        sector: sector.trim() || 'عام',
        contactPerson: contactPerson.trim(),
        phone: phone.trim(),
        email: email.trim(),
        address: address.trim(),
        departments,
        notes: notes.trim(),
      };
      if (editing) {
        await apiRequest(`/api/ministries/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        showToast('تم تحديث بيانات الوزارة بنجاح.', 'success');
      } else {
        await apiRequest('/api/ministries', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast('تمت إضافة الوزارة وإنشاء مجلدها الخاص بالأرشيف.', 'success');
      }
      setShowModal(false); // close the dialog right away: the list refresh below must not leave the page inert behind it
      await onRefresh();
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'تعذر حفظ الوزارة.';
      if (/الكود/.test(msg)) setErrors({ code: msg }); else if (/اسم|الاسم/.test(msg)) setErrors({ name: msg });
      showToast(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (m: Ministry) => {
    if (!canManage) return;
    try {
      await apiRequest(`/api/ministries/${m.id}`, {
        method: 'PUT',
        body: JSON.stringify({ isActive: !m.isActive }),
      });
      await onRefresh();
      showToast(m.isActive ? 'تم تعطيل الوزارة.' : 'تم تفعيل الوزارة.', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر التحديث.', 'error');
    }
  };

  const handleSafeDelete = async (m: Ministry) => {
    if (!canDelete) return;
    try {
      await apiRequest(`/api/ministries/${m.id}`, { method: 'DELETE' });
      await onRefresh();
      showToast('تم نقل الوزارة إلى سلة المهملات الخاصة بمدير المكتب.', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر حذف الوزارة.', 'warning');
    }
  };

  const handleImportMinistries = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !canManage) return;
    try {
      const buf = await file.arrayBuffer();
      const XLSX = await import('xlsx'); // loaded on first import, not at start-up
      const wb = XLSX.read(buf);
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[wb.SheetNames[0]]);
      const res = await apiRequest<{ added: number }>('/api/ministries/import', {
        method: 'POST',
        body: JSON.stringify({ rows }),
      });
      await onRefresh();
      showToast(`تم استيراد ${res.added} وزارة بدون تكرار.`, 'success');
    } catch {
      showToast('تعذر قراءة ملف الوزارات.', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleSeedOfficialMinistries = async () => {
    if (!canManage || seedingOfficial) return;
    setSeedingOfficial(true);
    try {
      const res = await apiRequest<{ added: number; total: number }>('/api/ministries/seed-official', {
        method: 'POST',
      });
      await onRefresh();
      if (res.added > 0) {
        showToast(`تمت إضافة ${res.added} وزارة وجهة حكومية رسمية بنجاح.`, 'success');
      } else {
        showToast(`جميع الوزارات والجهات الرسمية (${res.total}) مضافة بالفعل.`, 'info');
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر استكمال القائمة الرسمية.', 'error');
    } finally {
      setSeedingOfficial(false);
    }
  };

  const rowsToExport = () => fetchAllRows<MinistryRow>('/api/lists/ministries', { ...filters, sort: sort?.id, dir: sort?.dir });

  const handleExportMinistriesExcel = async () => {
    let all: MinistryRow[]; try { all = await rowsToExport(); } catch (e) { showToast(e instanceof Error ? e.message : 'تعذر قراءة الجهات للتصدير.', 'error'); return; }
    const rows = all.map((m) => ({
      'الكود': m.code,
      'اسم الوزارة / الجهة': m.name,
      'القطاع': m.sector,
      'مسؤول الاتصال': m.contactPerson || '—',
      'الهاتف': m.phone || '—',
      'إجمالي الطلبات': m.requestCount ?? 0,
      'الحالة': m.isActive ? 'نشط' : 'معطل',
    }));
    void exportRowsToExcel(rows, 'الوزارات', `الوزارات_والجهات_${toIsoDate()}.xlsx`).then(
      () => showToast('تم تصدير سجل الوزارات بصيغة Excel.', 'success'),
      (err: unknown) => showToast(err instanceof Error ? err.message : 'تعذر تصدير ملف Excel.', 'error'),
    );
  };

  const handleExportMinistriesPdf = async () => {
    let all: MinistryRow[]; try { all = await rowsToExport(); } catch (e) { showToast(e instanceof Error ? e.message : 'تعذر قراءة الجهات للتصدير.', 'error'); return; }
    exportTableToArabicPdf({
      title: 'دليل الوزارات والجهات الحكومية',
      subtitle: 'كشف الجهات المتعامل معها مكتب النائب محمد كليب وإحصائية الطلبات المرتبطة',
      summary: [
        { label: 'إجمالي الجهات', value: all.length },
        { label: 'جهات نشطة', value: all.filter((m) => m.isActive).length },
      ],
      columns: ['الكود', 'اسم الوزارة / الجهة', 'القطاع', 'مسؤول الاتصال', 'الهاتف', 'عدد الطلبات', 'الحالة'],
      rows: all.map((m) => [
        m.code,
        m.name,
        m.sector,
        m.contactPerson || '—',
        m.phone || '—',
        m.requestCount ?? 0,
        m.isActive ? 'نشط' : 'معطل',
      ]),
    });
    showToast('تم فتح نافذة تصدير دليل الوزارات بصيغة PDF.', 'success');
  };

  const ministryColumns: Column<MinistryRow>[] = [
    { id: 'code', header: 'الكود', sort: (x, y) => x.code.localeCompare(y.code, undefined, { numeric: true }), className: 'font-mono-num font-bold text-ui-link', cell: (m) => m.code },
    {
      id: 'name', header: 'اسم الوزارة / الجهة', label: 'الاسم', sort: (x, y) => x.name.localeCompare(y.name, 'ar'), className: 'font-semibold text-ui-text',
      cell: (m) => (<>{m.name}{m.departments.length > 0 && <span className="block text-[11px] font-normal text-ui-muted mt-0.5">الإدارات: {m.departments.join('، ')}</span>}</>),
    },
    { id: 'sector', header: 'القطاع', sort: (x, y) => x.sector.localeCompare(y.sector, 'ar'), className: 'text-ui-muted', cell: (m) => m.sector },
    { id: 'contact', header: 'مسؤول الاتصال', className: 'text-ui-muted', cell: (m) => (<>{m.contactPerson || '—'}{m.phone && <span className="block font-mono-num text-[11px]">{m.phone}</span>}</>) },
    {
      id: 'reqs', header: 'الطلبات المرتبطة', sort: (x, y) => (x.requestCount ?? 0) - (y.requestCount ?? 0), className: 'font-mono-num',
      cell: (m) => (<><span className="font-bold text-ui-text">{m.requestCount ?? 0}</span><span className="text-ui-muted mx-1">/</span><span className="text-ui-success">مكتمل: {m.completedCount ?? 0}</span></>),
    },
    { id: 'status', header: 'الحالة', sort: (x, y) => Number(y.isActive) - Number(x.isActive), cell: (m) => <StatusTag status={m.isActive ? 'نشط' : 'معطل'} /> },
    ...(canViewWhatsApp ? [{ id: 'wa', header: 'واتساب', cell: (m: MinistryRow) => <MinistryWhatsAppPanelButton ministry={m} /> }] : []),
    ...(canManage ? [{
      id: 'actions', header: 'إجراءات',
      cell: (m: MinistryRow) => (
        <div className="flex items-center gap-1.5">
          <button type="button" onClick={() => openEdit(m)} className="p-1.5 rounded hover:bg-ui-surface-2 text-ui-muted cursor-pointer" title="تعديل" aria-label={`تعديل ${m.name}`}><Edit3 className="w-4 h-4" /></button>
          <button type="button" onClick={() => void toggleActive(m)} className="p-1.5 rounded hover:bg-ui-surface-2 text-ui-warn cursor-pointer" title={m.isActive ? 'تعطيل' : 'تفعيل'} aria-label={`${m.isActive ? 'تعطيل' : 'تفعيل'} ${m.name}`}><Power className="w-4 h-4" /></button>
          {canDelete && <button type="button" onClick={() => void handleSafeDelete(m)} className="p-1.5 rounded hover:bg-ui-danger-soft text-ui-danger cursor-pointer" title="حذف آمن" aria-label={`حذف آمن ${m.name}`}><Trash2 className="w-4 h-4" /></button>}
        </div>
      ),
    }] : []),
  ];

  return (
    <div className="space-y-6">
      <div className="bg-ui-surface border border-ui-border rounded-ui-md p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-ui-link">قاعدة بيانات الوزارات والجهات الحكومية</h2>
          <p className="text-xs text-ui-muted mt-1">
            إجمالي الجهات المسجلة: <span className="font-bold font-mono-num text-ui-text">{ministries.length}</span> جهة · يتم إنشاء مجلد أرشيف مستقل لكل وزارة
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void downloadAuthorizedFile('/api/local-storage/excel/ministries', 'سجل_الوزارات.xlsx')}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-ui-sm border border-ui-success bg-ui-success-soft text-ui-success text-xs font-semibold hover:opacity-90 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>شيت الوزارات (.xlsx)</span>
          </button>
          {list.total > 0 && (
            <>
              <button
                type="button"
                onClick={() => void handleExportMinistriesExcel()}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-ui-sm border border-[#C5A253] bg-[#C5A253]/10 text-ui-link text-xs font-semibold hover:bg-[#C5A253]/20 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>تصدير Excel</span>
              </button>
              <button
                type="button"
                onClick={() => void handleExportMinistriesPdf()}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-ui-sm border border-rose-300 bg-rose-50 text-rose-800 text-xs font-semibold hover:bg-rose-100 cursor-pointer"
              >
                <FileDown className="w-4 h-4" />
                <span>تصدير PDF</span>
              </button>
            </>
          )}
          {canManage && (
            <>
              <button
                type="button"
                disabled={seedingOfficial}
                onClick={() => void handleSeedOfficialMinistries()}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-ui-sm border border-ui-brand bg-[#0F2C59]/5 text-ui-link text-xs font-semibold hover:bg-[#0F2C59]/10 disabled:opacity-60 cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${seedingOfficial ? 'animate-spin' : ''}`} />
                <span>{seedingOfficial ? 'جارٍ الاستكمال...' : 'استكمال القائمة الرسمية'}</span>
              </button>
              <label className="inline-flex items-center gap-2 px-4 py-2 rounded-ui-sm border border-ui-border-strong bg-ui-surface text-ui-text text-xs font-semibold hover:bg-ui-surface-2 cursor-pointer">
                <Upload className="w-4 h-4" />
                <span>استيراد Excel</span>
                <input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => void handleImportMinistries(e)} className="hidden" />
              </label>
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-ui-sm bg-ui-brand text-ui-on-brand text-xs font-semibold hover:bg-ui-brand-hover cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة وزارة / جهة</span>
              </button>
            </>
          )}
        </div>
      </div>

      <div className="bg-ui-surface border border-ui-border rounded-ui-md p-4 flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-ui-muted absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="بحث في الوزارات والجهات"
            placeholder="بحث باسم الوزارة أو الكود أو القطاع أو الإدارة..."
            className="w-full rounded-ui-sm border border-ui-border-strong pr-9 pl-3 py-2 text-xs focus:border-ui-brand focus:outline-none"
          />
        </div>
        {sectors.length > 0 && (
          <select
            value={sectorFilter}
            onChange={(e) => setSectorFilter(e.target.value)}
            className="rounded-ui-sm border border-ui-border-strong bg-ui-surface px-3 py-2 text-xs font-semibold text-ui-text focus:border-ui-brand focus:outline-none"
          >
            <option value="all">جميع القطاعات ({ministries.length})</option>
            {sectors.map((sec) => (
              <option key={sec} value={sec}>
                {sec}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="bg-ui-surface border border-ui-border rounded-ui-md overflow-hidden">
        {(loading || (list.loading && list.items.length === 0)) && !list.error ? (
          <div className="p-8 space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-10 bg-ui-surface-2 rounded animate-pulse" />
            ))}
          </div>
        ) : list.total === 0 && !list.loading ? (
          <div className="p-12 text-center">
            <div className="w-14 h-14 rounded-full bg-[#0F2C59]/10 text-ui-link flex items-center justify-center mx-auto mb-4">
              <Building2 className="w-7 h-7" />
            </div>
            <h3 className="text-base font-bold text-ui-text mb-1.5">لا توجد وزارات مسجلة حالياً</h3>
            <p className="text-xs text-ui-muted max-w-md mx-auto mb-5">
              يمكنك إضافة الوزارات والجهات الحكومية يدوياً أو استيراد ملف قائمة الوزارات الرسمي بدون تكرار.
            </p>
            {canManage && (
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-ui-sm bg-ui-brand text-ui-on-brand text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة أول وزارة</span>
              </button>
            )}
          </div>
        ) : (
          <DataTable<MinistryRow>
            testId="ministries-table"
            caption="الوزارات والجهات"
            rows={filtered}
            columns={ministryColumns}
            rowKey={(m) => m.id}
            resetKey={filterKey}
            remote={{ total: list.total, page, pageSize: pg.size, sort, busy: list.loading, onPage: (p) => setPg({ page: p, size: pg.size, key: filterKey }), onPageSize: (n) => setPg({ page: 1, size: n, key: filterKey }), onSort: setSort, loadAllIds: () => fetchAllIds('/api/lists/ministries', { ...filters, sort: sort?.id, dir: sort?.dir }) }}
            onRowActivate={canManage ? openEdit : undefined}
          />
        )}
      </div>

      <ConfirmDialog open={guard.asking} onClose={guard.stopAsking} onConfirm={() => { guard.stopAsking(); guard.discard(); }} danger title="إغلاق دون حفظ؟" message="لم تُحفظ بيانات هذه الجهة بعد. إن أغلقتَ النافذة الآن فستضيع التعديلات." confirmLabel="إغلاق وتجاهل" cancelLabel="متابعة التعبئة" />
      <Modal open={showModal} onClose={guard.requestClose} title={editing ? `تعديل: ${editing.name}` : 'إضافة وزارة أو جهة حكومية'} className="max-w-xl" dismissOnBackdrop={false}>
            <form onSubmit={handleSave} noValidate className="space-y-4" data-testid="ministry-form">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="اسم الوزارة / الجهة" required error={errors.name} className="sm:col-span-2">
                  {(p) => <Input {...p} type="text" name="name" value={name} onChange={(e) => { setName(e.target.value); clear('name'); }} />}
                </Field>
                <Field label="الكود المختصر" required error={errors.code}>
                  {(p) => <Input {...p} type="text" name="code" dir="ltr" placeholder="MOH" className="font-mono-num text-start" value={code} onChange={(e) => { setCode(e.target.value); clear('code'); }} />}
                </Field>
                <Field label="القطاع" required error={errors.sector}>
                  {(p) => <Input {...p} type="text" name="sector" value={sector} onChange={(e) => { setSector(e.target.value); clear('sector'); }} />}
                </Field>
                <Field label="مسؤول الاتصال">{(p) => <Input {...p} type="text" name="contactPerson" value={contactPerson} onChange={(e) => setContactPerson(e.target.value)} />}</Field>
                <Field label="رقم الهاتف">{(p) => <Input {...p} type="text" name="phone" inputMode="tel" dir="ltr" className="font-mono-num text-start" value={phone} onChange={(e) => setPhone(e.target.value)} />}</Field>
                <Field label="البريد الإلكتروني" error={errors.email} className="sm:col-span-2">
                  {(p) => <Input {...p} type="email" name="email" dir="ltr" className="text-start" value={email} onChange={(e) => { setEmail(e.target.value); clear('email'); }} />}
                </Field>
                <Field label="العنوان" className="sm:col-span-2">{(p) => <Input {...p} type="text" name="address" value={address} onChange={(e) => setAddress(e.target.value)} />}</Field>
                <Field label="الإدارات التابعة (مفصولة بفاصلة)" className="sm:col-span-2">
                  {(p) => <Input {...p} type="text" name="departments" placeholder="إدارة التخطيط، إدارة خدمة المواطنين، الشؤون القانونية" value={departmentsText} onChange={(e) => setDepartmentsText(e.target.value)} />}
                </Field>
              </div>
              <div className="flex justify-end gap-3 border-t border-ui-border pt-4">
                <Button variant="secondary" disabled={saving} onClick={guard.requestClose}>إلغاء</Button>
                <Button type="submit" loading={saving}>{saving ? 'جارٍ الحفظ...' : 'حفظ الوزارة'}</Button>
              </div>
            </form>
      </Modal>
    </div>
  );
}
