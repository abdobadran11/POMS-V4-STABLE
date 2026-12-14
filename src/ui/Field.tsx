import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { cn } from './cn';

const control = 'ui-focus ui-motion w-full rounded-ui-sm border bg-ui-surface px-3.5 text-base text-ui-text placeholder:text-ui-muted transition-colors disabled:cursor-not-allowed disabled:opacity-60 aria-[invalid=true]:border-ui-danger border-ui-border-strong hover:border-ui-muted';

export function Input({ className, invalid, ...rest }: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  return <input aria-invalid={invalid || undefined} className={cn(control, 'h-11', className)} {...rest} />;
}
export function Select({ className, invalid, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }) {
  return <select aria-invalid={invalid || undefined} className={cn(control, 'h-11 pe-8', className)} {...rest}>{children}</select>;
}
export function Textarea({ className, invalid, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }) {
  return <textarea aria-invalid={invalid || undefined} className={cn(control, 'min-h-24 py-2.5 leading-7', className)} {...rest} />;
}

export interface FieldControlProps { id: string; 'aria-describedby'?: string; 'aria-invalid'?: true; 'aria-required'?: true }

/**
 * Label + hint + error wired together (for/id, aria-describedby, aria-invalid). The control is a render function so any input works:
 *   <Field label="الاسم" error={err}>{(p) => <Input {...p} value=... />}</Field>
 */
export function Field({ label, hint, error, required, className, children }: { label: string; hint?: string; error?: string; required?: boolean; className?: string; children: (p: FieldControlProps) => ReactNode }) {
  const id = useId(); const hintId = hint && !error ? `${id}-hint` : undefined; const errId = error ? `${id}-err` : undefined;
  const describedby = [hintId, errId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-sm font-bold text-ui-text">
        {label}{required && <span aria-hidden="true" className="ms-1 text-ui-danger">*</span>}
      </label>
      {children({ id, 'aria-describedby': describedby, ...(error ? { 'aria-invalid': true as const } : {}), ...(required ? { 'aria-required': true as const } : {}) })}
      {hint && !error && <p id={hintId} className="text-xs text-ui-muted">{hint}</p>}
      {error && <p id={errId} role="alert" className="text-xs font-semibold text-ui-danger">{error}</p>}
    </div>
  );
}
