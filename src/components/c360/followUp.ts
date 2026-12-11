export const FOLLOW_UP_FILTERS = {
  ready: 'جاهز للإرسال',
  awaiting_reply: 'بانتظار الرد',
  overdue: 'متأخر عن موعد المتابعة',
} as const;

export type FollowUpFilter = keyof typeof FOLLOW_UP_FILTERS;
export type FollowUpStatus = FollowUpFilter | 'replied' | 'cancelled';

export const FOLLOW_UP_LABELS: Record<FollowUpStatus, string> = {
  ...FOLLOW_UP_FILTERS,
  replied: 'ورد رد',
  cancelled: 'ملغي',
};
