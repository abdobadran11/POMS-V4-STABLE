import React, { useMemo } from 'react';
import { Users } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { Ministry, MinistryRequestLink, RequestRecord, WhatsAppGroup } from '../../types/poms';
import { buildMinistryWhatsAppMessage, buildWhatsAppGroupOpenUrl } from '../../utils/formatters';

interface MinistryWhatsAppButtonProps {
  request: RequestRecord;
  requestMinistries: MinistryRequestLink[];
  ministries: Ministry[];
  whatsappGroups: WhatsAppGroup[];
  /** Compact button for table rows; the full label is used in the request details header. */
  compact?: boolean;
}

interface GroupTarget {
  group: WhatsAppGroup;
  /** Who the message is addressed to ("السادة / <name>"). */
  addresseeName: string;
  ministryRequestNumber?: string;
  label: string;
}

// navigator.clipboard only exists on secure origins (https / localhost); LAN access over http needs the fallback.
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall back below
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(area);
  return ok;
}

/**
 * Picks the WhatsApp group for each ministry of the request without asking the employee, most specific first:
 * ministry + request type, ministry, request type, then the default group.
 */
export function resolveRequestWhatsAppGroups(
  request: RequestRecord,
  requestMinistries: MinistryRequestLink[],
  ministries: Ministry[],
  whatsappGroups: WhatsAppGroup[]
): GroupTarget[] {
  const active = whatsappGroups.filter((g) => g.isActive);
  const typeMatches = (g: WhatsAppGroup) => g.purpose === request.requestType;
  const anyType = (g: WhatsAppGroup) => !g.purpose || g.purpose === 'general';

  const requestMinistryList: Array<{ id: string; name: string; number?: string }> = [];
  for (const link of requestMinistries) {
    if (link.requestId === request.id && !requestMinistryList.some((m) => m.id === link.ministryId)) {
      requestMinistryList.push({ id: link.ministryId, name: link.ministryName, number: link.ministryRequestNumber });
    }
  }
  if (request.ministryId && !requestMinistryList.some((m) => m.id === request.ministryId)) {
    requestMinistryList.push({ id: request.ministryId, name: request.ministryName || '' });
  }

  const typeGroup = active.find((g) => g.groupType === 'request_type' && typeMatches(g));
  const defaultGroup = active.find((g) => g.groupType === 'default');
  const targets: GroupTarget[] = [];
  const seen = new Set<string>();
  const push = (target: GroupTarget) => {
    if (seen.has(target.group.id)) return;
    seen.add(target.group.id);
    targets.push(target);
  };

  for (const m of requestMinistryList) {
    const name = m.name || ministries.find((x) => x.id === m.id)?.name || 'الجهة المختصة';
    const ministryGroups = active.filter((g) => g.groupType === 'ministry' && g.ministryId === m.id);
    const group =
      ministryGroups.find(typeMatches) || ministryGroups.find(anyType) || typeGroup || defaultGroup;
    if (group) {
      push({ group, addresseeName: name, ministryRequestNumber: m.number, label: name });
    }
  }
  if (requestMinistryList.length === 0) {
    const group = typeGroup || defaultGroup;
    if (group) {
      push({
        group,
        addresseeName: 'الجهة المختصة',
        label: group.groupType === 'request_type' ? request.requestType : group.name,
      });
    }
  }
  return targets;
}

export function MinistryWhatsAppButton({
  request,
  requestMinistries,
  ministries,
  whatsappGroups,
  compact,
}: MinistryWhatsAppButtonProps) {
  const { showToast } = useToast();
  const targets = useMemo(
    () => resolveRequestWhatsAppGroups(request, requestMinistries, ministries, whatsappGroups),
    [request, requestMinistries, ministries, whatsappGroups]
  );

  if (targets.length === 0) return null;

  const sendToGroup = async (target: GroupTarget) => {
    const message = buildMinistryWhatsAppMessage({
      ministryName: target.addresseeName,
      citizenName: request.citizenName,
      requestNumber: request.requestNumber,
      ministryRequestNumber: target.ministryRequestNumber,
      requestTitle: request.title,
      description: request.description,
    });
    const { url, textIncluded } = buildWhatsAppGroupOpenUrl(target.group.inviteUrl, message);
    // Copy before opening: once WhatsApp's tab takes focus the page may no longer write to the clipboard.
    // The click's user activation still covers window.open right after the copy.
    const copied = textIncluded ? true : await copyText(message);
    window.open(url, '_blank', 'noopener,noreferrer');
    if (!textIncluded) {
      showToast(
        copied
          ? `تم نسخ رسالة ${target.addresseeName}. الصقها في الجروب واضغط إرسال.`
          : 'تعذر النسخ التلقائي. افتح تفاصيل الطلب وانسخ البيانات يدوياً.',
        copied ? 'success' : 'warning'
      );
    }
  };

  return (
    <>
      {targets.map((t) => (
        <button
          key={t.group.id}
          type="button"
          onClick={() => void sendToGroup(t)}
          className={
            compact
              ? 'inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-teal-700 text-teal-800 hover:bg-teal-50 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer'
              : 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold whitespace-nowrap cursor-pointer'
          }
          title={`فتح جروب "${t.group.name}" ونسخ رسالة الطلب`}
        >
          <Users className={compact ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
          <span>جروب ({t.label})</span>
        </button>
      ))}
    </>
  );
}
