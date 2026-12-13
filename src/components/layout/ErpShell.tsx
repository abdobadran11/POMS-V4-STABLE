import { Bell, FolderSync, Menu as MenuIcon, PanelRightClose, PanelRightOpen, Send, UserPlus, X } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ThemeToggle } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiRequest } from '../../lib/api';
import { Drawer } from '../../ui';
import { cn } from '../../ui/cn';
import type { AppSection, Citizen, Employee, EmployeeNotification, Ministry, PrintedDocument, RequestRecord } from '../../types/poms';
import { getLinkedFolderName, isFileSystemSyncSupported, pickLocalOfficeDirectory, syncLocalPCFolder } from '../../utils/localFolderSync';
import { ChangePasswordModal } from '../auth/ChangePasswordModal';
import { ChatTopbarButton } from '../chat/QuickChat';
import { PWAInstallButton } from '../common/PWAInstallButton';
import { SendTaskModal } from '../common/SendTaskModal';
import { GlobalSearch, type OpenRef } from '../search/GlobalSearch';
import { ConnectionBadge } from '../system/ConnectionBadge';
import { AccountMenu } from './AccountMenu';
import { NAV_GROUPS, type NavItemDef } from './navConfig';
import { NotificationsDrawer } from './NotificationsDrawer';

interface ErpShellProps {
  activeSection: AppSection;
  onSelectSection: (section: AppSection) => void;
  onJumpToSearchResult: (section: AppSection, query: string) => void;
  onOpenSearchResult: (ref: OpenRef) => void;
  onOpenCitizenPortal: () => void;
  pendingReviewCount: number;
  pendingPrintCount: number;
  trashCount?: number;
  ministries: Ministry[];
  employees: Employee[];
  /** Reads the big lists for the local-folder mirror only when the user links or syncs the folder (they are not kept in memory otherwise). */
  loadSyncData: () => Promise<{ citizens: Citizen[]; requests: RequestRecord[]; printedDocs: PrintedDocument[] }>;
  notifications: EmployeeNotification[];
  onRefreshNotifications: () => Promise<void>;
  children: React.ReactNode;
}

const SIDEBAR_KEY = 'poms_sidebar';
const OFFICE = 'مكتب النائب محمد كليب';

interface SidebarProps {
  groups: { title: string | null; items: NavItemDef[] }[];
  activeSection: AppSection;
  badges: Partial<Record<AppSection, number>>;
  collapsed: boolean;
  linkedDirName: string | null;
  onNavigate: (s: AppSection) => void;
  onLinkFolder: () => void;
  onOpenCitizenPortal: () => void;
  onToggleCollapsed?: () => void;
  onClose?: () => void;
}

/** One sidebar body for both the fixed desktop column and the phone drawer. Dark navy in both themes (tokens `--ui-side-*`). */
function SidebarBody({ groups, activeSection, badges, collapsed, linkedDirName, onNavigate, onLinkFolder, onOpenCitizenPortal, onToggleCollapsed, onClose }: SidebarProps) {
  const rail = collapsed;
  return (
    <div className="flex h-full min-h-0 flex-col bg-ui-side-bg text-ui-side-text">
      <div className={cn('flex items-center gap-3 border-b border-ui-side-border px-4 py-4', rail && 'justify-center px-2')}>
        <img src="/assets/aistudio/emblem-160.webp" alt="النائب محمد كليب" width={44} height={44} className="size-11 shrink-0 rounded-ui-sm border-2 border-ui-accent object-cover object-top" />
        {!rail && (
          <div className="min-w-0 flex-1">
            <p className="text-sm font-extrabold leading-tight text-white">{OFFICE}</p>
            <p className="mt-0.5 text-[11px] font-semibold text-ui-side-gold">نظام الإدارة الموحد</p>
          </div>
        )}
        {onClose && <button type="button" onClick={onClose} aria-label="إغلاق القائمة" className="ui-focus inline-flex size-9 items-center justify-center rounded-ui-sm text-ui-side-text hover:bg-ui-side-hover"><X className="size-5" /></button>}
      </div>

      <nav aria-label="التنقل الرئيسي" className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2">
        {groups.map((g, gi) => (
          <div key={g.title ?? 'main'} role="group" aria-label={g.title ?? undefined} className={cn(gi > 0 && 'mt-1')}>
            {g.title && (rail ? <div className="mx-3 my-2 border-t border-ui-side-border" aria-hidden="true" /> : <p className="px-3 pb-1 pt-3 text-[11px] font-bold tracking-wide text-ui-side-muted">{g.title}</p>)}
            {g.items.map((item) => {
              const Icon = item.icon; const active = activeSection === item.id || (item.id === 'citizens360' && activeSection === 'citizens'); const badge = badges[item.id];
              return (
                <button key={item.id} type="button" onClick={() => onNavigate(item.id)} aria-current={active ? 'page' : undefined} title={rail ? item.label : undefined}
                  className={cn('ui-focus ui-motion relative flex w-full items-center gap-3 rounded-ui-sm px-3 py-2.5 text-start text-[13px] font-semibold transition-colors', rail && 'justify-center px-0',
                    active ? 'bg-ui-side-active text-ui-side-gold' : 'text-ui-side-text hover:bg-ui-side-hover')}>
                  {active && <span aria-hidden="true" className="absolute inset-y-2 start-0 w-1 rounded-full bg-ui-accent" />}
                  <Icon className="size-[18px] shrink-0" aria-hidden="true" />
                  <span className={cn('min-w-0 flex-1 truncate', rail && 'sr-only')}>{item.label}</span>
                  {badge !== undefined && <span className={cn('font-mono-num rounded-full bg-ui-accent px-1.5 text-[11px] font-bold leading-5 text-ui-on-accent', rail && 'absolute end-1 top-0.5 px-1 text-[10px] leading-4')} aria-label={`${badge} بانتظار الإجراء`}>{badge}</span>}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <div className={cn('space-y-2 border-t border-ui-side-border p-3', rail && 'px-2')}>
        {isFileSystemSyncSupported() && (
          <button type="button" onClick={onLinkFolder} title={linkedDirName ? `مزامنة: ${linkedDirName}` : 'ربط مجلد حفظ على جهازك'}
            className="ui-focus ui-motion flex w-full items-center justify-center gap-2 rounded-ui-sm border border-ui-accent/40 px-3 py-2 text-[11px] font-semibold text-ui-side-gold hover:bg-ui-side-hover">
            <FolderSync className="size-4 shrink-0" aria-hidden="true" />
            <span className={cn('truncate', rail && 'sr-only')}>{linkedDirName ? `مزامنة: ${linkedDirName}` : 'ربط مجلد حفظ على جهازك'}</span>
          </button>
        )}
        <button type="button" onClick={onOpenCitizenPortal} title={rail ? 'بوابة المواطن' : undefined}
          className="ui-focus ui-motion flex w-full items-center justify-center gap-2 rounded-ui-sm bg-ui-side-hover px-3 py-2 text-xs font-semibold text-ui-side-text hover:bg-ui-side-active">
          <UserPlus className="size-4 shrink-0 text-ui-side-gold" aria-hidden="true" />
          <span className={cn(rail && 'sr-only')}>بوابة المواطن <bdi dir="ltr">(/register)</bdi></span>
        </button>
        {onClose && <div className="flex justify-center md:hidden"><PWAInstallButton compact /></div>}
        {onToggleCollapsed && (
          <button type="button" onClick={onToggleCollapsed} aria-expanded={!rail} aria-label={rail ? 'توسيع القائمة' : 'طيّ القائمة'} title={rail ? 'توسيع القائمة' : 'طيّ القائمة'}
            className="ui-focus ui-motion flex w-full items-center justify-center gap-2 rounded-ui-sm px-3 py-1.5 text-[11px] font-semibold text-ui-side-muted hover:bg-ui-side-hover hover:text-white">
            {rail ? <PanelRightOpen className="size-4" aria-hidden="true" /> : <PanelRightClose className="size-4" aria-hidden="true" />}
            <span className={cn(rail && 'sr-only')}>طيّ القائمة</span>
          </button>
        )}
      </div>
    </div>
  );
}

export function ErpShell({
  activeSection,
  onSelectSection,
  onJumpToSearchResult,
  onOpenSearchResult,
  onOpenCitizenPortal,
  pendingReviewCount,
  pendingPrintCount,
  trashCount = 0,
  ministries,
  employees,
  loadSyncData,
  notifications,
  onRefreshNotifications,
  children,
}: ErpShellProps) {
  const { employee, hasPermission, signOut } = useAuth();
  const { showToast } = useToast();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem(SIDEBAR_KEY) === 'collapsed'; } catch { return false; } });
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [sendTaskOpen, setSendTaskOpen] = useState(false);
  const [linkedDirName, setLinkedDirName] = useState<string | null>(() => getLinkedFolderName());
  const mainRef = useRef<HTMLElement>(null);

  const isSuperAdmin = employee?.role === 'super_admin';
  const isOwner = employee?.role === 'office_owner';
  const unreadCount = notifications.filter((n) => !n.isRead).length;
  const adminAlertsCount = notifications.filter((n) => (n.category === 'admin_edit_alert' || n.category === 'admin_delete_alert') && !n.isRead).length;

  const groups = useMemo(
    () => NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((item) => (item.ownerOnly ? isOwner : item.superAdminOnly ? isSuperAdmin : (item.anyPermission ? item.anyPermission.some((p) => hasPermission(p)) : !item.permission || hasPermission(item.permission)))) })).filter((g) => g.items.length > 0),
    [isSuperAdmin, isOwner, hasPermission],
  );
  const badges: Partial<Record<AppSection, number>> = {
    ...(pendingReviewCount > 0 ? { citizens360: pendingReviewCount } : {}),
    ...(pendingPrintCount > 0 ? { letters: pendingPrintCount } : {}),
    ...(trashCount > 0 && isSuperAdmin ? { trash: trashCount } : {}),
  };
  const currentLabel = groups.flatMap((g) => g.items).find((n) => n.id === activeSection || (activeSection === 'citizens' && n.id === 'citizens360'))?.label || 'لوحة التحكم';

  const toggleCollapsed = () => setCollapsed((v) => { const next = !v; try { localStorage.setItem(SIDEBAR_KEY, next ? 'collapsed' : 'expanded'); } catch { /* the choice lasts for this session */ } return next; });
  // the phone drawer must not stay open when the window grows into the desktop layout
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)'); const on = () => { if (mq.matches) setMobileMenuOpen(false); };
    mq.addEventListener('change', on); return () => mq.removeEventListener('change', on);
  }, []);

  const handleNavClick = (section: AppSection) => { onSelectSection(section); setMobileMenuOpen(false); };

  const handleLinkLocalFolder = async () => {
    try {
      const name = await pickLocalOfficeDirectory();
      if (name) {
        setLinkedDirName(name);
        await syncLocalPCFolder({ ...(await loadSyncData()), employees, ministries, notifications });
        showToast(`تم ربط مجلد "${name}" وحفظ بيانات المكتب وملفات Excel فيه بنجاح.`, 'success');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر ربط المجلد المحلي على الجهاز.', 'warning');
    }
  };

  const handleMarkNotificationRead = async (id: string) => {
    try { await apiRequest(`/api/notifications/${id}/read`, { method: 'POST' }); await onRefreshNotifications(); } catch { /* ignore */ }
  };
  const handleMarkAllRead = async () => {
    try { await apiRequest('/api/notifications/read-all', { method: 'POST' }); await onRefreshNotifications(); showToast('تم تحديد جميع الإشعارات كمقروءة.', 'success'); } catch { /* ignore */ }
  };
  const handleOpenNotificationTarget = async (n: EmployeeNotification) => {
    if (!n.isRead) await handleMarkNotificationRead(n.id);
    setNotifOpen(false);
    if (n.targetRef) onJumpToSearchResult(n.targetSection, n.targetRef); else onSelectSection(n.targetSection);
  };

  const sidebarCommon = { groups, activeSection, badges, linkedDirName, onLinkFolder: () => void handleLinkLocalFolder(), onOpenCitizenPortal };

  return (
    <div className="flex min-h-dvh bg-ui-bg text-ui-text">
      <button type="button" onClick={() => mainRef.current?.focus()} className="ui-focus fixed start-3 top-3 z-[100] -translate-y-24 rounded-ui-sm bg-ui-brand px-4 py-2 text-sm font-bold text-ui-on-brand focus:translate-y-0 no-print">
        تخطي إلى المحتوى الرئيسي
      </button>

      {/* Desktop sidebar (a native <dialog> drawer replaces it on phones and tablets) */}
      <aside aria-label="القائمة الجانبية" className={cn('ui-motion no-print sticky top-0 hidden h-dvh shrink-0 border-e border-ui-side-border transition-[width] duration-200 lg:block', collapsed ? 'w-[4.5rem]' : 'w-64')}>
        <SidebarBody {...sidebarCommon} collapsed={collapsed} onNavigate={onSelectSection} onToggleCollapsed={toggleCollapsed} />
      </aside>
      <Drawer bare side="start" open={mobileMenuOpen} onClose={() => setMobileMenuOpen(false)} title="القائمة الرئيسية" className="w-[min(100%,18rem)] border-0 bg-ui-side-bg text-ui-side-text lg:hidden">
        <SidebarBody {...sidebarCommon} collapsed={false} onNavigate={handleNavClick} onClose={() => setMobileMenuOpen(false)} />
      </Drawer>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 flex items-center gap-2 border-b border-ui-border bg-ui-surface px-3 py-2.5 sm:gap-3 sm:px-5">
          <button type="button" onClick={() => setMobileMenuOpen(true)} aria-label="فتح القائمة" aria-haspopup="dialog" aria-expanded={mobileMenuOpen}
            className="ui-focus inline-flex size-10 shrink-0 items-center justify-center rounded-ui-sm border border-ui-border-strong text-ui-text hover:bg-ui-surface-2 lg:hidden">
            <MenuIcon className="size-5" />
          </button>
          <div className="hidden shrink-0 items-center gap-2 text-xs text-ui-muted 2xl:flex">
            <span className="whitespace-nowrap font-bold text-ui-link">{OFFICE}</span>
            <span aria-hidden="true">/</span>
            <span className="whitespace-nowrap font-semibold text-ui-text" aria-current="page">{currentLabel}</span>
          </div>

          {/* Global search: server engine (all sections), voice, Ctrl+K */}
          <GlobalSearch onOpen={onOpenSearchResult} />

          <div className="ms-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
            <div className="hidden xl:block"><PWAInstallButton compact /></div>
            <ConnectionBadge />
            <ThemeToggle />
            <button type="button" onClick={() => setSendTaskOpen(true)} title="إرسال تكليف عمل لموظف"
              aria-label="تكليف موظف" className="ui-focus ui-motion hidden items-center gap-1.5 whitespace-nowrap rounded-ui-sm bg-ui-brand-soft px-2.5 py-2 text-xs font-semibold text-ui-link hover:bg-ui-surface-2 sm:inline-flex">
              <Send className="size-3.5" aria-hidden="true" /><span className="hidden xl:inline">تكليف موظف</span>
            </button>
            <ChatTopbarButton />
            <button type="button" onClick={() => setNotifOpen(true)} aria-label="إشعارات العمل" aria-haspopup="dialog" title="إشعارات العمل والتكليفات"
              className="ui-focus ui-motion relative inline-flex size-9 shrink-0 pointer-coarse:size-11 items-center justify-center rounded-ui-sm border border-ui-border-strong bg-ui-surface text-ui-link hover:bg-ui-surface-2">
              <Bell className="size-4" aria-hidden="true" />
              {unreadCount > 0 && (
                <span className="font-mono-num absolute -end-1.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-ui-danger px-1 text-[10px] font-bold text-ui-surface" aria-label={`${unreadCount} إشعار غير مقروء`}>
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </button>
            {employee && <AccountMenu employee={employee} onChangePassword={() => setShowChangePassword(true)} onSignOut={() => void signOut()} />}
          </div>
        </header>

        <main id="main-content" ref={mainRef} tabIndex={-1} className="mx-auto w-full max-w-[1440px] flex-1 p-4 outline-none sm:p-6">
          <div className="sr-only" role="status" aria-live="polite">{currentLabel}</div>
          {children}
        </main>
        <footer className="border-t border-ui-border bg-ui-surface px-4 py-3 text-center text-[11px] text-ui-muted">تطوير وتنفيذ: عبده بدران</footer>
      </div>

      <NotificationsDrawer open={notifOpen} onClose={() => setNotifOpen(false)} notifications={notifications} isSuperAdmin={isSuperAdmin} unreadCount={unreadCount} adminAlertsCount={adminAlertsCount}
        onMarkRead={(id) => void handleMarkNotificationRead(id)} onMarkAllRead={() => void handleMarkAllRead()} onOpenTarget={(n) => void handleOpenNotificationTarget(n)} onSend={() => setSendTaskOpen(true)} />
      {showChangePassword && <ChangePasswordModal onClose={() => setShowChangePassword(false)} />}
      <SendTaskModal isOpen={sendTaskOpen} onClose={() => setSendTaskOpen(false)} employees={employees} onSent={onRefreshNotifications} />
    </div>
  );
}
