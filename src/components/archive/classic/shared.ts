import type { ArchiveSourceType, MinistryDispatchStatus, MinistryRequestLink } from '../../../types/poms';

export const SOURCE_LABELS: Record<ArchiveSourceType, string> = {
  manual: 'أرشفة منظمة',
  handwritten_request: 'طلب مكتوب بخط اليد',
  ministry_reply: 'رد / خطاب وزارة',
  legacy_import: 'أرشيف قديم',
};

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

/** A ministry follow-up as the server list returns it: the link plus the few fields of its request the screen shows. */
export type FollowUp = MinistryRequestLink & { request: { id: string; requestNumber: string; title: string; citizenName: string } };
