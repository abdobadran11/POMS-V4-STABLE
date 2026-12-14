import { Calendar } from 'lucide-react';
import { useEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { cn } from '../../ui/cn';
import { dmyToIso, isoToDMY } from '../../utils/formatters';

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const latin = (s: string) => s.replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)));
const parse = (raw: string) => { const t = latin(raw.trim()); return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : dmyToIso(t); };

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange' | 'min' | 'max'> & { value: string; onChange: (e: { target: { value: string } }) => void; min?: string; max?: string };

/**
 * Drop-in for `<input type="date">` with the same value (YYYY-MM-DD) and `onChange(e.target.value)`, but shown as يوم/شهر/سنة (the browser's own date box follows the computer's language and often shows mm/dd/yyyy).
 * Typing accepts 23/11/2026 or 2026-11-23; the calendar button opens the browser picker. Every attribute (aria-label, data-testid, disabled…) goes to the text box.
 */
export function DateField({ value, onChange, className, min, max, disabled, placeholder = 'يوم/شهر/سنة', ...rest }: Props) {
  const [text, setText] = useState(() => isoToDMY(value)); const picker = useRef<HTMLInputElement>(null);
  useEffect(() => { setText((cur) => (parse(cur) === value ? cur : isoToDMY(value))); }, [value]);
  const type = (raw: string) => {
    const cleaned = latin(raw).replace(/[^0-9/\-]/g, '').slice(0, 10); setText(cleaned);
    if (!cleaned) { onChange({ target: { value: '' } }); return; }
    const iso = parse(cleaned); if (iso && (!min || iso >= min) && (!max || iso <= max)) onChange({ target: { value: iso } });
  };
  return (
    <span className="relative inline-flex w-full items-center">
      <input {...rest} type="text" inputMode="numeric" dir="ltr" disabled={disabled} placeholder={placeholder} value={text} onChange={(e) => type(e.target.value)}
        className={cn('ui-focus ui-motion h-11 w-full rounded-ui-sm border border-ui-border-strong bg-ui-surface ps-3 pe-11 text-start text-sm font-mono-num text-ui-text placeholder:text-ui-muted disabled:opacity-60', className)} />
      <button type="button" disabled={disabled} tabIndex={-1} aria-label="فتح التقويم" onClick={() => { try { picker.current?.showPicker(); } catch { picker.current?.focus(); } }}
        className="absolute end-0 inline-flex size-11 items-center justify-center rounded text-ui-muted hover:text-ui-link"><Calendar className="size-4" /></button>
      <input ref={picker} type="date" tabIndex={-1} aria-label="اختيار التاريخ من التقويم" value={value || ''} min={min} max={max} onChange={(e) => { setText(isoToDMY(e.target.value)); onChange({ target: { value: e.target.value } }); }} className="pointer-events-none absolute end-1 opacity-0" style={{ width: 1, height: 1, minWidth: 0, padding: 0, border: 0 }} />
    </span>
  );
}
