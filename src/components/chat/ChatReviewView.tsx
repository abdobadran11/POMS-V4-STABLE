import React, { useEffect, useState } from 'react';
import { Download, Eye, Save, Search, Settings, ShieldAlert } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiRequest } from '../../lib/api';
import { Employee, RequestRecord } from '../../types/poms';
import { exportRowsToExcel, formatDateTimeDMY, toIsoDate } from '../../utils/formatters';
import type { ChatMessage } from './ChatContext';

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
            <h2 className="text-base font-bold text-ui-link">سجل المراسلات الداخلية</h2>
            <p className="text-xs text-ui-muted">مراجعة إدارية لمراسلات العمل داخل POMS فقط. يُسجَّل كل اطلاع وتصدير في سجل التدقيق.</p>
          </div>
        </div>
        <div className="flex gap-2">
          {canReview && <button type="button" onClick={() => setTab('review')} className={`px-3 py-1.5 rounded-lg text-sm font-semibold cursor-pointer ${tab === 'review' ? 'bg-ui-brand text-ui-on-brand' : 'bg-ui-surface-2'}`}><Eye className="w-4 h-4 inline ml-1" />المراجعة</button>}
          {canSettings && <button type="button" onClick={() => setTab('settings')} className={`px-3 py-1.5 rounded-lg text-sm font-semibold cursor-pointer ${tab === 'settings' ? 'bg-ui-brand text-ui-on-brand' : 'bg-ui-surface-2'}`}><Settings className="w-4 h-4 inline ml-1" />إعدادات الدردشة</button>}
        </div>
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

  const input = 'border border-ui-border-strong rounded-lg px-3 py-2 text-sm bg-ui-surface';
  return (
    <div className="space-y-4">
      <div className="bg-ui-surface border border-ui-border rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="كلمة مفتاحية" className={`${input} lg:col-span-2`} />
        <select value={employeeUid} onChange={(e) => setEmployeeUid(e.target.value)} className={input}>
          <option value="">كل الموظفين</option>
          {employees.map((e) => <option key={e.uid} value={e.uid}>{e.fullName}</option>)}
        </select>
        <select value={requestId} onChange={(e) => setRequestId(e.target.value)} className={input}>
          <option value="">كل الطلبات</option>
          {requests.slice(0, 500).map((r) => <option key={r.id} value={r.id}>{r.requestNumber}</option>)}
        </select>
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={input} aria-label="من تاريخ" />
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={input} aria-label="إلى تاريخ" />
        <div className="flex gap-2 lg:col-span-6">
          <button type="button" onClick={() => void search()} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-ui-brand text-ui-on-brand text-sm font-bold cursor-pointer"><Search className="w-4 h-4" />بحث</button>
          {canExport && <button type="button" onClick={() => void exportExcel()} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-ui-border-strong text-sm font-bold cursor-pointer"><Download className="w-4 h-4" />تصدير Excel</button>}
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

      <div className="bg-ui-surface border border-ui-border rounded-xl overflow-x-auto">
        <table className="w-full text-right text-xs">
          <thead className="bg-ui-surface-2 text-ui-muted"><tr><th className="p-2.5">المحادثة</th><th className="p-2.5">الأعضاء</th><th className="p-2.5">الرسائل</th><th className="p-2.5">آخر نشاط</th><th className="p-2.5"></th></tr></thead>
          <tbody className="divide-y divide-ui-border">
            {conversations.map((c) => (
              <tr key={c.id}>
                <td className="p-2.5 font-semibold">{c.title || 'محادثة فردية'}</td>
                <td className="p-2.5 text-ui-muted max-w-xs truncate">{c.member_names}</td>
                <td className="p-2.5">{c.message_count}</td>
                <td className="p-2.5">{c.last_message_at ? formatDateTimeDMY(c.last_message_at) : '—'}</td>
                <td className="p-2.5 whitespace-nowrap">
                  <button type="button" onClick={() => void openConversation(c)} className="px-2.5 py-1 rounded border border-ui-border-strong font-semibold cursor-pointer">عرض</button>
                  {canExport && <button type="button" onClick={() => void exportExcel(c.id)} className="mr-1 px-2.5 py-1 rounded border border-ui-border-strong font-semibold cursor-pointer">تصدير</button>}
                </td>
              </tr>
            ))}
            {conversations.length === 0 && <tr><td colSpan={5} className="p-6 text-center text-ui-muted">لا توجد محادثات.</td></tr>}
          </tbody>
        </table>
      </div>

      {open && (
        <div className="fixed inset-0 z-[80] bg-ui-overlay flex items-start sm:items-center justify-center p-3 overflow-y-auto">
          <div className="bg-ui-surface rounded-xl w-full max-w-2xl p-4 space-y-3 my-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-ui-link">{open.conversation.title || 'محادثة فردية'} · {open.conversation.member_names}</h3>
              <button type="button" onClick={() => setOpen(null)} className="text-sm cursor-pointer">إغلاق</button>
            </div>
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
          </div>
        </div>
      )}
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
  const input = 'w-full border border-ui-border-strong rounded-lg px-3 py-2 text-sm bg-ui-surface';
  return (
    <div className="bg-ui-surface border border-ui-border rounded-xl p-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
      <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={s.enabled} onChange={(e) => setS({ ...s, enabled: e.target.checked })} /> تفعيل الدردشة الداخلية</label>
      <div><label className="block text-xs font-semibold mb-1">الحد الأقصى للمرفق (ميجابايت)</label><input type="number" min={1} max={25} value={s.maxAttachmentMb} onChange={(e) => setS({ ...s, maxAttachmentMb: Number(e.target.value) })} className={input} /></div>
      <div><label className="block text-xs font-semibold mb-1">مدة الاحتفاظ بالرسائل (يوم، 0 = دائماً)</label><input type="number" min={0} value={s.retentionDays} onChange={(e) => setS({ ...s, retentionDays: Number(e.target.value) })} className={input} /></div>
      <div className="sm:col-span-2"><label className="block text-xs font-semibold mb-1">أنواع الملفات المسموحة (مفصولة بفاصلة)</label><input value={s.allowedExtensions.join(', ')} onChange={(e) => setS({ ...s, allowedExtensions: e.target.value.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean) })} className={input} dir="ltr" /></div>
      <div>
        <label className="block text-xs font-semibold mb-1">سياسة التعديل والحذف</label>
        <select value={s.editDeletePolicy} onChange={(e) => setS({ ...s, editDeletePolicy: e.target.value as FullSettings['editDeletePolicy'] })} className={input}>
          <option value="own_within_window">الموظف يعدل/يحذف رسائله خلال المدة المحددة</option>
          <option value="admins_only">المسؤول فقط</option>
          <option value="disabled">غير مسموح</option>
        </select>
      </div>
      <div><label className="block text-xs font-semibold mb-1">مدة السماح بالتعديل (دقيقة)</label><input type="number" min={0} value={s.editWindowMinutes} onChange={(e) => setS({ ...s, editWindowMinutes: Number(e.target.value) })} className={input} /></div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s.allowVoice} onChange={(e) => setS({ ...s, allowVoice: e.target.checked })} /> السماح بالرسائل الصوتية</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={s.notifyAnnouncements} onChange={(e) => setS({ ...s, notifyAnnouncements: e.target.checked })} /> إشعار الموظفين بالإعلانات</label>
      <div className="sm:col-span-2"><label className="block text-xs font-semibold mb-1">تنبيه المراجعة الإدارية الظاهر للموظفين</label><textarea value={s.reviewNotice} onChange={(e) => setS({ ...s, reviewNotice: e.target.value })} rows={2} className={input} /></div>
      <div className="sm:col-span-2"><button type="button" disabled={saving} onClick={() => void save()} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-ui-brand text-ui-on-brand text-sm font-bold disabled:opacity-60 cursor-pointer"><Save className="w-4 h-4" />{saving ? 'جارٍ الحفظ...' : 'حفظ الإعدادات'}</button></div>
    </div>
  );
}
