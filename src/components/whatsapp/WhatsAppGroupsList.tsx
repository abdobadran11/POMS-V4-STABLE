import React, { useState } from 'react';
import { ExternalLink, Pencil, Star, Trash2 } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { apiRequest } from '../../lib/api';
import { WHATSAPP_GROUP_TYPE_LABELS, WhatsAppGroup } from '../../types/poms';
import { formatDateTimeDMY } from '../../utils/formatters';
import { useWhatsApp } from './WhatsAppContext';
import { openWhatsAppLink } from './whatsappUtils';
import { Badge, Button, ConfirmDialog, IconButton } from '../../ui';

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
    return <p className="py-6 text-center text-xs text-ui-muted">{emptyText || 'لا توجد مجموعات.'}</p>;
  }

  return (
    <>
      <div className="divide-y divide-ui-border rounded-ui-md border border-ui-border bg-ui-surface">
        {groups.map((g) => (
          <div key={g.id} className="flex flex-col justify-between gap-2 p-3 lg:flex-row lg:items-center">
            <div className="min-w-0 space-y-0.5">
              <p className="flex flex-wrap items-center gap-1.5 text-sm font-bold text-ui-text">
                {g.name}
                {g.isDefault && <Badge tone="warn" icon={Star}>افتراضية</Badge>}
                <Badge tone={g.isActive ? 'success' : 'neutral'}>{g.isActive ? 'نشطة' : 'غير نشطة'}</Badge>
              </p>
              <p className="text-xs text-ui-muted">
                {WHATSAPP_GROUP_TYPE_LABELS[g.groupType] || g.groupType}
                {!hideTarget && g.entityName ? ` · ${g.entityName}` : ''}
                {g.purpose ? ` · ${g.purpose}` : ''}
                {g.requestType ? ` · طلبات ${g.requestType}` : ''}
              </p>
              {g.description && <p className="text-[11px] text-ui-muted">{g.description}</p>}
              <p className="text-[10px] text-ui-muted">
                أضافها {g.createdByName || '—'} · {g.createdAt ? formatDateTimeDMY(g.createdAt) : '—'}
                {g.updatedAt ? ` · آخر تعديل ${formatDateTimeDMY(g.updatedAt)}` : ''}
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              {perms.canOpen && g.inviteUrl && (
                <Button size="sm" variant="secondary" icon={<ExternalLink className="size-3.5" aria-hidden="true" />} onClick={() => testOpen(g)} title="فتح المجموعة واختبار الرابط">فتح</Button>
              )}
              {perms.canEdit && (
                <>
                  {!g.isDefault && g.groupType !== 'request_type' && g.groupType !== 'default' && (
                    <Button size="sm" variant="secondary" icon={<Star className="size-3.5" aria-hidden="true" />} disabled={busyId === g.id} onClick={() => void update(g, { isDefault: true }, 'تم تعيين المجموعة افتراضية لهذه الجهة.')}>افتراضية</Button>
                  )}
                  <Button size="sm" variant="secondary" disabled={busyId === g.id} onClick={() => void update(g, { isActive: !g.isActive }, g.isActive ? 'تم تعطيل المجموعة.' : 'تم تفعيل المجموعة.')}>{g.isActive ? 'تعطيل' : 'تفعيل'}</Button>
                  <IconButton label="تعديل" size="sm" variant="secondary" onClick={() => openGroupForm(undefined, g)}><Pencil className="size-4" aria-hidden="true" /></IconButton>
                </>
              )}
              {perms.canDelete && <IconButton label="حذف" size="sm" variant="danger" onClick={() => setDeleteTarget(g)}><Trash2 className="size-4" aria-hidden="true" /></IconButton>}
            </div>
          </div>
        ))}
      </div>

      <ConfirmDialog
        open={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void confirmDelete()}
        title={deleteTarget ? `حذف مجموعة «${deleteTarget.name}»؟` : ''}
        message="ستختفي المجموعة من النظام. المجموعة نفسها على واتساب لن تتأثر."
        confirmLabel="حذف"
        danger
      />
    </>
  );
}
