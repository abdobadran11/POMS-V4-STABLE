import React, { useMemo, useState } from 'react';
import { ExternalLink, Pencil, Plus, Trash2, Users, X } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { apiRequest } from '../../lib/api';
import { Ministry, REQUEST_TYPES, WhatsAppGroup, WhatsAppGroupType } from '../../types/poms';

interface WhatsAppGroupsManagerProps {
  groups: WhatsAppGroup[];
  ministries: Ministry[];
  onRefresh: () => Promise<void>;
}

interface GroupForm {
  name: string;
  groupType: WhatsAppGroupType;
  ministryId: string;
  entityName: string;
  /** Request type the group is limited to; 'general' = all types. */
  purpose: string;
  inviteUrl: string;
  isActive: boolean;
  notes: string;
}

const EMPTY_FORM: GroupForm = {
  name: '',
  groupType: 'ministry',
  ministryId: '',
  entityName: '',
  purpose: 'general',
  inviteUrl: '',
  isActive: true,
  notes: '',
};

export function WhatsAppGroupsManager({ groups, ministries, onRefresh }: WhatsAppGroupsManagerProps) {
  const { showToast } = useToast();
  const [form, setForm] = useState<GroupForm>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<WhatsAppGroup | null>(null);

  const activeMinistries = useMemo(
    () => ministries.filter((m) => m.isActive).sort((a, b) => a.name.localeCompare(b.name, 'ar')),
    [ministries]
  );
  const ministryName = (id?: string | null) => ministries.find((m) => m.id === id)?.name || '';
  const ministriesWithoutGroup = activeMinistries.filter(
    (m) => !groups.some((g) => g.isActive && g.ministryId === m.id)
  ).length;

  const resetForm = () => {
    setForm(EMPTY_FORM);
    setEditingId(null);
  };

  const startEdit = (g: WhatsAppGroup) => {
    setEditingId(g.id);
    setForm({
      name: g.name,
      groupType: g.groupType,
      ministryId: g.ministryId || '',
      entityName: g.groupType === 'entity' ? g.entityName : '',
      purpose: g.purpose || 'general',
      inviteUrl: g.inviteUrl,
      isActive: g.isActive,
      notes: g.notes || '',
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const body = JSON.stringify({
        name: form.name,
        groupType: form.groupType,
        ministryId: form.groupType === 'ministry' ? form.ministryId : null,
        entityName: form.groupType === 'entity' ? form.entityName : '',
        purpose: form.groupType === 'ministry' || form.groupType === 'request_type' ? form.purpose : 'general',
        inviteUrl: form.inviteUrl,
        isActive: form.isActive,
        notes: form.notes,
      });
      if (editingId) {
        await apiRequest(`/api/whatsapp-groups/${editingId}`, { method: 'PUT', body });
        showToast('تم تحديث جروب الواتساب.', 'success');
      } else {
        await apiRequest('/api/whatsapp-groups', { method: 'POST', body });
        showToast('تمت إضافة جروب الواتساب.', 'success');
      }
      resetForm();
      await onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر حفظ الجروب.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (g: WhatsAppGroup) => {
    try {
      await apiRequest(`/api/whatsapp-groups/${g.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: g.name,
          groupType: g.groupType,
          ministryId: g.ministryId || null,
          entityName: g.entityName,
          purpose: g.purpose || 'general',
          inviteUrl: g.inviteUrl,
          isActive: !g.isActive,
          notes: g.notes || '',
        }),
      });
      await onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر تحديث الجروب.', 'error');
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/api/whatsapp-groups/${deleteTarget.id}`, { method: 'DELETE' });
      showToast('تم حذف الجروب.', 'success');
      if (editingId === deleteTarget.id) resetForm();
      setDeleteTarget(null);
      await onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر حذف الجروب.', 'error');
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <div className="flex items-center gap-2">
          <Users className="w-5 h-5 text-teal-700" />
          <div>
            <h2 className="text-base font-bold text-[#0F2C59]">مجموعات واتساب الوزارات والجهات</h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              اربط كل وزارة (أو نوع طلب) بجروب الواتساب الخاص بها. زر «جروب» بجوار واتساب المواطن يفتح الجروب الصحيح تلقائياً.
            </p>
          </div>
        </div>
        {ministriesWithoutGroup > 0 && (
          <span className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-full px-3 py-1 whitespace-nowrap">
            {ministriesWithoutGroup} وزارة بدون جروب
          </span>
        )}
      </div>

      <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
        <div className="space-y-1">
          <label className="text-xs font-semibold text-slate-700">نوع الجروب</label>
          <select
            value={form.groupType}
            onChange={(e) => setForm({ ...form, groupType: e.target.value as WhatsAppGroupType })}
            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
          >
            <option value="ministry">جروب وزارة</option>
            <option value="request_type">جروب نوع طلب (لكل الوزارات)</option>
            <option value="default">الجروب الافتراضي (لما مفيش جروب مخصص)</option>
            <option value="entity">جروب جهة أخرى</option>
          </select>
        </div>
        {form.groupType === 'ministry' ? (
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">الوزارة</label>
            <select
              value={form.ministryId}
              onChange={(e) => {
                const name = ministryName(e.target.value);
                setForm({ ...form, ministryId: e.target.value, name: form.name || (name ? `جروب ${name}` : '') });
              }}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
              required
            >
              <option value="">اختر الوزارة...</option>
              {activeMinistries.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <select
              value={form.purpose}
              onChange={(e) => setForm({ ...form, purpose: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-xs bg-white mt-1.5"
              title="لو الوزارة ليها أكتر من جروب حسب نوع الطلب"
            >
              <option value="general">كل أنواع الطلبات</option>
              {REQUEST_TYPES.map((t) => (
                <option key={t} value={t}>
                  طلبات {t} فقط
                </option>
              ))}
            </select>
          </div>
        ) : form.groupType === 'request_type' ? (
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">نوع الطلب</label>
            <select
              value={form.purpose === 'general' ? '' : form.purpose}
              onChange={(e) =>
                setForm({ ...form, purpose: e.target.value || 'general', name: form.name || `جروب ${e.target.value}` })
              }
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
              required
            >
              <option value="">اختر نوع الطلب...</option>
              {REQUEST_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
        ) : form.groupType === 'default' ? (
          <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-2.5">
            يُفتح هذا الجروب لأي طلب ليس لوزارته أو لنوعه جروب مخصص.
          </p>
        ) : (
          <div className="space-y-1">
            <label className="text-xs font-semibold text-slate-700">اسم الجهة</label>
            <input
              value={form.entityName}
              onChange={(e) => setForm({ ...form, entityName: e.target.value })}
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
              placeholder="مثال: مديرية الصحة بالقاهرة"
              required
            />
          </div>
        )}
        <div className="space-y-1">
          <label className="text-xs font-semibold text-slate-700">اسم الجروب</label>
          <input
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
            placeholder="مثال: متابعة طلبات وزارة الصحة"
            required
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-semibold text-slate-700">رابط الجروب</label>
          <input
            value={form.inviteUrl}
            onChange={(e) => setForm({ ...form, inviteUrl: e.target.value })}
            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm font-mono-num"
            placeholder="https://chat.whatsapp.com/..."
            dir="ltr"
            required
          />
        </div>
        <div className="space-y-1 sm:col-span-2">
          <label className="text-xs font-semibold text-slate-700">ملاحظات (اختياري)</label>
          <input
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
          />
        </div>
        <div className="sm:col-span-2 flex flex-wrap items-center gap-2">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-sm font-bold cursor-pointer"
          >
            {editingId ? <Pencil className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            {editingId ? 'حفظ التعديل' : 'إضافة الجروب'}
          </button>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-300 text-slate-700 text-sm cursor-pointer"
            >
              <X className="w-4 h-4" />
              إلغاء
            </button>
          )}
          <p className="text-[11px] text-slate-500">
            رابط الجروب من واتساب: افتح الجروب ← معلومات الجروب ← دعوة عبر رابط ← نسخ الرابط.
          </p>
        </div>
      </form>

      {groups.length === 0 ? (
        <p className="text-xs text-slate-500 py-6 text-center">لا توجد مجموعات واتساب مضافة بعد.</p>
      ) : (
        <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
          {groups.map((g) => (
            <div key={g.id} className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900">
                  {g.name}
                  {!g.isActive && <span className="text-[11px] text-slate-400 font-normal"> · معطل</span>}
                </p>
                <p className="text-xs text-slate-600">
                  {g.groupType === 'ministry'
                    ? `${ministryName(g.ministryId) || g.entityName}${g.purpose && g.purpose !== 'general' ? ` · طلبات ${g.purpose}` : ''}`
                    : g.groupType === 'request_type'
                      ? `كل الوزارات · طلبات ${g.purpose}`
                      : g.groupType === 'default'
                        ? 'الجروب الافتراضي'
                        : g.entityName}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <a
                  href={g.inviteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="p-1.5 rounded border border-slate-300 text-slate-600 hover:bg-slate-50"
                  title="فتح الجروب"
                >
                  <ExternalLink className="w-4 h-4" />
                </a>
                <button
                  type="button"
                  onClick={() => void toggleActive(g)}
                  className={`px-2.5 py-1.5 rounded text-[11px] font-semibold cursor-pointer ${
                    g.isActive ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-500 border border-slate-200'
                  }`}
                >
                  {g.isActive ? 'نشط' : 'معطل'}
                </button>
                <button
                  type="button"
                  onClick={() => startEdit(g)}
                  className="p-1.5 rounded border border-slate-300 text-slate-600 hover:bg-slate-50 cursor-pointer"
                  title="تعديل"
                >
                  <Pencil className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(g)}
                  className="p-1.5 rounded border border-red-200 text-red-600 hover:bg-red-50 cursor-pointer"
                  title="حذف"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-5 space-y-4">
            <h3 className="text-sm font-bold text-slate-900">حذف جروب «{deleteTarget.name}»؟</h3>
            <p className="text-xs text-slate-600">
              سيختفي زر هذا الجروب من الطلبات. الجروب نفسه على واتساب لن يتأثر.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3 py-2 rounded-lg border border-slate-300 text-sm cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => void confirmDelete()}
                className="px-3 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-bold cursor-pointer"
              >
                حذف
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
