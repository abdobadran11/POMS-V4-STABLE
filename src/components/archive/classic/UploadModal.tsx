import React, { useState } from 'react';
import { FileText } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { useToast } from '../../../context/ToastContext';
import { apiRequest } from '../../../lib/api';
import { ArchiveDocument, Ministry, REQUEST_TYPES, RequestRecord } from '../../../types/poms';
import { Button, Combobox, ConfirmDialog, Field, Input, Modal, Select } from '../../../ui';
import { readArchiveFileAsDataUrl } from '../../../utils/formatters';
import { syncArchiveFileToPCFolder } from '../../../utils/localFolderSync';
import { useDiscardGuard } from './useDiscardGuard';

type PickedFile = { fileName: string; fileFormat: 'pdf' | 'docx' | 'image' | 'video'; mimeType: string; fileSize: number; dataUrl: string };

/** Archive one document into the organised office folder (optionally linked to an existing request). The form state lives here and starts fresh at every opening. */
export function UploadModal({ ministries, canUpload, onClose, onRefresh }: { ministries: Ministry[]; canUpload: boolean; onClose: () => void; onRefresh: () => Promise<void> }) {
  const { hasPermission } = useAuth();
  const { showToast } = useToast();
  const [requestType, setRequestType] = useState<string>('طلب');
  const [ministryName, setMinistryName] = useState('');
  const [requestNumber, setRequestNumber] = useState('');
  const [citizenName, setCitizenName] = useState('');
  const [monthFolder, setMonthFolder] = useState(() => new Date().toISOString().slice(0, 7));
  const [notes, setNotes] = useState('');
  const [fileObj, setFileObj] = useState<PickedFile | null>(null);
  const [uploading, setUploading] = useState(false);
  // nothing is saved until «حفظ»: a picked file or typed values make closing ask first
  const guard = useDiscardGuard(!!fileObj || [ministryName, requestNumber, citizenName, notes].some((v) => v.trim() !== ''), uploading, onClose);

  const handleSelectRequest = async (reqId: string) => {
    if (!reqId) return;
    try {
      const { request: req } = await apiRequest<{ request: RequestRecord }>(`/api/lists/requests/${reqId}`);
      setRequestNumber(req.requestNumber);
      setRequestType(req.requestType);
      setMinistryName(req.ministryName || 'عام');
      setCitizenName(req.citizenName);
      if (req.submissionDate && req.submissionDate.length >= 7) setMonthFolder(req.submissionDate.slice(0, 7));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر تحميل بيانات الطلب.', 'error');
    }
  };
  const searchRequests = async (q: string) => {
    const r = await apiRequest<{ items: RequestRecord[]; total: number }>(`/api/lists/requests?q=${encodeURIComponent(q)}&pageSize=30`);
    return { options: r.items.map((x) => ({ value: x.id, label: `${x.requestNumber} · ${x.citizenName} (${x.title})` })), total: r.total };
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await readArchiveFileAsDataUrl(file);
      setFileObj({ fileName: file.name.slice(0, 170), ...parsed });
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
          requestType, ministryName: minLabel, requestNumber: reqLabel, citizenName: citizenName.trim(), monthFolder,
          fileName: fileObj.fileName, fileFormat: fileObj.fileFormat, mimeType: fileObj.mimeType, fileSize: fileObj.fileSize, dataUrl: fileObj.dataUrl, notes: notes.trim(),
        }),
      });
      await syncArchiveFileToPCFolder({ ministryName: minLabel, requestType, monthFolder, requestNumber: reqLabel, fileName: fileObj.fileName, dataUrl: fileObj.dataUrl });
      await onRefresh();
      showToast(`تم الحفظ محلياً في المسار: ${res.archiveDoc.archivePath}`, 'success');
      onClose();
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر أرشفة الملف.', 'error');
    } finally {
      setUploading(false);
    }
  };

  return (
    <>
    <Modal open onClose={guard.requestClose} dismissOnBackdrop={!uploading} title="رفع مستند للأرشيف المحلي المنظم" className="w-[min(100%-2rem,34rem)]" testId="classic-upload-dialog"
      footer={<>
        <Button variant="secondary" disabled={uploading} onClick={guard.requestClose}>إلغاء</Button>
        <Button type="submit" form="classic-upload-form" disabled={uploading || !fileObj}>{uploading ? 'جارٍ الحفظ محلياً...' : 'حفظ في الأرشيف'}</Button>
      </>}>
      <form id="classic-upload-form" onSubmit={handleUploadSubmit} className="space-y-4">
        {hasPermission('requests.view') && (
          <Field label="ربط بطلب حالي (اختياري)">
            {(p) => <Combobox {...p} value="" search={searchRequests} onChange={(v) => void handleSelectRequest(v)} placeholder="اكتب رقم الطلب أو اسم المواطن لملء البيانات تلقائياً" />}
          </Field>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="الوزارة / الجهة" required>
            {(p) => (<>
              <Input {...p} type="text" list="ministries-datalist" required value={ministryName} onChange={(e) => setMinistryName(e.target.value)} placeholder="اسم الوزارة" />
              <datalist id="ministries-datalist">{ministries.map((m) => <option key={m.id} value={m.name} />)}</datalist>
            </>)}
          </Field>
          <Field label="تصنيف المستند (شكوى / طلب...)" required>
            {(p) => <Select {...p} value={requestType} onChange={(e) => setRequestType(e.target.value)}>{REQUEST_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</Select>}
          </Field>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="مجلد الشهر (سنة-شهر)" required>
            {(p) => <Input {...p} type="month" required value={monthFolder} onChange={(e) => setMonthFolder(e.target.value)} className="font-mono-num" />}
          </Field>
          <Field label="رقم الطلب" required>
            {(p) => <Input {...p} type="text" required value={requestNumber} onChange={(e) => setRequestNumber(e.target.value)} placeholder="REQ-2026-00001" className="font-mono-num" />}
          </Field>
        </div>
        <Field label="اسم المواطن">{(p) => <Input {...p} type="text" value={citizenName} onChange={(e) => setCitizenName(e.target.value)} />}</Field>
        <Field label="الملف (PDF / Word / صورة / فيديو MP4/WEBM حتى 20MB)" required>
          {(p) => (<>
            <input {...p} type="file" required accept=".pdf,.doc,.docx,image/*,video/mp4,video/webm" onChange={(e) => void handleFilePick(e)} className="w-full text-xs text-ui-muted" />
            {fileObj && <p className="flex items-center gap-1 text-[11px] text-ui-success"><FileText className="size-3.5" /><span>تم اختيار: {fileObj.fileName}</span></p>}
          </>)}
        </Field>
        <Field label="ملاحظات">{(p) => <Input {...p} type="text" value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
        <div className="rounded-ui-sm border border-ui-border bg-ui-surface-2 p-3 text-[11px] text-ui-muted">
          سيُحفظ الملف تلقائياً في:
          <span className="mt-1 block font-bold text-ui-link">
            مجلد_المكتب / الأرشيف / {ministryName.trim() || 'عام'} / {requestType} / {monthFolder} / {requestNumber.trim() || 'بدون-رقم'}
          </span>
        </div>
      </form>
    </Modal>
    <ConfirmDialog open={guard.asking} onClose={guard.stopAsking} onConfirm={guard.discard} danger title="إغلاق دون حفظ؟" message="لم يُحفظ هذا المستند في الأرشيف بعد. إن أغلقتَ النافذة الآن فسيضيع الملف المختار وما كتبتَه." confirmLabel="إغلاق وتجاهل" cancelLabel="متابعة التعبئة" />
    </>
  );
}
