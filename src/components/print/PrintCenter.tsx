// «الطباعة»: the print centre. Replaces the old letters screen in the menu (the old screen stays as code and routes, hidden behind the office switch «showLegacyUi»: App.tsx passes it as `legacy`).
import { HelpCircle } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useToast } from '../../context/ToastContext';
import { Button, EmptyState, PageHeader, SkeletonText, TabPanel, Tabs, type TabItem } from '../../ui';
import { api, errMsg, type PrintState } from './api';
import { DocumentsTab } from './DocumentsTab';
import { EditorScreen } from './EditorScreen';
import { LetterheadsTab } from './LetterheadsTab';
import { PrintTour } from './PrintTour';
import { TemplatesTab } from './TemplatesTab';
import './print.css';

type Tab = 'documents' | 'templates' | 'letterheads' | 'legacy';

/** `linkRequestId` + `linkNonce`: «اكتب خطابًا لهذا الطلب» from a request file opens a new letter already linked to it (a new nonce each time it is pressed). */
export function PrintCenter({ legacy, linkRequestId, linkNonce }: { legacy?: ReactNode; linkRequestId?: string; linkNonce?: number }) {
  const { showToast } = useToast();
  const [state, setState] = useState<PrintState | null>(null); const [err, setErr] = useState('');
  const [tab, setTab] = useState<Tab>('documents'); const [open, setOpen] = useState<string | null>(null); const [tour, setTour] = useState(false); const [tick, setTick] = useState(0);

  useEffect(() => {
    api<PrintState>('/api/print/state').then((s) => { setState(s); if (!s.tourDone) setTour(true); }).catch((e) => setErr(errMsg(e)));
  }, []);
  const lastLink = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!state || !linkRequestId || !linkNonce || lastLink.current === linkNonce || !state.can.design) return;
    lastLink.current = linkNonce;
    api<{ id: string }>('/api/print/documents', 'POST', { templateId: 'built-in:official-letter', requestId: linkRequestId }).then((d) => { setOpen(d.id); setTab('documents'); }).catch((e) => showToast(errMsg(e), 'error'));
  }, [state, linkRequestId, linkNonce]); // eslint-disable-line react-hooks/exhaustive-deps
  const finishTour = () => { setTour(false); api('/api/print/state/tour-done', 'POST', {}).catch(() => undefined); };
  const replayTour = async () => { await api('/api/print/state/tour-done', 'DELETE').catch(() => undefined); setTour(true); };

  async function useTemplate(templateId: string, name: string) {
    try { const d = await api<{ id: string }>('/api/print/documents', 'POST', { templateId, title: name }); setOpen(d.id); setTab('documents'); } catch (e) { showToast(errMsg(e), 'error'); }
  }

  if (err) return <div className="print-app" dir="rtl"><div className="pc-card"><EmptyState title="الطباعة غير متاحة لحسابك" description={err} /></div></div>;
  if (!state) return <div className="print-app" dir="rtl"><SkeletonText lines={6} /></div>;

  if (open) return <div className="print-app" dir="rtl"><EditorScreen key={open} docId={open} state={state} onClose={() => { setOpen(null); setTick((t) => t + 1); }} onOpen={(id) => setOpen(id)} onGoLetterheads={() => { setOpen(null); setTab('letterheads'); }} /></div>;

  const items: TabItem<Tab>[] = [{ id: 'documents', label: 'المستندات', testId: 'tab-documents' }, { id: 'templates', label: 'القوالب', testId: 'tab-templates' }, { id: 'letterheads', label: 'الترويسات', testId: 'tab-letterheads' }];
  if (legacy) items.push({ id: 'legacy', label: 'الخطابات القديمة', testId: 'tab-legacy' });
  return (
    <div className="print-app" dir="rtl" data-testid="print-center">
      <PageHeader title="الطباعة" description="اكتب خطابًا أو مذكرة على صفحة A4، وأدرج البيانات بنقرة، ثم اطبعه أو احفظه في الأرشيف." actions={<Button variant="secondary" icon={<HelpCircle className="size-5" />} onClick={() => void replayTour()} data-testid="tour-again">جولة سريعة</Button>} />
      <PrintTour open={tour} onDone={finishTour} />
      <Tabs<Tab> items={items} value={tab} onChange={setTab} label="أقسام الطباعة" idBase="print" className="mb-5" />
      <TabPanel base="print" id="documents" active={tab === 'documents'}><DocumentsTab state={state} onOpen={setOpen} refreshKey={tick} /></TabPanel>
      <TabPanel base="print" id="templates" active={tab === 'templates'}><TemplatesTab state={state} onUse={(id, name) => void useTemplate(id, name)} /></TabPanel>
      <TabPanel base="print" id="letterheads" active={tab === 'letterheads'}><LetterheadsTab state={state} /></TabPanel>
      {legacy && <TabPanel base="print" id="legacy" active={tab === 'legacy'}>{legacy}</TabPanel>}
    </div>
  );
}
