import { Activity, Archive, ClipboardList, FileText, Grid2x2, LayoutDashboard, Printer, Send, Users, Inbox, Building2, Landmark, MessageCircle, MessageSquare, Smartphone, ShieldCheck, ServerCog, Settings, Trash2, UserCog, BarChart2, type LucideIcon } from 'lucide-react';
import type { AppSection } from '../../types/poms';

export interface NavItemDef { id: AppSection; label: string; icon: LucideIcon; permission?: string; /** visible when ANY of these is granted */ anyPermission?: string[]; superAdminOnly?: boolean; /** the office owner only (the server enforces it too) */ ownerOnly?: boolean }

const EFORMS_ANY = ['eforms.manage', 'eforms.graduates.view', 'eforms.complaints.view', 'eforms.memberships.view', 'eforms.custom.view'];
const PRESENCE_ANY = ['presence.self', 'presence.team', 'presence.all'];
const MISSIONS_ANY = ['missions.use', 'missions.manage'];

/** Follow-up tabs (one sidebar entry «المتابعة»): same screens, same permissions as before the simplification. */
export const FOLLOW_TABS: NavItemDef[] = [
  { id: 'presence', label: 'المتابعة الحية', icon: Activity, anyPermission: PRESENCE_ANY },
  { id: 'activityReport', label: 'تقارير المتابعة', icon: BarChart2, anyPermission: PRESENCE_ANY },
  { id: 'missions', label: 'المأموريات', icon: ClipboardList, anyPermission: MISSIONS_ANY },
];
export const FOLLOW_SECTIONS: AppSection[] = FOLLOW_TABS.map((t) => t.id);

/**
 * «المزيد»: everything that is not one of the seven daily entries, still filtered by the account's permissions (the server stays the authority).
 * «الخدمات الصحية» (`health`) is NOT listed: it duplicated the institutions directory (health sector) and the requests; its route, permission and data are intact.
 */
export const MORE_ITEMS: NavItemDef[] = [
  { id: 'requests', label: 'سجل الطلبات', icon: FileText, permission: 'requests.view' },
  { id: 'directory', label: 'دليل المؤسسات والخدمات', icon: Building2, permission: 'directory.view' },
  { id: 'ministries', label: 'الوزارات والجهات', icon: Landmark, permission: 'ministries.view' },
  { id: 'eforms', label: 'الاستمارات الإلكترونية', icon: ClipboardList, anyPermission: EFORMS_ANY },
  { id: 'messenger', label: 'الدردشة الداخلية', icon: MessageSquare, permission: 'chat.use' },
  { id: 'whatsapp', label: 'إعدادات واتساب', icon: MessageCircle, permission: 'whatsapp.view' },
  { id: 'chat_review', label: 'سجل المراسلات', icon: ShieldCheck, permission: 'chat.review' },
  { id: 'employees', label: 'الموظفون والأداء', icon: UserCog, permission: 'employees.manage' },
  { id: 'monitor', label: 'مراقب المكتب', icon: Smartphone, ownerOnly: true },
  { id: 'reports', label: 'التقارير والتصدير', icon: BarChart2, permission: 'reports.view' },
  { id: 'trash', label: 'سلة المهملات', icon: Trash2, superAdminOnly: true },
  { id: 'system', label: 'مركز النظام', icon: ServerCog },
  { id: 'settings', label: 'الإعدادات والتدقيق', icon: Settings, permission: 'settings.manage' },
];
export const MORE_SECTIONS: AppSection[] = ['health', ...MORE_ITEMS.map((i) => i.id)];

/** The sidebar: eight entries. `section` is what a click opens; `covers` are the other sections that keep the entry highlighted. */
export interface SidebarEntry { key: string; section: AppSection; label: string; icon: LucideIcon; covers?: AppSection[]; permission?: string; anyPermission?: string[]; /** shown when at least one child is visible */ children?: NavItemDef[] }
export const SIDEBAR: SidebarEntry[] = [
  { key: 'home', section: 'dashboard', label: 'الرئيسية', icon: LayoutDashboard },
  { key: 'incoming', section: 'incoming', label: 'الوارد', icon: Inbox, permission: 'archive.view' },
  { key: 'outgoing', section: 'outgoing', label: 'الصادر', icon: Send, permission: 'archive.view' },
  { key: 'citizens', section: 'citizens360', label: 'المواطنون', icon: Users, permission: 'c360.view', covers: ['citizens'] },
  { key: 'archive', section: 'archive', label: 'الأرشيف', icon: Archive, permission: 'archive.view' },
  { key: 'follow', section: 'presence', label: 'المتابعة', icon: Activity, covers: FOLLOW_SECTIONS, children: FOLLOW_TABS },
  { key: 'print', section: 'letters', label: 'الطباعة', icon: Printer },
  { key: 'more', section: 'more', label: 'المزيد', icon: Grid2x2, covers: MORE_SECTIONS, children: MORE_ITEMS },
];

export type CanSee = (i: Pick<NavItemDef, 'permission' | 'anyPermission' | 'superAdminOnly' | 'ownerOnly'>) => boolean;
export const itemVisible = (item: Pick<NavItemDef, 'permission' | 'anyPermission' | 'superAdminOnly' | 'ownerOnly'>, has: (p: string) => boolean, isOwner: boolean, isSuperAdmin: boolean) =>
  item.ownerOnly ? isOwner : item.superAdminOnly ? isSuperAdmin : (item.anyPermission ? item.anyPermission.some(has) : !item.permission || has(item.permission));

/** Entries the account may see; «المتابعة» opens its first permitted tab and «المزيد» only appears when something sits under it. */
export function visibleSidebar(has: (p: string) => boolean, isOwner: boolean, isSuperAdmin: boolean): (SidebarEntry & { open: AppSection; visibleChildren?: NavItemDef[] })[] {
  const out: (SidebarEntry & { open: AppSection; visibleChildren?: NavItemDef[] })[] = [];
  for (const e of SIDEBAR) {
    if (e.children) {
      const visibleChildren = e.children.filter((c) => itemVisible(c, has, isOwner, isSuperAdmin));
      if (visibleChildren.length === 0) continue;
      out.push({ ...e, open: e.key === 'follow' ? visibleChildren[0].id : e.section, visibleChildren });
    } else if (itemVisible(e, has, isOwner, isSuperAdmin)) out.push({ ...e, open: e.section });
  }
  return out;
}

/** The screen a retired or grouped route belongs to (used for the top-bar title and the highlighted entry). */
export function entryFor(section: AppSection): string {
  const hit = SIDEBAR.find((e) => e.section === section || e.covers?.includes(section));
  return hit?.key ?? 'home';
}
