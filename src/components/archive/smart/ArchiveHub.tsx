import React, { useEffect, useState } from 'react';
import './dms.css';
import { useAuth } from '../../../context/AuthContext';
import { ArchiveView } from '../ArchiveView';
import { AdminPanel } from './AdminPanel';
import { ClassifyReview } from './ClassifyReview';
import { DmsDashboard } from './DmsDashboard';
import { ScannerCenter } from './ScannerCenter';
import { SmartArchive, type ExplorerFilter } from './SmartArchive';

type Tab = 'explorer' | 'dashboard' | 'scanner' | 'classify' | 'admin' | 'classic';
const lsGet = (k: string) => { try { return window.localStorage.getItem(k); } catch { return null; } };

/** Smart Archive hub: the new explorer + dashboard + scanner + classification + admin, with the previous archive screen kept as a tab. */
export function ArchiveHub({ openDocumentId, openFolderId, openNonce, ...props }: React.ComponentProps<typeof ArchiveView> & { openDocumentId?: string; openFolderId?: string; openNonce?: number }) {
  const { hasPermission: can } = useAuth();
  const [tab, setTab] = useState<Tab>('explorer');
  const [dark, setDark] = useState(() => { const v = lsGet('dms_dark'); return v ? v === '1' : false; });
  const [filter, setFilter] = useState<ExplorerFilter | undefined>();
  const [bump, setBump] = useState(0);
  useEffect(() => { if (openDocumentId || openFolderId) { setTab('explorer'); setFilter({ folderId: openFolderId ?? null, openDocId: openDocumentId, nonce: openNonce ?? Date.now() }); } }, [openDocumentId, openFolderId, openNonce]);
  const toggle = () => setDark((d) => { try { window.localStorage.setItem('dms_dark', d ? '0' : '1'); } catch { /* ignore */ } return !d; });
  const tabs: [Tab, string, boolean][] = [['explorer', 'المستكشف', true], ['dashboard', 'لوحة الأرشيف', true], ['scanner', 'الاسكنر', can('archive.scan')], ['classify', 'التصنيف الذكي', can('archive.edit')], ['admin', 'الإدارة', can('archive.admin')], ['classic', 'الأرشيف التقليدي', true]];
  return (
    <div className={`dms-root ${dark ? 'dms-dark' : ''} rounded-xl p-2`} style={{ minHeight: '78vh' }} dir="rtl">
      <div className="flex flex-wrap gap-1 mb-2" role="tablist" aria-label="أقسام الأرشيف">
        {tabs.filter(([, , show]) => show).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={`dms-btn ${tab === k ? 'dms-btn-primary' : ''}`} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'explorer' && <div style={{ height: 'calc(100vh - 170px)', minHeight: 520 }}><SmartArchive key={bump} dark={dark} onToggleTheme={toggle} filter={filter} onOpenScanner={() => setTab('scanner')} /></div>}
      {tab === 'dashboard' && <DmsDashboard onFilter={(f) => { setFilter(f); setTab('explorer'); }} />}
      {tab === 'scanner' && <ScannerCenter onSaved={() => setBump((b) => b + 1)} />}
      {tab === 'classify' && <ClassifyReview onChanged={() => setBump((b) => b + 1)} />}
      {tab === 'admin' && <AdminPanel />}
      {tab === 'classic' && <div className="bg-[#F5F7FA] rounded-lg p-2" style={{ color: '#0F172A' }}><ArchiveView {...props} /></div>}
    </div>
  );
}
