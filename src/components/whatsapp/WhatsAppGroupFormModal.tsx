import React, { useMemo, useState } from 'react';
import { Save, X } from 'lucide-react';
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

  const sortedMinistries = useMemo(
    () => [...ministries].sort((a, b) => a.name.localeCompare(b.name, 'ar')),
    [ministries]
  );
  const needsTarget = !TYPES_WITHOUT_TARGET.includes(groupType);
  const linkLooksValid = !inviteUrl || isOfficialWhatsAppLink(inviteUrl);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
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
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر حفظ المجموعة.');
    } finally {
      setSaving(false);
    }
  };

  const input = 'w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#128C7E]';
  const label = 'block text-xs font-semibold text-slate-700 mb-1';

  return (
    <div className="fixed inset-0 z-[70] bg-slate-900/55 flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto" dir="rtl">
      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl p-4 sm:p-6 space-y-4 text-right my-4">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <h3 className="text-base font-bold text-[#0F2C59]">{editing ? 'تعديل مجموعة واتساب' : 'إضافة مجموعة واتساب'}</h3>
          <button type="button" onClick={onClose} className="p-1.5 rounded hover:bg-slate-100 text-slate-500 cursor-pointer" aria-label="إغلاق">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={label}>اسم المجموعة *</label>
            <input value={name} onChange={(e) => setName(e.target.value)} className={input} required maxLength={120} />
          </div>
          <div>
            <label className={label}>نوع المجموعة *</label>
            <select value={groupType} onChange={(e) => setGroupType(e.target.value as WhatsAppGroupType)} className={input}>
              {(Object.keys(WHATSAPP_GROUP_TYPE_LABELS) as WhatsAppGroupType[]).map((t) => (
                <option key={t} value={t}>
                  {WHATSAPP_GROUP_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </div>

          {needsTarget && (
            <>
              <div>
                <label className={label}>{groupType === 'ministry' ? 'الوزارة *' : 'الوزارة أو الجهة (من القائمة)'}</label>
                <select
                  value={ministryId}
                  onChange={(e) => {
                    setMinistryId(e.target.value);
                    const m = ministries.find((x) => x.id === e.target.value);
                    if (m && !name) setName(`مجموعة ${m.name}`);
                  }}
                  className={input}
                >
                  <option value="">{groupType === 'ministry' ? 'اختر الوزارة...' : 'بدون (اكتب اسم الجهة)'}</option>
                  {sortedMinistries.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                      {m.isActive ? '' : ' (غير نشطة)'}
                    </option>
                  ))}
                </select>
              </div>
              {groupType !== 'ministry' && !ministryId ? (
                <div>
                  <label className={label}>اسم الجهة *</label>
                  <input
                    value={entityName}
                    onChange={(e) => setEntityName(e.target.value)}
                    className={input}
                    placeholder="مثال: مديرية الصحة بالقاهرة"
                    maxLength={160}
                  />
                </div>
              ) : (
                <div className="hidden sm:block" />
              )}
            </>
          )}

          <div>
            <label className={label}>الغرض من المجموعة</label>
            <input
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              className={input}
              placeholder="مثال: متابعة طلبات العلاج"
              maxLength={120}
            />
          </div>
          <div>
            <label className={label}>{groupType === 'request_type' ? 'نوع الطلب *' : 'تخصيص لنوع طلب (اختياري)'}</label>
            <select value={requestType} onChange={(e) => setRequestType(e.target.value)} className={input}>
              <option value="">كل أنواع الطلبات</option>
              {REQUEST_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className={label}>رابط دعوة مجموعة واتساب *</label>
            <input
              value={inviteUrl}
              onChange={(e) => setInviteUrl(e.target.value)}
              className={`${input} font-mono-num ${linkLooksValid ? '' : 'border-red-400'}`}
              placeholder="https://chat.whatsapp.com/XXXXXXXXXXXXXXXX"
              dir="ltr"
              required
              autoComplete="off"
            />
            <p className={`text-[11px] mt-1 ${linkLooksValid ? 'text-slate-500' : 'text-red-700'}`}>
              {linkLooksValid
                ? 'من واتساب: معلومات المجموعة ← دعوة عبر رابط ← نسخ الرابط.'
                : 'الرابط غير صالح. يُقبل فقط رابط دعوة واتساب الرسمي.'}
            </p>
          </div>

          <div className="sm:col-span-2">
            <label className={label}>وصف المجموعة</label>
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} className={input} maxLength={1000} />
          </div>
          <div className="sm:col-span-2">
            <label className={label}>ملاحظات</label>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} className={input} maxLength={1000} />
          </div>

          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
            المجموعة نشطة
          </label>
          {needsTarget && (
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />
              المجموعة الافتراضية لهذه الجهة
            </label>
          )}
        </div>

        {editing && (
          <p className="text-[11px] text-slate-500">
            أُضيفت بواسطة {editing.createdByName || '—'} في {editing.createdAt ? formatDateTimeDMY(editing.createdAt) : '—'}
            {' · '}آخر تعديل {editing.updatedAt ? formatDateTimeDMY(editing.updatedAt) : '—'}
            {editing.updatedByName ? ` بواسطة ${editing.updatedByName}` : ''}
          </p>
        )}
        {error && <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2">{error}</p>}

        <div className="flex flex-wrap gap-2 justify-end">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg border border-slate-300 text-sm cursor-pointer">
            إلغاء
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#128C7E] hover:bg-[#0E6F64] text-white text-sm font-bold disabled:opacity-60 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            {saving ? 'جارٍ الحفظ...' : 'حفظ المجموعة'}
          </button>
        </div>
      </form>
    </div>
  );
}
