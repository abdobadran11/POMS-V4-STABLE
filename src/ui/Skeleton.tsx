import type { ComponentType, ReactNode } from 'react';
import { cn } from './cn';

/** Placeholder with a fixed size so the page does not jump when real content arrives. Decorative: hidden from screen readers. */
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('ui-motion animate-pulse rounded-ui-sm bg-ui-surface-2', className)} />;
}
export function SkeletonText({ lines = 3, className }: { lines?: number; className?: string }) {
  return <div className={cn('flex flex-col gap-2', className)} role="status" aria-label="جارٍ التحميل">{Array.from({ length: lines }, (_, i) => <Skeleton key={i} className={cn('h-3', i === lines - 1 ? 'w-2/3' : 'w-full')} />)}</div>;
}
export function EmptyState({ icon: Icon, title, description, action }: { icon?: ComponentType<{ className?: string }>; title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center" data-testid="empty-state">
      {Icon && <span className="mb-1 inline-flex size-16 items-center justify-center rounded-full bg-ui-gold-soft text-ui-gold-ink"><Icon className="size-8" /></span>}
      <p className="text-lg font-bold text-ui-text">{title}</p>
      {description && <p className="max-w-md text-base leading-7 text-ui-muted">{description}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}
