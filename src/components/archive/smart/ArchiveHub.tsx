import { useTheme } from '../../../context/ThemeContext';
import React, { useEffect, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { useUiFlags } from '../../../context/UiFlagsContext';
import { TabPanel, Tabs } from '../../../ui';
import { ArchiveView } from '../ArchiveView';
import { AdminPanel } from './AdminPanel';
import { ClassifyReview } from './ClassifyReview';
import { DmsDashboard } from './DmsDashboard';
import { ScannerCenter } from './ScannerCenter';
import { SmartArchive, type ExplorerFilter } from './SmartArchive';

type Tab = 'explorer' | 'dashboard' | 'scanner' | 'classify' | 'admin' | 'classic';

/** Smart Archive hub: the new explorer + dashboard + scanner + classification + admin, with the previous archive screen kept as a tab. */
export function ArchiveHub({ openDocumentId, openFolderId, openNonce, ...props }: React.ComponentProps<typeof ArchiveView> & { openDocumentId?: string; openFolderId?: string; openNonce?: number }) {
  const { hasPermission: can } = useAuth();
  const { showLegacyUi } = useUiFlags();
  const [tab, setTab] = useState<Tab>('explorer');
  const { dark, toggle } = useTheme();
  const [filter, setFilter] = useState<ExplorerFilter | undefined>();
  const [bump, setBump] = useState(0);
  useEffect(() => { if (openDocumentId || openFolderId) { setTab('explorer'); setFilter({ folderId: openFolderId ?? null, openDocId: openDocumentId, nonce: openNonce ?? Date.now() }); } }, [openDocumentId, openFolderId, openNonce]);
  const tabs: [Tab, string, boolean][] = [['explorer', 'المستكشف', true], ['dashboard', 'لوحة الأرشيف', true], ['scanner', 'الاسكنر', can('archive.scan')], ['classify', 'التصنيف الذكي', can('archive.edit')], ['admin', 'الإدارة', can('archive.admin')], ['classic', 'الأرشيف التقليدي', showLegacyUi && true]];
  const visible = tabs.filter(([, , show]) => show);
  return (
    <div className="rounded-ui-lg bg-ui-bg p-2 text-ui-text" style={{ minHeight: '78vh' }} data-testid="dms-root" dir="rtl">
      <Tabs idBase="archive-hub" label="أقسام الأرشيف" className="mb-2" value={tab} onChange={setTab} items={visible.map(([id, label]) => ({ id, label }))} />
      <TabPanel base="archive-hub" id="explorer" active={tab === 'explorer'}><div style={{ height: 'calc(100vh - 170px)', minHeight: 520 }}><SmartArchive key={bump} dark={dark} onToggleTheme={toggle} filter={filter} onOpenScanner={() => setTab('scanner')} /></div></TabPanel>
      <TabPanel base="archive-hub" id="dashboard" active={tab === 'dashboard'}><DmsDashboard onFilter={(f) => { setFilter(f); setTab('explorer'); }} /></TabPanel>
      <TabPanel base="archive-hub" id="scanner" active={tab === 'scanner'}><ScannerCenter onSaved={() => setBump((b) => b + 1)} /></TabPanel>
      <TabPanel base="archive-hub" id="classify" active={tab === 'classify'}><ClassifyReview onChanged={() => setBump((b) => b + 1)} /></TabPanel>
      <TabPanel base="archive-hub" id="admin" active={tab === 'admin'}><AdminPanel /></TabPanel>
      {showLegacyUi && <TabPanel base="archive-hub" id="classic" active={tab === 'classic'}><div className="rounded-ui-md bg-ui-bg p-2"><ArchiveView {...props} /></div></TabPanel>}
    </div>
  );
}
