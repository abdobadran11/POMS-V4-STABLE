import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { cn } from './cn';

/**
 * Disclosure menu (account menu and the like): a button that opens a small panel of buttons.
 * Esc closes it and returns focus to the trigger; a click outside closes it; Tab out of the panel closes it; arrows move between items.
 * `trigger` receives the props to spread on the button; `children` is a render function so items can close the menu after acting.
 */
export function Menu({ label, trigger, children, align = 'end', className }: { label: string; trigger: (p: { 'aria-haspopup': 'menu'; 'aria-expanded': boolean; 'aria-controls'?: string; onClick: () => void }) => ReactNode; children: (close: () => void) => ReactNode; align?: 'start' | 'end'; className?: string }) {
  const [open, setOpen] = useState(false); const id = useId(); const root = useRef<HTMLDivElement>(null); const panel = useRef<HTMLDivElement>(null);
  const close = (focusTrigger = true) => { setOpen(false); if (focusTrigger) root.current?.querySelector<HTMLElement>('[aria-haspopup]')?.focus(); };
  useEffect(() => {
    if (!open) return;
    const items = () => [...(panel.current?.querySelectorAll<HTMLElement>('[role=menuitem]:not([disabled])') ?? [])];
    items()[0]?.focus();
    const down = (e: MouseEvent) => { if (root.current && !root.current.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key === 'Tab') { setOpen(false); return; }
      const list = items(); const i = list.indexOf(document.activeElement as HTMLElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); list[(i + 1) % list.length]?.focus(); } else if (e.key === 'ArrowUp') { e.preventDefault(); list[(i - 1 + list.length) % list.length]?.focus(); } else if (e.key === 'Home') { e.preventDefault(); list[0]?.focus(); } else if (e.key === 'End') { e.preventDefault(); list[list.length - 1]?.focus(); }
    };
    document.addEventListener('mousedown', down); document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key, true); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={root} className={cn('relative', className)}>
      {trigger({ 'aria-haspopup': 'menu', 'aria-expanded': open, 'aria-controls': open ? id : undefined, onClick: () => setOpen((v) => !v) })}
      {open && (
        <div ref={panel} id={id} role="menu" aria-label={label} className={cn('ui-motion absolute top-full z-50 mt-2 min-w-60 rounded-ui-md border border-ui-border bg-ui-raised p-1.5 text-ui-text shadow-ui-2', align === 'end' ? 'end-0' : 'start-0')} style={{ animation: 'ui-pop var(--ui-dur) var(--ui-ease)' }}>
          {children(() => close())}
        </div>
      )}
    </div>
  );
}
export const menuItemClass = 'ui-focus ui-motion flex w-full items-center gap-2.5 rounded-ui-sm px-3 py-2 text-start text-sm font-semibold text-ui-text transition-colors hover:bg-ui-surface-2';
