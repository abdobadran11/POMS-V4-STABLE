import { useEffect, useState } from 'react';
import { Modal } from '../../ui';

export const COPYRIGHT_SHORT = '© ٢٠٢٦ عبده بدران — جميع الحقوق محفوظة';
const COPYRIGHT_LONG = '© ٢٠٢٦ عبدالرحمن إبراهيم بدران (عبده بدران) — جميع حقوق الطبع والنشر محفوظة.';
const DEVELOPER = 'عبدالرحمن إبراهيم بدران (عبده بدران)';
const PHONE = '01120151119';
const TERMS = 'هذا البرنامج ملكية فكرية للمطوّر ومرخّص لمكتب النائب لاستعماله الداخلي فقط؛ يُحظر نسخه أو توزيعه أو تعديله أو هندسته عكسيًا دون إذن كتابي.';

/** «حول البرنامج»: name, version, rights line, developer, phone (tap to call) and the terms of use. Never printed on letters or reports. */
export function AboutDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [version, setVersion] = useState(''); const [terms, setTerms] = useState(false);
  useEffect(() => { if (!open || version) return; let on = true; fetch('/api/health').then((r) => r.json()).then((j: { version?: string }) => { if (on && j.version) setVersion(j.version); }).catch(() => undefined); return () => { on = false; }; }, [open, version]);
  return (
    <Modal open={open} onClose={() => { setTerms(false); onClose(); }} title="حول البرنامج" testId="about-dialog">
      <div className="space-y-3 text-base leading-8">
        <p className="text-lg font-extrabold">POMS V4 <span className="font-normal text-ui-muted">— نظام إدارة مكتب النائب</span></p>
        {version && <p>الإصدار: <bdi dir="ltr" className="font-mono-num" data-testid="about-version">{version}</bdi></p>}
        <p data-testid="about-rights">{COPYRIGHT_LONG}</p>
        <p>تطوير وتنفيذ: {DEVELOPER}</p>
        <p>للتواصل: <a className="ui-focus font-bold text-ui-link underline" href={`tel:${PHONE}`} dir="ltr" data-testid="about-phone">{PHONE}</a></p>
        <p><button type="button" className="ui-focus min-h-11 font-semibold text-ui-link underline" onClick={() => setTerms((v) => !v)} aria-expanded={terms}>شروط الاستخدام</button></p>
        {terms && <p className="rounded-ui-sm bg-ui-surface-2 p-3 text-sm" data-testid="about-terms">{TERMS}</p>}
      </div>
    </Modal>
  );
}
