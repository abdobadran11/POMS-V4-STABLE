import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  FolderTree,
  FolderOpen,
  Search,
  Upload,
  Download,
  Eye,
  Trash2,
  FileText,
  Lock,
  FileSpreadsheet,
  FileDown,
  RefreshCw,
  FolderArchive,
  FolderUp,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiRequest, downloadAuthorizedFile } from '../../lib/api';
import { fetchAllRows, useServerList } from '../../lib/serverList';
import {
  ArchiveDocument,
  ArchiveSourceType,
  LocalFolderNode,
  Ministry,
  MinistryDispatchStatus,
  REQUEST_TYPES,
  StorageStats,
} from '../../types/poms';
import {
  exportRowsToExcel,
  formatBytesLabel,
  formatDateTimeDMY,
  toIsoDate,
} from '../../utils/formatters';
import { exportTableToArabicPdf } from '../../utils/pdfExport';
import { Button, DataTable, IconButton, Input, Select, type Column } from '../../ui';
import { AttachmentPreviewModal, PreviewDocumentPayload } from '../common/AttachmentPreviewModal';
import { FolderNodeItem } from './classic/FolderNodeItem';
import { FollowUpFolder } from './classic/FollowUpFolder';
import { LegacyImportModal } from './classic/LegacyImportModal';
import { MinistryFollowUpModal } from './classic/MinistryFollowUpModal';
import { DISPATCH_STATUS_LABELS, SOURCE_LABELS, type FollowUp } from './classic/shared';
import { UploadModal } from './classic/UploadModal';

interface DocFacets { facets?: { months: string[]; ministries: string[]; sourceCounts: Record<string, number>; all: number } }
interface LinkFacets { facets?: { ministries: string[]; all: number } }

interface ArchiveViewProps {
  /** bumped by the app after every save/delete: the server lists refetch */
  dataVersion: number;
  ministries: Ministry[];
  localTree: LocalFolderNode[];
  officeBaseDir: string;
  storageStats?: StorageStats | null;
  loading?: boolean;
  openUploadInitially?: boolean;
  onConsumeOpenUpload?: () => void;
  initialSearchQuery?: string;
  onRefresh: () => Promise<void>;
}

export function ArchiveView({
  dataVersion,
  ministries,
  localTree,
  officeBaseDir,
  storageStats,
  openUploadInitially,
  onConsumeOpenUpload,
  initialSearchQuery,
  onRefresh,
}: ArchiveViewProps) {
  const { hasPermission } = useAuth();
  const { showToast } = useToast();
  const [syncingNow, setSyncingNow] = useState(false);

  const [tab, setTab] = useState<'records' | 'folders' | 'requests'>('records');
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery || '');
  const [sourceFilter, setSourceFilter] = useState<'الكل' | ArchiveSourceType>('الكل');
  const [typeFilter, setTypeFilter] = useState('الكل');
  const [ministryFilter, setMinistryFilter] = useState('الكل');
  const [ministryArchiveView, setMinistryArchiveView] = useState<'folders' | 'table'>('folders');
  const [monthFilter, setMonthFilter] = useState('الكل');

  const [showUploadModal, setShowUploadModal] = useState(false);
  const [showLegacyModal, setShowLegacyModal] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<PreviewDocumentPayload | null>(null);

  const [selectedMinistryLink, setSelectedMinistryLink] = useState<FollowUp | null>(null);
  useEffect(() => {
    if (initialSearchQuery !== undefined && initialSearchQuery !== '') {
      setSearchQuery(initialSearchQuery);
    }
  }, [initialSearchQuery]);

  useEffect(() => {
    if (openUploadInitially) {
      setShowUploadModal(true);
      onConsumeOpenUpload?.();
    }
  }, [openUploadInitially]);

  const canView = hasPermission('archive.view');
  const canUpdate = hasPermission('requests.update');
  const canUpload = hasPermission('archive.upload');
  const canDelete = hasPermission('archive.delete');

  // The database searches, filters, sorts and counts; the browser receives one page (see docs/ui/10-DATA-ARCHITECTURE.md).
  const docFilters = { q: searchQuery.trim(), source: sourceFilter, type: typeFilter, ministry: ministryFilter, month: monthFilter };
  const [docSort, setDocSort] = useState<{ id: string; dir: 'asc' | 'desc' } | null>(null);
  const [docPg, setDocPg] = useState({ page: 1, size: 50, key: '' });
  const docKey = JSON.stringify([docFilters, docSort]);
  const docPage = docPg.key === docKey ? docPg.page : 1;
  const docs = useServerList<ArchiveDocument, DocFacets>('/api/lists/archive-docs', { ...docFilters, sort: docSort?.id, dir: docSort?.dir, page: docPage, pageSize: docPg.size }, dataVersion, tab === 'records');
  const linkFilters = { q: searchQuery.trim(), ministry: ministryFilter };
  const [linkSort, setLinkSort] = useState<{ id: string; dir: 'asc' | 'desc' } | null>(null);
  const [linkPg, setLinkPg] = useState({ page: 1, size: 50, key: '' });
  const linkKey = JSON.stringify([linkFilters, linkSort]);
  const linkPage = linkPg.key === linkKey ? linkPg.page : 1;
  const links = useServerList<FollowUp, LinkFacets>('/api/lists/ministry-links', { ...linkFilters, sort: linkSort?.id, dir: linkSort?.dir, page: linkPage, pageSize: linkPg.size }, dataVersion, tab === 'requests' && ministryArchiveView === 'table');
  const [groups, setGroups] = useState<{ groups: { status: MinistryDispatchStatus; ministry: string; n: number }[]; ministries: string[] } | null>(null);
  useEffect(() => {
    if (tab !== 'requests' || ministryArchiveView !== 'folders') return;
    let on = true; const t = window.setTimeout(() => { apiRequest<{ groups: { status: MinistryDispatchStatus; ministry: string; n: number }[]; ministries: string[] }>(`/api/lists/ministry-links?groups=1&q=${encodeURIComponent(linkFilters.q)}&ministry=${encodeURIComponent(linkFilters.ministry)}`).then((g) => { if (on) setGroups(g); }).catch(() => { if (on) setGroups({ groups: [], ministries: [] }); }); }, 250);
    return () => { on = false; window.clearTimeout(t); };
  }, [tab, ministryArchiveView, linkFilters.q, linkFilters.ministry, dataVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const [facetsKeep, setFacetsKeep] = useState<DocFacets['facets']>();
  useEffect(() => { if (docs.extra?.facets) setFacetsKeep(docs.extra.facets); }, [docs.extra]);
  const [linkFacetsKeep, setLinkFacetsKeep] = useState<LinkFacets['facets']>();
  useEffect(() => { if (links.extra?.facets) setLinkFacetsKeep(links.extra.facets); }, [links.extra]);
  const availableMonths = facetsKeep?.months ?? [];
  const availableMinistries = useMemo(() => Array.from(new Set<string>([...ministries.map((m) => m.name), ...(facetsKeep?.ministries ?? []), ...(linkFacetsKeep?.ministries ?? []), ...(groups?.ministries ?? [])])).sort(), [ministries, facetsKeep, linkFacetsKeep, groups]);
  const docsTotalAll = facetsKeep?.all ?? 0;
  const linksTotalAll = linkFacetsKeep?.all ?? groups?.groups.reduce((n, g) => n + g.n, 0) ?? 0;
  const groupTotal = groups?.groups.reduce((n, g) => n + g.n, 0) ?? 0;
  const dispatchStatusOrder: MinistryDispatchStatus[] = ['not_sent', 'waiting_reply', 'in_progress', 'completed', 'rejected', 'needs_info', 'deferred', 'needs_review'];

  if (!canView) {
    return (
      <div className="bg-ui-surface border border-ui-border rounded-xl p-12 text-center">
        <div className="w-12 h-12 rounded-full bg-ui-danger-soft text-ui-danger flex items-center justify-center mx-auto mb-4">
          <Lock className="w-6 h-6" />
        </div>
        <h3 className="text-base font-bold text-ui-text">صلاحية مقيدة</h3>
        <p className="text-xs text-ui-muted mt-1">
          لا يملك دورك الوظيفي صلاحية الوصول إلى الأرشيف الإلكتروني المقيد.
        </p>
      </div>
    );
  }

  const openMinistryFollowUp = (link: FollowUp) => setSelectedMinistryLink(link);

  const handlePreview = async (d: ArchiveDocument) => {
    try {
      const res = await apiRequest<{ dataUrl: string }>(`/api/archive/${d.id}/file`);
      setPreviewDoc({
        title: d.fileName,
        subtitle: `${d.ministryName} · ${d.archivePath}`,
        fileName: d.fileName,
        fileFormat: d.fileFormat === 'pdf' ? 'pdf' : d.fileFormat === 'video' ? 'video' : 'image',
        dataUrl: res.dataUrl,
      });
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر فتح المعاينة.', 'error');
    }
  };

  const handleDownload = async (d: ArchiveDocument) => {
    try {
      const res = await apiRequest<{ dataUrl: string; fileName: string }>(`/api/archive/${d.id}/file`);
      const anchor = document.createElement('a');
      anchor.href = res.dataUrl;
      anchor.download = res.fileName || d.fileName;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر تنزيل الملف.', 'error');
    }
  };

  const handleDelete = async (d: ArchiveDocument) => {
    if (!canDelete) return;
    try {
      await apiRequest(`/api/archive/${d.id}`, { method: 'DELETE' });
      await onRefresh();
      showToast('تم نقل المستند إلى سلة المهملات الخاصة بمدير المكتب.', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر حذف المستند.', 'error');
    }
  };

  const handleTreeFileDownload = async (relPath: string, name: string) => {
    try {
      await downloadAuthorizedFile(
        `/api/local-storage/download?relPath=${encodeURIComponent(relPath)}`,
        name
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر تنزيل الملف.', 'error');
    }
  };

  const handleExportArchiveExcel = async () => {
    const all = await fetchAllRows<ArchiveDocument>('/api/lists/archive-docs', { ...docFilters, sort: docSort?.id, dir: docSort?.dir }).catch(() => null);
    if (!all) { showToast('تعذر تجهيز بيانات التصدير.', 'error'); return; }
    const rows = all.map((d) => ({
      'اسم الملف': d.fileName,
      'الوزارة / الجهة': d.ministryName,
      'نوع الطلب': d.requestType,
      'الشهر': d.monthFolder,
      'رقم الطلب': d.requestNumber,
      'المواطن': d.citizenName || '—',
      'الصيغة': d.fileFormat.toUpperCase(),
      'تاريخ الأرشفة': formatDateTimeDMY(d.createdAt),
      'المسار المحلي': d.archivePath,
    }));
    void exportRowsToExcel(rows, 'فهرس_الأرشيف', `فهرس_الأرشيف_${toIsoDate()}.xlsx`).then(
      () => showToast('تم تصدير فهرس الأرشيف بصيغة Excel.', 'success'),
      (err: unknown) => showToast(err instanceof Error ? err.message : 'تعذر تصدير ملف Excel.', 'error'),
    );
  };

  const handleExportArchivePdf = async () => {
    const all = await fetchAllRows<ArchiveDocument>('/api/lists/archive-docs', { ...docFilters, sort: docSort?.id, dir: docSort?.dir }).catch(() => null);
    if (!all) { showToast('تعذر تجهيز بيانات التصدير.', 'error'); return; }
    exportTableToArabicPdf({
      title: 'فهرس الأرشيف الإلكتروني المنظم',
      subtitle: 'كشف المستندات المؤرشفة حسب الوزارة ونوع الطلب والشهر',
      summary: [
        { label: 'إجمالي الملفات المعروضة', value: all.length },
        { label: 'الوزارات', value: new Set(all.map((d) => d.ministryName)).size },
      ],
      columns: ['اسم الملف', 'الوزارة', 'نوع الطلب', 'الشهر', 'رقم الطلب', 'المواطن', 'الصيغة', 'التاريخ', 'المسار المحلي'],
      rows: all.map((d) => [
        d.fileName,
        d.ministryName,
        d.requestType,
        d.monthFolder,
        d.requestNumber,
        d.citizenName || '—',
        d.fileFormat.toUpperCase(),
        formatDateTimeDMY(d.createdAt),
        d.archivePath,
      ]),
    });
    showToast('تم فتح نافذة تصدير فهرس الأرشيف بصيغة PDF.', 'success');
  };

  const handleForceSyncLocal = async () => {
    setSyncingNow(true);
    try {
      await apiRequest('/api/local-storage/sync', { method: 'POST' });
      await onRefresh();
      showToast('تمت مزامنة وتحديث جميع ملفات Excel ومجلدات المكتب المحلية بنجاح.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذرت المزامنة المحلية.', 'error');
    } finally {
      setSyncingNow(false);
    }
  };

  const handleDownloadOfficeZip = async () => {
    try {
      await downloadAuthorizedFile('/api/local-storage/export-zip', `مجلد_المكتب_${toIsoDate()}.zip`);
      showToast('تم تنزيل مجلد المكتب كاملاً بصيغة ZIP بنجاح.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر تنزيل الأرشيف المضغوط.', 'error');
    }
  };

  const ministryLinkColumns: Column<FollowUp>[] = [
    {
      id: 'no', header: 'رقم طلب الوزارة / الطلب الأصلي', label: 'رقم طلب الوزارة', sortKey: 'no', sort: (x, y) => (x.ministryRequestNumber || '').localeCompare(y.ministryRequestNumber || ''), className: 'min-w-[190px] align-top',
      cell: (link) => {
        const parentRequest = link.request;
        return (<><p className="font-bold text-ui-link">{link.ministryRequestNumber}</p><p className="text-ui-muted mt-1">الطلب الأصلي: {parentRequest?.requestNumber || 'طلب غير متاح'}</p><p className="text-ui-text mt-1">{parentRequest?.citizenName || '—'}</p><p className="text-ui-muted mt-1">{parentRequest?.title || ''}</p></>);
      },
    },
    { id: 'ministry', sortKey: 'ministry', header: 'الوزارة', sort: (x, y) => x.ministryName.localeCompare(y.ministryName, 'ar'), className: 'font-semibold text-ui-text min-w-[140px] align-top', cell: (l) => l.ministryName },
    { id: 'dispatch', header: 'حالة الوزارة', className: 'min-w-[150px] align-top', cell: (l) => <span className="inline-flex rounded-md px-2 py-1 bg-ui-surface-2 text-ui-text font-semibold">{DISPATCH_STATUS_LABELS[l.dispatchStatus] || l.dispatchStatus}</span> },
    { id: 'sent', sortKey: 'sent', header: 'تاريخ الإرسال', sort: (x, y) => String(x.sentAt ?? '').localeCompare(String(y.sentAt ?? '')), className: 'text-ui-muted min-w-[130px] align-top', cell: (l) => (l.sentAt ? formatDateTimeDMY(l.sentAt) : 'لم يُسجل إرسال') },
    { id: 'resp', header: 'الرد الرسمي', className: 'text-ui-muted min-w-[200px] whitespace-pre-wrap align-top', cell: (l) => (<>{l.officialResponse || 'لا يوجد رد مسجل'}{l.replyAttachments?.length > 0 && <p className="text-[11px] text-ui-link mt-1">المرفقات: {l.replyAttachments.length}</p>}</>) },
    { id: 'note', header: 'ملاحظات المتابعة', className: 'text-ui-muted min-w-[180px] whitespace-pre-wrap align-top', cell: (l) => l.actionNote || '—' },
    ...(canUpdate ? [{
      id: 'action', header: 'الإجراء', className: 'min-w-[145px] align-top',
      cell: (l: FollowUp) => (<Button onClick={() => openMinistryFollowUp(l)} variant="primary" size="sm"><FileText className="w-3.5 h-3.5" />متابعة الوزارة</Button>),
    }] : []),
  ];

  const archiveDocColumns: Column<ArchiveDocument>[] = [
    { id: 'path', sortKey: 'path', header: 'المسار الهرمي المحلي', label: 'المسار', sort: (x, y) => x.archivePath.localeCompare(y.archivePath, 'ar'), className: 'text-ui-muted max-w-[260px]', cell: (d) => (<span className="inline-flex items-center gap-1.5 text-ui-link font-semibold break-all"><FolderTree className="w-3.5 h-3.5 shrink-0" /><span>{d.archivePath}</span></span>) },
    {
      id: 'file', sortKey: 'file', header: 'اسم الملف', sort: (x, y) => x.fileName.localeCompare(y.fileName, 'ar'),
      cell: (d) => (<><p className="font-bold text-ui-text">{d.fileName}</p><p className="text-[11px] text-ui-muted mt-0.5">{SOURCE_LABELS[d.sourceType || 'manual']}{d.legacyBatchName ? ` · ${d.legacyBatchName}` : ''}{d.fileSize ? ` · ${formatBytesLabel(d.fileSize)}` : ''}</p></>),
    },
    { id: 'ministry', sortKey: 'ministry', header: 'الوزارة / النوع', label: 'الوزارة', sort: (x, y) => x.ministryName.localeCompare(y.ministryName, 'ar'), className: 'text-ui-muted', cell: (d) => (<>{d.ministryName} · <span className="font-semibold">{d.requestType}</span></>) },
    { id: 'month', sortKey: 'month', header: 'الشهر', sort: (x, y) => x.monthFolder.localeCompare(y.monthFolder), className: 'font-mono-num text-ui-text', cell: (d) => d.monthFolder },
    { id: 'date', sortKey: 'date', header: 'تاريخ الأرشفة', sort: (x, y) => String(x.createdAt ?? '').localeCompare(String(y.createdAt ?? '')), className: 'font-mono-num text-ui-muted', cell: (d) => formatDateTimeDMY(d.createdAt) },
    {
      id: 'actions', header: 'الإجراءات',
      cell: (d) => (
        <div className="flex items-center gap-1.5">
          {(d.fileFormat === 'pdf' || d.fileFormat === 'image' || d.fileFormat === 'video') && <IconButton onClick={() => void handlePreview(d)} label="معاينة" size="sm"><Eye className="w-4 h-4" /></IconButton>}
          <IconButton onClick={() => void handleDownload(d)} label="تنزيل الملف" size="sm"><Download className="w-4 h-4" /></IconButton>
          {canDelete && <IconButton onClick={() => void handleDelete(d)} label="حذف" size="sm"><Trash2 className="w-4 h-4" /></IconButton>}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="bg-ui-surface border border-ui-border rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-ui-link">الأرشيف الإلكتروني والمجلد المحلي المنظم</h2>
          <p className="text-xs text-ui-muted mt-1">
            التصنيف الهرمي التلقائي: <span className="font-bold text-ui-link">مجلد_المكتب / الأرشيف / اسم_الوزارة / نوع_الطلب / الشهر (YYYY-MM) / رقم_الطلب</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-ui-surface-2 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('records')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                tab === 'records' ? 'bg-ui-surface text-ui-link shadow-sm' : 'text-ui-muted'
              }`}
            >
              قائمة المستندات ({docsTotalAll})
            </button>
            <button
              type="button"
              onClick={() => setTab('folders')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                tab === 'folders' ? 'bg-ui-surface text-ui-link shadow-sm' : 'text-ui-muted'
              }`}
            >
              تصفح المجلد المحلي
            </button>
            <button
              type="button"
              onClick={() => setTab('requests')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                tab === 'requests' ? 'bg-ui-surface text-ui-link shadow-sm' : 'text-ui-muted'
              }`}
            >
              طلبات الوزارات ({linksTotalAll})
            </button>
          </div>
          {tab === 'records' && docs.total > 0 && (
            <>
              <Button
               
                onClick={() => void handleExportArchiveExcel()}
                variant="accent" size="sm"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>تصدير Excel</span>
              </Button>
              <Button
               
                onClick={() => void handleExportArchivePdf()}
                variant="secondary" size="sm"
              >
                <FileDown className="w-4 h-4" />
                <span>تصدير PDF</span>
              </Button>
            </>
          )}
          {canUpload && (
            <>
              <Button
               
                onClick={() => setShowLegacyModal(true)}
                variant="accent" size="sm"
              >
                <FolderUp className="w-4 h-4" />
                <span>رفع ملفات ومجلدات قديمة</span>
              </Button>
              <Button
               
                onClick={() => setShowUploadModal(true)}
                variant="primary" size="sm"
              >
                <Upload className="w-4 h-4" />
                <span>رفع وأرشفة مستند</span>
              </Button>
            </>
          )}
        </div>
      </div>

      {tab === 'folders' ? (
        <div className="bg-ui-surface border border-ui-border rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ui-border pb-3">
            <div>
              <h3 className="text-sm font-bold text-ui-link">شجرة المجلدات المحلية للمكتب على الجهاز</h3>
              <p className="text-[11px] text-ui-muted font-mono-num mt-0.5" dir="ltr">
                {officeBaseDir}
              </p>
              {storageStats && (
                <p className="text-[11px] text-ui-muted mt-1">
                  المجلدات: <strong className="font-mono-num">{storageStats.totalFolders}</strong> · الملفات:{' '}
                  <strong className="font-mono-num">{storageStats.totalFiles}</strong> · الحجم الكلي:{' '}
                  <strong className="font-mono-num">{Math.round(storageStats.totalSizeBytes / 1024)} KB</strong>
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
               
                disabled={syncingNow}
                onClick={() => void handleForceSyncLocal()}
                variant="primary" size="sm"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`} />
                <span>{syncingNow ? 'جارٍ التحديث...' : 'تحديث ومزامنة المجلد'}</span>
              </Button>
              <Button
               
                onClick={() => void handleDownloadOfficeZip()}
                variant="primary" size="sm"
              >
                <FolderArchive className="w-3.5 h-3.5 text-ui-accent" />
                <span>تنزيل المجلد كاملاً (ZIP)</span>
              </Button>
              {(
                [
                  ['citizens', 'سجل_المواطنين.xlsx'],
                  ['employees', 'سجل_الموظفين.xlsx'],
                  ['requests', 'سجل_الطلبات.xlsx'],
                  ['ministries', 'سجل_الوزارات.xlsx'],
                  ['archive', 'فهرس_الأرشيف.xlsx'],
                  ['letters', 'سجل_الخطابات_المطبوعة.xlsx'],
                  ['notifications', 'سجل_التكليفات_والاشعارات.xlsx'],
                ] as const
              ).map(([kind, label]) => (
                <Button
                  key={kind}
                 
                  onClick={() => void downloadAuthorizedFile(`/api/local-storage/excel/${kind}`, label)}
                  variant="secondary" size="sm"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>{label.replace(/\.xlsx$/, '').replace(/_/g, ' ')}</span>
                </Button>
              ))}
            </div>
          </div>

          {localTree.length === 0 ? (
            <p className="text-xs text-ui-muted py-8 text-center">المجلد قيد التهيئة...</p>
          ) : (
            <div className="space-y-1">
              {localTree.map((node) => (
                <FolderNodeItem
                  key={node.relPath}
                  node={node}
                  depth={0}
                  onDownload={(relPath, name) => void handleTreeFileDownload(relPath, name)}
                />
              ))}
            </div>
          )}
        </div>
      ) : tab === 'requests' ? (
        <div className="bg-ui-surface border border-ui-border rounded-xl overflow-hidden">
          <div className="p-4 border-b border-ui-border">
            <h3 className="text-sm font-bold text-ui-link">أرشيف الطلبات حسب الوزارة</h3>
            <p className="text-xs text-ui-muted mt-1">
              كل سطر يمثل ارتباطًا مستقلًا بين طلب ووزارة، مع الاحتفاظ بسجل الطلب الأصلي دون تكراره.
            </p>
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-2xl">
              <div>
                <label htmlFor="archive-links-search" className="block text-xs font-semibold text-ui-muted mb-1.5">بحث في طلبات الوزارات</label>
                <div className="relative">
                  <Search className="w-4 h-4 text-ui-muted absolute right-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                  <Input id="archive-links-search" aria-label="بحث في طلبات الوزارات" type="text" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="رقم الطلب، المواطن، الوزارة، الرد..." className="w-full pr-9 pl-3" />
                </div>
              </div>
              <div>
              <label className="block text-xs font-semibold text-ui-muted mb-1.5">
                تصفية حسب الوزارة
              </label>
              <Select
                value={ministryFilter}
                onChange={(e) => setMinistryFilter(e.target.value)}
                className="w-full"
              >
                <option value="الكل">كل الوزارات</option>
                {availableMinistries.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </Select>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-ui-muted">طريقة العرض:</span>
              <button
                type="button"
                onClick={() => setMinistryArchiveView('folders')}
                className={`rounded-lg px-3 py-2 text-xs font-semibold cursor-pointer ${
                  ministryArchiveView === 'folders'
                    ? 'bg-ui-brand text-ui-on-brand'
                    : 'border border-ui-border-strong bg-ui-surface text-ui-text hover:bg-ui-surface-2'
                }`}
              >
                <FolderTree className="inline-block w-3.5 h-3.5 ml-1" />
                عرض المجلدات
              </button>
              <button
                type="button"
                onClick={() => setMinistryArchiveView('table')}
                className={`rounded-lg px-3 py-2 text-xs font-semibold cursor-pointer ${
                  ministryArchiveView === 'table'
                    ? 'bg-ui-brand text-ui-on-brand'
                    : 'border border-ui-border-strong bg-ui-surface text-ui-text hover:bg-ui-surface-2'
                }`}
              >
                <FileText className="inline-block w-3.5 h-3.5 ml-1" />
                عرض الجدول
              </button>
            </div>
          </div>
          {ministryArchiveView === 'folders' ? (
            <div className="p-4 space-y-3">
              {groups === null ? (
                <div className="space-y-2" role="status" aria-label="جارٍ التحميل">{[1, 2, 3].map((i) => <div key={i} className="h-12 rounded-lg bg-ui-surface-2 animate-pulse" />)}</div>
              ) : groupTotal === 0 ? (
                <div className="p-8 text-center text-xs text-ui-muted">
                  لا توجد طلبات وزارات مطابقة للبحث أو التصفية الحالية.
                </div>
              ) : (
                dispatchStatusOrder.map((status) => {
                  const ministryEntries = groups.groups.filter((g) => g.status === status).sort((x, y) => x.ministry.localeCompare(y.ministry, 'ar'));
                  const statusCount = ministryEntries.reduce((total, g) => total + g.n, 0);
                  return (
                    <details key={status} className="rounded-xl border border-ui-border bg-ui-surface overflow-hidden">
                      <summary className="flex items-center justify-between gap-3 px-4 py-3 cursor-pointer hover:bg-ui-surface-2 list-none">
                        <span className="flex items-center gap-2 text-sm font-bold text-ui-link">
                          <FolderOpen className="w-5 h-5 text-ui-accent" />
                          {DISPATCH_STATUS_LABELS[status]}
                        </span>
                        <span className="rounded-full bg-ui-surface-2 px-3 py-1 text-xs font-bold text-ui-text">
                          {statusCount} طلب
                        </span>
                      </summary>
                      <div className="border-t border-ui-border p-3 space-y-2">
                        {ministryEntries.length === 0 ? (
                          <p className="px-3 py-4 text-xs text-ui-muted">لا توجد طلبات في هذه الحالة حاليًا.</p>
                        ) : (
                          ministryEntries.map((g) => (
                            <FollowUpFolder key={`${status}-${g.ministry}`} status={status} ministry={g.ministry} count={g.n} q={linkFilters.q} canUpdate={canUpdate} version={dataVersion} onOpen={openMinistryFollowUp} />
                          ))
                        )}
                      </div>
                    </details>
                  );
                })
              )}
            </div>
          ) : links.total === 0 && !links.loading ? (
            <div className="p-12 text-center">
              <Archive className="w-8 h-8 text-ui-muted mx-auto mb-3" />
              <h3 className="text-sm font-bold text-ui-text">لا توجد طلبات وزارات مطابقة</h3>
              <p className="text-xs text-ui-muted mt-1">
                ستظهر هنا علاقة مستقلة لكل وزارة مرتبطة بطلب عند تسجيله.
              </p>
            </div>
          ) : (
            <DataTable<FollowUp>
              testId="archive-ministry-table"
              caption="طلبات الوزارات ومتابعتها"
              rows={links.items}
              columns={ministryLinkColumns}
              rowKey={(l) => l.id}
              resetKey={linkKey}
              remote={{ total: links.total, page: linkPage, pageSize: linkPg.size, sort: linkSort, busy: links.loading, onPage: (p) => setLinkPg({ page: p, size: linkPg.size, key: linkKey }), onPageSize: (n) => setLinkPg({ page: 1, size: n, key: linkKey }), onSort: setLinkSort }}
            />
          )}
        </div>
      ) : (
        <>
          <div className="bg-ui-surface border border-ui-border rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-1.5 p-1 bg-ui-surface-2 rounded-lg w-fit max-w-full overflow-x-auto">
              {(
                [
                  ['الكل', `الكل (${docsTotalAll})`],
                  ['handwritten_request', 'طلبات خط اليد'],
                  ['ministry_reply', 'ردود الوزارات'],
                  ['legacy_import', 'الأرشيف القديم'],
                  ['manual', 'أرشفة منظمة'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setSourceFilter(val)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    sourceFilter === val ? 'bg-ui-surface text-ui-link shadow-sm' : 'text-ui-muted hover:text-ui-text'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="relative">
                <Search className="w-4 h-4 text-ui-muted absolute right-3 top-1/2 -translate-y-1/2" />
                <Input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  aria-label="بحث في مستندات الأرشيف"
                  placeholder="بحث باسم الملف، رقم الطلب، الوزارة، المجلد..."
                  className="w-full pr-9 pl-3"
                />
              </div>
              <Select
                value={ministryFilter}
                onChange={(e) => setMinistryFilter(e.target.value)}
               
              >
                <option value="الكل">كل الوزارات / الجهات</option>
                {availableMinistries.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </Select>
              <Select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
               
              >
                <option value="الكل">كل التصنيفات</option>
                <option value="أرشيف قديم">أرشيف قديم</option>
                {REQUEST_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
              <Select
                value={monthFilter}
                onChange={(e) => setMonthFilter(e.target.value)}
               
              >
                <option value="الكل">كل الشهور</option>
                {availableMonths.map((m) => (
                  <option key={m} value={m}>
                    شهر {m}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="bg-ui-surface border border-ui-border rounded-xl overflow-hidden">
            {docs.loading && docs.items.length === 0 && docs.total === 0 ? (
              <div className="p-8 space-y-3">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-10 bg-ui-surface-2 rounded animate-pulse" />
                ))}
              </div>
            ) : docs.total === 0 && !docs.loading ? (
              <div className="p-12 text-center">
                <div className="w-14 h-14 rounded-full bg-ui-brand-soft text-ui-link flex items-center justify-center mx-auto mb-4">
                  <Archive className="w-7 h-7" />
                </div>
                <h3 className="text-base font-bold text-ui-text mb-1.5">{docsTotalAll === 0 ? 'الأرشيف فارغ حالياً' : 'لا توجد مستندات مطابقة'}</h3>
                <p className="text-xs text-ui-muted max-w-md mx-auto">
                  {docsTotalAll === 0 ? 'عند رفع الملفات أو أرشفة الخطابات، سيتم حفظها تلقائياً داخل مجلد الوزارة ← مجلد نوع الطلب ← مجلد الشهر.' : 'غيّر البحث أو المرشحات.'}
                </p>
              </div>
            ) : (
              <DataTable<ArchiveDocument>
                testId="archive-docs-table"
                caption="مستندات الأرشيف التقليدي"
                rows={docs.items}
                columns={archiveDocColumns}
                rowKey={(d) => d.id}
                resetKey={docKey}
                remote={{ total: docs.total, page: docPage, pageSize: docPg.size, sort: docSort, busy: docs.loading, onPage: (p) => setDocPg({ page: p, size: docPg.size, key: docKey }), onPageSize: (n) => setDocPg({ page: 1, size: n, key: docKey }), onSort: setDocSort }}
              />
            )}
          </div>
        </>
      )}

      {selectedMinistryLink && <MinistryFollowUpModal key={selectedMinistryLink.id} link={selectedMinistryLink} onClose={() => setSelectedMinistryLink(null)} onRefresh={onRefresh} />}
      {showUploadModal && <UploadModal ministries={ministries} canUpload={canUpload} onClose={() => setShowUploadModal(false)} onRefresh={onRefresh} />}
      {showLegacyModal && <LegacyImportModal ministries={ministries} canUpload={canUpload} onClose={() => setShowLegacyModal(false)} onRefresh={onRefresh} />}

      <AttachmentPreviewModal
        preview={previewDoc}
        onClose={() => setPreviewDoc(null)}
      />
    </div>
  );
}
