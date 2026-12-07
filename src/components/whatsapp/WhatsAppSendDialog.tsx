import React, { useMemo, useState } from 'react';
import { Copy, ExternalLink, Plus, Star } from 'lucide-react';
import { Badge, Button, Field, Modal, Select, Textarea } from '../../ui';
import { useToast } from '../../context/ToastContext';
import { RequestRecord, WhatsAppGroup } from '../../types/poms';
import { formatDateDMY } from '../../utils/formatters';
import { useWhatsApp } from './WhatsAppContext';
import {
  DISPATCH_STATUS_LABELS,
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
    <div key={g.id} className="flex flex-col justify-between gap-2 rounded-ui-md border border-ui-border bg-ui-surface p-2.5 sm:flex-row sm:items-center">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-1.5 text-sm font-bold text-ui-text">
          {g.name}
          {g.isDefault && <Badge tone="warn" icon={Star}>افتراضية</Badge>}
          {general && <Badge>مجموعة عامة</Badge>}
        </p>
        <p className="text-[11px] text-ui-muted">
          {g.purpose || 'بدون غرض محدد'}
          {g.requestType ? ` · طلبات ${g.requestType}` : ''}
        </p>
      </div>
      <div className="flex shrink-0 gap-1.5">
        {perms.canOpen && g.inviteUrl ? (
          <Button size="sm" icon={<ExternalLink className="size-3.5" aria-hidden="true" />} onClick={() => void openGroup(t, g)}>فتح المجموعة</Button>
        ) : (
          <span className="text-[11px] text-ui-muted">لا تملك صلاحية فتح المجموعات</span>
        )}
      </div>
    </div>
  );

  return (
    <Modal open onClose={onClose} title="واتساب الوزارة" description={request ? `طلب رقم ${request.requestNumber} · ${request.title}` : undefined} className="max-w-2xl">
      <div className="space-y-4">
        {activeTemplates.length > 0 && (
          <Field label="قالب الرسالة">
            {(p) => (
              <Select {...p} value={templateId} onChange={(e) => changeTemplate(e.target.value)}>
                {activeTemplates.map((t) => (<option key={t.id} value={t.id}>{t.name}</option>))}
              </Select>
            )}
          </Field>
        )}

        <div className="space-y-4">
          {targets.map((t) => {
            const hasOwn = t.groups.length > 0;
            return (
              <section key={t.key} className="space-y-3 rounded-ui-md border border-ui-border bg-ui-surface-2 p-3 sm:p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-ui-link">{t.ministryName}</h4>
                    {t.link && (
                      <p className="mt-0.5 text-[11px] text-ui-muted">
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
                    <div className="space-y-2 rounded-ui-md border border-ui-border bg-ui-warn-soft p-2.5 text-xs text-ui-warn">
                      <p className="font-semibold">لم يتم تسجيل مجموعة واتساب لهذه الجهة حتى الآن.</p>
                      {perms.canCreate ? (
                        <Button size="sm" icon={<Plus className="size-3.5" aria-hidden="true" />} onClick={() => openGroupForm({ groupType: 'ministry', ministryId: t.ministryId, entityName: t.ministryId ? undefined : t.ministryName })}>إضافة مجموعة واتساب</Button>
                      ) : (
                        <p>يرجى الرجوع إلى مدير النظام لإضافة مجموعة واتساب لهذه الجهة.</p>
                      )}
                    </div>
                    {t.fallbackGroups.map((g) => groupRow(t, g, true))}
                  </div>
                )}

                <div className="space-y-1.5">
                  <Field label="معاينة نص المراسلة (يمكنك تعديله)">
                    {(p) => <Textarea {...p} value={messages[t.key] || ''} onChange={(e) => setMessages((prev) => ({ ...prev, [t.key]: e.target.value }))} rows={7} className="leading-6" />}
                  </Field>
                  <Button size="sm" variant="secondary" icon={<Copy className="size-3.5" aria-hidden="true" />} onClick={() => void copyMessage(t).then((ok) => showToast(ok ? `تم نسخ نص المراسلة لـ ${t.ministryName}.` : 'تعذر النسخ التلقائي، انسخه يدوياً.', ok ? 'success' : 'warning'))}>نسخ نص المراسلة</Button>
                </div>
              </section>
            );
          })}
        </div>

        <p className="border-t border-ui-border pt-3 text-[11px] text-ui-muted">
          النظام لا يرسل أي رسالة تلقائياً: يفتح المجموعة وينسخ النص، وأنت تلصقه وتضغط إرسال في واتساب.
        </p>
      </div>
    </Modal>
  );
}
