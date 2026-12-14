import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from './cn';

export interface TabItem<T extends string> { id: T; label: string; badge?: ReactNode; disabled?: boolean; testId?: string }

/**
 * Accessible tab list (roving tabindex, arrow keys that follow the reading direction, Home/End). Panels: <TabPanel base={base} id=... active=...>.
 * Pass the same `idBase` to the Tabs and to each TabPanel so aria-controls / aria-labelledby line up.
 */
export function Tabs<T extends string>({ items, value, onChange, label, idBase, className }: { items: TabItem<T>[]; value: T; onChange: (v: T) => void; label: string; idBase?: string; className?: string }) {
  const auto = useId(); const base = idBase ?? auto; const list = useRef<HTMLDivElement>(null);
  const enabled = items.filter((i) => !i.disabled);
  // aria-controls is only set when the panel really exists (screens that render their own conditional panels have none to point at)
  const [panelId, setPanelId] = useState<string | null>(null);
  useLayoutEffect(() => { const id = `${base}-panel-${value}`; setPanelId(document.getElementById(id) ? id : null); }, [base, value, items.length]);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    const next = rtl ? 'ArrowLeft' : 'ArrowRight'; const prev = rtl ? 'ArrowRight' : 'ArrowLeft';
    const idx = enabled.findIndex((i) => i.id === value); let to = -1;
    if (e.key === next) to = (idx + 1) % enabled.length; else if (e.key === prev) to = (idx - 1 + enabled.length) % enabled.length; else if (e.key === 'Home') to = 0; else if (e.key === 'End') to = enabled.length - 1;
    if (to < 0) return;
    e.preventDefault(); const target = enabled[to]; onChange(target.id);
    list.current?.querySelector<HTMLElement>(`#${CSS.escape(`${base}-tab-${target.id}`)}`)?.focus();
  };
  return (
    <div ref={list} role="tablist" aria-label={label} onKeyDown={onKey} className={cn('flex gap-1 overflow-x-auto border-b border-ui-border', className)}>
      {items.map((t) => {
        const selected = t.id === value;
        return (
          <button key={t.id} id={`${base}-tab-${t.id}`} type="button" role="tab" data-testid={t.testId} aria-selected={selected} aria-controls={selected ? panelId ?? undefined : undefined} tabIndex={selected ? 0 : -1} disabled={t.disabled} onClick={() => onChange(t.id)}
            className={cn('ui-focus ui-motion -mb-px inline-flex min-h-11 items-center gap-2 whitespace-nowrap border-b-[3px] px-4 py-2.5 text-base font-semibold transition-colors disabled:opacity-50', selected ? 'border-ui-accent font-bold text-ui-link' : 'border-transparent text-ui-muted hover:text-ui-text')}>
            {t.label}{t.badge}
          </button>
        );
      })}
    </div>
  );
}
export function TabPanel({ base, id, active, children, className }: { base: string; id: string; active: boolean; children: ReactNode; className?: string }) {
  return <div role="tabpanel" id={`${base}-panel-${id}`} aria-labelledby={`${base}-tab-${id}`} hidden={!active} tabIndex={0} className={cn('ui-focus', className)}>{active ? children : null}</div>;
}
