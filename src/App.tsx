/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { OpenRef } from './components/search/GlobalSearch';
import { lazy, Suspense, useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { UiFlagsProvider, useUiFlags } from './context/UiFlagsContext';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { DigitsLocalizer } from './components/common/DigitsLocalizer';
import { OfflineIndicator } from './components/common/PWAInstallButton';
import { LoginScreen } from './components/auth/LoginScreen';
import { ErpShell } from './components/layout/ErpShell';
import { RoleDashboard } from './components/dashboards/RoleDashboard';
import { WhatsAppProvider } from './components/whatsapp/WhatsAppContext';
import { ChatProvider, useChat } from './components/chat/ChatContext';
import { QuickChatPanel } from './components/chat/QuickChat';
import { ExecutiveDashboard } from './components/dashboards/ExecutiveDashboard';
import { usePomsData, type HeavyKey } from './hooks/usePomsData';
// heavy sections load on first use (code splitting): the first screen opens faster on modest office PCs
// Screens load the first time they are opened (Excel/Word/QR/charts are on-demand too); likely next screens are fetched while the browser is idle — see prefetchLikelyScreens
const CitizenRegisterPortal = lazy(() => import('./components/portal/CitizenRegisterPortal').then((m) => ({ default: m.CitizenRegisterPortal })));
const CitizensView = lazy(() => import('./components/citizens/CitizensView').then((m) => ({ default: m.CitizensView })));
const RequestsView = lazy(() => import('./components/requests/RequestsView').then((m) => ({ default: m.RequestsView })));
const ChatWindow = lazy(() => import('./components/chat/ChatWindow').then((m) => ({ default: m.ChatWindow })));
const CitizensHub = lazy(() => import('./components/c360/CitizensHub').then((m) => ({ default: m.CitizensHub })));
const ArchiveHub = lazy(() => import('./components/archive/smart/ArchiveHub').then((m) => ({ default: m.ArchiveHub })));
const PrintCenter = lazy(() => import('./components/print/PrintCenter').then((m) => ({ default: m.PrintCenter })));
const LetterBuilderView = lazy(() => import('./components/letters/LetterBuilderView').then((m) => ({ default: m.LetterBuilderView })));
const ActivityReport = lazy(() => import('./components/reports/ActivityReport').then(m=>({default:m.ActivityReport})));
const PresenceView = lazy(() => import('./components/presence/PresenceView').then(m=>({default:m.PresenceView})));
const MonitorView = lazy(() => import('./components/monitor/MonitorView').then(m=>({default:m.MonitorView})));
const MissionsView = lazy(() => import('./components/missions/MissionsView').then(m=>({default:m.MissionsView})));
const EmployeesView = lazy(() => import('./components/employees/EmployeesView').then((m) => ({ default: m.EmployeesView })));
const ReportsView = lazy(() => import('./components/reports/ReportsView').then((m) => ({ default: m.ReportsView })));
const TrashView = lazy(() => import('./components/trash/TrashView').then((m) => ({ default: m.TrashView })));
const SettingsView = lazy(() => import('./components/settings/SettingsView').then((m) => ({ default: m.SettingsView })));
const WhatsAppSettingsView = lazy(() => import('./components/whatsapp/WhatsAppSettingsView').then((m) => ({ default: m.WhatsAppSettingsView })));
const EformsView = lazy(() => import('./components/eforms/EformsView').then((m) => ({ default: m.EformsView })));
const ChatReviewView = lazy(() => import('./components/chat/ChatReviewView').then((m) => ({ default: m.ChatReviewView })));
const RegisterWizard = lazy(() => import('./components/c360/RegisterWizard').then((m) => ({ default: m.RegisterWizard })));
const SystemCenter = lazy(() => import('./components/system/SystemCenter').then((m) => ({ default: m.SystemCenter })));
const DirectoryView = lazy(() => import('./components/c360/DirectoryView').then((m) => ({ default: m.DirectoryView })));
const HealthView = lazy(() => import('./components/c360/HealthView').then((m) => ({ default: m.HealthView })));
const CorrespondenceView = lazy(() => import('./components/c360/CorrespondenceView').then((m) => ({ default: m.CorrespondenceView })));
// design-system preview: development servers only (import.meta.env.DEV is false in the production bundle, so this chunk is never emitted)
const UiKit = import.meta.env.DEV ? lazy(() => import('./ui/UiKit')) : null;
const MinistriesView = lazy(() => import('./components/ministries/MinistriesView').then((m) => ({ default: m.MinistriesView })));
import { AppSection } from './types/poms';
import { PROFILE_TABS, type ProfileTab } from './components/c360/CitizenProfile';
import type { FollowUpFilter } from './components/c360/followUp';
import { DashWidgets } from './components/c360/DashWidgets';
import { NewFileDialog, type FileDirection } from './components/requests/NewFileDialog';
import { FollowTabs } from './components/layout/FollowTabs';
import { HomeDashboard } from './components/home/HomeDashboard';
import { MoreHub } from './components/layout/MoreHub';
import { FOLLOW_SECTIONS } from './components/layout/navConfig';

const VALID_SECTIONS: AppSection[] = [
  'dashboard',
  'system',
  'citizens',
  'requests',
  'ministries',
  'citizens360',
  'directory',
  'health',
  'outgoing',
  'incoming',
  'archive',
  'letters',
  'employees',
  'missions',
  'monitor',
  'presence',
  'activityReport',
  'reports',
  'trash',
  'whatsapp',
  'messenger',
  'chat_review',
  'eforms',
  'settings',
  'more',
];

function getInitialSectionFromHash(): AppSection {
  const hash = window.location.hash.replace(/^#/, '').replace(/^c360\/.*/, 'citizens360') as AppSection;
  return VALID_SECTIONS.includes(hash) ? hash : 'dashboard';
}


/** After the first screen has painted and the browser is idle, warm the cache with the screens people open most (skipped when the browser asks to save data). */
function prefetchLikelyScreens() {
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (conn?.saveData) return;
  const idle = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 1500));
  idle(() => { void import('./components/c360/CitizensHub'); void import('./components/requests/RequestsView'); void import('./components/archive/smart/ArchiveHub'); void import('./components/chat/ChatWindow'); }, { timeout: 6000 });
}

/** Big lists a screen still reads from memory (screens converted to server lists need none). They load the first time the screen opens, then stay fresh through refresh(). */
const NEEDS: Partial<Record<AppSection, HeavyKey[]>> = {
  letters: ['requests', 'citizens', 'printedDocs', 'requestMinistries'],
  settings: ['storageStats'],
  archive: ['storageStats'],
  messenger: ['requests', 'archiveDocs'],
  chat_review: ['requests'],
};

/** The quick chat panel attaches requests and archive documents: its lists load the first time the panel is opened. */
function EnsureChatData({ ensure }: { ensure: (keys: HeavyKey[]) => Promise<void> }) {
  const chat = useChat();
  useEffect(() => { if (chat.quickOpen) void ensure(['requests', 'archiveDocs']); }, [chat.quickOpen, ensure]);
  return null;
}

function PomsAppContent() {
  const { employee, loading, hasPermission } = useAuth();
  const data = usePomsData();
  const { showLegacyUi } = useUiFlags();

  const [isPublicPortal, setIsPublicPortal] = useState<boolean>(() =>
    window.location.pathname.startsWith('/register')
  );
  const [activeSection, setActiveSection] = useState<AppSection>(() => getInitialSectionFromHash());
  const [registerOpen, setRegisterOpen] = useState(false);
  const [c3Version, setC3Version] = useState(0);
  const openRegister = () => setRegisterOpen(true);
  const [openCreateRequest, setOpenCreateRequest] = useState(false);
  const [newFile, setNewFile] = useState<FileDirection | null>(null);
  const [letterLink, setLetterLink] = useState<{ id: string; nonce: number } | null>(null);
  const [openCreateMinistry, setOpenCreateMinistry] = useState(false);
  const [openUploadArchive, setOpenUploadArchive] = useState(false);
  const [openCreateEmployee, setOpenCreateEmployee] = useState(false);
  const [c360Open, setC360Open] = useState<string | undefined>(() => { const m = /^#c360\/([^/]+)/.exec(window.location.hash); return m ? decodeURIComponent(m[1]) : undefined; });
  /** deep link #c360/<file-number>/<tab> opens the file on that tab (e.g. social, docs, timeline) */
  const [c360Tab] = useState<ProfileTab | undefined>(() => { const m = /^#c360\/[^/]+\/([a-z]+)/.exec(window.location.hash); return m && (PROFILE_TABS as readonly string[]).includes(m[1]) ? (m[1] as ProfileTab) : undefined; });
  const [openTarget, setOpenTarget] = useState<{ section: AppSection; requestId?: string; documentId?: string; folderId?: string; nonce: number } | null>(null);
  const [outgoingFilter, setOutgoingFilter] = useState<FollowUpFilter | ''>('');
  useEffect(() => { if (activeSection !== 'outgoing') setOutgoingFilter(''); }, [activeSection]);
  const [searchCarryOver, setSearchCarryOver] = useState<{ section: AppSection; query: string } | null>(null);
  // the correspondence tabs and the archive open the ORIGINAL request (the same details dialog the request log opens) through this event
  useEffect(() => {
    const open = (e: Event) => { const id = (e as CustomEvent<string>).detail; if (typeof id === 'string' && id) { setSearchCarryOver(null); setOpenTarget({ section: 'requests', requestId: id, nonce: Date.now() }); setActiveSection('requests'); } };
    window.addEventListener('poms:open-request', open);
    return () => window.removeEventListener('poms:open-request', open);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setIsPublicPortal(window.location.pathname.startsWith('/register'));
      setActiveSection(getInitialSectionFromHash());
    };
    window.addEventListener('popstate', onPopState);
    window.addEventListener('hashchange', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('hashchange', onPopState);
    };
  }, []);

  useEffect(() => { if (employee && !isPublicPortal) prefetchLikelyScreens(); }, [employee, isPublicPortal]);
  const ensureData = data.ensure;
  useEffect(() => { const keys = activeSection === 'letters' && !showLegacyUi ? undefined : NEEDS[activeSection]; if (employee && keys) void ensureData(keys); }, [activeSection, employee, ensureData, showLegacyUi]);

  useEffect(() => {
    if (employee && !isPublicPortal) {
      const targetHash = `#${activeSection}`;
      if (window.location.hash !== targetHash) {
        window.history.replaceState({}, '', `${window.location.pathname}${targetHash}`);
      }
    } else if (!employee && !loading && !window.location.hash) {
      setActiveSection('dashboard');
    }
  }, [employee, loading, isPublicPortal, activeSection]);

  const navigatePortal = (showPortal: boolean) => {
    setIsPublicPortal(showPortal);
    const nextPath = showPortal ? '/register' : '/';
    if (window.location.pathname !== nextPath) {
      window.history.pushState({}, '', nextPath);
    }
  };

  // Opens a global-search hit in place: the request detail, the archive document / folder, a chat conversation, or the section filtered by the hit's text.
  const handleOpenSearchResult = (ref: OpenRef) => {
    const section = (ref.section as AppSection) || 'dashboard'; const query = typeof ref.query === 'string' ? ref.query : '';
    setSearchCarryOver(query && !ref.openRequestId && !ref.documentId ? { section, query } : null);
    setOpenTarget({ section, requestId: typeof ref.openRequestId === 'string' ? ref.openRequestId : undefined, documentId: typeof ref.documentId === 'string' ? ref.documentId : undefined, folderId: typeof ref.folderId === 'string' ? ref.folderId : undefined, nonce: Date.now() });
    setActiveSection(section);
    if (typeof ref.conversationId === 'string') window.setTimeout(() => window.dispatchEvent(new CustomEvent('poms:open-conversation', { detail: ref.conversationId })), 250);
  };

  const handleJumpToSearchResult = (section: AppSection, query: string) => {
    setSearchCarryOver({ section, query });
    setActiveSection(section);
  };

  if (isPublicPortal) {
    return <Suspense fallback={<div role="status" aria-live="polite" className="p-8 text-center text-sm text-slate-500">جارٍ التحميل…</div>}><CitizenRegisterPortal onBackToLogin={() => navigatePortal(false)} /></Suspense>;
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F5F7FA] flex items-center justify-center">
        <div className="bg-white border border-slate-200 rounded-xl px-8 py-6 text-center">
          <div className="w-8 h-8 border-2 border-[#0F2C59] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm font-semibold text-[#0F2C59]">جارٍ تحميل نظام مكتب النائب محمد كليب...</p>
        </div>
      </div>
    );
  }

  if (!employee) {
    return <LoginScreen onOpenCitizenPortal={() => navigatePortal(true)} />;
  }

  // sidebar badges come from the database, never from counting a loaded list
  const pendingReviewCount = data.counts.pendingReview;
  const pendingPrintCount = data.counts.pendingPrint;
  const heavyLoading = data.loadingData || data.loadingHeavy;

  return (
    <ChatProvider>
    <EnsureChatData ensure={data.ensure} />
    <WhatsAppProvider
      groups={data.whatsappGroups}
      templates={data.whatsappTemplates}
      ministries={data.ministries}
      requestMinistries={data.requestMinistries}
      onRefresh={data.refresh}
    >
    <ErpShell
      activeSection={activeSection}
      onSelectSection={(sec) => {
        setSearchCarryOver(null);
        setActiveSection(sec);
      }}
      onJumpToSearchResult={handleJumpToSearchResult}
      onOpenSearchResult={handleOpenSearchResult}
      onOpenCitizenPortal={() => navigatePortal(true)}
      pendingReviewCount={pendingReviewCount}
      pendingPrintCount={pendingPrintCount}
      trashCount={data.counts.trash}
      employees={data.employees}
      notifications={data.notifications}
      onRefreshNotifications={data.refreshNotifications}
    >
      <Suspense fallback={<div role="status" aria-live="polite" className="p-8 text-center text-sm text-slate-500" data-testid="section-loading">جارٍ التحميل…</div>}>
      {activeSection === 'dashboard' && <HomeDashboard onNavigate={(section, filter) => { setOutgoingFilter(filter ?? ''); setActiveSection(section); }} onNewFile={setNewFile} refreshKey={c3Version + data.dataVersion} />}
      {/* the previous dashboards stay in the code and come back with the office switch «وظائف قديمة» (showLegacyUi); the new home carries the quick buttons, so the old strip gets none */}
      {activeSection === 'dashboard' && showLegacyUi && <div data-testid="legacy-dashboard" className="mt-8">
      {activeSection === 'dashboard' && <DashWidgets onNavigate={(section, filter) => { setOutgoingFilter(filter ?? ''); setActiveSection(section); }} refreshKey={c3Version} />}
      {activeSection === 'dashboard' && hasPermission('dashboard.manager') && (
        <ExecutiveDashboard
          employees={data.employees}
          ministries={data.ministries}
          onNavigate={setActiveSection}
          onQuickCreateCitizen={() => {
            openRegister();
          }}
          onQuickCreateRequest={() => {
            setOpenCreateRequest(true);
            setActiveSection('requests');
          }}
          fallback={
          <RoleDashboard
            ministries={data.ministries}
            employees={data.employees}
            dataVersion={data.dataVersion}
            onNavigate={setActiveSection}
            onQuickCreateCitizen={() => {
              openRegister();
            }}
            onQuickCreateRequest={() => {
              setOpenCreateRequest(true);
              setActiveSection('requests');
            }}
            onQuickCreateMinistry={() => {
              setOpenCreateMinistry(true);
              setActiveSection('ministries');
            }}
            onQuickUploadArchive={() => {
              setOpenUploadArchive(true);
              setActiveSection('archive');
            }}
            onQuickCreateEmployee={() => {
              setOpenCreateEmployee(true);
              setActiveSection('employees');
            }}
          />
          }
        />
      )}

      {activeSection === 'dashboard' && !hasPermission('dashboard.manager') && (
        <RoleDashboard
          ministries={data.ministries}
          employees={data.employees}
          dataVersion={data.dataVersion}
          onNavigate={setActiveSection}
          onQuickCreateCitizen={() => {
            openRegister();
          }}
          onQuickCreateRequest={() => {
            setOpenCreateRequest(true);
            setActiveSection('requests');
          }}
          onQuickCreateMinistry={() => {
            setOpenCreateMinistry(true);
            setActiveSection('ministries');
          }}
          onQuickUploadArchive={() => {
            setOpenUploadArchive(true);
            setActiveSection('archive');
          }}
          onQuickCreateEmployee={() => {
            setOpenCreateEmployee(true);
            setActiveSection('employees');
          }}
        />
      )}
      </div>}

      {(activeSection === 'citizens' || activeSection === 'citizens360') && (
        <CitizensHub
          key={activeSection}
          openRegno={c360Open}
          openTab={c360Tab}
          onConsumeOpen={() => setC360Open(undefined)}
          onRegister={openRegister}
          refreshKey={c3Version}
          startTab={showLegacyUi && activeSection === 'citizens' && searchCarryOver?.section === 'citizens' ? 'legacy' : undefined}
          legacy={!showLegacyUi ? undefined : (openProfile) => (
            <CitizensView
              totalCitizens={data.counts.citizens}
              dataVersion={data.dataVersion}
              customDistricts={data.customDistricts}
              onCustomDistrictsChange={data.setCustomDistricts}
              loading={data.loadingData}
              onRegisterNew={openRegister}
              onOpenUnifiedProfile={hasPermission('c360.view') ? (id) => openProfile(id) : undefined}
              initialSearchQuery={searchCarryOver?.section === 'citizens' ? searchCarryOver.query : undefined}
              onRefresh={data.refresh}
            />
          )}
        />
      )}
      {activeSection === 'system' && <SystemCenter />}
      {registerOpen && (
        <RegisterWizard
          customDistricts={data.customDistricts}
          onCustomDistrictsChange={data.setCustomDistricts}
          onClose={() => setRegisterOpen(false)}
          onCreated={(c) => {
            setRegisterOpen(false);
            void data.refresh();
            setC3Version((v) => v + 1);
            setC360Open(c.registrationNumber);
            setActiveSection('citizens360');
          }}
        />
      )}

      {activeSection === 'requests' && (
        <RequestsView
          totalCitizens={data.counts.citizens}
          dataVersion={data.dataVersion}
          ministries={data.ministries}
          employees={data.employees}
          loading={data.loadingData}
          openCreateInitially={openCreateRequest}
          onConsumeOpenCreate={() => setOpenCreateRequest(false)}
          initialSearchQuery={searchCarryOver?.section === 'requests' ? searchCarryOver.query : undefined}
          openRequestId={openTarget?.section === 'requests' ? openTarget.requestId : undefined}
          openNonce={openTarget?.nonce}
          onRefresh={data.refresh}
        />
      )}

      {activeSection === 'directory' && <DirectoryView />}
      {activeSection === 'health' && <HealthView />}
      {activeSection === 'more' && <MoreHub onSelect={(s) => { setSearchCarryOver(null); setActiveSection(s); }} />}
      {activeSection === 'outgoing' && <CorrespondenceView key="outgoing" direction="outgoing" initialFollowUp={outgoingFilter} onNewFile={() => setNewFile('صادر')} />}
      {activeSection === 'incoming' && <CorrespondenceView key="incoming" direction="incoming" onNewFile={() => setNewFile('وارد')} />}

      {activeSection === 'ministries' && (
        <MinistriesView
          ministries={data.ministries}
          dataVersion={data.dataVersion}
          loading={data.loadingData}
          openCreateInitially={openCreateMinistry}
          onConsumeOpenCreate={() => setOpenCreateMinistry(false)}
          initialSearchQuery={searchCarryOver?.section === 'ministries' ? searchCarryOver.query : undefined}
          onRefresh={data.refresh}
        />
      )}

      {activeSection === 'archive' && (
        <ArchiveHub
          openDocumentId={openTarget?.section === 'archive' ? openTarget.documentId : undefined}
          openFolderId={openTarget?.section === 'archive' ? openTarget.folderId : undefined}
          openNonce={openTarget?.nonce}
          dataVersion={data.dataVersion}
          ministries={data.ministries}
          localTree={data.localTree}
          officeBaseDir={data.officeBaseDir}
          storageStats={data.storageStats}
          loading={heavyLoading}
          openUploadInitially={openUploadArchive}
          onConsumeOpenUpload={() => setOpenUploadArchive(false)}
          initialSearchQuery={searchCarryOver?.section === 'archive' ? searchCarryOver.query : undefined}
          onRefresh={data.refresh}
        />
      )}

      {activeSection === 'letters' && (
        <PrintCenter
          linkRequestId={letterLink?.id}
          linkNonce={letterLink?.nonce}
          legacy={showLegacyUi ? (
            <LetterBuilderView
              requests={data.requests}
              ministryLinks={data.requestMinistries}
              citizens={data.citizens}
              templates={data.letterTemplates}
              printedDocs={data.printedDocs}
              officeSettings={data.officeSettings}
              onRefresh={data.refresh}
              linkRequestId={letterLink?.id}
              linkNonce={letterLink?.nonce}
            />
          ) : undefined}
        />
      )}

      {activeSection === 'monitor' && <MonitorView />}
      {FOLLOW_SECTIONS.includes(activeSection) && (
        <FollowTabs active={activeSection} onSelect={setActiveSection}>
          {activeSection === 'missions' && <MissionsView />}
          {activeSection === 'presence' && <PresenceView />}
          {activeSection === 'activityReport' && <ActivityReport />}
        </FollowTabs>
      )}
      {activeSection === 'employees' && (
        <EmployeesView
          employees={data.employees}
          secretariats={data.secretariats}
          dataVersion={data.dataVersion}
          openCreateInitially={openCreateEmployee}
          onConsumeOpenCreate={() => setOpenCreateEmployee(false)}
          onRefresh={data.refresh}
        />
      )}

      {activeSection === 'reports' && (
        <ReportsView
          dataVersion={data.dataVersion}
          ministries={data.ministries}
          employees={data.employees}
        />
      )}

      {activeSection === 'trash' && (
        <TrashView
          dataVersion={data.dataVersion}
          initialSearchQuery={searchCarryOver?.section === 'trash' ? searchCarryOver.query : undefined}
          onRefresh={data.refresh}
        />
      )}

      {activeSection === 'settings' && (
        <SettingsView
          officeSettings={data.officeSettings}
          officeBaseDir={data.officeBaseDir}
          storageStats={data.storageStats}
          dataVersion={data.dataVersion}
          ministries={data.ministries}
          employees={data.employees}
          secretariats={data.secretariats}
          backups={data.backups}
          onRefresh={data.refresh}
        />
      )}

      {activeSection === 'whatsapp' && <WhatsAppSettingsView />}

      {activeSection === 'messenger' && (
        <ChatWindow employees={data.employees} requests={data.requests} archiveDocs={data.archiveDocs} secretariats={data.secretariats} />
      )}

      {activeSection === 'eforms' && <EformsView />}

      {activeSection === 'chat_review' && <ChatReviewView employees={data.employees} requests={data.requests} />}

      {newFile && (
        <NewFileDialog direction={newFile} ministries={data.ministries} employees={data.employees} onClose={() => setNewFile(null)} onSaved={() => { void data.refresh(); setC3Version((v) => v + 1); }}
          onOpenFile={(id) => window.dispatchEvent(new CustomEvent('poms:open-request', { detail: id }))}
          onPrepareLetter={(id) => { setLetterLink({ id, nonce: Date.now() }); void data.ensure(['requests', 'citizens', 'printedDocs', 'requestMinistries']).then(() => data.refresh()); setSearchCarryOver(null); setActiveSection('letters'); }} />
      )}

      <QuickChatPanel employees={data.employees} requests={data.requests} archiveDocs={data.archiveDocs} secretariats={data.secretariats} />
      </Suspense>
    </ErpShell>
    </WhatsAppProvider>
    </ChatProvider>
  );
}

export default function App() {
  if (UiKit && window.location.hash.startsWith('#ui-kit')) return <Suspense fallback={null}><UiKit /></Suspense>;
  return (
    <ErrorBoundary>
      <ToastProvider>
        <AuthProvider>
          <UiFlagsProvider>
            <PomsAppContent />
          </UiFlagsProvider>
          <DigitsLocalizer />
          <OfflineIndicator />
        </AuthProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
