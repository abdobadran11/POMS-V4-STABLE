import { useCallback, useState } from 'react';

/**
 * Inline form errors keyed by field name. A screen validates on submit, calls `setErrors(map)`, then `focusFirst(form)` so keyboard and screen-reader users land on the first
 * wrong field (it is announced with its message: <Field> links the error text with aria-describedby). Typing in a field removes that field's error with `clear(name)`.
 * Server answers stay the authority: a message the server returns can be shown under its field the same way.
 */
export function useFieldErrors() {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const clear = useCallback((name: string) => setErrors((e) => (e[name] ? { ...e, [name]: '' } : e)), []);
  const reset = useCallback(() => setErrors({}), []);
  const focusFirst = useCallback((form: HTMLElement | null) => { requestAnimationFrame(() => form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()); }, []);
  return { errors, setErrors, clear, reset, focusFirst };
}
