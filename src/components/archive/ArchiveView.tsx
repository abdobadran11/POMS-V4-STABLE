import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  FolderTree,
  FolderOpen,
  File,
  Search,
  Upload,
  Download,
  Eye,
  Trash2,
  X,
  FileText,
  Lock,
  FileSpreadsheet,
  FileDown,
  RefreshCw,
  FolderArchive,
  FolderUp,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiRequest, downloadAuthorizedFile } from '../../lib/api';
import {
  ArchiveDocument,
  ArchiveSourceType,
  LocalFolderNode,
  Ministry,
  MinistryRequestLink,
  MinistryDispatchStatus,
  REQUEST_TYPES,
  RequestRecord,
  StorageStats,
} from '../../types/poms';
import {
  exportRowsToExcel,
  formatBytesLabel,
  formatDateTimeDMY,
  readArchiveFileAsDataUrl,
  toIsoDate,
} from '../../utils/formatters';
import { exportTableToArabicPdf } from '../../utils/pdfExport';
import {
  syncArchiveFileToPCFolder,
  syncLegacyArchiveFileToPCFolder,
} from '../../utils/localFolderSync';
import { AttachmentPreviewModal, PreviewDocumentPayload } from '../common/AttachmentPreviewModal';
import { EntityWhatsAppButton } from '../whatsapp/MinistryWhatsAppButton';

interface StagedLegacyFile {
  id: string;
  file: File;
  fileName: string;
  relativeFolderParts: string[];
  fileFormat: 'pdf' | 'docx' | 'image' | 'video';
  fileSize: number;
}

const SOURCE_LABELS: Record<ArchiveSourceType, string> = {
  manual: 'أرشفة منظمة',
  handwritten_request: 'طلب مكتوب بخط اليد',
  ministry_reply: 'رد / خطاب وزارة',
  legacy_import: 'أرشيف قديم',
};

const DISPATCH_STATUS_LABELS: Record<MinistryDispatchStatus, string> = {
  not_sent: 'لم يتم الإرسال',
  waiting_reply: 'في انتظار الرد',
  in_progress: 'جاري الفحص والمتابعة',
  completed: 'مكتمل',
  rejected: 'مرفوض',
  needs_info: 'يحتاج استكمال بيانات',
  deferred: 'مؤجل',
  needs_review: 'يحتاج مراجعة داخلية',
};

interface ArchiveViewProps {
  archiveDocs: ArchiveDocument[];
  requests: RequestRecord[];
  requestMinistries: MinistryRequestLink[];
  ministries: Ministry[];
  localTree: LocalFolderNode[];
  officeBaseDir: string;
  storageStats?: StorageStats | null;
  loading: boolean;
  openUploadInitially?: boolean;
  onConsumeOpenUpload?: () => void;
  initialSearchQuery?: string;
  onRefresh: () => Promise<void>;
}

function FolderNodeItem({
  node,
  depth,
  onDownload,
}: {
  node: LocalFolderNode;
  depth: number;
  onDownload: (relPath: string, name: string) => void;
}) {
  const [expanded, setExpanded] = useState(depth < 2);

  if (node.type === 'dir') {
    return (
      <div className="select-none">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg hover:bg-slate-50 text-xs text-right cursor-pointer"
          style={{ paddingRight: `${depth * 18 + 12}px` }}
        >
          <span className="flex items-center gap-2 font-bold text-[#0F2C59]">
            <FolderOpen className="w-4 h-4 text-[#C5A253] shrink-0" />
            <span>{node.name}</span>
          </span>
          <span className="text-[11px] font-mono-num text-slate-400">
            {node.children ? `${node.children.length} عنصر` : 'فارغ'}
          </span>
        </button>
        {expanded && node.children && node.children.length > 0 && (
          <div className="border-r border-slate-200 mr-4">
            {node.children.map((child) => (
              <FolderNodeItem
                key={child.relPath}
                node={child}
                depth={depth + 1}
                onDownload={onDownload}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg hover:bg-slate-50 text-xs"
      style={{ paddingRight: `${depth * 18 + 12}px` }}
    >
      <span className="flex items-center gap-2 text-slate-800 truncate">
        <File className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        <span className="truncate">{node.name}</span>
      </span>
      <div className="flex items-center gap-3 shrink-0">
        {node.size !== undefined && (
          <span className="text-[11px] font-mono-num text-slate-400">
            {Math.max(1, Math.round(node.size / 1024))} KB
          </span>
        )}
        <button
          type="button"
          onClick={() => onDownload(node.relPath, node.name)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 text-[11px] font-semibold text-[#0F2C59] hover:bg-slate-100 cursor-pointer"
        >
          <Download className="w-3 h-3" />
          <span>تنزيل</span>
        </button>
      </div>
    </div>
  );
}

export function ArchiveView({
  archiveDocs,
  requests,
  requestMinistries,
  ministries,
  localTree,
  officeBaseDir,
  storageStats,
  loading,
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

  const [selectedMinistryLink, setSelectedMinistryLink] = useState<MinistryRequestLink | null>(null);
  const [ministryDispatchStatus, setMinistryDispatchStatus] = useState<MinistryDispatchStatus>('not_sent');
  const [ministryOfficialResponse, setMinistryOfficialResponse] = useState('');
  const [ministryActionNote, setMinistryActionNote] = useState('');
  const [ministryReplyFiles, setMinistryReplyFiles] = useState<Array<{
    fileName: string;
    dataUrl: string;
    fileSize: number;
  }>>([]);
  const [savingMinistryUpdate, setSavingMinistryUpdate] = useState(false);

  const [requestType, setRequestType] = useState<string>('طلب');
  const [ministryName, setMinistryName] = useState('');
  const [requestNumber, setRequestNumber] = useState('');
  const [citizenName, setCitizenName] = useState('');
  const [monthFolder, setMonthFolder] = useState(() => new Date().toISOString().slice(0, 7));
  const [notes, setNotes] = useState('');
  const [fileObj, setFileObj] = useState<{
    fileName: string;
    fileFormat: 'pdf' | 'docx' | 'image' | 'video';
    mimeType: string;
    fileSize: number;
    dataUrl: string;
  } | null>(null);
  const [uploading, setUploading] = useState(false);

  // Legacy folder & batch import state
  const legacyFolderInputRef = useRef<HTMLInputElement | null>(null);
  const [legacyBatchName, setLegacyBatchName] = useState(() => `أرشيف_سابق_${new Date().getFullYear()}`);
  const [legacyMonthFolder, setLegacyMonthFolder] = useState(() => new Date().toISOString().slice(0, 7));
  const [legacyMinistryName, setLegacyMinistryName] = useState('');
  const [legacyRequestType, setLegacyRequestType] = useState('أرشيف قديم');
  const [legacyNotes, setLegacyNotes] = useState('');
  const [stagedLegacyFiles, setStagedLegacyFiles] = useState<StagedLegacyFile[]>([]);
  const [skippedLegacyReasons, setSkippedLegacyReasons] = useState<string[]>([]);
  const [legacyUploading, setLegacyUploading] = useState(false);
  const [legacyProgress, setLegacyProgress] = useState<{ done: number; total: number; currentName: string }>({
    done: 0,
    total: 0,
    currentName: '',
  });

  useEffect(() => {
    if (showLegacyModal && legacyFolderInputRef.current) {
      legacyFolderInputRef.current.setAttribute('webkitdirectory', '');
      legacyFolderInputRef.current.setAttribute('directory', '');
    }
  }, [showLegacyModal]);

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

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    for (const d of archiveDocs) {
      if (d.monthFolder) set.add(d.monthFolder);
    }
    return Array.from(set).sort().reverse();
  }, [archiveDocs]);

  const availableMinistries = useMemo(() => {
    const set = new Set<string>(ministries.map((m) => m.name));
    for (const d of archiveDocs) {
      if (d.ministryName) set.add(d.ministryName);
    }
    for (const link of requestMinistries) {
      if (link.ministryName) set.add(link.ministryName);
    }
    return Array.from(set).sort();
  }, [ministries, archiveDocs, requestMinistries]);

  const filteredMinistryRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requestMinistries.filter((link) => {
      const request = requests.find((item) => item.id === link.requestId);
      if (ministryFilter !== 'الكل' && link.ministryName !== ministryFilter) return false;
      if (!q) return true;
      return [
        link.ministryName,
        link.ministryRequestNumber || '',
        link.officialResponse || '',
        link.actionNote || '',
        request?.requestNumber || '',
        request?.title || '',
        request?.citizenName || '',
      ].some((value) => value.toLowerCase().includes(q));
    });
  }, [requestMinistries, requests, searchQuery, ministryFilter]);

  const groupedMinistryRequests = useMemo(() => {
    const grouped: Partial<
      Record<MinistryDispatchStatus, Record<string, MinistryRequestLink[]>>
    > = {};

    for (const link of filteredMinistryRequests) {
      const ministryGroups =
        grouped[link.dispatchStatus] ??
        (grouped[link.dispatchStatus] = {});

      (ministryGroups[link.ministryName] ??= []).push(link);
    }

    return grouped;
  }, [filteredMinistryRequests]);

  const dispatchStatusOrder: MinistryDispatchStatus[] = [
    'not_sent',
    'waiting_reply',
    'in_progress',
    'completed',
    'rejected',
    'needs_info',
    'deferred',
    'needs_review',
  ];

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return archiveDocs.filter((d) => {
      const effectiveSource: ArchiveSourceType = d.sourceType || 'manual';
      if (sourceFilter !== 'الكل' && effectiveSource !== sourceFilter) return false;
      if (typeFilter !== 'الكل' && d.requestType !== typeFilter) return false;
      if (ministryFilter !== 'الكل' && d.ministryName !== ministryFilter) return false;
      if (monthFilter !== 'الكل' && d.monthFolder !== monthFilter) return false;
      if (!q) return true;
      return (
        d.fileName.toLowerCase().includes(q) ||
        d.archivePath.toLowerCase().includes(q) ||
        d.requestNumber.toLowerCase().includes(q) ||
        d.ministryName.toLowerCase().includes(q) ||
        d.monthFolder.includes(q) ||
        (d.citizenName || '').toLowerCase().includes(q) ||
        (d.legacyBatchName || '').toLowerCase().includes(q) ||
        (d.relativeSubPath || '').toLowerCase().includes(q) ||
        (d.notes || '').toLowerCase().includes(q)
      );
    });
  }, [archiveDocs, searchQuery, sourceFilter, typeFilter, ministryFilter, monthFilter]);

  if (!canView) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
        <div className="w-12 h-12 rounded-full bg-red-50 text-red-700 flex items-center justify-center mx-auto mb-4">
          <Lock className="w-6 h-6" />
        </div>
        <h3 className="text-base font-bold text-slate-900">صلاحية مقيدة</h3>
        <p className="text-xs text-slate-500 mt-1">
          لا يملك دورك الوظيفي صلاحية الوصول إلى الأرشيف الإلكتروني المقيد.
        </p>
      </div>
    );
  }

  const handleSelectRequest = (reqId: string) => {
    const req = requests.find((r) => r.id === reqId);
    if (!req) return;
    setRequestNumber(req.requestNumber);
    setRequestType(req.requestType);
    setMinistryName(req.ministryName || 'عام');
    setCitizenName(req.citizenName);
    if (req.submissionDate && req.submissionDate.length >= 7) {
      setMonthFolder(req.submissionDate.slice(0, 7));
    }
  };

  const openMinistryFollowUp = (link: MinistryRequestLink) => {
    setSelectedMinistryLink(link);
    setMinistryDispatchStatus(link.dispatchStatus);
    setMinistryOfficialResponse(link.officialResponse || '');
    setMinistryActionNote(link.actionNote || '');
    setMinistryReplyFiles([]);
  };

  const handleMinistryReplyFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    if (!picked.length) return;

    const remaining = 10 - ministryReplyFiles.length;
    if (picked.length > remaining) {
      showToast(`يمكن إضافة ${remaining} ملف فقط. الحد الأقصى 10 مرفقات في العملية الواحدة.`, 'error');
      e.target.value = '';
      return;
    }

    try {
      const parsedFiles: Array<{
        fileName: string;
        dataUrl: string;
        fileSize: number;
      }> = [];
      for (const file of picked) {
        const parsed = await readArchiveFileAsDataUrl(file);
        if (
          parsed.fileFormat !== 'pdf' &&
          parsed.fileFormat !== 'image'
        ) {
          throw new Error('يسمح فقط بملفات PDF أو الصور JPG وPNG وWEBP.');
        }
        parsedFiles.push({
          fileName: file.name.slice(0, 170),
          dataUrl: parsed.dataUrl,
          fileSize: parsed.fileSize,
        });
      }
      setMinistryReplyFiles((prev) => [...prev, ...parsedFiles]);
      showToast(`تم تجهيز ${parsedFiles.length} ملف للإرفاق.`, 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذرت قراءة المرفق.', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const saveMinistryFollowUp = async () => {
    if (!selectedMinistryLink || savingMinistryUpdate) return;

    const link = selectedMinistryLink;
    setSavingMinistryUpdate(true);

    try {
      await apiRequest<{ ministryRequest: MinistryRequestLink }>(
        `/api/requests/${encodeURIComponent(link.requestId)}/ministries/${encodeURIComponent(link.id)}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            expectedVersion: link.version,
            dispatchStatus: ministryDispatchStatus,
            officialResponse: ministryOfficialResponse,
            actionNote: ministryActionNote,
            replyAttachments: ministryReplyFiles.map((file) => ({
              fileName: file.fileName,
              dataUrl: file.dataUrl,
            })),
          }),
        }
      );

      setSelectedMinistryLink(null);
      setMinistryReplyFiles([]);
      showToast('تم حفظ متابعة الوزارة بنجاح.', 'success');

      try {
        await onRefresh();
      } catch {
        showToast('تم الحفظ، لكن تعذر تحديث العرض. أعد تحميل البيانات.', 'error');
      }
    } catch (error) {
      const err = error as Error & { status?: number };
      if (err.status === 409) {
        showToast('تم تعديل بيانات هذه الوزارة من موظف آخر. حدّث البيانات وافتح المتابعة من جديد.', 'error');
      } else {
        showToast(err.message || 'تعذر حفظ متابعة الوزارة.', 'error');
      }
    } finally {
      setSavingMinistryUpdate(false);
    }
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await readArchiveFileAsDataUrl(file);
      setFileObj({
        fileName: file.name.slice(0, 170),
        ...parsed,
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر قراءة الملف.', 'error');
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canUpload || !fileObj || uploading) return;

    const minLabel = ministryName.trim() || 'عام';
    const reqLabel = requestNumber.trim() || 'بدون-رقم';

    setUploading(true);
    try {
      const res = await apiRequest<{ archiveDoc: ArchiveDocument }>('/api/archive', {
        method: 'POST',
        body: JSON.stringify({
          requestType,
          ministryName: minLabel,
          requestNumber: reqLabel,
          citizenName: citizenName.trim(),
          monthFolder,
          fileName: fileObj.fileName,
          fileFormat: fileObj.fileFormat,
          mimeType: fileObj.mimeType,
          fileSize: fileObj.fileSize,
          dataUrl: fileObj.dataUrl,
          notes: notes.trim(),
        }),
      });
      await syncArchiveFileToPCFolder({
        ministryName: minLabel,
        requestType,
        monthFolder,
        requestNumber: reqLabel,
        fileName: fileObj.fileName,
        dataUrl: fileObj.dataUrl,
      });
      await onRefresh();
      showToast(`تم الحفظ محلياً في المسار: ${res.archiveDoc.archivePath}`, 'success');
      setShowUploadModal(false);
      setFileObj(null);
      setNotes('');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر أرشفة الملف.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleLegacySelection = (fileList: FileList | null, fromDirectoryPicker: boolean) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    const accepted: StagedLegacyFile[] = [];
    const rejected: string[] = [];

    let detectedRootFolder = '';
    if (fromDirectoryPicker) {
      const firstRel = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      const firstParts = firstRel.split('/').filter(Boolean);
      if (firstParts.length > 1) {
        detectedRootFolder = firstParts[0];
        if (!legacyBatchName || legacyBatchName.startsWith('أرشيف_سابق_')) {
          setLegacyBatchName(detectedRootFolder);
        }
      }
    }

    for (const file of files) {
      const lower = file.name.toLowerCase();
      if (
        file.name.startsWith('.') ||
        lower === 'thumbs.db' ||
        lower === 'desktop.ini'
      ) {
        continue;
      }

      let fileFormat: 'pdf' | 'docx' | 'image' | 'video' | null = null;
      if (file.type === 'application/pdf' || lower.endsWith('.pdf')) {
        fileFormat = 'pdf';
      } else if (
        file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
        file.type === 'application/msword' ||
        lower.endsWith('.docx') ||
        lower.endsWith('.doc')
      ) {
        fileFormat = 'docx';
      } else if (
        ['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
        /\.(jpe?g|png|webp)$/i.test(lower)
      ) {
        fileFormat = 'image';
      } else if (
        ['video/mp4', 'video/webm'].includes(file.type) ||
        /\.(mp4|webm)$/i.test(lower)
      ) {
        fileFormat = 'video';
      }

      if (!fileFormat) {
        rejected.push(`${file.name} (صيغة غير مدعومة)`);
        continue;
      }
      if (file.size === 0 || file.size > 20 * 1024 * 1024) {
        rejected.push(`${file.name} (${file.size === 0 ? 'ملف فارغ' : 'يتجاوز 20MB'})`);
        continue;
      }

      const relPathRaw = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      const rawParts = relPathRaw.split('/').filter(Boolean);
      // Drop the filename at the end, and if directory picker added the outer folder name, drop index 0
      let dirParts = rawParts.length > 1 ? rawParts.slice(0, -1) : [];
      if (fromDirectoryPicker && detectedRootFolder && dirParts[0] === detectedRootFolder) {
        dirParts = dirParts.slice(1);
      }

      accepted.push({
        id: `${file.name}_${file.size}_${Math.random().toString(36).slice(2, 8)}`,
        file,
        fileName: file.name.slice(0, 170),
        relativeFolderParts: dirParts,
        fileFormat,
        fileSize: file.size,
      });
    }

    setStagedLegacyFiles((prev) => [...prev, ...accepted]);
    setSkippedLegacyReasons((prev) => [...prev, ...rejected]);
    if (accepted.length > 0) {
      showToast(`تم تجهيز ${accepted.length} ملف للرفع مع الحفاظ على المجلدات.`, 'info');
    } else if (rejected.length > 0) {
      showToast('لم يتم قبول أي ملف من الاختيار. يرجى مراجعة الصيغ والأحجام.', 'warning');
    }
  };

  const handleLegacyBatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canUpload || stagedLegacyFiles.length === 0 || legacyUploading) return;

    const batchTitle = legacyBatchName.trim() || `أرشيف_سابق_${new Date().getFullYear()}`;
    setLegacyUploading(true);
    setLegacyProgress({ done: 0, total: stagedLegacyFiles.length, currentName: '' });

    let successCount = 0;
    const failedList: string[] = [];

    try {
      for (let i = 0; i < stagedLegacyFiles.length; i++) {
        const item = stagedLegacyFiles[i];
        setLegacyProgress({
          done: i,
          total: stagedLegacyFiles.length,
          currentName: item.fileName,
        });
        try {
          const parsed = await readArchiveFileAsDataUrl(item.file);
          await apiRequest<{ archiveDoc: ArchiveDocument }>('/api/archive/legacy', {
            method: 'POST',
            body: JSON.stringify({
              batchName: batchTitle,
              relativeFolderParts: item.relativeFolderParts,
              monthFolder: legacyMonthFolder,
              ministryName: legacyMinistryName.trim(),
              requestType: legacyRequestType,
              fileName: item.fileName,
              fileFormat: parsed.fileFormat,
              mimeType: parsed.mimeType,
              fileSize: parsed.fileSize,
              dataUrl: parsed.dataUrl,
              notes: legacyNotes.trim(),
              skipSync: true,
            }),
          });
          await syncLegacyArchiveFileToPCFolder({
            batchName: batchTitle,
            relativeFolderParts: item.relativeFolderParts,
            fileName: item.fileName,
            dataUrl: parsed.dataUrl,
          });
          successCount++;
        } catch (err) {
          const reason = err instanceof Error ? err.message : 'فشل الرفع';
          failedList.push(`${item.fileName}: ${reason}`);
        }
      }

      setLegacyProgress({
        done: stagedLegacyFiles.length,
        total: stagedLegacyFiles.length,
        currentName: 'جارٍ مزامنة فهرس الأرشيف...',
      });

      await apiRequest('/api/archive/legacy-finalize', {
        method: 'POST',
        body: JSON.stringify({
          batchName: batchTitle,
          uploadedCount: successCount,
          skippedCount: failedList.length + skippedLegacyReasons.length,
        }),
      });
      await onRefresh();

      if (failedList.length === 0) {
        showToast(
          `تم رفع وأرشفة ${successCount} ملف قديم بنجاح في مجلد "${batchTitle}" مع الحفاظ على ترتيب المجلدات.`,
          'success'
        );
        setShowLegacyModal(false);
        setStagedLegacyFiles([]);
        setSkippedLegacyReasons([]);
        setLegacyNotes('');
      } else {
        setSkippedLegacyReasons((prev) => [...prev, ...failedList]);
        showToast(
          `تم رفع ${successCount} ملف، وتعذر رفع ${failedList.length} ملف.`,
          'warning'
        );
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر إتمام رفع الأرشيف القديم.', 'error');
    } finally {
      setLegacyUploading(false);
    }
  };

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

  const handleExportArchiveExcel = () => {
    const rows = filtered.map((d) => ({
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

  const handleExportArchivePdf = () => {
    exportTableToArabicPdf({
      title: 'فهرس الأرشيف الإلكتروني المنظم',
      subtitle: 'كشف المستندات المؤرشفة حسب الوزارة ونوع الطلب والشهر',
      summary: [
        { label: 'إجمالي الملفات المعروضة', value: filtered.length },
        { label: 'الوزارات', value: new Set(filtered.map((d) => d.ministryName)).size },
      ],
      columns: ['اسم الملف', 'الوزارة', 'نوع الطلب', 'الشهر', 'رقم الطلب', 'المواطن', 'الصيغة', 'التاريخ', 'المسار المحلي'],
      rows: filtered.map((d) => [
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

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-[#0F2C59]">الأرشيف الإلكتروني والمجلد المحلي المنظم</h2>
          <p className="text-xs text-slate-500 mt-1">
            التصنيف الهرمي التلقائي: <span className="font-bold text-[#0F2C59]">مجلد_المكتب / الأرشيف / اسم_الوزارة / نوع_الطلب / الشهر (YYYY-MM) / رقم_الطلب</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setTab('records')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                tab === 'records' ? 'bg-white text-[#0F2C59] shadow-sm' : 'text-slate-600'
              }`}
            >
              قائمة المستندات ({archiveDocs.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('folders')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                tab === 'folders' ? 'bg-white text-[#0F2C59] shadow-sm' : 'text-slate-600'
              }`}
            >
              تصفح المجلد المحلي
            </button>
            <button
              type="button"
              onClick={() => setTab('requests')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                tab === 'requests' ? 'bg-white text-[#0F2C59] shadow-sm' : 'text-slate-600'
              }`}
            >
              طلبات الوزارات ({requestMinistries.length})
            </button>
          </div>
          {filtered.length > 0 && (
            <>
              <button
                type="button"
                onClick={handleExportArchiveExcel}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#C5A253] bg-[#C5A253]/10 text-[#0F2C59] text-xs font-semibold hover:bg-[#C5A253]/20 cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>تصدير Excel</span>
              </button>
              <button
                type="button"
                onClick={handleExportArchivePdf}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-300 bg-rose-50 text-rose-800 text-xs font-semibold hover:bg-rose-100 cursor-pointer"
              >
                <FileDown className="w-4 h-4" />
                <span>تصدير PDF</span>
              </button>
            </>
          )}
          {canUpload && (
            <>
              <button
                type="button"
                onClick={() => setShowLegacyModal(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[#C5A253] bg-[#C5A253]/12 text-[#0F2C59] text-xs font-bold hover:bg-[#C5A253]/22 cursor-pointer whitespace-nowrap"
              >
                <FolderUp className="w-4 h-4" />
                <span>رفع ملفات ومجلدات قديمة</span>
              </button>
              <button
                type="button"
                onClick={() => setShowUploadModal(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0F2C59] text-white text-xs font-semibold hover:bg-[#0A1E3D] cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-4 h-4" />
                <span>رفع وأرشفة مستند</span>
              </button>
            </>
          )}
        </div>
      </div>

      {tab === 'folders' ? (
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <h3 className="text-sm font-bold text-[#0F2C59]">شجرة المجلدات المحلية للمكتب على الجهاز</h3>
              <p className="text-[11px] text-slate-500 font-mono-num mt-0.5" dir="ltr">
                {officeBaseDir}
              </p>
              {storageStats && (
                <p className="text-[11px] text-slate-600 mt-1">
                  المجلدات: <strong className="font-mono-num">{storageStats.totalFolders}</strong> · الملفات:{' '}
                  <strong className="font-mono-num">{storageStats.totalFiles}</strong> · الحجم الكلي:{' '}
                  <strong className="font-mono-num">{Math.round(storageStats.totalSizeBytes / 1024)} KB</strong>
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={syncingNow}
                onClick={() => void handleForceSyncLocal()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#0F2C59] bg-[#0F2C59]/5 text-[#0F2C59] text-[11px] font-bold hover:bg-[#0F2C59]/10 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`} />
                <span>{syncingNow ? 'جارٍ التحديث...' : 'تحديث ومزامنة المجلد'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleDownloadOfficeZip()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F2C59] text-white text-[11px] font-bold hover:bg-[#0A1E3D] cursor-pointer"
              >
                <FolderArchive className="w-3.5 h-3.5 text-[#C5A253]" />
                <span>تنزيل المجلد كاملاً (ZIP)</span>
              </button>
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
                <button
                  key={kind}
                  type="button"
                  onClick={() => void downloadAuthorizedFile(`/api/local-storage/excel/${kind}`, label)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-[11px] font-semibold hover:bg-emerald-100 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>{label}</span>
                </button>
              ))}
            </div>
          </div>

          {localTree.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">المجلد قيد التهيئة...</p>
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
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200">
            <h3 className="text-sm font-bold text-[#0F2C59]">أرشيف الطلبات حسب الوزارة</h3>
            <p className="text-xs text-slate-500 mt-1">
              كل سطر يمثل ارتباطًا مستقلًا بين طلب ووزارة، مع الاحتفاظ بسجل الطلب الأصلي دون تكراره.
            </p>
            <div className="mt-3 max-w-sm">
              <label className="block text-xs font-semibold text-slate-600 mb-1.5">
                تصفية حسب الوزارة
              </label>
              <select
                value={ministryFilter}
                onChange={(e) => setMinistryFilter(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                <option value="الكل">كل الوزارات</option>
                {availableMinistries.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-600">طريقة العرض:</span>
              <button
                type="button"
                onClick={() => setMinistryArchiveView('folders')}
                className={`rounded-lg px-3 py-2 text-xs font-semibold cursor-pointer ${
                  ministryArchiveView === 'folders'
                    ? 'bg-[#0F2C59] text-white'
                    : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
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
                    ? 'bg-[#0F2C59] text-white'
                    : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <FileText className="inline-block w-3.5 h-3.5 ml-1" />
                عرض الجدول
              </button>
            </div>
          </div>
          {loading ? (
            <div className="p-8 text-center text-xs text-slate-500">جارٍ تحميل طلبات الوزارات...</div>
          ) : ministryArchiveView === 'folders' ? (
            <div className="p-4 space-y-3">
              {filteredMinistryRequests.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  لا توجد طلبات وزارات مطابقة للبحث أو التصفية الحالية.
                </div>
              ) : (
                dispatchStatusOrder.map((status) => {
                  const ministryGroups = groupedMinistryRequests[status] || {};
                  const ministryEntries = Object.entries(ministryGroups).sort(
                    ([nameA], [nameB]) => nameA.localeCompare(nameB, 'ar')
                  );
                  const statusCount = ministryEntries.reduce(
                    (total, [, links]) => total + links.length,
                    0
                  );

                  return (
                    <details
                      key={status}
                      className="rounded-xl border border-slate-200 bg-white overflow-hidden"
                    >
                      <summary className="flex items-center justify-between gap-3 px-4 py-3 cursor-pointer hover:bg-slate-50 list-none">
                        <span className="flex items-center gap-2 text-sm font-bold text-[#0F2C59]">
                          <FolderOpen className="w-5 h-5 text-[#C5A253]" />
                          {DISPATCH_STATUS_LABELS[status]}
                        </span>
                        <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-700">
                          {statusCount} طلب
                        </span>
                      </summary>

                      <div className="border-t border-slate-100 p-3 space-y-2">
                        {ministryEntries.length === 0 ? (
                          <p className="px-3 py-4 text-xs text-slate-400">
                            لا توجد طلبات في هذه الحالة حاليًا.
                          </p>
                        ) : (
                          ministryEntries.map(([ministry, links]) => (
                            <details
                              key={`${status}-${ministry}`}
                              className="rounded-lg border border-slate-200 bg-slate-50"
                            >
                              <summary className="flex items-center justify-between gap-3 px-3 py-3 cursor-pointer hover:bg-slate-100 list-none">
                                <span className="flex items-center gap-2 text-xs font-bold text-slate-800">
                                  <FolderOpen className="w-4 h-4 text-[#C5A253]" />
                                  {ministry}
                                </span>
                                <span className="text-[11px] font-semibold text-slate-500">
                                  {links.length} طلب
                                </span>
                              </summary>

                              <div className="border-t border-slate-200 p-3 space-y-3">
                                {links.map((link) => {
                                  const parentRequest = requests.find(
                                    (item) => item.id === link.requestId
                                  );

                                  return (
                                    <div
                                      key={link.id}
                                      className="rounded-lg border border-slate-200 bg-white p-3"
                                    >
                                      <div className="flex flex-wrap items-start justify-between gap-3">
                                        <div className="min-w-0 space-y-1">
                                          <p className="text-xs font-bold text-[#0F2C59]">
                                            رقم طلب الوزارة: {link.ministryRequestNumber || 'غير محدد'}
                                          </p>
                                          <p className="text-xs text-slate-600">
                                            الطلب الأصلي: {parentRequest?.requestNumber || 'طلب غير متاح'}
                                          </p>
                                          <p className="text-xs text-slate-700">
                                            المواطن: {parentRequest?.citizenName || '—'}
                                          </p>
                                          {parentRequest?.title && (
                                            <p className="text-xs text-slate-500">
                                              {parentRequest.title}
                                            </p>
                                          )}
                                        </div>

                                        {canUpdate && (
                                          <button
                                            type="button"
                                            onClick={() => openMinistryFollowUp(link)}
                                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2C59] px-3 py-2 text-[11px] font-semibold text-white hover:bg-[#0A1E3D] cursor-pointer whitespace-nowrap"
                                          >
                                            <FileText className="w-3.5 h-3.5" />
                                            متابعة الوزارة
                                          </button>
                                        )}
                                      </div>

                                      <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                                        <div className="rounded-md bg-slate-50 p-2">
                                          <span className="font-semibold text-slate-500">تاريخ الإرسال:</span>
                                          <span className="mr-1 text-slate-700">
                                            {link.sentAt ? formatDateTimeDMY(link.sentAt) : 'لم يُسجل إرسال'}
                                          </span>
                                        </div>
                                        <div className="rounded-md bg-slate-50 p-2">
                                          <span className="font-semibold text-slate-500">مرفقات الرد:</span>
                                          <span className="mr-1 text-slate-700">
                                            {link.replyAttachments?.length || 0}
                                          </span>
                                        </div>
                                      </div>

                                      {link.officialResponse && (
                                        <div className="mt-2 rounded-md bg-slate-50 p-2 text-xs whitespace-pre-wrap">
                                          <span className="font-bold text-slate-600">الرد الرسمي: </span>
                                          <span className="text-slate-700">{link.officialResponse}</span>
                                        </div>
                                      )}

                                      {link.actionNote && (
                                        <div className="mt-2 rounded-md bg-slate-50 p-2 text-xs whitespace-pre-wrap">
                                          <span className="font-bold text-slate-600">ملاحظات المتابعة: </span>
                                          <span className="text-slate-700">{link.actionNote}</span>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </details>
                          ))
                        )}
                      </div>
                    </details>
                  );
                })
              )}
            </div>
          ) : filteredMinistryRequests.length === 0 ? (
            <div className="p-12 text-center">
              <Archive className="w-8 h-8 text-slate-300 mx-auto mb-3" />
              <h3 className="text-sm font-bold text-slate-800">لا توجد طلبات وزارات مطابقة</h3>
              <p className="text-xs text-slate-500 mt-1">
                ستظهر هنا علاقة مستقلة لكل وزارة مرتبطة بطلب عند تسجيله.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600">
                    <th className="py-3 px-4">رقم طلب الوزارة / الطلب الأصلي</th>
                    <th className="py-3 px-4">الوزارة</th>
                    <th className="py-3 px-4">حالة الوزارة</th>
                    <th className="py-3 px-4">تاريخ الإرسال</th>
                    <th className="py-3 px-4">الرد الرسمي</th>
                    <th className="py-3 px-4">ملاحظات المتابعة</th>
                    {canUpdate && <th className="py-3 px-4">الإجراء</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredMinistryRequests.map((link) => {
                    const parentRequest = requests.find((item) => item.id === link.requestId);
                    return (
                      <tr key={link.id} className="hover:bg-slate-50/70 align-top">
                        <td className="py-3 px-4 min-w-[190px]">
                          <p className="font-bold text-[#0F2C59]">
                            {link.ministryRequestNumber}
                          </p>
                          <p className="text-slate-500 mt-1">
                            الطلب الأصلي: {parentRequest?.requestNumber || 'طلب غير متاح'}
                          </p>
                          <p className="text-slate-700 mt-1">
                            {parentRequest?.citizenName || '—'}
                          </p>
                          <p className="text-slate-500 mt-1">
                            {parentRequest?.title || ''}
                          </p>
                        </td>
                        <td className="py-3 px-4 font-semibold text-slate-700 min-w-[140px]">
                          {link.ministryName}
                        </td>
                        <td className="py-3 px-4 min-w-[150px]">
                          <span className="inline-flex rounded-md px-2 py-1 bg-slate-100 text-slate-700 font-semibold">
                            {DISPATCH_STATUS_LABELS[link.dispatchStatus] || link.dispatchStatus}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-slate-600 min-w-[130px]">
                          {link.sentAt ? formatDateTimeDMY(link.sentAt) : 'لم يُسجل إرسال'}
                        </td>
                        <td className="py-3 px-4 text-slate-600 min-w-[200px] whitespace-pre-wrap">
                          {link.officialResponse || 'لا يوجد رد مسجل'}
                          {link.replyAttachments?.length > 0 && (
                            <p className="text-[11px] text-[#0F2C59] mt-1">
                              المرفقات: {link.replyAttachments.length}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-4 text-slate-600 min-w-[180px] whitespace-pre-wrap">
                          {link.actionNote || '—'}
                        </td>
                        {canUpdate && (
                          <td className="py-3 px-4 min-w-[145px]">
                            <button
                              type="button"
                              onClick={() => openMinistryFollowUp(link)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2C59] px-3 py-2 text-[11px] font-semibold text-white hover:bg-[#0A1E3D] cursor-pointer whitespace-nowrap"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              متابعة الوزارة
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <>
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 rounded-lg w-fit max-w-full overflow-x-auto">
              {(
                [
                  ['الكل', `الكل (${archiveDocs.length})`],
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
                    sourceFilter === val ? 'bg-white text-[#0F2C59] shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="بحث باسم الملف، رقم الطلب، الوزارة، المجلد..."
                  className="w-full rounded-lg border border-slate-300 pr-9 pl-3 py-2 text-xs focus:border-[#0F2C59] focus:outline-none"
                />
              </div>
              <select
                value={ministryFilter}
                onChange={(e) => setMinistryFilter(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                <option value="الكل">كل الوزارات / الجهات</option>
                {availableMinistries.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                <option value="الكل">كل التصنيفات</option>
                <option value="أرشيف قديم">أرشيف قديم</option>
                {REQUEST_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <select
                value={monthFilter}
                onChange={(e) => setMonthFilter(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono-num"
              >
                <option value="الكل">كل الشهور</option>
                {availableMonths.map((m) => (
                  <option key={m} value={m}>
                    شهر {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {loading ? (
              <div className="p-8 space-y-3">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-10 bg-slate-100 rounded animate-pulse" />
                ))}
              </div>
            ) : filtered.length === 0 ? (
              <div className="p-12 text-center">
                <div className="w-14 h-14 rounded-full bg-[#0F2C59]/10 text-[#0F2C59] flex items-center justify-center mx-auto mb-4">
                  <Archive className="w-7 h-7" />
                </div>
                <h3 className="text-base font-bold text-slate-900 mb-1.5">الأرشيف فارغ حالياً</h3>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  عند رفع الملفات أو أرشفة الخطابات، سيتم حفظها تلقائياً داخل مجلد الوزارة ← مجلد نوع الطلب ← مجلد الشهر لسهولة جلبها لاحقاً.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-600">
                      <th className="py-3 px-4">المسار الهرمي المحلي</th>
                      <th className="py-3 px-4">اسم الملف</th>
                      <th className="py-3 px-4">الوزارة / النوع</th>
                      <th className="py-3 px-4">الشهر</th>
                      <th className="py-3 px-4">تاريخ الأرشفة</th>
                      <th className="py-3 px-4">الإجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {filtered.map((d) => {
                      const srcLabel = SOURCE_LABELS[d.sourceType || 'manual'];
                      return (
                        <tr key={d.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4 text-slate-600 max-w-[260px]">
                            <span className="inline-flex items-center gap-1.5 text-[#0F2C59] font-semibold break-all">
                              <FolderTree className="w-3.5 h-3.5 shrink-0" />
                              <span>{d.archivePath}</span>
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <p className="font-bold text-slate-900">{d.fileName}</p>
                            <p className="text-[11px] text-slate-500 mt-0.5">
                              {srcLabel}
                              {d.legacyBatchName ? ` · ${d.legacyBatchName}` : ''}
                              {d.fileSize ? ` · ${formatBytesLabel(d.fileSize)}` : ''}
                            </p>
                          </td>
                          <td className="py-3 px-4 text-slate-600">
                            {d.ministryName} · <span className="font-semibold">{d.requestType}</span>
                          </td>
                          <td className="py-3 px-4 font-mono-num text-slate-700">{d.monthFolder}</td>
                          <td className="py-3 px-4 font-mono-num text-slate-500">
                            {formatDateTimeDMY(d.createdAt)}
                          </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-1.5">
                            {(d.fileFormat === 'pdf' || d.fileFormat === 'image' || d.fileFormat === 'video') && (
                              <button
                                type="button"
                                onClick={() => void handlePreview(d)}
                                className="p-1.5 rounded hover:bg-slate-100 text-[#0F2C59] cursor-pointer"
                                title="معاينة"
                              >
                                <Eye className="w-4 h-4" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleDownload(d)}
                              className="p-1.5 rounded hover:bg-slate-100 text-emerald-700 cursor-pointer"
                              title="تنزيل الملف"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => void handleDelete(d)}
                                className="p-1.5 rounded hover:bg-red-50 text-red-600 cursor-pointer"
                                title="حذف"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* Ministry Follow-up Modal */}
      {selectedMinistryLink && (
        <div className="fixed inset-0 z-[60] bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[92vh] overflow-y-auto p-5 sm:p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <div>
                <h3 className="text-base font-bold text-[#0F2C59]">متابعة الوزارة</h3>
                <p className="text-xs text-slate-500 mt-1">
                  تحديث مستقل لهذه الوزارة دون تعديل الطلب الأصلي أو الوزارات الأخرى
                </p>
                <div className="mt-2">
                  <EntityWhatsAppButton
                    ministryId={selectedMinistryLink.ministryId}
                    ministryName={selectedMinistryLink.ministryName}
                    link={selectedMinistryLink}
                    request={requests.find((r) => r.id === selectedMinistryLink.requestId) || null}
                    context="متابعة الصادر والوارد"
                    label="واتساب الوزارة"
                  />
                </div>
              </div>
              <button
                type="button"
                disabled={savingMinistryUpdate}
                onClick={() => setSelectedMinistryLink(null)}
                className="p-1.5 rounded hover:bg-slate-100 text-slate-500 cursor-pointer disabled:opacity-50"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div>
                <p className="text-[11px] text-slate-500">رقم طلب الوزارة</p>
                <p className="text-sm font-bold text-[#0F2C59] font-mono-num">
                  {selectedMinistryLink.ministryRequestNumber}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">رقم الطلب الأصلي</p>
                <p className="text-sm font-semibold text-slate-800 font-mono-num">
                  {requests.find((r) => r.id === selectedMinistryLink.requestId)?.requestNumber || 'غير متاح'}
                </p>
              </div>
              <div className="sm:col-span-2">
                <p className="text-[11px] text-slate-500">الوزارة</p>
                <p className="text-sm font-bold text-slate-800">
                  {selectedMinistryLink.ministryName}
                </p>
              </div>
              <div className="sm:col-span-2">
                <p className="text-[11px] text-slate-500">المواطن / صاحب الطلب</p>
                <p className="text-xs text-slate-700">
                  {requests.find((r) => r.id === selectedMinistryLink.requestId)?.citizenName || '—'}
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">حالة متابعة الوزارة</label>
              <select
                value={ministryDispatchStatus}
                disabled={savingMinistryUpdate}
                onChange={(e) => setMinistryDispatchStatus(e.target.value as MinistryDispatchStatus)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"
              >
                {Object.entries(DISPATCH_STATUS_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
              <p className="text-[11px] text-slate-500">
                عند تغيير الحالة من «لم يتم الإرسال» إلى حالة إرسال، يسجل النظام تاريخ الإرسال تلقائياً.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">الرد الرسمي للوزارة</label>
              <textarea
                rows={4}
                disabled={savingMinistryUpdate}
                value={ministryOfficialResponse}
                onChange={(e) => setMinistryOfficialResponse(e.target.value)}
                placeholder="اكتب نص الرد الرسمي الوارد من الوزارة..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm resize-y"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700">ملاحظات المتابعة والإجراءات</label>
              <textarea
                rows={3}
                disabled={savingMinistryUpdate}
                value={ministryActionNote}
                onChange={(e) => setMinistryActionNote(e.target.value)}
                placeholder="الإجراءات التي تمت أو المطلوب متابعته..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm resize-y"
              />
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                إرفاق رد الوزارة (PDF / JPG / PNG / WEBP)
              </label>
              <input
                type="file"
                multiple
                disabled={savingMinistryUpdate || ministryReplyFiles.length >= 10}
                accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                onChange={(e) => void handleMinistryReplyFiles(e)}
                className="w-full text-xs text-slate-600 file:ml-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-xs file:font-semibold"
              />
              <p className="text-[11px] text-slate-500">
                المرفقات الموجودة حالياً: {selectedMinistryLink.replyAttachments?.length || 0}
                {' · '}المرفقات الجديدة: {ministryReplyFiles.length} من 10
                {' · '}الحد الأقصى لحجم الملف الواحد 20 ميجابايت
              </p>

              {ministryReplyFiles.length > 0 && (
                <div className="rounded-lg border border-slate-200 divide-y divide-slate-100">
                  {ministryReplyFiles.map((file, index) => (
                    <div key={`${file.fileName}-${index}`} className="flex items-center justify-between gap-3 px-3 py-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-700 truncate">{file.fileName}</p>
                        <p className="text-[11px] text-slate-500">
                          {formatBytesLabel(file.fileSize)}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={savingMinistryUpdate}
                        onClick={() => setMinistryReplyFiles((prev) => prev.filter((_, i) => i !== index))}
                        className="shrink-0 rounded p-1.5 text-red-600 hover:bg-red-50 cursor-pointer disabled:opacity-50"
                        title="إزالة الملف"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-4">
              <button
                type="button"
                disabled={savingMinistryUpdate}
                onClick={() => setSelectedMinistryLink(null)}
                className="rounded-lg border border-slate-300 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-50"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={savingMinistryUpdate}
                onClick={() => void saveMinistryFollowUp()}
                className="rounded-lg bg-[#0F2C59] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#0A1E3D] cursor-pointer disabled:opacity-50"
              >
                {savingMinistryUpdate ? 'جارٍ الحفظ...' : 'حفظ متابعة الوزارة'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Upload Modal */}
      {showUploadModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <h3 className="text-base font-bold text-[#0F2C59]">رفع مستند للأرشيف المحلي المنظم</h3>
              <button
                type="button"
                onClick={() => setShowUploadModal(false)}
                className="p-1.5 rounded hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleUploadSubmit} className="space-y-4">
              {requests.length > 0 && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">ربط بطلب حالي (اختياري)</label>
                  <select
                    onChange={(e) => handleSelectRequest(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  >
                    <option value="">-- اختر طلباً لملء البيانات تلقائياً --</option>
                    {requests.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.requestNumber} · {r.citizenName} ({r.title})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">الوزارة / الجهة *</label>
                  <input
                    type="text"
                    list="ministries-datalist"
                    required
                    value={ministryName}
                    onChange={(e) => setMinistryName(e.target.value)}
                    placeholder="اسم الوزارة"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                  <datalist id="ministries-datalist">
                    {ministries.map((m) => (
                      <option key={m.id} value={m.name} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">تصنيف المستند (شكوى / طلب...) *</label>
                  <select
                    value={requestType}
                    onChange={(e) => setRequestType(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  >
                    {REQUEST_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">مجلد الشهر (سنة-شهر) *</label>
                  <input
                    type="month"
                    required
                    value={monthFolder}
                    onChange={(e) => setMonthFolder(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">رقم الطلب *</label>
                  <input
                    type="text"
                    required
                    value={requestNumber}
                    onChange={(e) => setRequestNumber(e.target.value)}
                    placeholder="REQ-2026-00001"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono-num"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">اسم المواطن</label>
                <input
                  type="text"
                  value={citizenName}
                  onChange={(e) => setCitizenName(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">الملف (PDF / Word / صورة / فيديو MP4/WEBM حتى 20MB) *</label>
                <input
                  type="file"
                  required
                  accept=".pdf,.doc,.docx,image/*,video/mp4,video/webm"
                  onChange={(e) => void handleFilePick(e)}
                  className="w-full text-xs text-slate-600"
                />
                {fileObj && (
                  <p className="text-[11px] text-emerald-700 mt-1 flex items-center gap-1">
                    <FileText className="w-3.5 h-3.5" />
                    <span>تم اختيار: {fileObj.fileName}</span>
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">ملاحظات</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>

              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-[11px] text-slate-600">
                سيُحفظ الملف تلقائياً في:
                <span className="block font-bold text-[#0F2C59] mt-1">
                  مجلد_المكتب / الأرشيف / {ministryName.trim() || 'عام'} / {requestType} / {monthFolder} / {requestNumber.trim() || 'بدون-رقم'}
                </span>
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowUploadModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={uploading || !fileObj}
                  className="px-5 py-2 rounded-lg bg-[#0F2C59] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {uploading ? 'جارٍ الحفظ محلياً...' : 'حفظ في الأرشيف'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Legacy Batch Files & Folders Upload Modal */}
      {showLegacyModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-[#0F2C59]">رفع ملفات ومجلدات الأرشيف القديم</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  ارفع مجلدات كاملة بكل مجلداتها الفرعية أو مجموعة ملفات قديمة دفعة واحدة مع الحفاظ على ترتيبها
                </p>
              </div>
              <button
                type="button"
                disabled={legacyUploading}
                onClick={() => setShowLegacyModal(false)}
                className="p-1.5 rounded hover:bg-slate-100 text-slate-500 disabled:opacity-40 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleLegacyBatchSubmit} className="p-6 space-y-4 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex items-center justify-center gap-2 min-h-[48px] px-4 py-3 rounded-lg border border-[#0F2C59] bg-[#0F2C59]/5 text-[#0F2C59] hover:bg-[#0F2C59]/10 cursor-pointer transition-colors">
                  <FolderUp className="w-5 h-5 shrink-0" />
                  <div className="text-right">
                    <p className="text-xs font-bold">اختيار مجلد كامل</p>
                    <p className="text-[11px] text-slate-600">يحفظ المجلد وكل مجلداته الفرعية</p>
                  </div>
                  <input
                    ref={legacyFolderInputRef}
                    type="file"
                    multiple
                    disabled={legacyUploading}
                    onChange={(e) => {
                      handleLegacySelection(e.target.files, true);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>

                <label className="flex items-center justify-center gap-2 min-h-[48px] px-4 py-3 rounded-lg border border-[#C5A253] bg-[#C5A253]/10 text-[#0F2C59] hover:bg-[#C5A253]/20 cursor-pointer transition-colors">
                  <Upload className="w-5 h-5 shrink-0" />
                  <div className="text-right">
                    <p className="text-xs font-bold">اختيار عدة ملفات قديمة</p>
                    <p className="text-[11px] text-slate-600">PDF · DOC · DOCX · صور · فيديو</p>
                  </div>
                  <input
                    type="file"
                    multiple
                    disabled={legacyUploading}
                    accept=".pdf,.doc,.docx,image/jpeg,image/png,image/webp,video/mp4,video/webm"
                    onChange={(e) => {
                      handleLegacySelection(e.target.files, false);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">اسم مجلد الأرشيف القديم *</label>
                  <input
                    type="text"
                    required
                    disabled={legacyUploading}
                    value={legacyBatchName}
                    onChange={(e) => setLegacyBatchName(e.target.value)}
                    placeholder="مثال: أرشيف_2022 أو ملفات_الوزارات_القديمة"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">الشهر / السنة التاريخية *</label>
                  <input
                    type="month"
                    required
                    disabled={legacyUploading}
                    value={legacyMonthFolder}
                    onChange={(e) => setLegacyMonthFolder(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono-num"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    الوزارة / الجهة الافتراضية (اختياري)
                  </label>
                  <input
                    type="text"
                    list="legacy-ministries-datalist"
                    disabled={legacyUploading}
                    value={legacyMinistryName}
                    onChange={(e) => setLegacyMinistryName(e.target.value)}
                    placeholder="يُستخدم اسم المجلد تلقائياً إن تُرك فارغاً"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                  <datalist id="legacy-ministries-datalist">
                    {ministries.map((m) => (
                      <option key={m.id} value={m.name} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">تصنيف الملفات</label>
                  <select
                    disabled={legacyUploading}
                    value={legacyRequestType}
                    onChange={(e) => setLegacyRequestType(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  >
                    <option value="أرشيف قديم">أرشيف قديم</option>
                    {REQUEST_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">ملاحظات عامة للدفعة (اختياري)</label>
                <input
                  type="text"
                  disabled={legacyUploading}
                  value={legacyNotes}
                  onChange={(e) => setLegacyNotes(e.target.value)}
                  placeholder="مثال: أرشيف الطلبات الورقية من 2021 - 2023"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>

              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-[11px] text-slate-600">
                سيتم حفظ الملفات والمجلدات بنفس ترتيبها داخل:
                <span className="block font-bold text-[#0F2C59] mt-1">
                  مجلد_المكتب / الأرشيف / الأرشيف_القديم / {legacyBatchName.trim() || 'دفعة_قديمة'} / (المجلدات الفرعية الأصلية)
                </span>
              </div>

              {stagedLegacyFiles.length > 0 && (
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
                    <span className="font-bold text-[#0F2C59] flex items-center gap-1.5 font-mono-num">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      <span>
                        جاهز للرفع: {stagedLegacyFiles.length} ملف (
                        {formatBytesLabel(stagedLegacyFiles.reduce((sum, f) => sum + f.fileSize, 0))})
                      </span>
                    </span>
                    {!legacyUploading && (
                      <button
                        type="button"
                        onClick={() => {
                          setStagedLegacyFiles([]);
                          setSkippedLegacyReasons([]);
                        }}
                        className="text-[11px] font-semibold text-red-600 hover:underline cursor-pointer"
                      >
                        تفريغ القائمة
                      </button>
                    )}
                  </div>
                  <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 text-xs">
                    {stagedLegacyFiles.map((item) => (
                      <div key={item.id} className="px-3 py-2 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">{item.fileName}</p>
                          <p className="text-[11px] text-slate-500 truncate font-mono-num">
                            {item.relativeFolderParts.length > 0
                              ? item.relativeFolderParts.join(' / ')
                              : 'المجلد الرئيسي للدفعة'}{' '}
                            · {item.fileFormat.toUpperCase()} · {formatBytesLabel(item.fileSize)}
                          </p>
                        </div>
                        {!legacyUploading && (
                          <button
                            type="button"
                            onClick={() =>
                              setStagedLegacyFiles((prev) => prev.filter((x) => x.id !== item.id))
                            }
                            className="p-1 rounded hover:bg-red-50 text-red-600 cursor-pointer shrink-0"
                            title="إزالة"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {skippedLegacyReasons.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-900 space-y-1">
                  <p className="font-bold flex items-center gap-1.5">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>ملفات تم استبعادها ({skippedLegacyReasons.length}):</span>
                  </p>
                  <ul className="list-disc pr-5 max-h-20 overflow-y-auto space-y-0.5">
                    {skippedLegacyReasons.map((reason, idx) => (
                      <li key={idx}>{reason}</li>
                    ))}
                  </ul>
                </div>
              )}

              {legacyUploading && (
                <div className="rounded-lg border border-[#0F2C59]/20 bg-[#0F2C59]/5 p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-[#0F2C59]">
                    <span className="truncate">{legacyProgress.currentName || 'جارٍ الرفع...'}</span>
                    <span className="font-mono-num shrink-0">
                      {legacyProgress.done} / {legacyProgress.total}
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#0F2C59] transition-all duration-150"
                      style={{
                        width: `${
                          legacyProgress.total > 0
                            ? Math.round((legacyProgress.done / legacyProgress.total) * 100)
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-3 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  disabled={legacyUploading}
                  onClick={() => setShowLegacyModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={legacyUploading || stagedLegacyFiles.length === 0}
                  className="px-5 py-2 rounded-lg bg-[#0F2C59] text-white text-xs font-semibold disabled:opacity-50 hover:bg-[#0A1E3D] cursor-pointer"
                >
                  {legacyUploading
                    ? `جارٍ رفع الملفات (${legacyProgress.done}/${legacyProgress.total})...`
                    : `بدء رفع وأرشفة (${stagedLegacyFiles.length}) ملف`}
                </button>
              </div>
            </form>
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
