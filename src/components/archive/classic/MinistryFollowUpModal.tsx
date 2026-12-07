import React, { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { useToast } from '../../../context/ToastContext';
import { apiRequest } from '../../../lib/api';
import { MinistryDispatchStatus, MinistryRequestLink, RequestRecord } from '../../../types/poms';
import { Button, ConfirmDialog, Field, IconButton, Modal, Select, Textarea } from '../../../ui';
import { formatBytesLabel, readArchiveFileAsDataUrl } from '../../../utils/formatters';
import { EntityWhatsAppButton } from '../../whatsapp/MinistryWhatsAppButton';
import { DISPATCH_STATUS_LABELS, type FollowUp } from './shared';
import { useDiscardGuard } from './useDiscardGuard';

type ReplyFile = { fileName: string; dataUrl: string; fileSize: number };

/** Update one ministry's follow-up (status, official reply, notes, reply attachments) without touching the request or the other ministries. Mount it with `key={link.id}` so the form starts from that link. */
export function MinistryFollowUpModal({ link, onClose, onRefresh }: { link: FollowUp; onClose: () => void; onRefresh: () => Promise<void> }) {
  const { showToast } = useToast();
  const [ministryDispatchStatus, setMinistryDispatchStatus] = useState<MinistryDispatchStatus>(link.dispatchStatus);
  const [ministryOfficialResponse, setMinistryOfficialResponse] = useState(link.officialResponse || '');
  const [ministryActionNote, setMinistryActionNote] = useState(link.actionNote || '');
  const [ministryReplyFiles, setMinistryReplyFiles] = useState<ReplyFile[]>([]);
  const [savingMinistryUpdate, setSavingMinistryUpdate] = useState(false);
  // the official reply typed here is lost on close: changed status/reply/note or staged attachments make closing ask first; refused while saving
  const guard = useDiscardGuard(ministryDispatchStatus !== link.dispatchStatus || ministryOfficialResponse !== (link.officialResponse || '') || ministryActionNote !== (link.actionNote || '') || ministryReplyFiles.length > 0, savingMinistryUpdate, onClose);
  // the request behind the open follow-up (the WhatsApp message uses its details)
  const [followRequest, setFollowRequest] = useState<RequestRecord | null>(null);
  useEffect(() => {
    let on = true;
    apiRequest<{ request: RequestRecord }>(`/api/lists/requests/${link.requestId}`).then((r) => { if (on) setFollowRequest(r.request); }).catch(() => undefined);
    return () => { on = false; };
  }, [link.requestId]);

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
      const parsedFiles: ReplyFile[] = [];
      for (const file of picked) {
        const parsed = await readArchiveFileAsDataUrl(file);
        if (parsed.fileFormat !== 'pdf' && parsed.fileFormat !== 'image') throw new Error('يسمح فقط بملفات PDF أو الصور JPG وPNG وWEBP.');
        parsedFiles.push({ fileName: file.name.slice(0, 170), dataUrl: parsed.dataUrl, fileSize: parsed.fileSize });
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
    if (savingMinistryUpdate) return;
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
            replyAttachments: ministryReplyFiles.map((file) => ({ fileName: file.fileName, dataUrl: file.dataUrl })),
          }),
        }
      );
      onClose();
      showToast('تم حفظ متابعة الوزارة بنجاح.', 'success');
      try {
        await onRefresh();
      } catch {
        showToast('تم الحفظ، لكن تعذر تحديث العرض. أعد تحميل البيانات.', 'error');
      }
    } catch (error) {
      const err = error as Error & { status?: number };
      if (err.status === 409) showToast('تم تعديل بيانات هذه الوزارة من موظف آخر. حدّث البيانات وافتح المتابعة من جديد.', 'error');
      else showToast(err.message || 'تعذر حفظ متابعة الوزارة.', 'error');
    } finally {
      setSavingMinistryUpdate(false);
    }
  };

  return (
    <>
    <Modal open onClose={guard.requestClose} dismissOnBackdrop={!savingMinistryUpdate} title="متابعة الوزارة" description="تحديث مستقل لهذه الوزارة دون تعديل الطلب الأصلي أو الوزارات الأخرى"
      className="w-[min(100%-2rem,42rem)]" testId="classic-followup-dialog"
      footer={<>
        <Button variant="secondary" disabled={savingMinistryUpdate} onClick={guard.requestClose}>إلغاء</Button>
        <Button disabled={savingMinistryUpdate} onClick={() => void saveMinistryFollowUp()}>{savingMinistryUpdate ? 'جارٍ الحفظ...' : 'حفظ متابعة الوزارة'}</Button>
      </>}>
      <div className="space-y-5">
        <EntityWhatsAppButton ministryId={link.ministryId} ministryName={link.ministryName} link={link} request={followRequest} context="متابعة الصادر والوارد" label="واتساب الوزارة" />

        <div className="grid grid-cols-1 gap-3 rounded-ui-sm border border-ui-border bg-ui-surface-2 p-3 sm:grid-cols-2">
          <div><p className="text-[11px] text-ui-muted">رقم طلب الوزارة</p><p className="text-sm font-bold text-ui-link font-mono-num">{link.ministryRequestNumber}</p></div>
          <div><p className="text-[11px] text-ui-muted">رقم الطلب الأصلي</p><p className="text-sm font-semibold text-ui-text font-mono-num">{link.request?.requestNumber || 'غير متاح'}</p></div>
          <div className="sm:col-span-2"><p className="text-[11px] text-ui-muted">الوزارة</p><p className="text-sm font-bold text-ui-text">{link.ministryName}</p></div>
          <div className="sm:col-span-2"><p className="text-[11px] text-ui-muted">المواطن / صاحب الطلب</p><p className="text-xs text-ui-text">{link.request?.citizenName || '—'}</p></div>
        </div>

        <Field label="حالة متابعة الوزارة" hint="عند تغيير الحالة من «لم يتم الإرسال» إلى حالة إرسال، يسجل النظام تاريخ الإرسال تلقائياً.">
          {(p) => (
            <Select {...p} value={ministryDispatchStatus} disabled={savingMinistryUpdate} onChange={(e) => setMinistryDispatchStatus(e.target.value as MinistryDispatchStatus)}>
              {Object.entries(DISPATCH_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </Select>
          )}
        </Field>
        <Field label="الرد الرسمي للوزارة">
          {(p) => <Textarea {...p} rows={4} disabled={savingMinistryUpdate} value={ministryOfficialResponse} onChange={(e) => setMinistryOfficialResponse(e.target.value)} placeholder="اكتب نص الرد الرسمي الوارد من الوزارة..." className="resize-y" />}
        </Field>
        <Field label="ملاحظات المتابعة والإجراءات">
          {(p) => <Textarea {...p} rows={3} disabled={savingMinistryUpdate} value={ministryActionNote} onChange={(e) => setMinistryActionNote(e.target.value)} placeholder="الإجراءات التي تمت أو المطلوب متابعته..." className="resize-y" />}
        </Field>

        <Field label="إرفاق رد الوزارة (PDF / JPG / PNG / WEBP)"
          hint={`المرفقات الموجودة حالياً: ${link.replyAttachments?.length || 0} · المرفقات الجديدة: ${ministryReplyFiles.length} من 10 · الحد الأقصى لحجم الملف الواحد 20 ميجابايت`}>
          {(p) => (
            <input {...p} type="file" multiple disabled={savingMinistryUpdate || ministryReplyFiles.length >= 10} accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
              onChange={(e) => void handleMinistryReplyFiles(e)} className="w-full text-xs text-ui-muted file:me-3 file:rounded-ui-sm file:border-0 file:bg-ui-surface-2 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-ui-text" />
          )}
        </Field>
        {ministryReplyFiles.length > 0 && (
          <div className="divide-y divide-ui-border rounded-ui-sm border border-ui-border">
            {ministryReplyFiles.map((file, index) => (
              <div key={`${file.fileName}-${index}`} className="flex items-center justify-between gap-3 px-3 py-2">
                <div className="min-w-0"><p className="truncate text-xs font-semibold text-ui-text">{file.fileName}</p><p className="text-[11px] text-ui-muted">{formatBytesLabel(file.fileSize)}</p></div>
                <IconButton label={`إزالة الملف ${file.fileName}`} size="sm" disabled={savingMinistryUpdate} className="shrink-0 text-ui-danger" onClick={() => setMinistryReplyFiles((prev) => prev.filter((_, i) => i !== index))}><Trash2 className="size-4" /></IconButton>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
    <ConfirmDialog open={guard.asking} onClose={guard.stopAsking} onConfirm={guard.discard} danger title="إغلاق دون حفظ؟" message="لم تُحفظ تعديلاتك على متابعة هذه الوزارة بعد. إن أغلقتَ النافذة الآن فسيضيع الرد الرسمي والملاحظات والمرفقات التي جهّزتَها." confirmLabel="إغلاق وتجاهل" cancelLabel="متابعة التعبئة" />
    </>
  );
}
