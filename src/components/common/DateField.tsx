import { Calendar } from 'lucide-react';
import { useState, type InputHTMLAttributes } from 'react';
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
  // typed text is kept while `value` is still the one it was typed against; when the value changes from outside (e.g. suggested from the national id) the box shows the new date in the same render
  const [typed, setTyped] = useState<{ text: string; forValue: string } | null>(null);
  const shown = typed && typed.forValue === value ? typed.text : isoToDMY(value);
  const type = (raw: string) => {
    const cleaned = latin(raw).replace(/[^0-9/\-]/g, '').slice(0, 10);
    if (!cleaned) { setTyped({ text: '', forValue: '' }); onChange({ target: { value: '' } }); return; }
    const iso = parse(cleaned); const ok = iso && (!min || iso >= min) && (!max || iso <= max);
    setTyped({ text: cleaned, forValue: ok ? iso : value }); if (ok) onChange({ target: { value: iso } });
  };
  // the browser's own calendar is opened through a throw-away date box that exists only while the calendar is open (no permanent hidden control on the page)
  const openPicker = () => {
    const el = document.createElement('input'); el.type = 'date'; el.value = value || ''; if (min) el.min = min; if (max) el.max = max;
    el.style.cssText = 'position:fixed;inset-inline-end:8px;top:50%;width:1px;height:1px;opacity:0;border:0;padding:0'; el.setAttribute('aria-hidden', 'true');
    const done = () => el.remove(); el.addEventListener('change', () => { setTyped(null); onChange({ target: { value: el.value } }); done(); }); el.addEventListener('cancel', done); window.setTimeout(done, 120000);
    document.body.appendChild(el); try { el.showPicker(); } catch { el.focus(); }
  };
  return (
    <span className="relative inline-flex w-full items-center">
      <input {...rest} type="text" inputMode="numeric" dir="ltr" disabled={disabled} placeholder={placeholder} value={shown} onChange={(e) => type(e.target.value)}
        className={cn('ui-focus ui-motion h-11 w-full rounded-ui-sm border border-ui-border-strong bg-ui-surface ps-3 pe-11 text-start text-sm font-mono-num text-ui-text placeholder:text-ui-muted disabled:opacity-60', className)} />
      <button type="button" disabled={disabled} tabIndex={-1} aria-label="فتح التقويم" onClick={openPicker}
        className="absolute end-0 inline-flex size-11 items-center justify-center rounded text-ui-muted hover:text-ui-link"><Calendar className="size-4" /></button>
    </span>
  );
}
