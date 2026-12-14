// Search-as-you-type picker for «مرتبط بملف»: a request, a citizen or a ministry (the server filters by what the account may see).
import { X } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { api } from './api';

export interface Picked { id: string; label: string }
interface Props { label: string; kind: 'requests' | 'citizens' | 'ministries'; value: Picked | null; onPick: (p: Picked, raw: unknown) => void; onClear: () => void; disabled?: boolean; testId: string; placeholder?: string }

const labelOf = (kind: Props['kind'], r: Record<string, any>): Picked => kind === 'requests'
  ? { id: r.id, label: `${r.requestNumber} — ${r.title}` } : kind === 'citizens' ? { id: r.id, label: `${r.fullName}${r.nationalId ? ` — ${r.nationalId}` : ''}` } : { id: r.id, label: r.name };

export function LookupPicker({ label, kind, value, onPick, onClear, disabled, testId, placeholder }: Props) {
  const id = useId(); const [q, setQ] = useState(''); const [open, setOpen] = useState(false); const [items, setItems] = useState<Record<string, any>[]>([]); const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return; let on = true; setBusy(true);
    const t = setTimeout(() => { api<Record<string, any>[]>(`/api/print/lookup/${kind}?q=${encodeURIComponent(q)}`).then((r) => { if (on) setItems(r); }).catch(() => { if (on) setItems([]); }).finally(() => { if (on) setBusy(false); }); }, q ? 250 : 0);
    return () => { on = false; clearTimeout(t); };
  }, [q, open, kind]);
  return (
    <div data-testid={testId}>
      <label htmlFor={id} className="pc-label">{label}</label>
      {value ? (
        <div className="pc-row">
          <span className="pc-pill" data-testid={`${testId}-chosen`}>{value.label}</span>
          {!disabled && <button type="button" aria-label={`إزالة: ${label}`} title="إزالة" onClick={onClear} className="ui-focus pe-btn" data-testid={`${testId}-clear`}><X className="size-5" /></button>}
        </div>
      ) : (
        <>
          <input id={id} className="pc-input" role="combobox" aria-expanded={open} aria-controls={`${id}-list`} autoComplete="off" disabled={disabled} value={q} placeholder={placeholder ?? 'اكتب للبحث أو اضغط لاختيار الأحدث'}
            onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }} data-testid={`${testId}-input`} />
          {open && (
            <div id={`${id}-list`} role="listbox" className="pc-results" aria-label={label}>
              {busy && !items.length && <p className="pc-hint" style={{ padding: '0.5rem 0.75rem' }}>جارٍ البحث…</p>}
              {!busy && !items.length && <p className="pc-hint" style={{ padding: '0.5rem 0.75rem' }}>لا توجد نتائج. جرّب كلمة أخرى.</p>}
              {items.map((r) => { const p = labelOf(kind, r); return (
                <button key={p.id} type="button" role="option" aria-selected={false} className="pc-result ui-focus" data-testid={`${testId}-option`} onMouseDown={(e) => e.preventDefault()} onClick={() => { onPick(p, r); setOpen(false); setQ(''); }}>{p.label}</button>
              ); })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
