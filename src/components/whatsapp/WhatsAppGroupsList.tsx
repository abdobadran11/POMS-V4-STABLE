import React, { useState } from 'react';
import { ExternalLink, Pencil, Star, Trash2 } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { apiRequest } from '../../lib/api';
import { WHATSAPP_GROUP_TYPE_LABELS, WhatsAppGroup } from '../../types/poms';
import { formatDateTimeDMY } from '../../utils/formatters';
import { useWhatsApp } from './WhatsAppContext';
import { openWhatsAppLink } from './whatsappUtils';

interface WhatsAppGroupsListProps {
  groups: WhatsAppGroup[];
  emptyText?: string;
  /** Hide the ministry column (used inside a ministry's own page). */
  hideTarget?: boolean;
  context: string;
}

function groupPayload(g: WhatsAppGroup, overrides: Partial<WhatsAppGroup>) {
  const merged = { ...g, ...overrides };
  return JSON.stringify({
    name: merged.name,
    groupType: merged.groupType,
    ministryId: merged.ministryId || null,
    entityName: merged.ministryId ? '' : merged.entityName,
    purpose: merged.purpose,
    requestType: merged.requestType,
    description: merged.description,
    inviteUrl: merged.inviteUrl,
    isActive: merged.isActive,
    isDefault: merged.isDefault,
    notes: merged.notes || '',
  });
}

export function WhatsAppGroupsList({ groups, emptyText, hideTarget, context }: WhatsAppGroupsListProps) {
  const { showToast } = useToast();
  const { perms, refresh, openGroupForm, logEvent } = useWhatsApp();
  const [deleteTarget, setDeleteTarget] = useState<WhatsAppGroup | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const update = async (g: WhatsAppGroup, overrides: Partial<WhatsAppGroup>, okMessage: string) => {
    setBusyId(g.id);
    try {
      await apiRequest(`/api/whatsapp-groups/${g.id}`, { method: 'PUT', body: groupPayload(g, overrides) });
      showToast(okMessage, 'success');
      await refresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر تحديث المجموعة.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/api/whatsapp-groups/${deleteTarget.id}`, { method: 'DELETE' });
      showToast('تم حذف المجموعة.', 'success');
      setDeleteTarget(null);
      await refresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر حذف المجموعة.', 'error');
    }
  };

  const testOpen = (g: WhatsAppGroup) => {
    openWhatsAppLink(g.inviteUrl);
    logEvent({ action: 'open', groupId: g.id, ministryId: g.ministryId || undefined, context });
  };

  if (groups.length === 0) {
    return <p className="text-xs text-slate-500 py-6 text-center">{emptyText || 'لا توجد مجموعات.'}</p>;
  }

  return (
    <>
      <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg bg-white">
        {groups.map((g) => (
          <div key={g.id} className="p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2">
            <div className="min-w-0 space-y-0.5">
              <p className="text-sm font-bold text-slate-900 flex flex-wrap items-center gap-1.5">
                {g.name}
                {g.isDefault && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-full px-1.5">
                    <Star className="w-3 h-3" /> افتراضية
                  </span>
                )}
                <span
                  className={`text-[10px] font-semibold rounded-full px-1.5 border ${
                    g.isActive ? 'text-emerald-700 bg-emerald-50 border-emerald-200' : 'text-slate-500 bg-slate-100 border-slate-200'
                  }`}
                >
                  {g.isActive ? 'نشطة' : 'غير نشطة'}
                </span>
              </p>
              <p className="text-xs text-slate-600">
                {WHATSAPP_GROUP_TYPE_LABELS[g.groupType] || g.groupType}
                {!hideTarget && g.entityName ? ` · ${g.entityName}` : ''}
                {g.purpose ? ` · ${g.purpose}` : ''}
                {g.requestType ? ` · طلبات ${g.requestType}` : ''}
              </p>
              {g.description && <p className="text-[11px] text-slate-500">{g.description}</p>}
              <p className="text-[10px] text-slate-400">
                أضافها {g.createdByName || '—'} · {g.createdAt ? formatDateTimeDMY(g.createdAt) : '—'}
                {g.updatedAt ? ` · آخر تعديل ${formatDateTimeDMY(g.updatedAt)}` : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {perms.canOpen && g.inviteUrl && (
                <button
                  type="button"
                  onClick={() => testOpen(g)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-[#128C7E] text-[#0E6F64] text-xs font-semibold hover:bg-emerald-50 cursor-pointer"
                  title="فتح المجموعة واختبار الرابط"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  فتح
                </button>
              )}
              {perms.canEdit && (
                <>
                  {!g.isDefault && g.groupType !== 'request_type' && g.groupType !== 'default' && (
                    <button
                      type="button"
                      disabled={busyId === g.id}
                      onClick={() => void update(g, { isDefault: true }, 'تم تعيين المجموعة افتراضية لهذه الجهة.')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-amber-300 text-amber-800 text-xs font-semibold hover:bg-amber-50 cursor-pointer disabled:opacity-50"
                    >
                      <Star className="w-3.5 h-3.5" />
                      افتراضية
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyId === g.id}
                    onClick={() =>
                      void update(g, { isActive: !g.isActive }, g.isActive ? 'تم تعطيل المجموعة.' : 'تم تفعيل المجموعة.')
                    }
                    className="px-2.5 py-1.5 rounded border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-50 cursor-pointer disabled:opacity-50"
                  >
                    {g.isActive ? 'تعطيل' : 'تفعيل'}
                  </button>
                  <button
                    type="button"
                    onClick={() => openGroupForm(undefined, g)}
                    className="p-1.5 rounded border border-slate-300 text-slate-600 hover:bg-slate-50 cursor-pointer"
                    title="تعديل"
                    aria-label="تعديل"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                </>
              )}
              {perms.canDelete && (
                <button
                  type="button"
                  onClick={() => setDeleteTarget(g)}
                  className="p-1.5 rounded border border-red-200 text-red-600 hover:bg-red-50 cursor-pointer"
                  title="حذف"
                  aria-label="حذف"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {deleteTarget && (
        <div className="fixed inset-0 z-[70] bg-slate-900/55 flex items-center justify-center p-4" dir="rtl">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-5 space-y-4 text-right">
            <h3 className="text-sm font-bold text-slate-900">حذف مجموعة «{deleteTarget.name}»؟</h3>
            <p className="text-xs text-slate-600">ستختفي المجموعة من النظام. المجموعة نفسها على واتساب لن تتأثر.</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setDeleteTarget(null)} className="px-3 py-2 rounded-lg border border-slate-300 text-sm cursor-pointer">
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
    </>
  );
}
