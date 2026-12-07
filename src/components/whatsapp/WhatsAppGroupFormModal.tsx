import React, { useMemo, useState } from 'react';
import { Save } from 'lucide-react';
import { Button, ConfirmDialog, Field, Input, Modal, Select, Textarea, useDirty, useDiscardGuard } from '../../ui';
import { useToast } from '../../context/ToastContext';
import { apiRequest } from '../../lib/api';
import {
  Ministry,
  REQUEST_TYPES,
  WHATSAPP_GROUP_TYPE_LABELS,
  WhatsAppGroup,
  WhatsAppGroupType,
} from '../../types/poms';
import { formatDateTimeDMY } from '../../utils/formatters';

export interface WhatsAppGroupPrefill {
  groupType?: WhatsAppGroupType;
  ministryId?: string;
  entityName?: string;
}

interface WhatsAppGroupFormModalProps {
  ministries: Ministry[];
  prefill?: WhatsAppGroupPrefill;
  editing?: WhatsAppGroup;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

// Mirrors the server rule: official invite links (chat.whatsapp.com/<code>) or wa.me/<number> only.
export function isOfficialWhatsAppLink(value: string): boolean {
  try {
    const u = new URL(value.trim());
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
    const host = u.hostname.toLowerCase();
    if (host === 'chat.whatsapp.com') return /^\/(invite\/)?[A-Za-z0-9]{10,40}\/?$/.test(u.pathname);
    if (host === 'wa.me') return /^\/\d{8,15}\/?$/.test(u.pathname);
    return false;
  } catch {
    return false;
  }
}

const TYPES_WITHOUT_TARGET: WhatsAppGroupType[] = ['request_type', 'default'];

export function WhatsAppGroupFormModal({ ministries, prefill, editing, onClose, onSaved }: WhatsAppGroupFormModalProps) {
  const { showToast } = useToast();
  const [name, setName] = useState(() => {
    if (editing) return editing.name;
    const m = ministries.find((x) => x.id === prefill?.ministryId);
    return m ? `مجموعة ${m.name}` : '';
  });
  const [groupType, setGroupType] = useState<WhatsAppGroupType>(editing?.groupType || prefill?.groupType || 'ministry');
  const [ministryId, setMinistryId] = useState(editing?.ministryId || prefill?.ministryId || '');
  const [entityName, setEntityName] = useState(
    editing && !editing.ministryId ? editing.entityName : prefill?.entityName || ''
  );
  const [purpose, setPurpose] = useState(editing?.purpose || '');
  const [requestType, setRequestType] = useState(editing?.requestType || '');
  const [description, setDescription] = useState(editing?.description || '');
  const [inviteUrl, setInviteUrl] = useState(editing?.inviteUrl || '');
  const [notes, setNotes] = useState(editing?.notes || '');
  const [isActive, setIsActive] = useState(editing ? editing.isActive : true);
  const [isDefault, setIsDefault] = useState(editing ? editing.isDefault : false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // typed work is protected: Esc and «إلغاء» ask before discarding a changed form
  const guard = useDiscardGuard(useDirty(true, [name, groupType, ministryId, entityName, purpose, requestType, description, inviteUrl, notes, isActive, isDefault]), saving, onClose);

  const sortedMinistries = useMemo(
    () => [...ministries].sort((a, b) => a.name.localeCompare(b.name, 'ar')),
    [ministries]
  );
  const needsTarget = !TYPES_WITHOUT_TARGET.includes(groupType);
  const linkLooksValid = !inviteUrl || isOfficialWhatsAppLink(inviteUrl);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!name.trim()) {
      setError('اسم المجموعة مطلوب.');
      return;
    }
    if (!isOfficialWhatsAppLink(inviteUrl)) {
      setError('رابط المجموعة غير صالح. انسخ رابط الدعوة الرسمي من واتساب (يبدأ بـ https://chat.whatsapp.com/).');
      return;
    }
    if (groupType === 'ministry' && !ministryId) {
      setError('اختر الوزارة المرتبطة بالمجموعة.');
      return;
    }
    if (needsTarget && groupType !== 'ministry' && !ministryId && !entityName.trim()) {
      setError('اختر جهة من القائمة أو اكتب اسم الجهة.');
      return;
    }
    if (groupType === 'request_type' && !requestType) {
      setError('اختر نوع الطلب المرتبط بالمجموعة.');
      return;
    }
    setSaving(true);
    try {
      const body = JSON.stringify({
        name,
        groupType,
        ministryId: needsTarget && ministryId ? ministryId : null,
        entityName: needsTarget && !ministryId ? entityName : '',
        purpose,
        requestType,
        description,
        inviteUrl: inviteUrl.trim(),
        isActive,
        isDefault: needsTarget ? isDefault : false,
        notes,
      });
      if (editing) {
        await apiRequest(`/api/whatsapp-groups/${editing.id}`, { method: 'PUT', body });
        showToast('تم حفظ تعديلات المجموعة.', 'success');
      } else {
        await apiRequest('/api/whatsapp-groups', { method: 'POST', body });
        showToast('تمت إضافة مجموعة واتساب.', 'success');
      }
      onClose(); // close first: the refresh must not leave the page inert behind the dialog
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ المجموعة.');
    } finally {
      setSaving(false);
    }
  };

  const linkError = linkLooksValid ? undefined : 'الرابط غير صالح. يُقبل فقط رابط دعوة واتساب الرسمي.';
  return (
    <>
    <Modal open onClose={guard.requestClose} title={editing ? 'تعديل مجموعة واتساب' : 'إضافة مجموعة واتساب'} className="max-w-2xl" dismissOnBackdrop={false}>
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="اسم المجموعة" required>{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} />}</Field>
          <Field label="نوع المجموعة" required>
            {(p) => (
              <Select {...p} value={groupType} onChange={(e) => setGroupType(e.target.value as WhatsAppGroupType)}>
                {(Object.keys(WHATSAPP_GROUP_TYPE_LABELS) as WhatsAppGroupType[]).map((t) => (<option key={t} value={t}>{WHATSAPP_GROUP_TYPE_LABELS[t]}</option>))}
              </Select>
            )}
          </Field>

          {needsTarget && (
            <>
              <Field label={groupType === 'ministry' ? 'الوزارة' : 'الوزارة أو الجهة (من القائمة)'} required={groupType === 'ministry'}>
                {(p) => (
                  <Select
                    {...p}
                    value={ministryId}
                    onChange={(e) => {
                      setMinistryId(e.target.value);
                      const m = ministries.find((x) => x.id === e.target.value);
                      if (m && !name) setName(`مجموعة ${m.name}`);
                    }}
                  >
                    <option value="">{groupType === 'ministry' ? 'اختر الوزارة...' : 'بدون (اكتب اسم الجهة)'}</option>
                    {sortedMinistries.map((m) => (<option key={m.id} value={m.id}>{m.name}{m.isActive ? '' : ' (غير نشطة)'}</option>))}
                  </Select>
                )}
              </Field>
              {groupType !== 'ministry' && !ministryId ? (
                <Field label="اسم الجهة" required>{(p) => <Input {...p} value={entityName} onChange={(e) => setEntityName(e.target.value)} placeholder="مثال: مديرية الصحة بالقاهرة" maxLength={160} />}</Field>
              ) : (
                <div className="hidden sm:block" />
              )}
            </>
          )}

          <Field label="الغرض من المجموعة">{(p) => <Input {...p} value={purpose} onChange={(e) => setPurpose(e.target.value)} placeholder="مثال: متابعة طلبات العلاج" maxLength={120} />}</Field>
          <Field label={groupType === 'request_type' ? 'نوع الطلب' : 'تخصيص لنوع طلب (اختياري)'} required={groupType === 'request_type'}>
            {(p) => (
              <Select {...p} value={requestType} onChange={(e) => setRequestType(e.target.value)}>
                <option value="">كل أنواع الطلبات</option>
                {REQUEST_TYPES.map((t) => (<option key={t} value={t}>{t}</option>))}
              </Select>
            )}
          </Field>

          <Field label="رابط دعوة مجموعة واتساب" required className="sm:col-span-2" error={linkError} hint="من واتساب: معلومات المجموعة ← دعوة عبر رابط ← نسخ الرابط.">
            {(p) => <Input {...p} value={inviteUrl} onChange={(e) => setInviteUrl(e.target.value)} className="font-mono-num" placeholder="https://chat.whatsapp.com/XXXXXXXXXXXXXXXX" dir="ltr" autoComplete="off" invalid={!linkLooksValid} />}
          </Field>

          <Field label="وصف المجموعة" className="sm:col-span-2">{(p) => <Textarea {...p} value={description} onChange={(e) => setDescription(e.target.value)} rows={2} maxLength={1000} />}</Field>
          <Field label="ملاحظات" className="sm:col-span-2">{(p) => <Input {...p} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />}</Field>

          <label className="flex items-center gap-2 text-sm text-ui-text">
            <input type="checkbox" className="size-4 accent-[var(--ui-brand)]" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
            المجموعة نشطة
          </label>
          {needsTarget && (
            <label className="flex items-center gap-2 text-sm text-ui-text">
              <input type="checkbox" className="size-4 accent-[var(--ui-brand)]" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />
              المجموعة الافتراضية لهذه الجهة
            </label>
          )}
        </div>

        {editing && (
          <p className="text-[11px] text-ui-muted">
            أُضيفت بواسطة {editing.createdByName || '—'} في {editing.createdAt ? formatDateTimeDMY(editing.createdAt) : '—'}
            {' · '}آخر تعديل {editing.updatedAt ? formatDateTimeDMY(editing.updatedAt) : '—'}
            {editing.updatedByName ? ` بواسطة ${editing.updatedByName}` : ''}
          </p>
        )}
        {error && <p role="alert" className="rounded-ui-md border border-ui-danger bg-ui-danger-soft p-2 text-xs text-ui-danger">{error}</p>}

        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" disabled={saving} onClick={guard.requestClose}>إلغاء</Button>
          <Button type="submit" loading={saving} icon={<Save className="size-4" aria-hidden="true" />}>{saving ? 'جارٍ الحفظ...' : 'حفظ المجموعة'}</Button>
        </div>
      </form>
    </Modal>
    <ConfirmDialog open={guard.asking} onClose={guard.stopAsking} onConfirm={guard.discard} danger title="إغلاق دون حفظ؟" message="لم تُحفظ بيانات هذه المجموعة بعد. إن أغلقتَ النافذة الآن فستضيع التعديلات." confirmLabel="إغلاق وتجاهل" cancelLabel="متابعة التعبئة" />
    </>
  );
}
