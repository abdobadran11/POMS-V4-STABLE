import { Button, DataTable, Field, InfoHint, Input, Modal, Select, Tabs, Textarea, type Column } from '../../ui';
import React, { useEffect, useState } from 'react';
import { Download, Eye, Save, Search, Settings, ShieldAlert } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiRequest } from '../../lib/api';
import { Employee, RequestRecord } from '../../types/poms';
import { exportRowsToExcel, formatDateTimeDMY, toIsoDate } from '../../utils/formatters';
import type { ChatMessage } from './ChatContext';
import { DateField } from '../common/DateField';

interface ReviewConversation {
  id: string;
  type: string;
  title: string;
  request_id: string | null;
  created_by_name: string;
  last_message_at: string | null;
  created_at: string;
  message_count: number;
  member_names: string | null;
}

interface ReviewMessage extends ChatMessage {
  conversationTitle?: string;
  conversationType?: string;
}

interface ReviewEdit {
  id: string;
  messageId: string;
  action: string;
  previousBody: string;
  newBody: string;
  actorName: string;
  createdAt: string;
}

interface Props {
  employees: Employee[];
  requests: RequestRecord[];
}

/** Administrative review of work chat. Every view and export is written to the audit log by the server. */
export function ChatReviewView({ employees, requests }: Props) {
  const { hasPermission } = useAuth();
  const canReview = hasPermission('chat.review');
  const canSettings = hasPermission('chat.settings');
  const [tab, setTab] = useState<'review' | 'settings'>(canReview ? 'review' : 'settings');
  if (!canReview && !canSettings) {
    return <div className="bg-ui-surface border border-ui-border rounded-xl p-10 text-center text-sm text-ui-muted">لا تملك صلاحية الوصول لهذا القسم.</div>;
  }
  return (
    <div className="space-y-4" dir="rtl">
      <div className="bg-ui-surface border border-ui-border rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2">
          <ShieldAlert className="w-5 h-5 text-ui-warn shrink-0 mt-0.5" />
          <div>
            <div className="flex items-center gap-1"><h1 className="text-xl font-extrabold text-ui-text">سجل المراسلات</h1><InfoHint title="سجل المراسلات"><p>مراجعة إدارية لمراسلات العمل داخل النظام فقط. يُسجَّل كل اطلاع وتصدير في سجل التدقيق.</p></InfoHint></div>
          </div>
        </div>
        <Tabs<'review' | 'settings'> label="أقسام سجل المراسلات" className="border-b-0" value={tab} onChange={setTab} items={[...(canReview ? [{ id: 'review' as const, label: 'المراجعة', testId: 'tab-review' }] : []), ...(canSettings ? [{ id: 'settings' as const, label: 'إعدادات الدردشة', testId: 'tab-settings' }] : [])]} />
      </div>
      {tab === 'review' ? <Review employees={employees} requests={requests} canExport={hasPermission('chat.export')} /> : <ChatSettingsForm />}
    </div>
  );
}

function Review({ employees, requests, canExport }: Props & { canExport: boolean }) {
  const { showToast } = useToast();
  const [conversations, setConversations] = useState<ReviewConversation[]>([]);
  const [employeeUid, setEmployeeUid] = useState('');
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [requestId, setRequestId] = useState('');
  const [results, setResults] = useState<ReviewMessage[] | null>(null);
  const [open, setOpen] = useState<{ conversation: ReviewConversation; messages: ReviewMessage[]; edits: ReviewEdit[] } | null>(null);

  useEffect(() => {
    void apiRequest<{ conversations: ReviewConversation[] }>(`/api/chat/review/conversations${employeeUid ? `?employeeUid=${employeeUid}` : ''}`)
      .then((r) => setConversations(r.conversations))
      .catch(() => setConversations([]));
  }, [employeeUid]);

  const params = (extra: Record<string, string> = {}) =>
    new URLSearchParams(Object.entries({ q, employeeUid, from, to, requestId, ...extra }).filter(([, v]) => v)).toString();

  const search = async () => {
    try {
      const r = await apiRequest<{ results: ReviewMessage[] }>(`/api/chat/review/search?${params()}`);
      setResults(r.results);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر البحث.', 'error');
    }
  };

  const exportExcel = async (conversationId?: string) => {
    try {
      const r = await apiRequest<{ results: ReviewMessage[] }>(`/api/chat/review/search?${params({ export: '1', ...(conversationId ? { conversationId } : {}) })}`);
      await exportRowsToExcel(
        r.results.map((m) => ({
          'المحادثة': m.conversationTitle || (m.conversationType === 'direct' ? 'فردية' : ''),
          'المرسل': m.senderName,
          'التاريخ': formatDateTimeDMY(m.createdAt),
          'النص': m.body,
          'المرفقات': m.attachments.map((a) => a.fileName).join('، '),
          'الطلب': requests.find((x) => x.id === m.requestId)?.requestNumber || '',
          'معدلة': m.editedAt ? 'نعم' : '',
          'محذوفة': m.deletedAt ? 'نعم' : '',
        })),
        'المراسلات',
        `سجل_المراسلات_${toIsoDate()}.xlsx`
      );
      showToast(`تم تصدير ${r.results.length} رسالة.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر التصدير.', 'error');
    }
  };

  const openConversation = async (c: ReviewConversation) => {
    const r = await apiRequest<{ messages: ReviewMessage[]; edits: ReviewEdit[] }>(`/api/chat/review/conversations/${c.id}`);
    setOpen({ conversation: c, messages: r.messages, edits: r.edits });
  };

  return (
    <div className="space-y-4">
      <div className="bg-ui-surface border border-ui-border rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="كلمة مفتاحية" aria-label="كلمة مفتاحية" className="lg:col-span-2" />
        <Select value={employeeUid} onChange={(e) => setEmployeeUid(e.target.value)} aria-label="الموظف">
          <option value="">كل الموظفين</option>
          {employees.map((e) => <option key={e.uid} value={e.uid}>{e.fullName}</option>)}
        </Select>
        <Select value={requestId} onChange={(e) => setRequestId(e.target.value)} aria-label="الطلب">
          <option value="">كل الطلبات</option>
          {requests.slice(0, 500).map((r) => <option key={r.id} value={r.id}>{r.requestNumber}</option>)}
        </Select>
        <DateField value={from} onChange={(e) => setFrom(e.target.value)} aria-label="من تاريخ" />
        <DateField value={to} onChange={(e) => setTo(e.target.value)} aria-label="إلى تاريخ" />
        <div className="flex gap-2 lg:col-span-6">
          <Button onClick={() => void search()} variant="primary" size="md"><Search className="w-4 h-4" />بحث</Button>
          {canExport && <Button onClick={() => void exportExcel()} variant="secondary" size="md"><Download className="w-4 h-4" />تصدير Excel</Button>}
        </div>
      </div>

      {results && (
        <div className="bg-ui-surface border border-ui-border rounded-xl p-3">
          <p className="text-xs font-bold text-ui-text mb-2">{results.length} رسالة</p>
          <div className="divide-y divide-ui-border max-h-96 overflow-y-auto">
            {results.map((m) => (
              <div key={m.id} className="py-2 text-xs">
                <p className="text-ui-muted">{m.senderName} · {m.conversationTitle || 'محادثة فردية'} · {formatDateTimeDMY(m.createdAt)}{m.deletedAt ? ' · محذوفة' : ''}{m.editedAt ? ' · معدلة' : ''}</p>
                <p className="text-ui-text whitespace-pre-wrap break-words">{m.body || m.attachments.map((a) => a.fileName).join('، ')}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="bg-ui-surface border border-ui-border rounded-xl overflow-hidden">
        <DataTable<ReviewConversation> testId="review-conversations" caption="المحادثات الخاضعة للمراجعة" rows={conversations} rowKey={(c) => c.id} pageSizes={[25, 50, 100]} defaultPageSize={25} empty={<p className="p-6 text-center text-xs text-ui-muted">لا توجد محادثات.</p>} columns={[
          { id: 'title', header: 'المحادثة', cell: (c) => <span className="font-semibold">{c.title || 'محادثة فردية'}</span> },
          { id: 'members', header: 'الأعضاء', cell: (c) => <span className="block max-w-xs truncate text-ui-muted">{c.member_names}</span> },
          { id: 'count', header: 'الرسائل', cell: (c) => c.message_count },
          { id: 'last', header: 'آخر نشاط', cell: (c) => (c.last_message_at ? formatDateTimeDMY(c.last_message_at) : '—') },
          { id: 'act', header: <span className="sr-only">إجراء</span>, label: 'إجراء', cell: (c) => <span className="whitespace-nowrap"><Button onClick={() => void openConversation(c)} variant="secondary" size="sm">عرض</Button>{canExport && <Button onClick={() => void exportExcel(c.id)} variant="secondary" size="sm" className="ms-1">تصدير</Button>}</span> },
        ] as Column<ReviewConversation>[]} />
      </div>

      <Modal open={!!open} onClose={() => setOpen(null)} title={`${open?.conversation.title || 'محادثة فردية'} · ${open?.conversation.member_names ?? ''}`} className="max-w-2xl" testId="review-dialog">
        {open && (
        <div className="divide-y divide-ui-border max-h-[70vh] overflow-y-auto">
          {open.messages.map((m) => {
            const edits = open.edits.filter((e) => e.messageId === m.id);
            return (
              <div key={m.id} className={`py-2 text-xs ${m.deletedAt ? 'bg-ui-danger-soft' : ''}`}>
                <p className="text-ui-muted">{m.senderName} · {formatDateTimeDMY(m.createdAt)}{m.deletedAt ? ' · حُذفت' : ''}</p>
                <p className="text-ui-text whitespace-pre-wrap break-words">{m.body}</p>
                {m.attachments.length > 0 && <p className="text-ui-muted">📎 {m.attachments.map((a) => a.fileName).join('، ')}</p>}
                {edits.map((e) => (
                  <p key={e.id} className="text-[11px] text-ui-warn">{e.action === 'delete' ? 'حذف' : 'تعديل'} بواسطة {e.actorName} · {formatDateTimeDMY(e.createdAt)} — النص السابق: {e.previousBody}</p>
                ))}
              </div>
            );
          })}
        </div>
        )}
      </Modal>
    </div>
  );
}

interface FullSettings {
  enabled: boolean;
  maxAttachmentMb: number;
  allowedExtensions: string[];
  allowVoice: boolean;
  retentionDays: number;
  editWindowMinutes: number;
  editDeletePolicy: 'own_within_window' | 'admins_only' | 'disabled';
  notifyAnnouncements: boolean;
  reviewNotice: string;
}

function ChatSettingsForm() {
  const { showToast } = useToast();
  const [s, setS] = useState<FullSettings | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    void apiRequest<{ settings: FullSettings }>('/api/chat/settings').then((r) => setS(r.settings));
  }, []);
  if (!s) return <p className="text-sm text-ui-muted">جارٍ التحميل...</p>;
  const save = async () => {
    setSaving(true);
    try {
      const r = await apiRequest<{ settings: FullSettings }>('/api/chat/settings', { method: 'PUT', body: JSON.stringify(s) });
      setS(r.settings);
      showToast('تم حفظ إعدادات الدردشة.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر الحفظ.', 'error');
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="bg-ui-surface border border-ui-border rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 gap-3" data-testid="chat-settings-form">
      <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} /> تفعيل الدردشة الداخلية</label>
      <Field label="الحد الأقصى للمرفق (ميجابايت)">{(p) => <Input {...p} type="number" min={1} max={25} value={s.maxAttachmentMb} onChange={(e) => setS({ ...s, maxAttachmentMb: Number(e.target.value) })} />}</Field>
      <Field label="مدة الاحتفاظ بالرسائل (يوم، 0 = دائماً)">{(p) => <Input {...p} type="number" min={0} value={s.retentionDays} onChange={(e) => setS({ ...s, retentionDays: Number(e.target.value) })} />}</Field>
      <Field label="أنواع الملفات المسموحة (مفصولة بفاصلة)" className="sm:col-span-2">{(p) => <Input {...p} value={s.allowedExtensions.join(', ')} onChange={(e) => setS({ ...s, allowedExtensions: e.target.value.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean) })} dir="ltr" />}</Field>
      <Field label="سياسة التعديل والحذف">
        {(p) => (
          <Select {...p} value={s.editDeletePolicy} onChange={(e) => setS({ ...s, editDeletePolicy: e.target.value as FullSettings['editDeletePolicy'] })}>
            <option value="own_within_window">الموظف يعدل/يحذف رسائله خلال المدة المحددة</option>
            <option value="admins_only">المسؤول فقط</option>
            <option value="disabled">غير مسموح</option>
          </Select>
        )}
      </Field>
      <Field label="مدة السماح بالتعديل (دقيقة)">{(p) => <Input {...p} type="number" min={0} value={s.editWindowMinutes} onChange={(e) => setS({ ...s, editWindowMinutes: Number(e.target.value) })} />}</Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s.allowVoice} onChange={(e) => setS({ ...s, allowVoice: e.target.checked })} /> السماح بالرسائل الصوتية</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s.notifyAnnouncements} onChange={(e) => setS({ ...s, notifyAnnouncements: e.target.checked })} /> إشعار الموظفين بالإعلانات</label>
      <Field label="تنبيه المراجعة الإدارية الظاهر للموظفين" className="sm:col-span-2">{(p) => <Textarea {...p} value={s.reviewNotice} onChange={(e) => setS({ ...s, reviewNotice: e.target.value })} rows={2} />}</Field>
      <div className="sm:col-span-2"><Button disabled={saving} onClick={() => void save()} variant="primary" size="md"><Save className="w-4 h-4" />{saving ? 'جارٍ الحفظ...' : 'حفظ الإعدادات'}</Button></div>
    </div>
  );
}
