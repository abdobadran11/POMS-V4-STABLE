import React, { useEffect, useState } from 'react';
import { Send } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { useToast } from '../../context/ToastContext';
import { AppSection, Employee, RequestPriority, REQUEST_PRIORITIES } from '../../types/poms';
import { Button, ConfirmDialog, Field, Input, Modal, Select, Textarea, useDiscardGuard } from '../../ui';

interface SendTaskModalProps {
  isOpen: boolean;
  onClose: () => void;
  employees: Employee[];
  defaultRecipientUid?: string;
  defaultTitle?: string;
  defaultMessage?: string;
  defaultSection?: AppSection;
  defaultRef?: string;
  onSent?: () => Promise<void> | void;
}

const SECTION_OPTIONS: Array<{ value: AppSection; label: string }> = [
  { value: 'requests', label: 'الطلبات والشكاوى (صادر / وارد)' },
  { value: 'citizens', label: 'سجل المواطنين' },
  { value: 'letters', label: 'الخطابات والطباعة' },
  { value: 'archive', label: 'الأرشيف والمجلد المحلي' },
  { value: 'ministries', label: 'الوزارات والجهات' },
  { value: 'reports', label: 'التقارير والتصدير' },
  { value: 'dashboard', label: 'لوحة التحكم' },
];

export function SendTaskModal({
  isOpen,
  onClose,
  employees,
  defaultRecipientUid,
  defaultTitle,
  defaultMessage,
  defaultSection = 'requests',
  defaultRef = '',
  onSent,
}: SendTaskModalProps) {
  const { showToast } = useToast();
  const activeEmployees = employees.filter((e) => e.status === 'active');

  const [recipientUid, setRecipientUid] = useState(defaultRecipientUid || '');
  const [priority, setPriority] = useState<RequestPriority>('عادي');
  const [targetSection, setTargetSection] = useState<AppSection>(defaultSection);
  const [targetRef, setTargetRef] = useState(defaultRef);
  const [title, setTitle] = useState(defaultTitle || '');
  const [message, setMessage] = useState(defaultMessage || '');
  const [sending, setSending] = useState(false);
  // a typed title / message / reference is protected: Esc, the backdrop and «إلغاء» ask before discarding it
  const guard = useDiscardGuard(isOpen && (title !== (defaultTitle || '') || message !== (defaultMessage || '') || targetRef !== defaultRef), sending, onClose);

  useEffect(() => {
    if (!isOpen) return;
    setRecipientUid(defaultRecipientUid || activeEmployees[0]?.uid || '');
    setTitle(defaultTitle || '');
    setMessage(defaultMessage || '');
    setTargetSection(defaultSection);
    setTargetRef(defaultRef);
    setPriority('عادي');
  }, [isOpen, defaultRecipientUid, defaultTitle, defaultMessage, defaultSection, defaultRef]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recipientUid || !title.trim() || !message.trim()) {
      showToast('يرجى اختيار الموظف وكتابة عنوان التكليف وتفاصيل العمل.', 'warning');
      return;
    }
    setSending(true);
    try {
      await apiRequest('/api/notifications/send', {
        method: 'POST',
        body: JSON.stringify({
          recipientUid,
          priority,
          targetSection,
          targetRef: targetRef.trim(),
          title: title.trim(),
          message: message.trim(),
          category: 'direct_task',
        }),
      });
      showToast('تم إرسال الإشعار وتكليف العمل للموظف بنجاح.', 'success');
      if (onSent) await onSent();
      onClose();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر إرسال الإشعار للموظف.', 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <>
    <Modal open={isOpen} onClose={guard.requestClose} title="إرسال تكليف وإشعار عمل لموظف" description="يصل الإشعار فوراً للموظف مع تفاصيل المهمة والقسم المطلوب العمل فيه" className="w-[min(100%-2rem,34rem)]" testId="send-task-dialog"
      footer={<>
        <Button variant="secondary" disabled={sending} onClick={guard.requestClose}>إلغاء</Button>
        <Button type="submit" form="send-task-form" disabled={sending} icon={<Send className="size-3.5" />}>{sending ? 'جارٍ الإرسال...' : 'إرسال الإشعار للموظف'}</Button>
      </>}>
      <form id="send-task-form" onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="الموظف المستلم" required>
            {(p) => (
              <Select {...p} required value={recipientUid} onChange={(e) => setRecipientUid(e.target.value)}>
                <option value="">— اختر الموظف —</option>
                {activeEmployees.map((emp) => <option key={emp.uid} value={emp.uid}>{emp.fullName} ({emp.jobTitle})</option>)}
              </Select>
            )}
          </Field>
          <Field label="الأولوية" required>
            {(p) => <Select {...p} value={priority} onChange={(e) => setPriority(e.target.value as RequestPriority)}>{REQUEST_PRIORITIES.map((pr) => <option key={pr} value={pr}>{pr}</option>)}</Select>}
          </Field>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="القسم المرتبط بالعمل">
            {(p) => <Select {...p} value={targetSection} onChange={(e) => setTargetSection(e.target.value as AppSection)}>{SECTION_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}</Select>}
          </Field>
          <Field label="رقم المرجع / الطلب (اختياري)">
            {(p) => <Input {...p} type="text" value={targetRef} onChange={(e) => setTargetRef(e.target.value)} placeholder="مثال: REQ-2026-00001" className="font-mono-num" />}
          </Field>
        </div>
        <Field label="عنوان التكليف" required>
          {(p) => <Input {...p} type="text" required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="مثال: متابعة شكوى عاجلة لوزارة الصحة" />}
        </Field>
        <Field label="تفاصيل العمل المطلوب من الموظف" required>
          {(p) => <Textarea {...p} required rows={4} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="اشرح للموظف الإجراء المطلوب بالضبط وما يجب متابعته..." />}
        </Field>
      </form>
    </Modal>
    <ConfirmDialog open={guard.asking} onClose={guard.stopAsking} onConfirm={guard.discard} danger title="إغلاق دون إرسال؟" message="لم يُرسل هذا التكليف بعد. إن أغلقتَ النافذة الآن فسيضيع ما كتبتَه." confirmLabel="إغلاق وتجاهل" cancelLabel="متابعة التعبئة" />
    </>
  );
}
