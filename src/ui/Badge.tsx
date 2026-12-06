import { AlertTriangle, CheckCircle2, Clock, FileSearch, PauseCircle, Send, ShieldAlert, XCircle } from 'lucide-react';
import type { ComponentType, HTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';

export type Tone = 'neutral' | 'brand' | 'success' | 'warn' | 'danger' | 'info';
const tones: Record<Tone, string> = {
  neutral: 'bg-ui-surface-2 text-ui-text border-ui-border',
  brand: 'bg-ui-brand-soft text-ui-link border-ui-border',
  success: 'bg-ui-success-soft text-ui-success border-transparent',
  warn: 'bg-ui-warn-soft text-ui-warn border-transparent',
  danger: 'bg-ui-danger-soft text-ui-danger border-transparent',
  info: 'bg-ui-info-soft text-ui-info border-transparent',
};

/** Maps the old chip suffixes ('ok' | 'warn' | 'bad' | '') that status tables still carry to a Tone. */
export const chipTone = (s: string | undefined): Tone => (s === 'ok' ? 'success' : s === 'warn' ? 'warn' : s === 'bad' ? 'danger' : 'neutral');

/** The pill look of a Badge for elements that cannot be one (selectable <label> pills). */
export const pillClass = (tone: Tone = 'neutral', className?: string) => cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold', tones[tone], className);

export function Badge({ tone = 'neutral', icon: Icon, className, children, ...rest }: { tone?: Tone; icon?: ComponentType<{ className?: string }>; className?: string; children: ReactNode } & Omit<HTMLAttributes<HTMLSpanElement>, 'className' | 'children'>) {
  return (
    <span {...rest} className={cn('inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold', tones[tone], className)}>
      {Icon && <Icon className="size-3.5 shrink-0" />}
      {children}
    </span>
  );
}

type StatusDef = { tone: Tone; icon: ComponentType<{ className?: string }> };
const done: StatusDef = { tone: 'success', icon: CheckCircle2 };
const review: StatusDef = { tone: 'brand', icon: FileSearch };
const progress: StatusDef = { tone: 'warn', icon: Send };
const incomplete: StatusDef = { tone: 'warn', icon: AlertTriangle };
const rejected: StatusDef = { tone: 'danger', icon: XCircle };
const paused: StatusDef = { tone: 'warn', icon: PauseCircle };
const urgent: StatusDef = { tone: 'danger', icon: ShieldAlert };
/** One dictionary for every status text in the system (same meanings as the old StatusTag switch). Colour is never the only signal: icon + text. */
export const statusMap: Record<string, StatusDef> = {
  'بيانات كاملة': done, 'مكتمل': done, active: done, 'نشط': done, printed: done, 'تمت الطباعة': done,
  'بانتظار المراجعة': review, 'جديد': review, 'قيد المراجعة': review, pending_print: review, 'جاهز للطباعة': review,
  'قيد التنفيذ': progress, 'بانتظار رد الوزارة': progress,
  'ناقص مراته': incomplete, 'ناقص جوزها': incomplete, 'ناقص بياناته كلها': incomplete, 'ناقص أزواجهم': incomplete, 'يحتاج استكمال بيانات': incomplete, 'مطلوب استكمال بيانات': incomplete,
  'مرفوض': rejected, inactive: rejected, 'معطل': rejected,
  suspended: paused, 'موقوف': paused,
  'مؤجل': { tone: 'neutral', icon: PauseCircle },
  'طارئ': urgent, 'عاجل': urgent,
};
export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const d = statusMap[status] ?? { tone: 'neutral' as Tone, icon: Clock };
  return <Badge tone={d.tone} icon={d.icon} className={className}>{status}</Badge>;
}
