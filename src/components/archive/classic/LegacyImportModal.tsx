import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, FolderUp, Trash2, Upload } from 'lucide-react';
import { useToast } from '../../../context/ToastContext';
import { apiRequest } from '../../../lib/api';
import { ArchiveDocument, Ministry, REQUEST_TYPES } from '../../../types/poms';
import { Button, ConfirmDialog, Field, IconButton, Input, Modal, Select } from '../../../ui';
import { formatBytesLabel, readArchiveFileAsDataUrl } from '../../../utils/formatters';
import { syncLegacyArchiveFileToPCFolder } from '../../../utils/localFolderSync';
import { useDiscardGuard } from './useDiscardGuard';

interface StagedLegacyFile {
  id: string;
  file: File;
  fileName: string;
  relativeFolderParts: string[];
  fileFormat: 'pdf' | 'docx' | 'image' | 'video';
  fileSize: number;
}

/** Batch import of old files / whole folders (sub-folders are kept). Accepted and excluded files are listed before anything is sent; upload runs one file at a time with progress. */
export function LegacyImportModal({ ministries, canUpload, onClose, onRefresh }: { ministries: Ministry[]; canUpload: boolean; onClose: () => void; onRefresh: () => Promise<void> }) {
  const { showToast } = useToast();
  const legacyFolderInputRef = useRef<HTMLInputElement | null>(null);
  const [legacyBatchName, setLegacyBatchName] = useState(() => `أرشيف_سابق_${new Date().getFullYear()}`);
  const [legacyMonthFolder, setLegacyMonthFolder] = useState(() => new Date().toISOString().slice(0, 7));
  const [legacyMinistryName, setLegacyMinistryName] = useState('');
  const [legacyRequestType, setLegacyRequestType] = useState('أرشيف قديم');
  const [legacyNotes, setLegacyNotes] = useState('');
  const [stagedLegacyFiles, setStagedLegacyFiles] = useState<StagedLegacyFile[]>([]);
  const [skippedLegacyReasons, setSkippedLegacyReasons] = useState<string[]>([]);
  const [legacyUploading, setLegacyUploading] = useState(false);
  // staged files or typed values are lost on close: ask first; refused while the batch is uploading
  const guard = useDiscardGuard(stagedLegacyFiles.length > 0 || [legacyMinistryName, legacyNotes].some((v) => v.trim() !== ''), legacyUploading, onClose);
  const [legacyProgress, setLegacyProgress] = useState<{ done: number; total: number; currentName: string }>({ done: 0, total: 0, currentName: '' });

  useEffect(() => {
    if (legacyFolderInputRef.current) {
      legacyFolderInputRef.current.setAttribute('webkitdirectory', '');
      legacyFolderInputRef.current.setAttribute('directory', '');
    }
  }, []);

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
        if (!legacyBatchName || legacyBatchName.startsWith('أرشيف_سابق_')) setLegacyBatchName(detectedRootFolder);
      }
    }

    for (const file of files) {
      const lower = file.name.toLowerCase();
      if (file.name.startsWith('.') || lower === 'thumbs.db' || lower === 'desktop.ini') continue;

      let fileFormat: 'pdf' | 'docx' | 'image' | 'video' | null = null;
      if (file.type === 'application/pdf' || lower.endsWith('.pdf')) fileFormat = 'pdf';
      else if (file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || file.type === 'application/msword' || lower.endsWith('.docx') || lower.endsWith('.doc')) fileFormat = 'docx';
      else if (['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || /\.(jpe?g|png|webp)$/i.test(lower)) fileFormat = 'image';
      else if (['video/mp4', 'video/webm'].includes(file.type) || /\.(mp4|webm)$/i.test(lower)) fileFormat = 'video';

      if (!fileFormat) { rejected.push(`${file.name} (صيغة غير مدعومة)`); continue; }
      if (file.size === 0 || file.size > 20 * 1024 * 1024) { rejected.push(`${file.name} (${file.size === 0 ? 'ملف فارغ' : 'يتجاوز 20MB'})`); continue; }

      const relPathRaw = (file as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      const rawParts = relPathRaw.split('/').filter(Boolean);
      // Drop the filename at the end, and if directory picker added the outer folder name, drop index 0
      let dirParts = rawParts.length > 1 ? rawParts.slice(0, -1) : [];
      if (fromDirectoryPicker && detectedRootFolder && dirParts[0] === detectedRootFolder) dirParts = dirParts.slice(1);

      accepted.push({ id: `${file.name}_${file.size}_${Math.random().toString(36).slice(2, 8)}`, file, fileName: file.name.slice(0, 170), relativeFolderParts: dirParts, fileFormat, fileSize: file.size });
    }

    setStagedLegacyFiles((prev) => [...prev, ...accepted]);
    setSkippedLegacyReasons((prev) => [...prev, ...rejected]);
    if (accepted.length > 0) showToast(`تم تجهيز ${accepted.length} ملف للرفع مع الحفاظ على المجلدات.`, 'info');
    else if (rejected.length > 0) showToast('لم يتم قبول أي ملف من الاختيار. يرجى مراجعة الصيغ والأحجام.', 'warning');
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
        setLegacyProgress({ done: i, total: stagedLegacyFiles.length, currentName: item.fileName });
        try {
          const parsed = await readArchiveFileAsDataUrl(item.file);
          await apiRequest<{ archiveDoc: ArchiveDocument }>('/api/archive/legacy', {
            method: 'POST',
            body: JSON.stringify({
              batchName: batchTitle, relativeFolderParts: item.relativeFolderParts, monthFolder: legacyMonthFolder, ministryName: legacyMinistryName.trim(), requestType: legacyRequestType,
              fileName: item.fileName, fileFormat: parsed.fileFormat, mimeType: parsed.mimeType, fileSize: parsed.fileSize, dataUrl: parsed.dataUrl, notes: legacyNotes.trim(), skipSync: true,
            }),
          });
          await syncLegacyArchiveFileToPCFolder({ batchName: batchTitle, relativeFolderParts: item.relativeFolderParts, fileName: item.fileName, dataUrl: parsed.dataUrl });
          successCount++;
        } catch (err) {
          failedList.push(`${item.fileName}: ${err instanceof Error ? err.message : 'فشل الرفع'}`);
        }
      }

      setLegacyProgress({ done: stagedLegacyFiles.length, total: stagedLegacyFiles.length, currentName: 'جارٍ مزامنة فهرس الأرشيف...' });
      await apiRequest('/api/archive/legacy-finalize', {
        method: 'POST',
        body: JSON.stringify({ batchName: batchTitle, uploadedCount: successCount, skippedCount: failedList.length + skippedLegacyReasons.length }),
      });
      await onRefresh();

      if (failedList.length === 0) {
        showToast(`تم رفع وأرشفة ${successCount} ملف قديم بنجاح في مجلد "${batchTitle}" مع الحفاظ على ترتيب المجلدات.`, 'success');
        onClose();
      } else {
        setSkippedLegacyReasons((prev) => [...prev, ...failedList]);
        showToast(`تم رفع ${successCount} ملف، وتعذر رفع ${failedList.length} ملف.`, 'warning');
      }
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر إتمام رفع الأرشيف القديم.', 'error');
    } finally {
      setLegacyUploading(false);
    }
  };

  const pct = legacyProgress.total > 0 ? Math.round((legacyProgress.done / legacyProgress.total) * 100) : 0;
  return (
    <>
    <Modal open onClose={guard.requestClose} dismissOnBackdrop={!legacyUploading} title="رفع ملفات ومجلدات الأرشيف القديم"
      description="ارفع مجلدات كاملة بكل مجلداتها الفرعية أو مجموعة ملفات قديمة دفعة واحدة مع الحفاظ على ترتيبها" className="w-[min(100%-2rem,42rem)]" testId="classic-legacy-dialog"
      footer={<>
        <Button variant="secondary" disabled={legacyUploading} onClick={guard.requestClose}>إلغاء</Button>
        <Button type="submit" form="classic-legacy-form" disabled={legacyUploading || stagedLegacyFiles.length === 0}>
          {legacyUploading ? `جارٍ رفع الملفات (${legacyProgress.done}/${legacyProgress.total})...` : `بدء رفع وأرشفة (${stagedLegacyFiles.length}) ملف`}
        </Button>
      </>}>
      <form id="classic-legacy-form" onSubmit={handleLegacyBatchSubmit} className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-ui-sm border border-ui-brand bg-ui-brand-soft px-4 py-3 text-ui-link transition-colors hover:opacity-90">
            <FolderUp className="size-5 shrink-0" />
            <div className="text-start"><p className="text-xs font-bold">اختيار مجلد كامل</p><p className="text-[11px] text-ui-muted">يحفظ المجلد وكل مجلداته الفرعية</p></div>
            <input ref={legacyFolderInputRef} type="file" multiple disabled={legacyUploading} onChange={(e) => { handleLegacySelection(e.target.files, true); e.target.value = ''; }} className="hidden" />
          </label>
          <label className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-ui-sm border border-ui-accent bg-ui-warn-soft px-4 py-3 text-ui-text transition-colors hover:opacity-90">
            <Upload className="size-5 shrink-0" />
            <div className="text-start"><p className="text-xs font-bold">اختيار عدة ملفات قديمة</p><p className="text-[11px] text-ui-muted">PDF · DOC · DOCX · صور · فيديو</p></div>
            <input type="file" multiple disabled={legacyUploading} accept=".pdf,.doc,.docx,image/jpeg,image/png,image/webp,video/mp4,video/webm" onChange={(e) => { handleLegacySelection(e.target.files, false); e.target.value = ''; }} className="hidden" />
          </label>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="اسم مجلد الأرشيف القديم" required>
            {(p) => <Input {...p} type="text" required disabled={legacyUploading} value={legacyBatchName} onChange={(e) => setLegacyBatchName(e.target.value)} placeholder="مثال: أرشيف_2022 أو ملفات_الوزارات_القديمة" />}
          </Field>
          <Field label="الشهر / السنة التاريخية" required>
            {(p) => <Input {...p} type="month" required disabled={legacyUploading} value={legacyMonthFolder} onChange={(e) => setLegacyMonthFolder(e.target.value)} className="font-mono-num" />}
          </Field>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="الوزارة / الجهة الافتراضية (اختياري)">
            {(p) => (<>
              <Input {...p} type="text" list="legacy-ministries-datalist" disabled={legacyUploading} value={legacyMinistryName} onChange={(e) => setLegacyMinistryName(e.target.value)} placeholder="يُستخدم اسم المجلد تلقائياً إن تُرك فارغاً" />
              <datalist id="legacy-ministries-datalist">{ministries.map((m) => <option key={m.id} value={m.name} />)}</datalist>
            </>)}
          </Field>
          <Field label="تصنيف الملفات">
            {(p) => (
              <Select {...p} disabled={legacyUploading} value={legacyRequestType} onChange={(e) => setLegacyRequestType(e.target.value)}>
                <option value="أرشيف قديم">أرشيف قديم</option>
                {REQUEST_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </Select>
            )}
          </Field>
        </div>
        <Field label="ملاحظات عامة للدفعة (اختياري)">
          {(p) => <Input {...p} type="text" disabled={legacyUploading} value={legacyNotes} onChange={(e) => setLegacyNotes(e.target.value)} placeholder="مثال: أرشيف الطلبات الورقية من 2021 - 2023" />}
        </Field>

        <div className="rounded-ui-sm border border-ui-border bg-ui-surface-2 p-3 text-[11px] text-ui-muted">
          سيتم حفظ الملفات والمجلدات بنفس ترتيبها داخل:
          <span className="mt-1 block font-bold text-ui-link">مجلد_المكتب / الأرشيف / الأرشيف_القديم / {legacyBatchName.trim() || 'دفعة_قديمة'} / (المجلدات الفرعية الأصلية)</span>
        </div>

        {stagedLegacyFiles.length > 0 && (
          <div className="overflow-hidden rounded-ui-sm border border-ui-border">
            <div className="flex items-center justify-between border-b border-ui-border bg-ui-surface-2 px-3 py-2 text-xs">
              <span className="flex items-center gap-1.5 font-bold text-ui-link font-mono-num">
                <CheckCircle2 className="size-4 text-ui-success" />
                <span>جاهز للرفع: {stagedLegacyFiles.length} ملف ({formatBytesLabel(stagedLegacyFiles.reduce((sum, f) => sum + f.fileSize, 0))})</span>
              </span>
              {!legacyUploading && (
                <button type="button" onClick={() => { setStagedLegacyFiles([]); setSkippedLegacyReasons([]); }} className="ui-focus cursor-pointer rounded text-[11px] font-semibold text-ui-danger hover:underline">تفريغ القائمة</button>
              )}
            </div>
            <div className="max-h-48 divide-y divide-ui-border overflow-y-auto text-xs">
              {stagedLegacyFiles.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-ui-text">{item.fileName}</p>
                    <p className="truncate text-[11px] text-ui-muted font-mono-num">
                      {item.relativeFolderParts.length > 0 ? item.relativeFolderParts.join(' / ') : 'المجلد الرئيسي للدفعة'} · {item.fileFormat.toUpperCase()} · {formatBytesLabel(item.fileSize)}
                    </p>
                  </div>
                  {!legacyUploading && (
                    <IconButton label={`إزالة ${item.fileName}`} size="sm" className="shrink-0 text-ui-danger" onClick={() => setStagedLegacyFiles((prev) => prev.filter((x) => x.id !== item.id))}><Trash2 className="size-3.5" /></IconButton>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {skippedLegacyReasons.length > 0 && (
          <div className="space-y-1 rounded-ui-sm bg-ui-warn-soft p-3 text-[11px] text-ui-warn">
            <p className="flex items-center gap-1.5 font-bold"><AlertCircle className="size-4 shrink-0" /><span>ملفات تم استبعادها ({skippedLegacyReasons.length}):</span></p>
            <ul className="max-h-20 list-disc space-y-0.5 overflow-y-auto ps-5">{skippedLegacyReasons.map((reason, idx) => <li key={idx}>{reason}</li>)}</ul>
          </div>
        )}

        {legacyUploading && (
          <div className="space-y-2 rounded-ui-sm bg-ui-brand-soft p-3" role="status">
            <div className="flex items-center justify-between text-xs font-semibold text-ui-link">
              <span className="truncate">{legacyProgress.currentName || 'جارٍ الرفع...'}</span>
              <span className="shrink-0 font-mono-num">{legacyProgress.done} / {legacyProgress.total}</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-ui-border" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><div className="h-full bg-ui-brand transition-all duration-150" style={{ width: `${pct}%` }} /></div>
          </div>
        )}
      </form>
    </Modal>
    <ConfirmDialog open={guard.asking} onClose={guard.stopAsking} onConfirm={guard.discard} danger title="إغلاق دون رفع؟" message="لم تُرفع الملفات المجهَّزة بعد. إن أغلقتَ النافذة الآن فستضيع قائمة الملفات وما كتبتَه." confirmLabel="إغلاق وتجاهل" cancelLabel="متابعة التعبئة" />
    </>
  );
}
