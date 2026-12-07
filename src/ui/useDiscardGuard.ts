import { useEffect, useRef, useState } from 'react';

/**
 * Closing a form dialog must not lose typed work silently. `requestClose` is what Esc, the backdrop and «إلغاء» call: it does nothing while `busy`
 * (a save is running), asks first when `dirty`, and closes at once otherwise. Render a ConfirmDialog with `asking` / `stopAsking` / `discard`.
 */
export function useDiscardGuard(dirty: boolean, busy: boolean, onClose: () => void) {
  const [asking, setAsking] = useState(false);
  const requestClose = () => { if (busy) return; if (dirty) setAsking(true); else onClose(); };
  return { requestClose, asking, stopAsking: () => setAsking(false), discard: () => { setAsking(false); onClose(); } };
}

/** true once `values` differ from what they were on the render where `open` turned true (the form is filled/reset in the same batch that opens it). */
export function useDirty(open: boolean, values: unknown): boolean {
  const key = JSON.stringify(values); const base = useRef<string | null>(null);
  useEffect(() => { base.current = open ? key : null; }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return open && base.current !== null && base.current !== key;
}
