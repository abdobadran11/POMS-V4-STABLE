import { useState } from 'react';

/**
 * Closing a form dialog must not lose typed work silently. `requestClose` is what Esc, the backdrop and «إلغاء» call: it does nothing while `busy`
 * (a save is running), asks first when `dirty`, and closes at once otherwise. Render a ConfirmDialog with `asking` / `stopAsking` / `discard`.
 */
export function useDiscardGuard(dirty: boolean, busy: boolean, onClose: () => void) {
  const [asking, setAsking] = useState(false);
  const requestClose = () => { if (busy) return; if (dirty) setAsking(true); else onClose(); };
  return { requestClose, asking, stopAsking: () => setAsking(false), discard: onClose };
}
