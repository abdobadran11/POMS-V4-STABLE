import type { ComponentType, HTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';
import type { Tone } from './Badge';

export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('rounded-ui-md border border-ui-border bg-ui-surface text-ui-text shadow-ui-1', className)} {...rest} />;
}
export function CardHeader({ title, actions, className }: { title: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex items-center justify-between gap-3 border-b border-ui-border px-5 py-3.5', className)}>
      <h3 className="border-s-4 border-ui-accent ps-3 text-base font-extrabold leading-6">{title}</h3>
      {actions}
    </div>
  );
}

const accent: Record<Tone, string> = { neutral: 'text-ui-text', brand: 'text-ui-link', success: 'text-ui-success', warn: 'text-ui-warn', danger: 'text-ui-danger', info: 'text-ui-info' };
/** Number tile for dashboards. `value` stays LTR-isolated so digits never reorder inside Arabic text. */
export function KpiCard({ label, value, hint, tone = 'neutral', icon: Icon }: { label: string; value: ReactNode; hint?: string; tone?: Tone; icon?: ComponentType<{ className?: string }> }) {
  return (
    <Card className="flex flex-col gap-1 p-4">
      <div className="flex items-center justify-between gap-2 text-sm text-ui-muted"><span>{label}</span>{Icon && <Icon className="size-4" />}</div>
      <div dir="ltr" className={cn('text-start text-2xl font-extrabold tabular-nums', accent[tone])} style={{ unicodeBidi: 'isolate' }}>{value}</div>
      {hint && <div className="text-xs text-ui-muted">{hint}</div>}
    </Card>
  );
}
