import React, { useMemo, useState } from 'react';
import { Plus, Save, Search, Trash2 } from 'lucide-react';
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
import { Button, Card, EmptyState, Field, InfoHint, Input, Select, Tabs, Textarea } from '../../ui';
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
      <Card className="p-12 text-center text-sm text-ui-muted">
        لا تملك صلاحية الاطلاع على إعدادات واتساب.
      </Card>
    );
  }

  const tabItems: Array<{ id: Tab; label: string }> = [...(perms.canView ? [{ id: 'groups' as Tab, label: 'المجموعات' }] : []), { id: 'templates', label: 'قوالب الرسائل' }];
  const activeTab: Tab = tab === 'groups' && !perms.canView ? 'templates' : tab;

  return (
    <div className="space-y-4" dir="rtl">
      <Card className="flex flex-col items-start justify-between gap-3 p-4 sm:flex-row sm:items-center sm:p-5">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-ui-md bg-[#128C7E] text-white">
            <WhatsAppIcon className="size-5" />
          </span>
          <div>
            <div className="flex items-center gap-1"><h1 className="text-xl font-extrabold text-ui-text">إعدادات واتساب</h1><InfoHint title="إعدادات واتساب"><p>مجموعات الوزارات والجهات وقوالب الرسائل. النظام يفتح المجموعة وينسخ النص فقط، والإرسال يتم يدويًا من واتساب.</p></InfoHint></div>
          </div>
        </div>
      </Card>

      <Tabs<Tab> label="أقسام إعدادات واتساب" items={tabItems} value={activeTab} onChange={setTab} idBase="wa-tabs" />

      {activeTab === 'groups' && perms.canView ? (
        <Card className="space-y-4 p-4 sm:p-5">
          <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
            <p className="text-xs text-ui-muted">
              {groups.length} مجموعة
              {activeMinistriesWithoutGroup > 0 && <span className="text-ui-warn"> · {activeMinistriesWithoutGroup} وزارة/جهة نشطة بدون مجموعة</span>}
            </p>
            {perms.canCreate && <Button icon={<Plus className="size-4" aria-hidden="true" />} onClick={() => openGroupForm()}>إضافة مجموعة جديدة</Button>}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <div className="relative">
              <Search className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 text-ui-muted" aria-hidden="true" />
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="بحث بالاسم أو الجهة أو الغرض..." aria-label="بحث في مجموعات واتساب" className="pe-9" />
            </div>
            <Select aria-label="تصفية حسب الجهة" value={ministryFilter} onChange={(e) => setMinistryFilter(e.target.value)}>
              <option value="">كل الوزارات والجهات</option>
              {targetOptions.map(([id, name]) => (<option key={id} value={id}>{name}</option>))}
            </Select>
            <Select aria-label="تصفية حسب النوع" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
              <option value="">كل الأنواع</option>
              {(Object.keys(WHATSAPP_GROUP_TYPE_LABELS) as WhatsAppGroupType[]).map((t) => (<option key={t} value={t}>{WHATSAPP_GROUP_TYPE_LABELS[t]}</option>))}
            </Select>
            <Select aria-label="تصفية حسب الحالة" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}>
              <option value="all">كل الحالات</option>
              <option value="active">النشطة فقط</option>
              <option value="inactive">غير النشطة فقط</option>
            </Select>
          </div>

          <WhatsAppGroupsList
            groups={filtered}
            context="إعدادات واتساب"
            emptyText={groups.length === 0 ? 'لا توجد مجموعات واتساب بعد.' : 'لا توجد مجموعات مطابقة للبحث.'}
          />
        </Card>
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
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <Card className="space-y-2 p-3 lg:col-span-1">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-sm font-bold text-ui-link">القوالب</h3>
          {canEdit && <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" aria-hidden="true" />} onClick={startNew}>قالب جديد</Button>}
        </div>
        <div className="max-h-[480px] space-y-1 overflow-y-auto">
          {templates.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={t.id === selectedId}
              onClick={() => select(t)}
              className={`ui-focus w-full cursor-pointer rounded-ui-md px-3 py-2 text-start text-sm ${t.id === selectedId ? 'bg-ui-brand-soft font-bold text-ui-link' : 'text-ui-text hover:bg-ui-surface-2'}`}
            >
              {t.name}
              <span className="block text-[10px] font-normal text-ui-muted">
                {WHATSAPP_TEMPLATE_TYPE_LABELS[t.templateType] || t.templateType}
                {t.isActive ? '' : ' · معطل'}
                {t.isSystem ? ' · أساسي' : ''}
              </span>
            </button>
          ))}
        </div>
      </Card>

      <Card className="space-y-3 p-4 lg:col-span-2">
        {!draft ? (
          <EmptyState title="اختر قالباً لعرضه." />
        ) : (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="اسم القالب">{(p) => <Input {...p} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} disabled={!canEdit} />}</Field>
              <Field label="نوع القالب">
                {(p) => (
                  <Select {...p} value={draft.templateType} onChange={(e) => setDraft({ ...draft, templateType: e.target.value as WhatsAppTemplateType })} disabled={!canEdit}>
                    {(Object.keys(WHATSAPP_TEMPLATE_TYPE_LABELS) as WhatsAppTemplateType[]).map((t) => (<option key={t} value={t}>{WHATSAPP_TEMPLATE_TYPE_LABELS[t]}</option>))}
                  </Select>
                )}
              </Field>
            </div>

            <Field label="نص القالب" hint="لا تضع الرقم القومي أو رقم الهاتف أو بيانات طبية في القوالب؛ النظام لا يدرجها تلقائياً.">
              {(p) => <Textarea {...p} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} disabled={!canEdit} rows={8} className="leading-6" />}
            </Field>
            {canEdit && (
              <div className="flex flex-wrap gap-1">
                {TEMPLATE_PLACEHOLDERS.map((p) => (
                  <button key={p.token} type="button" onClick={() => insertToken(p.token)} title={p.label} className="ui-focus cursor-pointer rounded-full border border-ui-border px-2 py-0.5 text-[11px] text-ui-text hover:bg-ui-surface-2">{p.token}</button>
                ))}
              </div>
            )}

            <div>
              <p className="mb-1 text-sm font-semibold text-ui-text">معاينة ببيانات تجريبية</p>
              {/* a WhatsApp-style bubble: a light surface in both themes */}
              <pre className="whitespace-pre-wrap rounded-ui-md border border-[#bfe6b3] bg-[#E7FFDB] p-3 font-sans text-sm leading-6 text-[#1c2b14]">{renderTemplate(draft.body, SAMPLE_VARS)}</pre>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-sm text-ui-text">
                <input type="checkbox" className="size-4 accent-[var(--ui-brand)]" checked={draft.isActive} disabled={!canEdit} onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })} />
                القالب مفعّل
              </label>
              {canEdit && (
                <div className="flex gap-2">
                  {selected && !selected.isSystem && <Button variant="danger" icon={<Trash2 className="size-4" aria-hidden="true" />} onClick={() => void remove()}>حذف</Button>}
                  <Button loading={saving} icon={<Save className="size-4" aria-hidden="true" />} onClick={() => void save()}>{saving ? 'جارٍ الحفظ...' : 'حفظ القالب'}</Button>
                </div>
              )}
            </div>
            {selected?.updatedAt && <p className="text-[10px] text-ui-muted">آخر تعديل {formatDateTimeDMY(selected.updatedAt)}{selected.updatedByName ? ` بواسطة ${selected.updatedByName}` : ''}</p>}
            {!canEdit && <p className="text-[11px] text-ui-muted">عرض فقط: إدارة القوالب تحتاج صلاحية «إدارة قوالب رسائل واتساب».</p>}
          </>
        )}
      </Card>
    </div>
  );
}
