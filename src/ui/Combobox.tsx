import { useDeferredValue, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { cn } from './cn';
import { numLocale } from '../lib/locale';

export interface ComboOption { value: string; label: string; hint?: string; /** extra text that also matches (e.g. phone, national id) */ search?: string }

/** Light normalisation so «أحمد» finds «احمد» and diacritics/case never block a match. */
const norm = (s: string) => s.toLowerCase().replace(/[ً-ٰٟ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');

/**
 * Searchable single choice for long lists (thousands of citizens): type to filter, ↑ ↓ to move, Enter to pick, Esc to close. Only the first `maxResults` matches are drawn, so the list
 * never puts thousands of nodes on the page. Accessible combobox/listbox pattern (aria-activedescendant); pass the props `<Field>` gives you (id, aria-describedby, aria-invalid).
 */
export function Combobox({ options = [], value, onChange, search, placeholder = 'اكتب للبحث…', emptyText = 'لا توجد نتائج مطابقة', maxResults = 50, className, ...aria }: {
  options?: ComboOption[]; value: string; onChange: (value: string, option?: ComboOption) => void;
  /** Server search: when given, `options` is ignored and every search (after 250 ms of typing) asks the server, which looks through ALL records. */
  search?: (q: string) => Promise<{ options: ComboOption[]; total: number }>; placeholder?: string; emptyText?: string; maxResults?: number; className?: string;
  id?: string; 'aria-describedby'?: string; 'aria-invalid'?: true; 'aria-required'?: true; name?: string;
}) {
  const auto = useId(); const id = aria.id ?? auto; const listId = `${id}-list`; const root = useRef<HTMLDivElement>(null); const input = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<ComboOption | undefined>(undefined);
  const [remote, setRemote] = useState<{ options: ComboOption[]; total: number }>({ options: [], total: 0 });
  const selected = useMemo(() => (search ? (chosen?.value === value ? chosen : undefined) : options.find((o) => o.value === value)), [options, value, search, chosen]);
  const [text, setText] = useState(selected?.label ?? ''); const [open, setOpen] = useState(false); const [active, setActive] = useState(0); const [typing, setTyping] = useState(false);
  useEffect(() => { if (!typing) setText(selected?.label ?? ''); }, [selected, typing]);
  const haystack = useMemo(() => options.map((o) => norm(o.search ?? `${o.label} ${o.hint ?? ''}`)), [options]);
  const q = norm(useDeferredValue(typing ? text : ''));
  useEffect(() => { // server search: the first look (no text) and every change of the text
    if (!search || !open) return; let on = true; const t = window.setTimeout(() => { search(typing ? text.trim() : '').then((r) => { if (on) { setRemote(r); setActive(0); } }).catch(() => undefined); }, typing ? 250 : 0);
    return () => { on = false; window.clearTimeout(t); };
  }, [search, open, text, typing]);
  const matches = useMemo(() => {
    if (search) return { out: remote.options.slice(0, maxResults), total: remote.total }; const out: ComboOption[] = []; let total = 0; for (let i = 0; i < options.length; i++) { if (!q || haystack[i].includes(q)) { total++; if (out.length < maxResults) out.push(options[i]); } } return { out, total }; }, [options, haystack, q, maxResults, search, remote]);
  const pick = (o: ComboOption) => { setChosen(o); onChange(o.value, o); setText(o.label); setTyping(false); setOpen(false); };
  const close = (revert = true) => { setOpen(false); setTyping(false); if (revert) setText(selected?.label ?? ''); };
  useEffect(() => { if (!open) return; const down = (e: MouseEvent) => { if (root.current && !root.current.contains(e.target as Node)) close(); }; document.addEventListener('mousedown', down); return () => document.removeEventListener('mousedown', down); }); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { document.getElementById(`${id}-opt-${active}`)?.scrollIntoView({ block: 'nearest' }); }, [active, id]);
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) setOpen(true); setActive((a) => Math.min(matches.out.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Home' && open) { e.preventDefault(); setActive(0); } else if (e.key === 'End' && open) { e.preventDefault(); setActive(matches.out.length - 1); }
    else if (e.key === 'Enter' && open) { e.preventDefault(); const o = matches.out[active]; if (o) pick(o); }
    else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Tab') close();
  };
  return (
    <div ref={root} className={cn('relative', className)}>
      <input ref={input} id={id} type="text" role="combobox" autoComplete="off" aria-expanded={open} aria-controls={listId} aria-autocomplete="list" aria-activedescendant={open && matches.out[active] ? `${id}-opt-${active}` : undefined}
        aria-describedby={aria['aria-describedby']} aria-invalid={aria['aria-invalid']} aria-required={aria['aria-required']} name={aria.name} placeholder={placeholder} value={text}
        onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onKeyDown={onKey}
        onChange={(e) => { setText(e.target.value); setTyping(true); setOpen(true); setActive(0); if (value && e.target.value === '') onChange(''); }}
        className="ui-focus ui-motion h-11 w-full rounded-ui-sm border border-ui-border-strong bg-ui-surface px-3.5 text-base text-ui-text placeholder:text-ui-muted aria-[invalid=true]:border-ui-danger" />
      {open && (
        <ul id={listId} role="listbox" className="absolute inset-x-0 top-full z-50 mt-1 max-h-64 overflow-y-auto rounded-ui-sm border border-ui-border bg-ui-raised py-1 text-sm shadow-ui-2">
          {matches.out.map((o, i) => (
            <li key={o.value} id={`${id}-opt-${i}`} role="option" aria-selected={o.value === value} onMouseDown={(e) => { e.preventDefault(); pick(o); }} onMouseMove={() => setActive(i)}
              className={cn('cursor-pointer px-3 py-2', i === active && 'bg-ui-brand-soft', o.value === value && 'font-bold')}>
              <span className="text-ui-text">{o.label}</span>{o.hint && <span dir="ltr" className="font-mono-num ms-2 text-xs text-ui-muted">{o.hint}</span>}
            </li>
          ))}
          {matches.out.length === 0 && <li role="option" aria-disabled="true" aria-selected="false" className="px-3 py-2 text-ui-muted">{emptyText}</li>}
          {matches.total > matches.out.length && <li role="presentation" className="border-t border-ui-border px-3 py-1.5 text-xs text-ui-muted">يُعرض أول {matches.out.length.toLocaleString(numLocale())} من {matches.total.toLocaleString(numLocale())} نتيجة — اكتب لتضييق البحث</li>}
        </ul>
      )}
    </div>
  );
}
