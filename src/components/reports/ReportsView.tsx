import { useState } from 'react';
import { FileSpreadsheet, FileDown, BarChart2, Lock } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { downloadAuthorizedFile } from '../../lib/api';
import { fetchAllRows, useServerList } from '../../lib/serverList';
import { Citizen, Employee, Ministry, RequestRecord, ROLE_LABELS } from '../../types/poms';
import { daysBetween, exportRowsToExcel, formatActiveHours, formatDateDMY, toIsoDate } from '../../utils/formatters';
import { exportTableToArabicPdf } from '../../utils/pdfExport';
import { EntityWhatsAppButton } from '../whatsapp/MinistryWhatsAppButton';
import { Button, Card, CardHeader, DataTable, EmptyState, Skeleton, Tabs, type Column } from '../../ui';

interface ReportsViewProps {
  /** bumped by the app after every change: the report refetches */
  dataVersion: number;
  ministries: Ministry[];
  employees: Employee[];
}

type ReportType = 'citizens' | 'requests' | 'incoming' | 'outgoing' | 'ministries' | 'employees' | 'overdue';
type Row = Record<string, string | number>;
type MinistryRaw = { id: string; code: string; name: string; total: number; done: number };
type EmployeeRaw = { uid: string; done: number };
type Raw = Citizen | RequestRecord | MinistryRaw | EmployeeRaw;

const REPORT_TABS: Array<{ id: ReportType; label: string }> = [
  { id: 'requests', label: 'الطلبات الشامل' },
  { id: 'citizens', label: 'المواطنين' },
  { id: 'incoming', label: 'الوارد' },
  { id: 'outgoing', label: 'الصادر' },
  { id: 'ministries', label: 'أداء الوزارات' },
  { id: 'employees', label: 'أداء الموظفين ومدة الاتصال القديمة (غير دقيقة)' },
  { id: 'overdue', label: 'الطلبات المتأخرة' },
];

const TITLES: Record<ReportType, string> = {
  citizens: 'تقرير قاعدة بيانات المواطنين',
  requests: 'التقرير الشامل للطلبات',
  incoming: 'تقرير المراسلات الواردة',
  outgoing: 'تقرير المراسلات الصادرة',
  ministries: 'تقرير أداء الوزارات والجهات',
  employees: 'تقرير أداء ونشاط الموظفين',
  overdue: 'تقرير الطلبات المتأخرة (> 7 أيام)',
};

/** Reports: the database builds the rows of the report being looked at (one page for the preview; every row only when exporting). */
export function ReportsView({ dataVersion, ministries, employees }: ReportsViewProps) {
  const { hasPermission } = useAuth();
  const { showToast } = useToast();

  const [reportType, setReportType] = useState<ReportType>('requests');
  const [pg, setPg] = useState({ page: 1, size: 50, key: '' });
  const page = pg.key === reportType ? pg.page : 1;
  const showEntityWhatsApp = reportType === 'ministries' && hasPermission('whatsapp.view');
  const canViewReports = hasPermission('reports.view');
  const canExportSensitive = hasPermission('reports.export') || hasPermission('citizens.export');
  const list = useServerList<Raw>('/api/lists/reports/rows', { type: reportType, page, pageSize: pg.size }, dataVersion, canViewReports);

  if (!canViewReports) {
    return (
      <Card className="p-12 text-center">
        <Lock className="mx-auto mb-3 size-8 text-ui-danger" aria-hidden="true" />
        <p className="text-sm font-bold text-ui-text">صلاحية مقيدة</p>
        <p className="mt-1 text-xs text-ui-muted">لا يملك دورك الوظيفي صلاحية عرض التقارير الإحصائية أو تصديرها.</p>
      </Card>
    );
  }

  /** raw database rows → the rows (Arabic column names) the screen shows and the exports write */
  const toRows = (type: ReportType, items: Raw[]): Row[] => {
    switch (type) {
      case 'citizens':
        return (items as Citizen[]).map((c) => ({
          'رقم التسجيل': c.registrationNumber, 'الاسم': c.fullName, 'الرقم القومي': canExportSensitive ? c.nationalId : 'مقيد الصلاحية', 'الهاتف': c.phone, 'المحافظة': c.governorate,
          'القسم / المركز': c.center, 'الحالة': c.reviewStatus, 'تاريخ التسجيل': formatDateDMY(c.createdAt),
        }));
      case 'incoming':
        return (items as RequestRecord[]).map((r) => ({ 'رقم الطلب': r.requestNumber, 'رقم الوارد': r.waredNumber || '', 'الموضوع': r.title, 'المواطن': r.citizenName, 'الحالة': r.status, 'التاريخ': formatDateDMY(r.submissionDate) }));
      case 'outgoing':
        return (items as RequestRecord[]).map((r) => ({ 'رقم الطلب': r.requestNumber, 'رقم الصادر': r.saderNumber || '', 'الموضوع': r.title, 'الوزارة': r.ministryName || '—', 'الحالة': r.status, 'التاريخ': formatDateDMY(r.submissionDate) }));
      case 'ministries':
        return (items as MinistryRaw[]).map((m) => ({ 'الكود': m.code, 'الوزارة': m.name, 'إجمالي الطلبات': m.total, 'المكتملة': m.done, 'نسبة الاستجابة %': m.total > 0 ? Math.round((m.done / m.total) * 100) : 0 }));
      case 'employees': {
        const done = new Map((items as EmployeeRaw[]).map((x) => [x.uid, x.done]));
        return employees.map((emp) => ({
          'الموظف': emp.fullName, 'المسمى الوظيفي': emp.jobTitle, 'الدور': ROLE_LABELS[emp.role], 'مدة الاتصال القديمة (غير دقيقة)': formatActiveHours(emp.activeSeconds),
          'الشكاوى/الطلبات': emp.requestsCreatedCount || 0, 'الخطابات': emp.lettersCreatedCount || 0, 'المكتملة': done.get(emp.uid) ?? 0,
        }));
      }
      case 'overdue':
        return (items as RequestRecord[]).map((r) => ({ 'رقم الطلب': r.requestNumber, 'الموضوع': r.title, 'المواطن': r.citizenName, 'الوزارة': r.ministryName || '—', 'أيام التأخير': daysBetween(r.submissionDate), 'الحالة': r.status }));
      case 'requests':
      default:
        return (items as RequestRecord[]).map((r) => ({ 'رقم الطلب': r.requestNumber, 'النوع': r.requestType, 'الاتجاه': r.direction, 'الموضوع': r.title, 'المواطن': r.citizenName, 'الوزارة': r.ministryName || '—', 'الحالة': r.status, 'تاريخ التقديم': formatDateDMY(r.submissionDate) }));
    }
  };

  const title = TITLES[reportType];
  const pageRows = toRows(reportType, list.items);
  const headers = pageRows.length > 0 ? Object.keys(pageRows[0]) : [];
  const total = reportType === 'employees' ? employees.length : list.total;

  const allRows = async (): Promise<Row[] | null> => {
    try { return toRows(reportType, await fetchAllRows<Raw>('/api/lists/reports/rows', { type: reportType })); } catch { showToast('تعذر تجهيز بيانات التقرير.', 'error'); return null; }
  };

  const handleExportExcel = async () => {
    const rows = await allRows(); if (!rows) return;
    if (rows.length === 0) { showToast('لا توجد بيانات في هذا التقرير لتصديرها.', 'warning'); return; }
    void exportRowsToExcel(rows, title.slice(0, 28), `${title}_${toIsoDate()}.xlsx`).then(
      () => showToast('تم تصدير التقرير بصيغة Excel.', 'success'),
      (err: unknown) => showToast(err instanceof Error ? err.message : 'تعذر تصدير ملف Excel.', 'error'),
    );
  };

  const handleExportPdf = async () => {
    const rows = await allRows(); if (!rows) return;
    const cols = rows.length > 0 ? Object.keys(rows[0]) : [];
    exportTableToArabicPdf({
      title,
      subtitle: `تقرير إحصائي صادر من نظام مكتب النائب محمد كليب · عدد السجلات: ${rows.length}`,
      summary: [{ label: 'نوع التقرير', value: title }, { label: 'إجمالي السجلات', value: rows.length }],
      columns: cols.length > 0 ? cols : ['البيان'],
      rows: rows.map((r) => cols.map((h) => r[h])),
    });
    showToast('تم فتح نافذة تصدير التقرير بصيغة PDF.', 'success');
  };

  const handleExportKindPdf = async (kind: 'citizens' | 'employees' | 'requests' | 'ministries') => {
    if (kind === 'citizens') {
      const citizens = await fetchAllRows<Citizen>('/api/lists/citizens', {}).catch(() => null); if (!citizens) { showToast('تعذر تجهيز بيانات المواطنين.', 'error'); return; }
      exportTableToArabicPdf({
        title: 'سجل المواطنين الكامل',
        columns: ['رقم التسجيل', 'الاسم الرباعي', 'الرقم القومي', 'الهاتف', 'المحافظة', 'المركز', 'الحالة', 'تاريخ التسجيل'],
        rows: citizens.map((c) => [c.registrationNumber, c.fullName, c.nationalId, c.phone, c.governorate, c.center, c.reviewStatus, formatDateDMY(c.createdAt)]),
      });
    } else if (kind === 'employees') {
      exportTableToArabicPdf({
        title: 'سجل الموظفين والأداء',
        columns: ['الاسم الكامل', 'المسمى الوظيفي', 'القسم', 'مدة الاتصال القديمة (غير دقيقة)', 'الطلبات', 'الخطابات', 'الطباعة'],
        rows: employees.map((e) => [e.fullName, e.jobTitle, e.department, formatActiveHours(e.activeSeconds), e.requestsCreatedCount || 0, e.lettersCreatedCount || 0, e.printsCount || 0]),
      });
    } else if (kind === 'ministries') {
      exportTableToArabicPdf({
        title: 'سجل الوزارات والجهات الحكومية',
        columns: ['الكود', 'اسم الوزارة', 'القطاع', 'مسؤول الاتصال', 'الهاتف', 'الحالة'],
        rows: ministries.map((m) => [m.code, m.name, m.sector, m.contactPerson || '—', m.phone || '—', m.isActive ? 'نشط' : 'معطل']),
      });
    } else {
      const requests = await fetchAllRows<RequestRecord>('/api/lists/requests', {}).catch(() => null); if (!requests) { showToast('تعذر تجهيز بيانات الطلبات.', 'error'); return; }
      exportTableToArabicPdf({
        title: 'سجل الطلبات والشكاوى (الصادر والوارد)',
        columns: ['رقم الطلب', 'الاتجاه', 'النوع', 'الموضوع', 'المواطن', 'الوزارة', 'الحالة', 'التاريخ'],
        rows: requests.map((r) => [r.requestNumber, r.direction, r.requestType, r.title, r.citizenName, r.ministryName || '—', r.status, formatDateDMY(r.submissionDate)]),
      });
    }
  };

  type PreviewRow = { row: Row; raw: Raw | null };
  const preview: PreviewRow[] = pageRows.map((row, i) => ({ row, raw: reportType === 'ministries' ? (list.items[i] ?? null) : null }));
  const columns: Column<PreviewRow>[] = [
    ...headers.map((h) => ({ id: h, header: h, className: 'text-ui-text', cell: (p: PreviewRow) => String(p.row[h] ?? '—') })),
    ...(showEntityWhatsApp
      ? [{ id: 'wa', header: 'واتساب', cell: (p: PreviewRow) => (p.raw ? <EntityWhatsAppButton ministryId={(p.raw as MinistryRaw).id} ministryName={(p.raw as MinistryRaw).name} context="تقرير الوزارات" label="واتساب" /> : null) } as Column<PreviewRow>]
      : []),
  ];
  const firstLoad = list.loading && list.items.length === 0 && reportType !== 'employees';

  return (
    <div className="space-y-6">
      <Card className="no-print flex flex-col items-start justify-between gap-4 p-5 lg:flex-row lg:items-center">
        <div>
          <h2 className="text-lg font-bold text-ui-link">التقارير الإحصائية وملفات Excel و PDF</h2>
          <p className="mt-0.5 text-xs text-ui-muted">استخراج تقارير دقيقة بصيغتي Excel و PDF أو تنزيل شيتات قاعدة البيانات المحدثة تلقائياً</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button icon={<FileSpreadsheet className="size-4" aria-hidden="true" />} onClick={() => void handleExportExcel()}>تصدير التقرير الحالي (.xlsx)</Button>
          <Button variant="danger" icon={<FileDown className="size-4" aria-hidden="true" />} onClick={() => void handleExportPdf()}>تصدير التقرير الحالي (PDF)</Button>
        </div>
      </Card>

      <Card className="no-print space-y-3 p-4">
        <span className="block text-xs font-bold text-ui-link">تنزيل شيتات قاعدة البيانات المنفصلة (Excel + PDF):</span>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {(
            [
              ['citizens', 'سجل_المواطنين.xlsx', 'المواطنون'],
              ['employees', 'سجل_الموظفين.xlsx', 'الموظفون'],
              ['requests', 'سجل_الطلبات.xlsx', 'الطلبات والشكاوى'],
              ['ministries', 'سجل_الوزارات.xlsx', 'الوزارات'],
            ] as const
          ).map(([kind, fileName, shortLabel]) => (
            <div key={kind} className="flex items-center gap-1.5 rounded-ui-md border border-ui-border bg-ui-surface-2 p-2">
              <Button size="sm" variant="secondary" className="flex-1" icon={<FileSpreadsheet className="size-3.5" aria-hidden="true" />} onClick={() => void downloadAuthorizedFile(`/api/local-storage/excel/${kind}`, fileName)}>{shortLabel} Excel</Button>
              <Button size="sm" variant="danger" icon={<FileDown className="size-3.5" aria-hidden="true" />} onClick={() => void handleExportKindPdf(kind)} aria-label={`${shortLabel} PDF`}>PDF</Button>
            </div>
          ))}
        </div>
      </Card>

      <div className="no-print">
        <Tabs<ReportType> label="نوع التقرير" items={REPORT_TABS} value={reportType} onChange={setReportType} idBase="report-type" />
      </div>

      <Card className="overflow-hidden print:rounded-none print:border-0 print:shadow-none">
        <CardHeader
          title={<span className="inline-flex items-center gap-2"><BarChart2 className="size-5 text-ui-link" aria-hidden="true" />{title}</span>}
          actions={<span className="font-mono-num text-xs text-ui-muted" data-testid="report-count">تاريخ الاستخراج: {formatDateDMY(new Date())} · العدد: {total}</span>}
        />
        {firstLoad ? (
          <div className="space-y-3 p-6" role="status" aria-label="جارٍ التحميل"><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" /></div>
        ) : total === 0 ? (
          <EmptyState icon={BarChart2} title="لا توجد بيانات متاحة لهذا التقرير حالياً" />
        ) : (
          <DataTable<PreviewRow>
            testId="report-table"
            caption={title}
            rows={preview}
            columns={columns}
            rowKey={(p) => `${reportType}-${String(p.row[headers[0]] ?? '')}-${preview.indexOf(p)}`}
            resetKey={reportType}
            remote={reportType === 'employees' ? undefined : { total: list.total, page, pageSize: pg.size, sort: null, busy: list.loading, onPage: (p) => setPg({ page: p, size: pg.size, key: reportType }), onPageSize: (n) => setPg({ page: 1, size: n, key: reportType }), onSort: () => undefined }}
          />
        )}
      </Card>
    </div>
  );
}
