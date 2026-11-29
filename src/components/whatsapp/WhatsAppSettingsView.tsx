import React, { useMemo, useState } from 'react';
import { FileText, Plus, Save, Search, Trash2, Users } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { apiRequest } from '../../lib/api';
import {
  WHATSAPP_GROUP_TYPE_LABELS,
  WHATSAPP_TEMPLATE_TYPE_LABELS,
  WhatsAppGroupType,
  WhatsAppTemplate,
  WhatsAppTemplateType,
} from '../../types/poms';
import { formatDateTimeDMY } from '../../utils/formatters';
import { useWhatsApp } from './WhatsAppContext';
import { WhatsAppGroupsList } from './WhatsAppGroupsList';
import { TEMPLATE_PLACEHOLDERS, WhatsAppIcon, renderTemplate } from './whatsappUtils';

type Tab = 'groups' | 'templates';

const SAMPLE_VARS: Record<string, string> = {
  '{اسم_الوزارة}': 'وزارة الصحة والسكان',
  '{رقم_الطلب}': 'REQ-2026-00123',
  '{رقم_الصادر}': 'REQ-2026-00123-01',
  '{تاريخ_الصادر}': '15/11/2026',
  '{موضوع_الطلب}': 'علاج على نفقة الدولة',
  '{نوع_الطلب}': 'علاج على نفقة الدولة',
  '{حالة_الطلب}': 'في انتظار الرد',
  '{اسم_المواطن}': 'أحمد محمد علي',
  '{تاريخ_اليوم}': '29/11/2026',
};

export function WhatsAppSettingsView() {
  const { groups, ministries, perms, openGroupForm } = useWhatsApp();
  const [tab, setTab] = useState<Tab>('groups');
  const [query, setQuery] = useState('');
  const [ministryFilter, setMinistryFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return groups
      .filter((g) => {
        if (ministryFilter && (g.ministryId || `entity:${g.entityName}`) !== ministryFilter) return false;
        if (typeFilter && g.groupType !== typeFilter) return false;
        if (statusFilter === 'active' && !g.isActive) return false;
        if (statusFilter === 'inactive' && g.isActive) return false;
        if (!q) return true;
        return [g.name, g.entityName, g.purpose, g.description, g.notes || '', g.requestType]
          .join(' ')
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => a.entityName.localeCompare(b.entityName, 'ar') || a.name.localeCompare(b.name, 'ar'));
  }, [groups, query, ministryFilter, typeFilter, statusFilter]);

  // Filter by any ministry/entity that already has groups (ministries from the existing database list).
  const targetOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of groups) {
      if (g.ministryId) map.set(g.ministryId, ministries.find((m) => m.id === g.ministryId)?.name || g.entityName);
      else if (g.entityName) map.set(`entity:${g.entityName}`, g.entityName);
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1], 'ar'));
  }, [groups, ministries]);

  const activeMinistriesWithoutGroup = useMemo(
    () => ministries.filter((m) => m.isActive && !groups.some((g) => g.isActive && g.ministryId === m.id)).length,
    [ministries, groups]
  );

  if (!perms.canView && !perms.canTemplates) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-sm text-slate-600">
        لا تملك صلاحية الاطلاع على إعدادات واتساب.
      </div>
    );
  }

  const tabButton = (id: Tab, label: string, Icon: typeof Users) => (
    <button
      type="button"
      onClick={() => setTab(id)}
      className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold cursor-pointer ${
        tab === id ? 'bg-[#0F2C59] text-white' : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
      }`}
    >
      <Icon className="w-4 h-4" />
      {label}
    </button>
  );

  return (
    <div className="space-y-4" dir="rtl">
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="w-10 h-10 rounded-lg bg-[#128C7E] text-white flex items-center justify-center shrink-0">
            <WhatsAppIcon className="w-5 h-5" />
          </span>
          <div>
            <h2 className="text-base font-bold text-[#0F2C59]">إعدادات واتساب</h2>
            <p className="text-xs text-slate-600 mt-0.5">
              مجموعات الوزارات والجهات وقوالب الرسائل. النظام يفتح المجموعة وينسخ النص فقط، والإرسال يتم يدوياً.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {perms.canView && tabButton('groups', 'المجموعات', Users)}
          {tabButton('templates', 'قوالب الرسائل', FileText)}
        </div>
      </div>

      {tab === 'groups' && perms.canView ? (
        <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <p className="text-xs text-slate-600">
              {groups.length} مجموعة
              {activeMinistriesWithoutGroup > 0 && (
                <span className="text-amber-800"> · {activeMinistriesWithoutGroup} وزارة/جهة نشطة بدون مجموعة</span>
              )}
            </p>
            {perms.canCreate && (
              <button
                type="button"
                onClick={() => openGroupForm()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#128C7E] hover:bg-[#0E6F64] text-white text-sm font-bold cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                إضافة مجموعة جديدة
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="بحث بالاسم أو الجهة أو الغرض..."
                className="w-full border border-slate-300 rounded-lg pr-9 pl-3 py-2 text-sm"
              />
            </div>
            <select value={ministryFilter} onChange={(e) => setMinistryFilter(e.target.value)} className="border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
              <option value="">كل الوزارات والجهات</option>
              {targetOptions.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white">
              <option value="">كل الأنواع</option>
              {(Object.keys(WHATSAPP_GROUP_TYPE_LABELS) as WhatsAppGroupType[]).map((t) => (
                <option key={t} value={t}>
                  {WHATSAPP_GROUP_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
              className="border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
            >
              <option value="all">كل الحالات</option>
              <option value="active">النشطة فقط</option>
              <option value="inactive">غير النشطة فقط</option>
            </select>
          </div>

          <WhatsAppGroupsList
            groups={filtered}
            context="إعدادات واتساب"
            emptyText={groups.length === 0 ? 'لا توجد مجموعات واتساب بعد.' : 'لا توجد مجموعات مطابقة للبحث.'}
          />
        </div>
      ) : (
        <WhatsAppTemplatesManager />
      )}
    </div>
  );
}

function WhatsAppTemplatesManager() {
  const { showToast } = useToast();
  const { templates, perms, refresh } = useWhatsApp();
  const [selectedId, setSelectedId] = useState<string | null>(templates[0]?.id || null);
  const [draft, setDraft] = useState<Pick<WhatsAppTemplate, 'name' | 'templateType' | 'body' | 'isActive'> | null>(
    templates[0] ? { ...templates[0] } : null
  );
  const [saving, setSaving] = useState(false);
  const selected = templates.find((t) => t.id === selectedId) || null;
  const canEdit = perms.canTemplates;

  const select = (t: WhatsAppTemplate) => {
    setSelectedId(t.id);
    setDraft({ name: t.name, templateType: t.templateType, body: t.body, isActive: t.isActive });
  };

  const startNew = () => {
    setSelectedId(null);
    setDraft({ name: '', templateType: 'custom', body: 'السادة مسؤولي {اسم_الوزارة}\nتحية طيبة وبعد،\n\nمكتب النائب محمد كليب', isActive: true });
  };

  const insertToken = (token: string) => {
    if (!draft) return;
    setDraft({ ...draft, body: `${draft.body}${draft.body.endsWith(' ') || !draft.body ? '' : ' '}${token}` });
  };

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const body = JSON.stringify(draft);
      if (selectedId) {
        await apiRequest(`/api/whatsapp-templates/${selectedId}`, { method: 'PUT', body });
        showToast('تم حفظ القالب.', 'success');
      } else {
        const res = await apiRequest<{ template: WhatsAppTemplate }>('/api/whatsapp-templates', { method: 'POST', body });
        setSelectedId(res.template.id);
        showToast('تمت إضافة القالب.', 'success');
      }
      await refresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر حفظ القالب.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!selected || selected.isSystem) return;
    try {
      await apiRequest(`/api/whatsapp-templates/${selected.id}`, { method: 'DELETE' });
      showToast('تم حذف القالب.', 'success');
      setSelectedId(null);
      setDraft(null);
      await refresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر حذف القالب.', 'error');
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2 lg:col-span-1">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-sm font-bold text-[#0F2C59]">القوالب</h3>
          {canEdit && (
            <button type="button" onClick={startNew} className="inline-flex items-center gap-1 text-xs font-bold text-[#128C7E] cursor-pointer">
              <Plus className="w-3.5 h-3.5" /> قالب جديد
            </button>
          )}
        </div>
        <div className="space-y-1 max-h-[480px] overflow-y-auto">
          {templates.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => select(t)}
              className={`w-full text-right px-3 py-2 rounded-lg text-sm cursor-pointer ${
                t.id === selectedId ? 'bg-[#0F2C59]/10 text-[#0F2C59] font-bold' : 'hover:bg-slate-50 text-slate-700'
              }`}
            >
              {t.name}
              <span className="block text-[10px] text-slate-500 font-normal">
                {WHATSAPP_TEMPLATE_TYPE_LABELS[t.templateType] || t.templateType}
                {t.isActive ? '' : ' · معطل'}
                {t.isSystem ? ' · أساسي' : ''}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 lg:col-span-2">
        {!draft ? (
          <p className="text-sm text-slate-500 py-10 text-center">اختر قالباً لعرضه.</p>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">اسم القالب</label>
                <input
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  disabled={!canEdit}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm disabled:bg-slate-50"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">نوع القالب</label>
                <select
                  value={draft.templateType}
                  onChange={(e) => setDraft({ ...draft, templateType: e.target.value as WhatsAppTemplateType })}
                  disabled={!canEdit}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white disabled:bg-slate-50"
                >
                  {(Object.keys(WHATSAPP_TEMPLATE_TYPE_LABELS) as WhatsAppTemplateType[]).map((t) => (
                    <option key={t} value={t}>
                      {WHATSAPP_TEMPLATE_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">نص القالب</label>
              <textarea
                value={draft.body}
                onChange={(e) => setDraft({ ...draft, body: e.target.value })}
                disabled={!canEdit}
                rows={8}
                className="w-full border border-slate-300 rounded-lg p-3 text-sm leading-6 disabled:bg-slate-50"
              />
              {canEdit && (
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {TEMPLATE_PLACEHOLDERS.map((p) => (
                    <button
                      key={p.token}
                      type="button"
                      onClick={() => insertToken(p.token)}
                      title={p.label}
                      className="px-2 py-0.5 rounded-full border border-slate-300 text-[11px] text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      {p.token}
                    </button>
                  ))}
                </div>
              )}
              <p className="text-[11px] text-slate-500 mt-1">
                لا تضع الرقم القومي أو رقم الهاتف أو بيانات طبية في القوالب؛ النظام لا يدرجها تلقائياً.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">معاينة ببيانات تجريبية</label>
              <pre className="whitespace-pre-wrap text-sm leading-6 bg-[#E7FFDB] border border-emerald-200 rounded-lg p-3 font-sans">
                {renderTemplate(draft.body, SAMPLE_VARS)}
              </pre>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={draft.isActive}
                  disabled={!canEdit}
                  onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })}
                />
                القالب مفعّل
              </label>
              {canEdit && (
                <div className="flex gap-2">
                  {selected && !selected.isSystem && (
                    <button
                      type="button"
                      onClick={() => void remove()}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-red-200 text-red-600 text-sm cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" /> حذف
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void save()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#128C7E] hover:bg-[#0E6F64] text-white text-sm font-bold disabled:opacity-60 cursor-pointer"
                  >
                    <Save className="w-4 h-4" /> {saving ? 'جارٍ الحفظ...' : 'حفظ القالب'}
                  </button>
                </div>
              )}
            </div>
            {selected?.updatedAt && (
              <p className="text-[10px] text-slate-400">
                آخر تعديل {formatDateTimeDMY(selected.updatedAt)}
                {selected.updatedByName ? ` بواسطة ${selected.updatedByName}` : ''}
              </p>
            )}
            {!canEdit && <p className="text-[11px] text-slate-500">عرض فقط: إدارة القوالب تحتاج صلاحية «إدارة قوالب رسائل واتساب».</p>}
          </>
        )}
      </div>
    </div>
  );
}
