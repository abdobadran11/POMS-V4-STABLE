import React from 'react';
import {
  MinistryDispatchStatus,
  MinistryRequestLink,
  RequestRecord,
  WhatsAppGroup,
  WhatsAppTemplate,
} from '../../types/poms';
import { formatDateDMY } from '../../utils/formatters';

export const DISPATCH_STATUS_LABELS: Record<MinistryDispatchStatus, string> = {
  not_sent: 'لم يتم الإرسال',
  waiting_reply: 'في انتظار الرد',
  in_progress: 'جاري الفحص والمتابعة',
  completed: 'مكتمل',
  rejected: 'مرفوض',
  needs_info: 'يحتاج استكمال بيانات',
  deferred: 'مؤجل',
  needs_review: 'يحتاج مراجعة داخلية',
};

/** Placeholders staff can use in templates. Deliberately no national ID, phone, medical data or attachments. */
export const TEMPLATE_PLACEHOLDERS: Array<{ token: string; label: string }> = [
  { token: '{اسم_الوزارة}', label: 'اسم الوزارة أو الجهة' },
  { token: '{رقم_الطلب}', label: 'رقم الطلب لدى المكتب' },
  { token: '{رقم_الصادر}', label: 'رقم الصادر الخاص بالوزارة' },
  { token: '{تاريخ_الصادر}', label: 'تاريخ الصادر' },
  { token: '{موضوع_الطلب}', label: 'موضوع الطلب' },
  { token: '{نوع_الطلب}', label: 'نوع الطلب' },
  { token: '{حالة_الطلب}', label: 'حالة الطلب لدى الوزارة' },
  { token: '{اسم_المواطن}', label: 'اسم المواطن' },
  { token: '{تاريخ_اليوم}', label: 'تاريخ اليوم' },
];

export interface MessageContext {
  ministryName: string;
  request?: RequestRecord | null;
  link?: MinistryRequestLink | null;
}

export function buildTemplateVars(ctx: MessageContext): Record<string, string> {
  const { request, link } = ctx;
  const outgoingDate = link?.sentAt || request?.submissionDate || '';
  return {
    '{اسم_الوزارة}': ctx.ministryName || 'الجهة المختصة',
    '{رقم_الطلب}': request?.requestNumber || '—',
    '{رقم_الصادر}': link?.ministryRequestNumber || request?.saderNumber || request?.requestNumber || '—',
    '{تاريخ_الصادر}': outgoingDate ? formatDateDMY(outgoingDate) : '—',
    '{موضوع_الطلب}': request?.title || '—',
    '{نوع_الطلب}': request?.requestType || '—',
    '{حالة_الطلب}': link ? DISPATCH_STATUS_LABELS[link.dispatchStatus] || link.dispatchStatus : request?.status || '—',
    '{اسم_المواطن}': request?.citizenName || '—',
    '{تاريخ_اليوم}': formatDateDMY(new Date()),
  };
}

export function renderTemplate(body: string, vars: Record<string, string>): string {
  let out = body;
  for (const [token, value] of Object.entries(vars)) {
    out = out.split(token).join(value);
  }
  return out;
}

/** Template that best fits the situation: follow-up once the request was sent, otherwise a new-request message. */
export function pickDefaultTemplate(
  templates: WhatsAppTemplate[],
  link?: MinistryRequestLink | null
): WhatsAppTemplate | undefined {
  const active = templates.filter((t) => t.isActive);
  const preferred = link && link.dispatchStatus !== 'not_sent' ? 'follow_up' : 'new_request';
  return active.find((t) => t.templateType === preferred) || active.find((t) => t.templateType === 'follow_up') || active[0];
}

/** Default group first, then groups made for this request type, then the rest by name. */
export function sortGroupsForRequest(groups: WhatsAppGroup[], requestType?: string): WhatsAppGroup[] {
  const rank = (g: WhatsAppGroup) => (g.isDefault ? 0 : requestType && g.requestType === requestType ? 1 : g.requestType ? 3 : 2);
  return [...groups].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'ar'));
}

// navigator.clipboard only exists on secure origins (https / localhost); LAN access over http needs the fallback.
export async function copyText(text: string): Promise<boolean> {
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
 * Opens the official link and lets the OS / browser decide how (WhatsApp app, WhatsApp Desktop, or WhatsApp Web).
 * wa.me links accept the text directly; group invite links cannot, so the caller copies the text first.
 */
export function openWhatsAppLink(inviteUrl: string, text?: string): boolean {
  let url = inviteUrl;
  let textIncluded = false;
  try {
    const u = new URL(inviteUrl);
    if (text && u.hostname === 'wa.me') {
      u.searchParams.set('text', text);
      url = u.toString();
      textIncluded = true;
    }
  } catch {
    // keep the raw link
  }
  window.open(url, '_blank', 'noopener,noreferrer');
  return textIncluded;
}

export interface WhatsAppTarget {
  key: string;
  ministryId?: string;
  ministryName: string;
  link?: MinistryRequestLink | null;
  /** Active groups registered for this ministry / entity. */
  groups: WhatsAppGroup[];
  /** General groups (request type / default) offered when the ministry has none of its own. */
  fallbackGroups: WhatsAppGroup[];
}

export interface TargetInput {
  ministryId?: string;
  ministryName: string;
  link?: MinistryRequestLink | null;
}

/** Active groups of one ministry / entity, plus general groups to offer when it has none. */
export function buildTargets(inputs: TargetInput[], groups: WhatsAppGroup[], requestType?: string): WhatsAppTarget[] {
  const active = groups.filter((g) => g.isActive && g.inviteUrl);
  const general = active.filter(
    (g) => g.groupType === 'default' || (g.groupType === 'request_type' && !!requestType && g.requestType === requestType)
  );
  return inputs.map((m, i) => {
    const own = active.filter((g) =>
      m.ministryId ? g.ministryId === m.ministryId : !g.ministryId && g.entityName === m.ministryName
    );
    return {
      key: `${m.ministryId || m.ministryName}-${i}`,
      ministryId: m.ministryId,
      ministryName: m.ministryName,
      link: m.link,
      groups: sortGroupsForRequest(own, requestType),
      fallbackGroups: sortGroupsForRequest(general, requestType),
    };
  });
}

/** WhatsApp logo (simple path) so the ministry button matches WhatsApp's identity. */
export function WhatsAppIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.87 9.87 0 0 0 4.73 1.2h.01c5.46 0 9.91-4.45 9.91-9.91A9.85 9.85 0 0 0 12.04 2Zm0 18.15h-.01a8.2 8.2 0 0 1-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.23 8.23 0 0 1-1.26-4.38c0-4.54 3.7-8.24 8.25-8.24 2.2 0 4.27.86 5.83 2.42a8.18 8.18 0 0 1 2.41 5.83c0 4.54-3.7 8.24-8.24 8.24Zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.13-.16.25-.64.81-.79.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-1.99-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.25-.02-.38.11-.51.11-.11.25-.29.37-.43.12-.15.16-.25.25-.41.08-.17.04-.31-.02-.43-.06-.13-.56-1.35-.77-1.85-.2-.48-.41-.42-.56-.43h-.48c-.17 0-.43.06-.66.31-.22.25-.86.85-.86 2.07 0 1.22.89 2.4 1.01 2.56.12.17 1.75 2.67 4.24 3.74.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.14-1.18-.06-.1-.22-.16-.47-.29Z" />
    </svg>
  );
}

/** Same size as the citizen WhatsApp button; WhatsApp brand green with white text. */
export const WHATSAPP_BUTTON_CLASS = {
  compact:
    'inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-[#128C7E] hover:bg-[#0E6F64] text-white text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer',
  full: 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#128C7E] hover:bg-[#0E6F64] text-white text-xs font-bold whitespace-nowrap cursor-pointer',
};
