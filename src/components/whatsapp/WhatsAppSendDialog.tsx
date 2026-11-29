import React, { useMemo, useState } from 'react';
import { Copy, ExternalLink, Plus, Star, X } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { RequestRecord, WhatsAppGroup } from '../../types/poms';
import { formatDateDMY } from '../../utils/formatters';
import { useWhatsApp } from './WhatsAppContext';
import {
  DISPATCH_STATUS_LABELS,
  WhatsAppIcon,
  WhatsAppTarget,
  buildTargets,
  buildTemplateVars,
  copyText,
  openWhatsAppLink,
  pickDefaultTemplate,
  renderTemplate,
} from './whatsappUtils';

interface WhatsAppSendDialogProps {
  targets: WhatsAppTarget[];
  request?: RequestRecord | null;
  /** Screen name stored in the audit log (e.g. "تفاصيل الطلب"). */
  context: string;
  onClose: () => void;
}

export type { WhatsAppTarget };

export function WhatsAppSendDialog({ targets: initialTargets, request, context, onClose }: WhatsAppSendDialogProps) {
  const { showToast } = useToast();
  const { groups, templates, perms, logEvent, openGroupForm } = useWhatsApp();
  // Re-read the groups live so a group added from this dialog shows up right away (keys stay stable).
  const targets = useMemo(
    () =>
      buildTargets(initialTargets, groups, request?.requestType).map((t, i) => ({ ...t, key: initialTargets[i].key })),
    [initialTargets, groups, request?.requestType]
  );
  const activeTemplates = useMemo(() => templates.filter((t) => t.isActive), [templates]);
  const [templateId, setTemplateId] = useState(() => pickDefaultTemplate(templates, targets[0]?.link)?.id || '');
  const template = activeTemplates.find((t) => t.id === templateId);

  const render = (t: WhatsAppTarget, body = template?.body || '') =>
    renderTemplate(body, buildTemplateVars({ ministryName: t.ministryName, request, link: t.link }));

  const [messages, setMessages] = useState<Record<string, string>>(() =>
    Object.fromEntries(targets.map((t) => [t.key, render(t)]))
  );

  const changeTemplate = (id: string) => {
    setTemplateId(id);
    const body = activeTemplates.find((t) => t.id === id)?.body || '';
    setMessages(Object.fromEntries(targets.map((t) => [t.key, render(t, body)])));
  };

  const copyMessage = async (t: WhatsAppTarget, group?: WhatsAppGroup) => {
    const ok = await copyText(messages[t.key] || '');
    if (ok) {
      logEvent({ action: 'copy', groupId: group?.id, requestId: request?.id, ministryId: t.ministryId, templateId, context });
    }
    return ok;
  };

  const openGroup = async (t: WhatsAppTarget, group: WhatsAppGroup) => {
    // Copy first: once WhatsApp takes focus the page may no longer be allowed to write to the clipboard.
    const copied = await copyMessage(t, group);
    const textIncluded = openWhatsAppLink(group.inviteUrl, messages[t.key]);
    logEvent({ action: 'open', groupId: group.id, requestId: request?.id, ministryId: t.ministryId, templateId, context });
    if (!textIncluded) {
      showToast(
        copied
          ? `تم نسخ رسالة ${t.ministryName}. الصقها في مجموعة "${group.name}" ثم اضغط إرسال.`
          : 'تعذر النسخ التلقائي. انسخ الرسالة يدوياً من المربع ثم الصقها في المجموعة.',
        copied ? 'success' : 'warning'
      );
    }
  };

  const groupRow = (t: WhatsAppTarget, g: WhatsAppGroup, general = false) => (
    <div key={g.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-slate-200 p-2.5">
      <div className="min-w-0">
        <p className="text-sm font-bold text-slate-900 flex items-center gap-1.5 flex-wrap">
          {g.name}
          {g.isDefault && (
            <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-full px-1.5">
              <Star className="w-3 h-3" /> افتراضية
            </span>
          )}
          {general && <span className="text-[10px] font-semibold text-slate-600 bg-slate-100 rounded-full px-1.5">مجموعة عامة</span>}
        </p>
        <p className="text-[11px] text-slate-500">
          {g.purpose || 'بدون غرض محدد'}
          {g.requestType ? ` · طلبات ${g.requestType}` : ''}
        </p>
      </div>
      <div className="flex gap-1.5 shrink-0">
        {perms.canOpen && g.inviteUrl ? (
          <button
            type="button"
            onClick={() => void openGroup(t, g)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#128C7E] hover:bg-[#0E6F64] text-white text-xs font-bold cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            فتح المجموعة
          </button>
        ) : (
          <span className="text-[11px] text-slate-500">لا تملك صلاحية فتح المجموعات</span>
        )}
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-[60] bg-slate-900/50 flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto" dir="rtl">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl p-4 sm:p-5 space-y-4 text-right my-4">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3 gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-8 h-8 rounded-full bg-[#128C7E] text-white flex items-center justify-center shrink-0">
              <WhatsAppIcon className="w-4.5 h-4.5" />
            </span>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-[#0F2C59]">واتساب الوزارة</h3>
              {request && (
                <p className="text-[11px] text-slate-500 truncate">
                  طلب رقم {request.requestNumber} · {request.title}
                </p>
              )}
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded hover:bg-slate-100 text-slate-500 cursor-pointer" aria-label="إغلاق">
            <X className="w-5 h-5" />
          </button>
        </div>

        {activeTemplates.length > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <label className="text-xs font-bold text-slate-700 shrink-0">قالب الرسالة</label>
            <select
              value={templateId}
              onChange={(e) => changeTemplate(e.target.value)}
              className="flex-1 border border-slate-300 rounded-lg px-3 py-2 text-sm bg-white"
            >
              {activeTemplates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="space-y-4">
          {targets.map((t) => {
            const hasOwn = t.groups.length > 0;
            return (
              <section key={t.key} className="border border-slate-200 rounded-xl p-3 sm:p-4 space-y-3 bg-slate-50/40">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-[#0F2C59]">{t.ministryName}</h4>
                    {t.link && (
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        الحالة لدى الوزارة: <b>{DISPATCH_STATUS_LABELS[t.link.dispatchStatus] || t.link.dispatchStatus}</b>
                        {' · '}رقم الصادر: <b className="font-mono-num">{t.link.ministryRequestNumber}</b>
                        {t.link.sentAt ? ` · بتاريخ ${formatDateDMY(t.link.sentAt)}` : ''}
                      </p>
                    )}
                  </div>
                </div>

                {hasOwn ? (
                  <div className="space-y-2">{t.groups.map((g) => groupRow(t, g))}</div>
                ) : (
                  <div className="space-y-2">
                    <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-2.5 space-y-2">
                      <p className="font-semibold">لم يتم تسجيل مجموعة واتساب لهذه الجهة حتى الآن.</p>
                      {perms.canCreate ? (
                        <button
                          type="button"
                          onClick={() => openGroupForm({ groupType: 'ministry', ministryId: t.ministryId, entityName: t.ministryId ? undefined : t.ministryName })}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#128C7E] hover:bg-[#0E6F64] text-white text-xs font-bold cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          إضافة مجموعة واتساب
                        </button>
                      ) : (
                        <p>يرجى الرجوع إلى مدير النظام لإضافة مجموعة واتساب لهذه الجهة.</p>
                      )}
                    </div>
                    {t.fallbackGroups.map((g) => groupRow(t, g, true))}
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="text-[11px] font-bold text-slate-700">معاينة نص المراسلة (يمكنك تعديله)</label>
                  <textarea
                    value={messages[t.key] || ''}
                    onChange={(e) => setMessages((prev) => ({ ...prev, [t.key]: e.target.value }))}
                    rows={7}
                    className="w-full border border-slate-300 rounded-lg p-2.5 text-sm leading-6 bg-white focus:outline-none focus:ring-2 focus:ring-[#128C7E]"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      void copyMessage(t).then((ok) =>
                        showToast(ok ? `تم نسخ نص المراسلة لـ ${t.ministryName}.` : 'تعذر النسخ التلقائي، انسخه يدوياً.', ok ? 'success' : 'warning')
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 text-xs font-bold hover:bg-white cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    نسخ نص المراسلة
                  </button>
                </div>
              </section>
            );
          })}
        </div>

        <p className="text-[11px] text-slate-500 border-t border-slate-200 pt-3">
          النظام لا يرسل أي رسالة تلقائياً: يفتح المجموعة وينسخ النص، وأنت تلصقه وتضغط إرسال في واتساب.
        </p>
      </div>
    </div>
  );
}
