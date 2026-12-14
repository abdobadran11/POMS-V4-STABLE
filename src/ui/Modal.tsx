import { X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Button, IconButton } from './Button';
import { cn } from './cn';
import { trapTab } from './modalA11y';

let scrollLocks = 0;
function useScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    if (scrollLocks++ === 0) document.documentElement.style.overflow = 'hidden';
    return () => { if (--scrollLocks === 0) document.documentElement.style.overflow = ''; };
  }, [active]);
}

interface DialogBase { bare?: boolean; side?: 'start' | 'end'; open: boolean; onClose: () => void; title: string; description?: string; children: ReactNode; footer?: ReactNode; dismissOnBackdrop?: boolean; className?: string; testId?: string }

/**
 * Native <dialog> opened with showModal(): focus is trapped, Esc closes, the page behind is inert, and focus returns to the opener when it closes — with no extra code.
 * Controlled: the parent owns `open`. Esc and a click on the dim backdrop call onClose (set dismissOnBackdrop={false} for forms that must not lose input).
 * Put `data-autofocus` on the element that should receive focus first (default: the dialog's first focusable control).
 */
function DialogShell({ open, onClose, title, description, children, footer, dismissOnBackdrop = true, className, testId, variant, side = 'end', bare = false }: DialogBase & { variant: 'modal' | 'drawer' }) {
  const ref = useRef<HTMLDialogElement>(null); const id = useId(); const opener = useRef<Element | null>(null);
  useScrollLock(open);
  useEffect(() => {
    const d = ref.current; if (!d) return;
    if (open && !d.open) {
      opener.current = document.activeElement; d.showModal();
      d.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    } else if (!open && d.open) {
      d.close();
      if (opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus();
    }
  }, [open]);
  // an unmount while open must not leave the page inert
  useEffect(() => () => { ref.current?.open && ref.current.close(); }, []);
  return (
    <dialog ref={ref} data-testid={testId} aria-label={bare ? title : undefined} aria-labelledby={bare ? undefined : `${id}-t`} aria-describedby={description ? `${id}-d` : undefined}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onKeyDown={(e) => { if (ref.current) trapTab(e, ref.current); }}
      onMouseDown={(e) => { if (dismissOnBackdrop && e.target === ref.current) onClose(); }}
      className={cn('ui-dialog ui-motion border border-ui-border bg-ui-raised text-start text-ui-text', variant === 'modal' ? 'm-auto w-[min(100%-2rem,34rem)] max-h-[calc(100dvh-2rem)] rounded-ui-lg shadow-ui-2' : cn('ui-drawer my-0 h-dvh max-h-none w-[min(100%,28rem)] rounded-none shadow-ui-2', side === 'end' ? 'ms-auto me-0' : 'me-auto ms-0 ui-drawer-start'), className)}>
      {open && bare && <div className="flex h-full min-h-0 flex-col">{children}</div>}
      {open && !bare && (
        <div className="flex max-h-[inherit] min-h-0 flex-col" style={variant === 'drawer' ? { height: '100dvh' } : undefined}>
          <header className="flex items-start justify-between gap-3 border-b border-ui-border px-6 py-4">
            <div className="min-w-0"><h2 id={`${id}-t`} className="border-s-4 border-ui-accent ps-3 text-xl font-extrabold leading-8">{title}</h2>{description && <p id={`${id}-d`} className="mt-1 text-sm text-ui-muted">{description}</p>}</div>
            <IconButton label="إغلاق" size="sm" onClick={onClose}><X className="size-4" /></IconButton>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
          {footer && <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-ui-border bg-ui-surface-2 px-6 py-3.5">{footer}</footer>}
        </div>
      )}
    </dialog>
  );
}

export const Modal = (p: DialogBase) => <DialogShell {...p} variant="modal" />;
export const Drawer = (p: DialogBase) => <DialogShell {...p} variant="drawer" />;

/** Yes/no question. Focus starts on the safe choice (cancel), so a stray Enter never confirms a destructive action. */
export function ConfirmDialog({ open, onClose, onConfirm, title, message, confirmLabel = 'تأكيد', cancelLabel = 'إلغاء', danger = false, busy = false }: { open: boolean; onClose: () => void; onConfirm: () => void; title: string; message: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean; busy?: boolean }) {
  return (
    <Modal open={open} onClose={onClose} title={title} dismissOnBackdrop={!busy}
      footer={<><Button variant="secondary" onClick={onClose} data-autofocus>{cancelLabel}</Button><Button variant={danger ? 'danger' : 'primary'} loading={busy} onClick={onConfirm}>{confirmLabel}</Button></>}>
      <p className="text-base leading-8">{message}</p>
    </Modal>
  );
}
