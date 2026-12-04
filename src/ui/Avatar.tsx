import { cn } from './cn';

/** Initials in a coloured disc (first letters of the first two words of the name). Decorative: the name is always shown next to it. */
export function Avatar({ name, className }: { name: string; className?: string }) {
  const words = name.trim().split(/\s+/).filter(Boolean); const initials = (words[0]?.[0] ?? '') + (words[1]?.[0] ?? '');
  return <span aria-hidden="true" className={cn('inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-ui-brand-soft text-sm font-extrabold text-ui-link', className)}>{initials || '؟'}</span>;
}
