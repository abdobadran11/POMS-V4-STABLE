import { CheckCircle2, FilePlus2, FileText, Printer } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/api';
import { Button, Combobox, Field, Input, Modal, Select, Textarea, useFieldErrors } from '../../ui';
import { REQUEST_PRIORITIES, REQUEST_TYPES, type Employee, type Ministry, type RequestPriority, type RequestType } from '../../types/poms';
import { DateInputDMY } from '../common/DateInputDMY';
import { DocumentScanInput, type PendingScanAttachment } from '../common/DocumentScanInput';

export type FileDirection = 'وارد' | 'صادر';
interface Created { id: string; requestNumber: string; archiveNo?: string }

/** Event the correspondence tabs listen to, so a new file shows up in the open list at once. */
export const FILE_CREATED_EVENT = 'poms:file-created';

const messageFor = (e: unknown) => {
  const m = e instanceof Error ? e.message : '';
  if (/Failed to fetch|NetworkError|network|تعذر الاتصال/i.test(m)) return 'تعذر الاتصال بالخادم. تأكد من الاتصال ثم أعد المحاولة (لم يُحفظ شيء).';
  return m || 'تعذر حفظ الملف. أعد المحاولة.';
};

/**
 * «ملف وارد جديد» / «ملف صادر جديد»: four fields (organisation, citizen, subject, text or attachments) and a folded «خيارات إضافية».
 * It saves through POST /api/requests, so the number, the archive PDF, the tab entry and the links come from the same registration cycle as the request log.
 */
export function NewFileDialog({ direction, ministries, employees, onClose, onSaved, onOpenFile, onPrepareLetter }: {
  direction: FileDirection; ministries: Ministry[]; employees: Employee[]; onClose: () => void; onSaved: () => void;
  onOpenFile: (requestId: string) => void; onPrepareLetter: (requestId: string) => void;
}) {
  const { hasPermission } = useAuth();
  const outgoing = direction === 'صادر';
  const [orgId, setOrgId] = useState(''); const [citizenId, setCitizenId] = useState(''); const [title, setTitle] = useState(''); const [text, setText] = useState('');
  const [files, setFiles] = useState<PendingScanAttachment[]>([]);
  const [requestType, setRequestType] = useState<RequestType>('طلب'); const [priority, setPriority] = useState<RequestPriority>('عادي'); const [deadline, setDeadline] = useState(''); const [assignee, setAssignee] = useState('');
  const [saving, setSaving] = useState(false); const [error, setError] = useState(''); const [done, setDone] = useState<Created | null>(null);
  const lock = useRef(false); const { errors, setErrors, clear, focusFirst } = useFieldErrors();
  const orgOptions = useMemo(() => ministries.filter((m) => m.isActive).map((m) => ({ value: m.id, label: m.name, hint: m.code, search: `${m.name} ${m.code}` })), [ministries]);
  const active = useMemo(() => employees.filter((e) => e.status === 'active'), [employees]);
  const searchCitizens = useCallback(async (q: string) => {
    const r = await apiRequest<{ items: { id: string; fullName: string; nationalId: string; phone: string; registrationNumber: string }[]; total: number }>(`/api/lists/lookup/citizens?limit=50&q=${encodeURIComponent(q)}`);
    return { options: r.items.map((c) => ({ value: c.id, label: c.fullName, hint: c.nationalId, search: `${c.fullName} ${c.nationalId} ${c.phone} ${c.registrationNumber}` })), total: r.total };
  }, []);
  const label = outgoing ? 'ملف صادر جديد' : 'ملف وارد جديد';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lock.current) return; // a double click never sends twice
    const found: Record<string, string> = {};
    if (outgoing && !orgId) found.org = 'اختر الجهة الموجّه إليها الملف.';
    if (!citizenId) found.citizen = 'اختر المواطن (ابحث بالاسم أو الرقم القومي). إن لم يكن مسجلًا فسجّله أولًا من «المواطنون».';
    if (title.trim().length < 2) found.title = 'اكتب موضوع الملف (حرفان على الأقل).';
    if (!text.trim() && files.length === 0) found.text = 'اكتب نص الملف أو أرفق ملف PDF أو صورة.';
    setError('');
    if (Object.keys(found).length > 0) { setErrors(found); focusFirst(e.currentTarget as HTMLElement); return; }
    setErrors({}); lock.current = true; setSaving(true);
    try {
      const res = await apiRequest<{ request: { id: string; requestNumber: string }; archive?: { status: string; archiveNo?: string } }>('/api/requests', {
        method: 'POST',
        body: JSON.stringify({
          direction, requestType, priority, title: title.trim(), description: text.trim(), citizenId,
          ministryIds: orgId ? [orgId] : [], ministryId: orgId, assignedToUid: assignee, deadlineDate: deadline,
          handwrittenAttachments: files.map((f) => ({ fileName: f.fileName, mimeType: f.mimeType, dataUrl: f.dataUrl })),
        }),
      });
      setDone({ id: res.request.id, requestNumber: res.request.requestNumber, archiveNo: res.archive?.archiveNo });
      window.dispatchEvent(new CustomEvent(FILE_CREATED_EVENT, { detail: res.request.id }));
      onSaved();
    } catch (err) { setError(messageFor(err)); lock.current = false; } finally { setSaving(false); }
  };

  const reset = () => { setDone(null); setOrgId(''); setCitizenId(''); setTitle(''); setText(''); setFiles([]); setDeadline(''); setAssignee(''); lock.current = false; };

  return (
    <Modal open onClose={onClose} title={label} dismissOnBackdrop={false} testId="new-file-dialog" className="w-[min(100%-1rem,40rem)]">
      {done ? (
        <div className="space-y-4 text-center" data-testid="new-file-done">
          <CheckCircle2 className="mx-auto size-12 text-ui-success" aria-hidden="true" />
          <p className="text-lg font-bold" role="status">تم حفظ الملف برقم <bdi dir="ltr" className="font-mono-num" data-testid="new-file-number">{done.requestNumber}</bdi></p>
          {done.archiveNo && <p className="text-sm text-ui-muted">وأُنشئت نسخته في الأرشيف.</p>}
          <div className="flex flex-wrap justify-center gap-2">
            <Button size="lg" icon={<FileText className="size-4" aria-hidden="true" />} data-testid="new-file-open" onClick={() => { onClose(); onOpenFile(done.id); }}>فتح الملف</Button>
            {outgoing && hasPermission('letters.design') && <Button size="lg" variant="accent" icon={<Printer className="size-4" aria-hidden="true" />} data-testid="new-file-letter" onClick={() => { onClose(); onPrepareLetter(done.id); }}>تجهيز الخطاب</Button>}
            <Button size="lg" variant="secondary" icon={<FilePlus2 className="size-4" aria-hidden="true" />} onClick={reset}>{label}</Button>
            <Button size="lg" variant="ghost" onClick={onClose}>إغلاق</Button>
          </div>
        </div>
      ) : (
        <form onSubmit={(e) => void submit(e)} noValidate className="space-y-4" data-testid="new-file-form">
          <Field label="الجهة" required={outgoing} error={errors.org}>
            {(p) => <Combobox {...p} name="org" options={orgOptions} value={orgId} onChange={(v) => { setOrgId(v); clear('org'); }} placeholder="اختر الوزارة أو الجهة…" />}
          </Field>
          <Field label="المواطن" required error={errors.citizen}>
            {(p) => <Combobox {...p} name="citizen" search={searchCitizens} value={citizenId} onChange={(v) => { setCitizenId(v); clear('citizen'); }} placeholder="ابحث بالاسم أو الرقم القومي…" />}
          </Field>
          <Field label="الموضوع" required error={errors.title}>
            {(p) => <Input {...p} name="title" value={title} onChange={(e) => { setTitle(e.target.value); clear('title'); }} />}
          </Field>
          <Field label="نص الملف" error={errors.text}>
            {(p) => <Textarea {...p} name="text" rows={3} value={text} onChange={(e) => { setText(e.target.value); clear('text'); }} />}
          </Field>
          <DocumentScanInput label="المرفقات (PDF أو صورة)" optionalLabel="أو اكتب النص أعلاه" value={files} onChange={(f) => { setFiles(f); clear('text'); }} capturePrefix={outgoing ? 'صادر' : 'وارد'} />
          <details className="rounded-ui-sm border border-ui-border px-3 py-2" data-testid="new-file-more">
            <summary className="ui-focus min-h-11 cursor-pointer py-2 text-sm font-semibold text-ui-link">خيارات إضافية</summary>
            <div className="grid grid-cols-1 gap-4 pb-2 pt-1 sm:grid-cols-2">
              <Field label="نوع الطلب">{(p) => <Select {...p} value={requestType} onChange={(e) => setRequestType(e.target.value as RequestType)}>{REQUEST_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</Select>}</Field>
              <Field label="الأولوية">{(p) => <Select {...p} value={priority} onChange={(e) => setPriority(e.target.value as RequestPriority)}>{REQUEST_PRIORITIES.map((t) => <option key={t} value={t}>{t}</option>)}</Select>}</Field>
              <div><p className="mb-1.5 text-sm font-semibold text-ui-text">الموعد المستهدف</p><DateInputDMY value={deadline} onChange={setDeadline} /></div>
              <Field label="الموظف المسؤول">{(p) => <Select {...p} value={assignee} onChange={(e) => setAssignee(e.target.value)}><option value="">أنا</option>{active.map((emp) => <option key={emp.uid} value={emp.uid}>{emp.fullName}</option>)}</Select>}</Field>
            </div>
          </details>
          {error && <p role="alert" className="rounded-ui-sm bg-ui-danger-soft p-3 text-sm font-semibold text-ui-danger" data-testid="new-file-error">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2 border-t border-ui-border pt-4">
            <Button size="lg" variant="ghost" onClick={onClose}>إلغاء</Button>
            <Button size="lg" type="submit" loading={saving} disabled={saving} data-testid="new-file-save">حفظ الملف</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
