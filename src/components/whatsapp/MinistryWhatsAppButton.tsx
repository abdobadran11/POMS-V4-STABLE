import React, { useState } from 'react';
import { useToast } from '../../context/ToastContext';
import { MinistryRequestLink, RequestRecord } from '../../types/poms';
import { useWhatsApp } from './WhatsAppContext';
import { WhatsAppSendDialog } from './WhatsAppSendDialog';
import {
  TargetInput,
  WHATSAPP_BUTTON_CLASS,
  WhatsAppTarget,
  WhatsAppIcon,
  buildTargets,
  buildTemplateVars,
  copyText,
  openWhatsAppLink,
  pickDefaultTemplate,
  renderTemplate,
} from './whatsappUtils';

function useWhatsAppLauncher(context: string) {
  const { showToast } = useToast();
  const { templates, perms, logEvent } = useWhatsApp();
  const [dialogTargets, setDialogTargets] = useState<WhatsAppTarget[] | null>(null);

  /** One ministry with exactly one group opens straight away; anything else needs the employee to choose. */
  const launch = async (targets: WhatsAppTarget[], request?: RequestRecord | null) => {
    const only = targets.length === 1 ? targets[0] : null;
    if (only && only.groups.length === 1 && perms.canOpen) {
      const group = only.groups[0];
      const template = pickDefaultTemplate(templates, only.link);
      const text = template
        ? renderTemplate(template.body, buildTemplateVars({ ministryName: only.ministryName, request, link: only.link }))
        : '';
      const copied = text ? await copyText(text) : false;
      if (copied) {
        logEvent({ action: 'copy', groupId: group.id, requestId: request?.id, ministryId: only.ministryId, templateId: template?.id, context });
      }
      const textIncluded = openWhatsAppLink(group.inviteUrl, text);
      logEvent({ action: 'open', groupId: group.id, requestId: request?.id, ministryId: only.ministryId, templateId: template?.id, context });
      if (!textIncluded) {
        showToast(
          copied
            ? `تم فتح مجموعة "${group.name}" ونسخ الرسالة. الصقها ثم اضغط إرسال.`
            : `تم فتح مجموعة "${group.name}".`,
          'success'
        );
      }
      return;
    }
    setDialogTargets(targets);
  };

  return { launch, dialogTargets, closeDialog: () => setDialogTargets(null) };
}

interface MinistryWhatsAppButtonProps {
  request: RequestRecord;
  /** Compact button for table rows; the full one sits next to the citizen button in the request details. */
  compact?: boolean;
  context?: string;
  /** The request's ministry links when the caller already has them (server lists send them with each row); otherwise the app-wide list is searched. */
  links?: MinistryRequestLink[];
}

/** «واتساب الوزارة» for a request: every ministry the request was sent to, each with its own outgoing number. */
export function MinistryWhatsAppButton({ request, compact, context = 'الطلبات', links }: MinistryWhatsAppButtonProps) {
  const { groups, ministries, requestMinistries, perms } = useWhatsApp();
  const { launch, dialogTargets, closeDialog } = useWhatsAppLauncher(context);
  if (!perms.canView) return null;

  const inputs: TargetInput[] = [];
  for (const link of links ?? requestMinistries) {
    if (link.requestId === request.id && !inputs.some((m) => m.ministryId === link.ministryId)) {
      inputs.push({ ministryId: link.ministryId, ministryName: link.ministryName, link });
    }
  }
  if (request.ministryId && !inputs.some((m) => m.ministryId === request.ministryId)) {
    inputs.push({
      ministryId: request.ministryId,
      ministryName: request.ministryName || ministries.find((m) => m.id === request.ministryId)?.name || 'الوزارة',
    });
  }
  let targets = buildTargets(inputs, groups, request.requestType);
  if (targets.length === 0) {
    // Request without a ministry: only general groups (request type / default) can apply.
    const general = buildTargets([{ ministryName: 'الجهة المختصة' }], groups, request.requestType)[0];
    if (general.fallbackGroups.length === 0) return null;
    targets = [{ ...general, groups: general.fallbackGroups, fallbackGroups: [] }];
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void launch(targets, request)}
        className={compact ? WHATSAPP_BUTTON_CLASS.compact : WHATSAPP_BUTTON_CLASS.full}
        title="فتح مجموعة واتساب الوزارة ونسخ نص المراسلة"
      >
        <WhatsAppIcon className={compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
        <span>واتساب الوزارة</span>
      </button>
      {dialogTargets && (
        <WhatsAppSendDialog targets={dialogTargets} request={request} context={context} onClose={closeDialog} />
      )}
    </>
  );
}

interface EntityWhatsAppButtonProps {
  ministryId?: string;
  ministryName: string;
  request?: RequestRecord | null;
  link?: MinistryRequestLink | null;
  compact?: boolean;
  context: string;
  label?: string;
}

/** WhatsApp button for one ministry / entity (ministry page, follow-up board, letters, reports). */
export function EntityWhatsAppButton({
  ministryId,
  ministryName,
  request,
  link,
  compact = true,
  context,
  label = 'واتساب الجهة',
}: EntityWhatsAppButtonProps) {
  const { groups, perms } = useWhatsApp();
  const { launch, dialogTargets, closeDialog } = useWhatsAppLauncher(context);
  if (!perms.canView) return null;
  const targets = buildTargets([{ ministryId, ministryName, link }], groups, request?.requestType);

  return (
    <>
      <button
        type="button"
        onClick={() => void launch(targets, request)}
        className={compact ? WHATSAPP_BUTTON_CLASS.compact : WHATSAPP_BUTTON_CLASS.full}
        title={`مجموعات واتساب ${ministryName}`}
      >
        <WhatsAppIcon className={compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
        <span>{label}</span>
      </button>
      {dialogTargets && (
        <WhatsAppSendDialog targets={dialogTargets} request={request} context={context} onClose={closeDialog} />
      )}
    </>
  );
}
