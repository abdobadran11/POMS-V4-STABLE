import { Info } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Modal } from './Modal';

/** (ⓘ) beside a screen title: the reminders and legal notes that used to sit under it as small print open in a small dialog instead. */
export function InfoHint({ title, children, label }: { title: string; children: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={label ?? `معلومة: ${title}`} aria-haspopup="dialog" data-testid="info-hint" title="معلومة"
        className="ui-focus ui-motion inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ui-link hover:bg-ui-brand-soft">
        <Info className="size-5" aria-hidden="true" />
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={title} testId="info-hint-dialog">
        <div className="space-y-2 text-sm leading-7 text-ui-text">{children}</div>
      </Modal>
    </>
  );
}
