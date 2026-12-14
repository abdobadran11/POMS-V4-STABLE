import { RequestLetterFollowUp } from '../c360/CorrespondenceView';
import { LinkedArchiveDocs } from '../archive/smart/LinkedArchiveDocs';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FileText,
  Plus,
  Search,
  Download,
  History,
  X,
  ArrowUpDown,
  Trash2,
  MessageCircle,
  FileSpreadsheet,
  FileDown,
  Eye,
  Paperclip,
  Image as ImageIcon,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiRequest, downloadAuthorizedFile } from '../../lib/api';
import {
  Citizen,
  Employee,
  Ministry,
  MinistryRequestLink,
  REQUEST_PRIORITIES,
  REQUEST_STATUSES,
  REQUEST_TYPES,
  RequestAttachment,
  RequestHistory,
  RequestPriority,
  RequestRecord,
  RequestStatus,
  RequestType,
} from '../../types/poms';
import { StatusTag } from '../common/StatusTag';
import { MinistryWhatsAppButton } from '../whatsapp/MinistryWhatsAppButton';
import { DateInputDMY } from '../common/DateInputDMY';
import { DocumentScanInput, PendingScanAttachment } from '../common/DocumentScanInput';
import { AttachmentPreviewModal, PreviewDocumentPayload } from '../common/AttachmentPreviewModal';
import {
  buildWhatsAppRequestUrl,
  daysBetween,
  exportRowsToExcel,
  formatBytesLabel,
  formatDateDMY,
  formatDateTimeDMY,
  toIsoDate,
} from '../../utils/formatters';
import { exportDocumentToArabicPdf, exportTableToArabicPdf } from '../../utils/pdfExport';
import { Combobox, DataTable, Field, Input, Select, Textarea, useFieldErrors, type Column } from '../../ui';
import { fetchAllIds, fetchAllRows, fetchByIds, useServerList, type ListParams } from '../../lib/serverList';
import { MinistryPicker } from './MinistryPicker';

/** A request as the server list sends it: with the ministries it was sent to. */
type RequestRow = RequestRecord & { ministryLinks?: MinistryRequestLink[] };

interface RequestsViewProps {
  /** Total citizens in the database (the request form needs at least one). */
  totalCitizens: number;
  dataVersion: number;
  ministries: Ministry[];
  employees: Employee[];
  loading: boolean;
  openCreateInitially?: boolean;
  onConsumeOpenCreate?: () => void;
  initialSearchQuery?: string;
  openRequestId?: string;
  openNonce?: number;
  onRefresh: () => Promise<void>;
}

export function RequestsView({
  totalCitizens,
  dataVersion,
  ministries,
  employees,
  loading,
  openCreateInitially,
  onConsumeOpenCreate,
  initialSearchQuery,
  openRequestId,
  openNonce,
  onRefresh,
}: RequestsViewProps) {
  const { hasPermission } = useAuth();
  const { showToast } = useToast();

  const [searchQuery, setSearchQuery] = useState(initialSearchQuery || '');
  const [directionFilter, setDirectionFilter] = useState<'الكل' | 'وارد' | 'صادر'>('الكل');
  const [statusFilter, setStatusFilter] = useState<string>('الكل');
  const [typeFilter, setTypeFilter] = useState<string>('الكل');

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [selectedRequest, setSelectedRequest] = useState<RequestRecord | null>(null);
  const [detailHistory, setDetailHistory] = useState<RequestHistory[]>([]);
  const [detailLinks, setDetailLinks] = useState<MinistryRequestLink[]>([]);
  useEffect(() => { // a global-search hit opens its request directly (one record from the server, not a search in a loaded list)
    if (!openRequestId) return; let on = true;
    apiRequest<{ request: RequestRow }>(`/api/lists/requests/${encodeURIComponent(openRequestId)}`).then((d) => { if (on) openDetailsRef.current?.(d.request); }).catch(() => undefined);
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRequestId, openNonce]);
  const selectedId = selectedRequest?.id;
  useEffect(() => { // history and ministry links of the open request; re-read after every save (dataVersion)
    setDetailHistory([]); setDetailLinks([]); if (!selectedId) return; let on = true;
    apiRequest<{ request: RequestRow; history: RequestHistory[]; links: MinistryRequestLink[] }>(`/api/lists/requests/${encodeURIComponent(selectedId)}`).then((d) => { if (on) { setDetailHistory(d.history); setDetailLinks(d.links); setSelectedRequest((cur) => (cur && cur.id === d.request.id ? { ...cur, ...d.request } : cur)); } }).catch(() => undefined);
    return () => { on = false; };
  }, [selectedId, dataVersion]);

  // Create form state
  const [direction, setDirection] = useState<'وارد' | 'صادر'>('وارد');
  const [requestType, setRequestType] = useState<RequestType>('طلب');
  const [priority, setPriority] = useState<RequestPriority>('عادي');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [citizenId, setCitizenId] = useState('');
  const [ministryIds, setMinistryIds] = useState<string[]>([]);
  const [assignedToUid, setAssignedToUid] = useState('');
  const [deadlineDate, setDeadlineDate] = useState('');
  const [handwrittenFiles, setHandwrittenFiles] = useState<PendingScanAttachment[]>([]);
  const [saving, setSaving] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const { errors, setErrors, clear, reset: resetErrors, focusFirst } = useFieldErrors();

  // Status update & attachments modal state
  const [nextStatus, setNextStatus] = useState<RequestStatus>('قيد المراجعة');
  const [nextAssigneeUid, setNextAssigneeUid] = useState('');
  const [actionNote, setActionNote] = useState('');
  const [officialResponse, setOfficialResponse] = useState('');
  const [readyForPrint, setReadyForPrint] = useState(false);
  const [replyScanFiles, setReplyScanFiles] = useState<PendingScanAttachment[]>([]);
  const [showAddHandwrittenPanel, setShowAddHandwrittenPanel] = useState(false);
  const [extraHandwrittenFiles, setExtraHandwrittenFiles] = useState<PendingScanAttachment[]>([]);
  const [uploadingExtra, setUploadingExtra] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<PreviewDocumentPayload | null>(null);
  const [loadingAttId, setLoadingAttId] = useState<string | null>(null);

  useEffect(() => {
    if (initialSearchQuery !== undefined && initialSearchQuery !== '') {
      setSearchQuery(initialSearchQuery);
    }
  }, [initialSearchQuery]);

  useEffect(() => {
    if (openCreateInitially) {
      setShowCreateModal(true);
      onConsumeOpenCreate?.();
    }
  }, [openCreateInitially]);

  const canCreate = hasPermission('requests.create');
  const canUpdate = hasPermission('requests.update');
  const canDelete = hasPermission('requests.delete');

  const activeEmployees = useMemo(() => employees.filter((emp) => emp.status === 'active'), [employees]);
  // the citizen picker asks the server (all citizens, not a loaded subset)
  const searchCitizens = useCallback(async (q: string) => { const r = await apiRequest<{ items: { id: string; fullName: string; nationalId: string; phone: string; registrationNumber: string }[]; total: number }>(`/api/lists/lookup/citizens?limit=50&q=${encodeURIComponent(q)}`); return { options: r.items.map((c) => ({ value: c.id, label: c.fullName, hint: c.nationalId, search: `${c.fullName} ${c.nationalId} ${c.phone} ${c.registrationNumber}` })), total: r.total }; }, []);

  // The database searches, filters, sorts and counts; the browser receives one page.
  const [sort, setSort] = useState<{ id: string; dir: 'asc' | 'desc' } | null>(null);
  const [pg, setPg] = useState({ page: 1, size: 50, key: '' });
  const filters: ListParams = { q: searchQuery.trim(), direction: directionFilter === 'الكل' ? '' : directionFilter, status: statusFilter === 'الكل' ? '' : statusFilter, type: typeFilter === 'الكل' ? '' : typeFilter };
  const filterKey = JSON.stringify([filters, sort]);
  const page = pg.key === filterKey ? pg.page : 1;
  const list = useServerList<RequestRow>('/api/lists/requests', { ...filters, sort: sort?.id, dir: sort?.dir, page, pageSize: pg.size }, dataVersion);
  const filteredRequests = list.items;

  const openDetailsRef = useRef<((r: RequestRecord) => void) | null>(null);
  const openDetails = (r: RequestRecord) => {
    setSelectedRequest(r);
    setNextStatus(r.status);
    setNextAssigneeUid('');
    setActionNote('');
    setOfficialResponse(r.officialResponse || '');
    setReadyForPrint(r.readyForPrint);
    setReplyScanFiles([]);
    setExtraHandwrittenFiles([]);
    setShowAddHandwrittenPanel(false);
  };
  openDetailsRef.current = openDetails;

  const handleOpenSavedAttachment = async (reqRecord: RequestRecord, att: RequestAttachment) => {
    setLoadingAttId(att.id);
    try {
      const res = await apiRequest<{
        dataUrl: string;
        fileName: string;
        mimeType: string;
        fileFormat: 'image' | 'pdf';
      }>(`/api/requests/${reqRecord.id}/attachments/${att.id}/file`);
      setPreviewDoc({
        title: att.kind === 'handwritten_request' ? `طلب مكتوب بخط اليد · ${att.fileName}` : `خطاب / رد الوزارة · ${att.fileName}`,
        subtitle: `${reqRecord.requestNumber} · ${reqRecord.citizenName} · رُفع بواسطة ${att.uploadedByName}`,
        fileName: res.fileName || att.fileName,
        fileFormat: res.fileFormat || att.fileFormat,
        dataUrl: res.dataUrl,
      });
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر فتح معاينة المرفق.', 'error');
    } finally {
      setLoadingAttId(null);
    }
  };

  const handleDownloadSavedAttachment = async (reqRecord: RequestRecord, att: RequestAttachment) => {
    try {
      await downloadAuthorizedFile(
        `/api/requests/${reqRecord.id}/attachments/${att.id}/file?raw=1`,
        att.fileName
      );
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر تنزيل المرفق.', 'error');
    }
  };

  const handleUploadExtraHandwritten = async () => {
    if (!selectedRequest || extraHandwrittenFiles.length === 0 || uploadingExtra) return;
    setUploadingExtra(true);
    try {
      const res = await apiRequest<{ request: RequestRecord; addedCount: number }>(
        `/api/requests/${selectedRequest.id}/attachments`,
        {
          method: 'POST',
          body: JSON.stringify({
            kind: 'handwritten_request',
            attachments: extraHandwrittenFiles.map((f) => ({
              fileName: f.fileName,
              mimeType: f.mimeType,
              dataUrl: f.dataUrl,
            })),
          }),
        }
      );
      await onRefresh();
      setSelectedRequest(res.request);
      setExtraHandwrittenFiles([]);
      setShowAddHandwrittenPanel(false);
      showToast(`تم حفظ ${res.addedCount} مرفق للطلب المكتوب بخط اليد وأرشفته تلقائياً.`, 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر إرفاق الملفات.', 'error');
    } finally {
      setUploadingExtra(false);
    }
  };

  const getWhatsAppLink = (r: RequestRecord): string | null => {
    const phone = r.citizenPhone;
    return buildWhatsAppRequestUrl({
      phone,
      citizenName: r.citizenName,
      requestNumber: r.requestNumber,
      requestTitle: r.title,
      status: r.status,
      officialResponse: r.officialResponse,
    });
  };

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const found: Record<string, string> = {};
    if (!citizenId) found.citizenId = 'يرجى اختيار المواطن المرتبط بالطلب.';
    if (title.trim().length < 2) found.title = 'يرجى إدخال عنوان الموضوع (حرفان على الأقل).';
    if (!description.trim()) found.description = 'يرجى إدخال تفاصيل الطلب.';
    if (Object.keys(found).length > 0) {
      setErrors(found);
      showToast('يرجى تصحيح الحقول المحددة بالأحمر.', 'warning');
      focusFirst(e.currentTarget as HTMLElement);
      return;
    }
    setErrors({});

    setSaving(true);
    try {
      const res = await apiRequest<{ request: RequestRecord; archive?: { status: string; archiveNo?: string } }>('/api/requests', {
        method: 'POST',
        body: JSON.stringify({
          direction,
          requestType,
          priority,
          title: title.trim(),
          description: description.trim(),
          citizenId,
          ministryIds,
          ministryId: ministryIds[0] || '',
          assignedToUid,
          deadlineDate,
          handwrittenAttachments: handwrittenFiles.map((f) => ({
            fileName: f.fileName,
            mimeType: f.mimeType,
            dataUrl: f.dataUrl,
          })),
        }),
      });
      await onRefresh();
      const attCount = res.request.handwrittenAttachments?.length || 0;
      showToast(
        attCount > 0
          ? `تم تسجيل المعاملة برقم ${res.request.requestNumber} مع أرشفة ${attCount} مرفق تلقائياً.`
          : `تم تسجيل المعاملة برقم ${res.request.requestNumber}${res.archive?.status === 'archived' ? ` وأُنشئ لها ملف PDF في الأرشيف الذكي (${res.archive.archiveNo}).` : ' وحُفظت. سيُنشأ ملف PDF لها في الأرشيف تلقائيًا خلال دقيقة.'}`,
        'success'
      );
      setShowCreateModal(false);
      setTitle('');
      setDescription('');
      setCitizenId('');
      setMinistryIds([]);
      setDeadlineDate('');
      setHandwrittenFiles([]);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر تسجيل الطلب.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRequest || !canUpdate || saving) return;

    if (!actionNote.trim()) {
      showToast('يرجى كتابة ملاحظة توضح سبب تحديث الحالة أو إجراء المتابعة.', 'warning');
      return;
    }

    setSaving(true);
    try {
      const res = await apiRequest<{ request: RequestRecord }>(
        `/api/requests/${selectedRequest.id}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            expectedVersion: selectedRequest.version,
            status: nextStatus,
            assignedToUid: nextAssigneeUid || undefined,
            officialResponse: officialResponse.trim(),
            readyForPrint,
            actionNote: actionNote.trim(),
            replyAttachments: replyScanFiles.map((f) => ({
              fileName: f.fileName,
              mimeType: f.mimeType,
              dataUrl: f.dataUrl,
            })),
          }),
        }
      );
      await onRefresh();
      setSelectedRequest(res.request);
      setActionNote('');
      setReplyScanFiles([]);
      showToast(
        replyScanFiles.length > 0
          ? 'تم حفظ تحديث الحالة ونسخة خطاب رد الوزارة وأرشفتهما تلقائياً.'
          : 'تم حفظ تحديث الحالة وإرسال إشعار للموظف المكلف.',
        'success'
      );
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر تحديث الطلب.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRequest = async (req: RequestRecord) => {
    if (!canDelete) return;
    try {
      await apiRequest(`/api/requests/${req.id}`, { method: 'DELETE' });
      await onRefresh();
      setSelectedRequest(null);
      showToast('تم نقل الطلب إلى سلة المهملات الخاصة بمدير المكتب.', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر حذف الطلب.', 'error');
    }
  };

  /** Every matching request (or only the selected ones) comes from the server, not from the visible page. */
  const rowsToExport = async (onlySelected: boolean) => (onlySelected ? fetchByIds<RequestRecord>('/api/lists/requests', [...selectedIds]) : fetchAllRows<RequestRecord>('/api/lists/requests', { ...filters, sort: sort?.id, dir: sort?.dir }));

  const handleExportExcel = async (onlySelected = false) => {
    let all: RequestRecord[]; try { all = await rowsToExport(onlySelected); } catch (e) { showToast(e instanceof Error ? e.message : 'تعذر قراءة الطلبات للتصدير.', 'error'); return; }
    const rows = all.map((r) => ({
      'رقم الطلب': r.requestNumber,
      'الاتجاه': r.direction,
      'رقم الصادر': r.saderNumber || '',
      'رقم الوارد': r.waredNumber || '',
      'نوع الطلب': r.requestType,
      'العنوان': r.title,
      'المواطن': r.citizenName,
      'الرقم القومي': r.citizenNationalId || '',
      'الهاتف': r.citizenPhone || '',
      'الوزارة / الجهة': r.ministryName || '',
      'الحالة': r.status,
      'الأولوية': r.priority,
      'تاريخ التقديم': formatDateDMY(r.submissionDate),
      'تاريخ الإنجاز': formatDateDMY(r.completionDate),
      'المسؤول': r.assignedToName || '',
    }));
    void exportRowsToExcel(rows, 'الصادر والوارد', `الطلبات_الصادر_والوارد_${toIsoDate()}.xlsx`).then(
      () => showToast('تم تصدير سجل الطلبات إلى Excel.', 'success'),
      (err: unknown) => showToast(err instanceof Error ? err.message : 'تعذر تصدير ملف Excel.', 'error'),
    );
  };

  const handleExportPdf = async () => {
    let all: RequestRecord[]; try { all = await rowsToExport(false); } catch (e) { showToast(e instanceof Error ? e.message : 'تعذر قراءة الطلبات للتصدير.', 'error'); return; }
    exportTableToArabicPdf({
      title: 'سجل الطلبات والشكاوى (الصادر والوارد)',
      subtitle: 'كشف المعاملات المسجلة وحالات المتابعة والجهات المختصة',
      summary: [
        { label: 'إجمالي المعاملات', value: all.length },
        { label: 'مكتمل', value: all.filter((r) => r.status === 'مكتمل').length },
        { label: 'قيد التنفيذ / المراجعة', value: all.filter((r) => r.status !== 'مكتمل' && r.status !== 'مرفوض').length },
      ],
      columns: [
        'رقم الطلب',
        'الاتجاه',
        'النوع',
        'الموضوع',
        'المواطن',
        'الوزارة / الجهة',
        'الحالة',
        'الأولوية',
        'المسؤول',
        'تاريخ التقديم',
      ],
      rows: all.map((r) => [
        r.requestNumber,
        r.direction,
        r.requestType,
        r.title,
        r.citizenName,
        r.ministryName || '—',
        r.status,
        r.priority,
        r.assignedToName || '—',
        formatDateDMY(r.submissionDate),
      ]),
    });
    showToast('تم فتح نافذة تصدير سجل الطلبات بصيغة PDF.', 'success');
  };

  const handleExportSingleRequestPdf = (req: RequestRecord) => {
    const reqHistory = detailHistory.filter((h) => h.requestId === req.id);
    const historySummary =
      reqHistory.length > 0
        ? `\n\nسجل المتابعة التاريخي:\n` +
          reqHistory
            .map((h) => `- [${formatDateTimeDMY(h.createdAt)}] ${h.fromStatus} ← ${h.toStatus}: ${h.actionNote} (${h.actorName})`)
            .join('\n')
        : '';

    exportDocumentToArabicPdf({
      officeTitle: 'مكتب النائب محمد كليب – نظام الإدارة الموحد (POMS V4)',
      deputyName: 'السيد النائب محمد كليب · بطاقة متابعة طلب / شكوى رسمية',
      referenceNumber: req.requestNumber,
      dateLabel: formatDateDMY(req.submissionDate),
      title: `${req.requestType}: ${req.title}`,
      metaRows: [
        { label: 'اسم المواطن', value: req.citizenName },
        { label: 'الرقم القومي', value: req.citizenNationalId || '—' },
        { label: 'رقم الهاتف', value: req.citizenPhone || '—' },
        { label: 'الجهة / الوزارة', value: req.ministryName || 'غير محدد' },
        { label: 'الحالة الحالية', value: req.status },
        { label: 'الموظف المكلف', value: req.assignedToName || '—' },
      ],
      bodyText: `تفاصيل الطلب:\n${req.description}${
        req.officialResponse ? `\n\nالرد الرسمي:\n${req.officialResponse}` : ''
      }${historySummary}`,
      signatureTitle: 'اعتماد مكتب النائب محمد كليب',
      footerText: 'وثيقة صادرة من مكتب النائب محمد كليب (POMS V4)',
    });
  };

  const requestColumns: Column<RequestRow>[] = [
    {
      id: 'no', header: 'رقم الطلب', sort: (x, y) => x.requestNumber.localeCompare(y.requestNumber), className: 'font-mono-num font-bold text-[#0F2C59]',
      cell: (r) => (<>{r.requestNumber}<span className="block text-sm font-normal text-slate-500">{r.saderNumber || r.waredNumber || ''}</span></>),
    },
    {
      id: 'type', header: 'النوع / الاتجاه', sort: (x, y) => `${x.requestType}${x.direction}`.localeCompare(`${y.requestType}${y.direction}`, 'ar'),
      cell: (r) => (<><span className="font-semibold text-slate-800">{r.requestType}</span><span className="text-slate-400 mx-1">·</span><span className="text-slate-600">{r.direction}</span></>),
    },
    {
      id: 'title', header: 'الموضوع', sort: (x, y) => x.title.localeCompare(y.title, 'ar'), className: 'max-w-[240px]',
      cell: (r) => (
        <>
          <p className="font-semibold text-slate-900 truncate">{r.title}</p>
          {((r.handwrittenAttachments?.length || 0) > 0 || (r.ministryReplyAttachments?.length || 0) > 0) && (
            <p className="text-sm text-slate-500 mt-0.5 flex items-center gap-1.5 font-mono-num">
              <Paperclip className="w-3 h-3 text-[#C5A253] shrink-0" />
              <span>{[(r.handwrittenAttachments?.length || 0) > 0 ? `طلب يدوي (${r.handwrittenAttachments!.length})` : null, (r.ministryReplyAttachments?.length || 0) > 0 ? `رد وزارة (${r.ministryReplyAttachments!.length})` : null].filter(Boolean).join(' · ')}</span>
            </p>
          )}
        </>
      ),
    },
    {
      id: 'citizen', header: 'المواطن والرقم القومي', label: 'المواطن', sort: (x, y) => x.citizenName.localeCompare(y.citizenName, 'ar'),
      cell: (r) => (<><p className="font-semibold text-slate-800">{r.citizenName}</p><p className="text-sm font-mono-num text-slate-500">{r.citizenNationalId || '—'}</p></>),
    },
    { id: 'ministry', header: 'الوزارة / الجهة', sort: (x, y) => (x.ministryName || '').localeCompare(y.ministryName || '', 'ar'), className: 'text-slate-600', cell: (r) => r.ministryName || '—' },
    { id: 'status', header: 'الحالة', sort: (x, y) => x.status.localeCompare(y.status, 'ar'), cell: (r) => <StatusTag status={r.status} /> },
    {
      id: 'date', header: 'التاريخ (يوم/شهر/سنة)', label: 'تاريخ التقديم', sort: (x, y) => String(x.submissionDate ?? '').localeCompare(String(y.submissionDate ?? '')), className: 'font-mono-num',
      cell: (r) => {
        const ageDays = daysBetween(r.submissionDate); const isDelayed = !['مكتمل', 'مرفوض'].includes(r.status) && ageDays > 7;
        return (<><span className="text-slate-700">{formatDateDMY(r.submissionDate)}</span>{isDelayed && <span className="block text-sm text-red-700 font-semibold">متأخر ({ageDays} يوم)</span>}</>);
      },
    },
    {
      id: 'actions', header: 'إجراءات وواتساب', label: 'الإجراءات',
      cell: (r) => {
        const waUrl = getWhatsAppLink(r);
        return (
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={() => openDetails(r)} aria-label={`متابعة الطلب ${r.requestNumber}`} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-300 text-xs font-semibold text-[#0F2C59] hover:bg-slate-100 cursor-pointer">
              <ArrowUpDown className="w-3.5 h-3.5" /><span>متابعة</span>
            </button>
            {waUrl && (
              <a href={waUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors" title="فتح واتساب وإرسال حالة الطلب للمواطن">
                <MessageCircle className="w-3.5 h-3.5" /><span>واتساب</span>
              </a>
            )}
            <MinistryWhatsAppButton request={r} links={r.ministryLinks} compact context="قائمة الطلبات" />
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-extrabold text-ui-text">سجل الطلبات</h2>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {canCreate && (
            <button
              type="button"
              onClick={() => { resetErrors(); setShowCreateModal(true); }}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F2C59] text-white text-xs font-semibold hover:bg-[#0A1E3D] cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>تسجيل طلب / شكوى جديدة</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void downloadAuthorizedFile('/api/local-storage/excel/requests', 'سجل_الطلبات.xlsx')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-xs font-semibold hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>جدول الطلبات (Excel)</span>
          </button>
          {filteredRequests.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => void handleExportExcel()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[#C5A253] bg-[#C5A253]/10 text-[#0F2C59] text-xs font-semibold hover:bg-[#C5A253]/20 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-4 h-4" />
                <span>تصدير Excel</span>
              </button>
              <button
                type="button"
                onClick={() => void handleExportPdf()}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-rose-300 bg-rose-50 text-rose-800 text-xs font-semibold hover:bg-rose-100 cursor-pointer whitespace-nowrap"
              >
                <FileDown className="w-4 h-4" />
                <span>تصدير PDF</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label="بحث في الطلبات"
            placeholder="بحث برقم الطلب، الاسم، الرقم القومي، الهاتف..."
            className="w-full rounded-lg border border-slate-300 pr-9 pl-3 py-2 text-xs focus:border-[#0F2C59] focus:outline-none"
          />
        </div>

        <select
          value={directionFilter}
          onChange={(e) => setDirectionFilter(e.target.value as 'الكل' | 'وارد' | 'صادر')}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs focus:border-[#0F2C59] focus:outline-none"
        >
          <option value="الكل">وارد وصادر (الكل)</option>
          <option value="وارد">الوارد فقط</option>
          <option value="صادر">الصادر فقط</option>
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs focus:border-[#0F2C59] focus:outline-none"
        >
          <option value="الكل">كل حالات الطلب</option>
          {REQUEST_STATUSES.map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </select>

        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs focus:border-[#0F2C59] focus:outline-none"
        >
          <option value="الكل">كل أنواع الطلبات</option>
          {REQUEST_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {list.loading && list.items.length === 0 && !list.error ? (
          <div className="p-8 space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-10 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : list.total === 0 && !list.loading ? (
          <div className="p-12 text-center">
            <div className="w-14 h-14 rounded-full bg-[#0F2C59]/10 text-[#0F2C59] flex items-center justify-center mx-auto mb-4">
              <FileText className="w-7 h-7" />
            </div>
            <h3 className="text-base font-bold text-slate-900 mb-1.5">لا توجد طلبات مطابقة</h3>
            <p className="text-sm text-slate-500 max-w-md mx-auto">
              لم نجد طلبات بهذه الشروط. غيّر البحث أو سجّل طلبًا جديدًا.
            </p>
            {canCreate && <button type="button" onClick={() => { resetErrors(); setShowCreateModal(true); }} className="mt-4 inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#0F2C59] text-white text-sm font-semibold hover:bg-[#0A1E3D] cursor-pointer"><Plus className="w-4 h-4" /><span>تسجيل طلب جديد</span></button>}
          </div>
        ) : (
          <DataTable<RequestRow>
            testId="requests-table"
            caption="سجل الطلبات والمعاملات"
            rows={filteredRequests}
            columns={requestColumns}
            rowKey={(r) => r.id}
            resetKey={filterKey}
            remote={{ total: list.total, page, pageSize: pg.size, sort, busy: list.loading, onPage: (p) => setPg({ page: p, size: pg.size, key: filterKey }), onPageSize: (n) => setPg({ page: 1, size: n, key: filterKey }), onSort: setSort, loadAllIds: () => fetchAllIds('/api/lists/requests', { ...filters, sort: sort?.id, dir: sort?.dir }) }}
            selectable
            selected={selectedIds}
            onSelectedChange={setSelectedIds}
            selectionLabel={(r) => `تحديد الطلب ${r.requestNumber}`}
            onRowActivate={openDetails}
            bulkActions={<button type="button" onClick={() => void handleExportExcel(true)} className="ui-focus inline-flex items-center gap-1.5 rounded-lg border border-[#C5A253] bg-[#C5A253]/10 px-3 py-1.5 text-xs font-semibold text-[#0F2C59]">تصدير المحدد (Excel)</button>}
          />
        )}
      </div>

      {/* Create Request Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <h3 className="text-base font-bold text-[#0F2C59]">تسجيل طلب / شكوى جديدة</h3>
              <button
                type="button"
                onClick={() => {
                  setShowCreateModal(false);
                  setHandwrittenFiles([]);
                }}
                className="p-1.5 rounded hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {totalCitizens === 0 ? (
              <div className="p-6 text-center bg-slate-50 rounded-lg border border-slate-200 text-xs text-slate-600">
                لا يوجد مواطنون مسجلون حالياً. يرجى تسجيل مواطن أولاً من قسم "المواطنين" لربط الطلب به.
              </div>
            ) : (
              <form onSubmit={handleCreateRequest} noValidate className="space-y-4" data-testid="request-form">
                <Field label="الاتجاه" required>
                  {(p) => <Select {...p} name="direction" value={direction} onChange={(e) => setDirection(e.target.value as 'وارد' | 'صادر')}><option value="وارد">وارد</option><option value="صادر">صادر</option></Select>}
                </Field>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Field label="المواطن (ابحث بالاسم أو الرقم القومي)" required error={errors.citizenId}>
                    {(p) => <Combobox {...p} name="citizenId" search={searchCitizens} value={citizenId} onChange={(v) => { setCitizenId(v); clear('citizenId'); }} placeholder="اكتب اسم المواطن أو رقمه القومي…" />}
                  </Field>
                  <div>
                    <p className="mb-1.5 text-sm font-semibold text-ui-text">الوزارة / الجهة المعنية</p>
                    <MinistryPicker ministries={ministries} selected={ministryIds} onChange={setMinistryIds} />
                  </div>
                </div>

                <Field label="الموضوع" required error={errors.title}>
                  {(p) => <Input {...p} type="text" name="title" value={title} onChange={(e) => { setTitle(e.target.value); clear('title'); }} />}
                </Field>

                <Field label="التفاصيل" required error={errors.description}>
                  {(p) => <Textarea {...p} name="description" rows={3} value={description} onChange={(e) => { setDescription(e.target.value); clear('description'); }} />}
                </Field>

                <details className="rounded-ui-sm border border-ui-border px-3 py-2" data-testid="request-more">
                  <summary className="ui-focus min-h-11 cursor-pointer py-2 text-sm font-semibold text-ui-link">خيارات إضافية</summary>
                  <div className="space-y-4 pb-2 pt-1">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <Field label="نوع الطلب">
                        {(p) => <Select {...p} name="requestType" value={requestType} onChange={(e) => setRequestType(e.target.value as RequestType)}>{REQUEST_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</Select>}
                      </Field>
                      <Field label="الأولوية">
                        {(p) => <Select {...p} name="priority" value={priority} onChange={(e) => setPriority(e.target.value as RequestPriority)}>{REQUEST_PRIORITIES.map((pr) => <option key={pr} value={pr}>{pr}</option>)}</Select>}
                      </Field>
                      <Field label="الموظف المسؤول">
                        {(p) => (
                          <Select {...p} name="assignedToUid" value={assignedToUid} onChange={(e) => setAssignedToUid(e.target.value)}>
                            <option value="">أنا</option>
                            {activeEmployees.map((emp) => <option key={emp.uid} value={emp.uid}>{emp.fullName} ({emp.jobTitle})</option>)}
                          </Select>
                        )}
                      </Field>
                      <div>
                        <label className="mb-1.5 block text-sm font-semibold text-ui-text">الموعد المستهدف</label>
                        <DateInputDMY value={deadlineDate} onChange={setDeadlineDate} />
                      </div>
                    </div>
                    <DocumentScanInput
                      label="صورة الطلب اليدوي"
                      optionalLabel="اختياري"
                      value={handwrittenFiles}
                      onChange={setHandwrittenFiles}
                      capturePrefix="طلب_يدوي"
                      onPreview={(item) =>
                        setPreviewDoc({
                          title: item.fileName,
                          subtitle: 'معاينة صورة الطلب اليدوي قبل الحفظ',
                          fileName: item.fileName,
                          fileFormat: item.fileFormat,
                          dataUrl: item.dataUrl,
                        })
                      }
                    />
                  </div>
                </details>

                <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      setShowCreateModal(false);
                      setHandwrittenFiles([]);
                    }}
                    className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-5 py-2 rounded-lg bg-[#0F2C59] text-white text-xs font-semibold hover:bg-[#0A1E3D] cursor-pointer"
                  >
                    {saving ? 'جارٍ التسجيل...' : 'حفظ المعاملة'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Request Follow-up & History Modal */}
      {selectedRequest && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-3xl max-h-[92vh] overflow-y-auto p-6 space-y-6">
            <div className="flex flex-col-reverse sm:flex-row items-start justify-between gap-3 border-b border-slate-200 pb-4">
              <div>
                <div className="flex items-center gap-3 flex-wrap">
                  <h3 className="text-lg font-bold text-[#0F2C59]">
                    {selectedRequest.requestNumber} · {selectedRequest.title}
                  </h3>
                  <StatusTag status={selectedRequest.status} />
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  المواطن: {selectedRequest.citizenName} ({selectedRequest.citizenNationalId || '—'}) · الاتجاه: {selectedRequest.direction} · التقديم: {formatDateDMY(selectedRequest.submissionDate)}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 self-stretch sm:self-auto justify-end">
                <button
                  type="button"
                  onClick={() => handleExportSingleRequestPdf(selectedRequest)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-300 bg-rose-50 text-rose-800 text-xs font-bold hover:bg-rose-100 cursor-pointer"
                >
                  <FileDown className="w-4 h-4" />
                  <span>تصدير PDF</span>
                </button>
                {getWhatsAppLink(selectedRequest) && (
                  <a
                    href={getWhatsAppLink(selectedRequest)!}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold whitespace-nowrap"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>إرسال الحالة واتساب</span>
                  </a>
                )}
                <MinistryWhatsAppButton request={selectedRequest} links={detailLinks} context="تفاصيل الطلب" />
                <button
                  type="button"
                  onClick={() => setSelectedRequest(null)}
                  className="p-1.5 rounded hover:bg-slate-100 text-slate-500 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="bg-[#F5F7FA] border border-slate-200 rounded-lg p-4 text-xs space-y-2">
              <p className="font-bold text-slate-800">تفاصيل الطلب المسجلة على النظام:</p>
              <p className="text-slate-700 leading-relaxed whitespace-pre-wrap">{selectedRequest.description}</p>
            </div>

            {/* Handwritten Citizen Request Attachments */}
            <div className="border border-slate-200 rounded-lg p-4 space-y-3 bg-white">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-bold text-[#0F2C59]">
                    صورة الطلب الأصلي المكتوب بخط اليد
                  </h4>
                  <p className="text-sm text-slate-500 mt-0.5">
                    مرجع لمطابقة ما كتبه المواطن بيده مع البيانات المسجلة على النظام (محفوظة تلقائياً في الأرشيف)
                  </p>
                </div>
                {(canUpdate || canCreate) && (
                  <button
                    type="button"
                    onClick={() => setShowAddHandwrittenPanel((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#0F2C59] text-[#0F2C59] text-sm font-semibold hover:bg-[#0F2C59]/5 cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{showAddHandwrittenPanel ? 'إغلاق الإرفاق' : 'إرفاق صورة طلب يدوي'}</span>
                  </button>
                )}
              </div>

              {(selectedRequest.handwrittenAttachments || []).length === 0 ? (
                <p className="text-sm text-slate-500 py-1">
                  لم يتم إرفاق صورة للطلب المكتوب بخط اليد لهذا الطلب.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {(selectedRequest.handwrittenAttachments || []).map((att, idx) => (
                    <div
                      key={att.id}
                      className="border border-slate-200 rounded-lg p-3 flex items-center justify-between gap-3 bg-[#F5F7FA]/50"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-lg bg-[#0F2C59]/10 text-[#0F2C59] flex items-center justify-center shrink-0">
                          {att.fileFormat === 'pdf' ? (
                            <FileText className="w-4 h-4" />
                          ) : (
                            <ImageIcon className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900 truncate" title={att.fileName}>
                            {att.fileName}
                          </p>
                          <p className="text-sm text-slate-500 font-mono-num">
                            صفحة {idx + 1} · {formatBytesLabel(att.fileSize)} · {att.uploadedByName}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={loadingAttId === att.id}
                          onClick={() => void handleOpenSavedAttachment(selectedRequest, att)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-300 bg-white text-sm font-semibold text-[#0F2C59] hover:bg-slate-50 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>{loadingAttId === att.id ? 'فتح...' : 'معاينة'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDownloadSavedAttachment(selectedRequest, att)}
                          className="p-1.5 rounded border border-slate-300 bg-white text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                          title="تنزيل"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {showAddHandwrittenPanel && (
                <div className="pt-2 space-y-3 border-t border-slate-100">
                  <DocumentScanInput
                    label="إضافة صور أو PDF للطلب اليدوي"
                    optionalLabel="اختياري"
                    value={extraHandwrittenFiles}
                    onChange={setExtraHandwrittenFiles}
                    capturePrefix="طلب_يدوي"
                    onPreview={(item) =>
                      setPreviewDoc({
                        title: item.fileName,
                        subtitle: 'معاينة قبل الحفظ',
                        fileName: item.fileName,
                        fileFormat: item.fileFormat,
                        dataUrl: item.dataUrl,
                      })
                    }
                  />
                  {extraHandwrittenFiles.length > 0 && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={uploadingExtra}
                        onClick={() => void handleUploadExtraHandwritten()}
                        className="px-4 py-2 rounded-lg bg-[#0F2C59] text-white text-xs font-semibold hover:bg-[#0A1E3D] cursor-pointer"
                      >
                        {uploadingExtra ? 'جارٍ الحفظ والأرشفة...' : 'حفظ المرفقات في الطلب والأرشيف'}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <RequestLetterFollowUp key={selectedRequest.id} requestId={selectedRequest.id} />
            <LinkedArchiveDocs type="request" id={selectedRequest.id} />

            {/* Official Ministry Reply Text & Scanned Documents */}
            {(selectedRequest.officialResponse || (selectedRequest.ministryReplyAttachments || []).length > 0) && (
              <div className="border border-emerald-200 bg-emerald-50/40 rounded-lg p-4 space-y-3">
                <h4 className="text-xs font-bold text-[#0F2C59]">
                  الرد الرسمي وخطابات الوزارة الممسوحة
                </h4>
                {selectedRequest.officialResponse && (
                  <div className="bg-white border border-slate-200 rounded-lg p-3 text-xs text-slate-800 whitespace-pre-wrap leading-relaxed">
                    {selectedRequest.officialResponse}
                  </div>
                )}
                {(selectedRequest.ministryReplyAttachments || []).length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {(selectedRequest.ministryReplyAttachments || []).map((att, idx) => (
                      <div
                        key={att.id}
                        className="border border-slate-200 rounded-lg p-3 flex items-center justify-between gap-3 bg-white"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                            {att.fileFormat === 'pdf' ? (
                              <FileText className="w-4 h-4" />
                            ) : (
                              <ImageIcon className="w-4 h-4" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900 truncate" title={att.fileName}>
                              {att.fileName}
                            </p>
                            <p className="text-sm text-slate-500 font-mono-num">
                              نسخة {idx + 1} · {formatBytesLabel(att.fileSize)} · {formatDateTimeDMY(att.createdAt)}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={loadingAttId === att.id}
                            onClick={() => void handleOpenSavedAttachment(selectedRequest, att)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-300 text-sm font-semibold text-[#0F2C59] hover:bg-slate-50 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>{loadingAttId === att.id ? 'فتح...' : 'معاينة'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDownloadSavedAttachment(selectedRequest, att)}
                            className="p-1.5 rounded border border-slate-300 text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                            title="تنزيل"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {canUpdate && (
              <form onSubmit={handleUpdateStatus} className="border border-slate-200 rounded-lg p-4 space-y-4">
                <h4 className="text-xs font-bold text-[#0F2C59]">تحديث حالة الطلب وتوجيهه للموظف المختص</h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">الحالة الجديدة</label>
                    <select
                      value={nextStatus}
                      onChange={(e) => setNextStatus(e.target.value as RequestStatus)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    >
                      {REQUEST_STATUSES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">توجيه / إسناد إلى موظف (يصلُه إشعار)</label>
                    <select
                      value={nextAssigneeUid || selectedRequest.assignedToUid || ''}
                      onChange={(e) => setNextAssigneeUid(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    >
                      <option value="">— الإبقاء على الحالي ({selectedRequest.assignedToName || 'غير محدد'}) —</option>
                      {employees
                        .filter((emp) => emp.status === 'active')
                        .map((emp) => (
                          <option key={emp.uid} value={emp.uid}>
                            {emp.fullName} ({emp.jobTitle})
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="flex items-center gap-2 pt-5">
                    <input
                      id="readyPrint"
                      type="checkbox"
                      checked={readyForPrint}
                      onChange={(e) => setReadyForPrint(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <label htmlFor="readyPrint" className="text-xs font-semibold text-slate-700 cursor-pointer">
                      جاهز لإصدار خطاب وطباعته
                    </label>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    إجراء المتابعة / ملاحظة الانتقال *
                  </label>
                  <input
                    type="text"
                    required
                    value={actionNote}
                    onChange={(e) => setActionNote(e.target.value)}
                    placeholder="مثال: تم استلام رد الوزارة وإرفاق نسخة الخطاب..."
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">الرد الرسمي من الجهة (يُرسل تلقائياً في رسالة الواتساب)</label>
                  <textarea
                    rows={2}
                    value={officialResponse}
                    onChange={(e) => setOfficialResponse(e.target.value)}
                    placeholder="يُسجل هنا نص رد الوزارة أو نتيجة الفحص..."
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>

                <DocumentScanInput
                  label="مسح / إرفاق خطاب أو رد الوزارة الرسمي"
                  optionalLabel="اختياري"
                  helperText="قم بتصوير خطاب الرد الوارد من الوزارة بالكاميرا أو رفع صور / PDF لحفظ نسخة أصلية ممسوحة مع الرد النصي وفي الأرشيف."
                  value={replyScanFiles}
                  onChange={setReplyScanFiles}
                  capturePrefix="رد_الوزارة"
                  onPreview={(item) =>
                    setPreviewDoc({
                      title: item.fileName,
                      subtitle: 'معاينة خطاب / رد الوزارة قبل الحفظ',
                      fileName: item.fileName,
                      fileFormat: item.fileFormat,
                      dataUrl: item.dataUrl,
                    })
                  }
                />

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 rounded-lg bg-[#0F2C59] text-white text-xs font-semibold hover:bg-[#0A1E3D] cursor-pointer"
                  >
                    {saving ? 'جارٍ الحفظ...' : 'حفظ التحديث'}
                  </button>
                </div>
              </form>
            )}

            <div>
              <h4 className="text-xs font-bold text-[#0F2C59] flex items-center gap-1.5 mb-3">
                <History className="w-4 h-4" />
                <span>سجل المتابعة التاريخي</span>
              </h4>
              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
                {detailHistory
                  .map((h) => {
                    const linkedAtts = [
                      ...(selectedRequest.handwrittenAttachments || []),
                      ...(selectedRequest.ministryReplyAttachments || []),
                    ].filter((a) => a.historyId === h.id);
                    return (
                      <div key={h.id} className="p-3 flex items-start justify-between gap-4">
                        <div className="space-y-1">
                          <p className="font-bold text-slate-900">
                            {h.fromStatus} ← {h.toStatus}
                          </p>
                          <p className="text-slate-600">{h.actionNote}</p>
                          {linkedAtts.length > 0 && (
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              {linkedAtts.map((att) => (
                                <button
                                  key={att.id}
                                  type="button"
                                  onClick={() => void handleOpenSavedAttachment(selectedRequest, att)}
                                  className="inline-flex items-center gap-1 text-sm font-semibold text-[#0F2C59] hover:underline cursor-pointer"
                                >
                                  <Paperclip className="w-3 h-3" />
                                  <span>{att.fileName}</span>
                                </button>
                              ))}
                            </div>
                          )}
                          <p className="text-sm text-slate-400">بواسطة: {h.actorName}</p>
                        </div>
                        <span className="text-sm font-mono-num text-slate-400 whitespace-nowrap">
                          {formatDateTimeDMY(h.createdAt)}
                        </span>
                      </div>
                    );
                  })}
              </div>
            </div>

            {canDelete && (
              <div className="pt-4 border-t border-slate-200 flex justify-end">
                <button
                  type="button"
                  onClick={() => void handleDeleteRequest(selectedRequest)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-red-200 bg-red-50 text-red-700 text-xs font-semibold hover:bg-red-100 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>حذف الطلب</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <AttachmentPreviewModal
        preview={previewDoc}
        onClose={() => setPreviewDoc(null)}
      />
    </div>
  );
}
