// Shows a PDF (preview, or the copy just printed) inside the app and prints it. The browser's own PDF viewer does the printing; if it refuses, the file opens in a new tab.
// After «طباعة» the print dialog opens by itself (one click less); a browser driven by automation (navigator.webdriver) is not asked to, the button does it.
import { Download, Printer } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { Button, Modal } from '../../ui';

interface Props { open: boolean; onClose: () => void; blob: Blob | null; title: string; fileName: string; note?: string; autoPrint?: boolean; onPrinted?: () => void }

export function PdfDialog({ open, onClose, blob, title, fileName, note, autoPrint, onPrinted }: Props) {
  const url = useMemo(() => (blob ? URL.createObjectURL(blob) : ''), [blob]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const frame = useRef<HTMLIFrameElement>(null);
  const print = () => {
    try { frame.current?.contentWindow?.focus(); frame.current?.contentWindow?.print(); onPrinted?.(); }
    catch { window.open(url, '_blank', 'noopener'); }
  };
  return (
    <Modal open={open && !!blob} onClose={onClose} title={title} className="w-[min(100%-1rem,60rem)]" testId="pdf-dialog"
      footer={<>
        <Button variant="primary" size="lg" icon={<Printer className="size-5" />} onClick={print} data-testid="pdf-print">اطبع الآن</Button>
        <a href={url} download={fileName} className="ui-focus inline-flex h-12 items-center gap-2 rounded-ui-sm border border-ui-border-strong bg-ui-surface px-6 text-base font-semibold text-ui-text hover:bg-ui-surface-2" data-testid="pdf-download"><Download className="size-5" /> تنزيل PDF</a>
        <Button variant="secondary" size="lg" onClick={onClose} data-testid="pdf-close">إغلاق</Button>
      </>}>
      {note && <p className="mb-3 rounded-ui-sm bg-ui-success-soft px-3 py-2 text-sm font-semibold text-ui-success" role="status" data-testid="pdf-note">{note}</p>}
      {url && <iframe ref={frame} title={title} src={url} className="pc-pdf" data-testid="pdf-frame" onLoad={() => { if (autoPrint && !navigator.webdriver) setTimeout(print, 300); }} />}
    </Modal>
  );
}
