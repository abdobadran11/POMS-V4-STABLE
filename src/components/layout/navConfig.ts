import { Activity, Archive, Smartphone, BarChart2, Building2, ClipboardList, FileText, LayoutDashboard, MessageCircle, MessageSquare, Printer, Send, ServerCog, Settings, ShieldAlert, ShieldCheck, Trash2, UserCog, Users, type LucideIcon } from 'lucide-react';
import type { AppSection } from '../../types/poms';

export interface NavItemDef { id: AppSection; label: string; icon: LucideIcon; permission?: string; /** visible when ANY of these is granted */ anyPermission?: string[]; superAdminOnly?: boolean; /** the office owner only (the server enforces it too) */ ownerOnly?: boolean }
export interface NavGroupDef { title: string | null; items: NavItemDef[] }

const EFORMS_ANY = ['eforms.manage', 'eforms.graduates.view', 'eforms.complaints.view', 'eforms.memberships.view', 'eforms.custom.view'];

/**
 * The sidebar, grouped. Same entries, labels and visibility rules as before the redesign (permission strings are enforced here only for what to SHOW; the server stays the authority).
 * Items without `permission` are visible to everyone; `superAdminOnly` follows the role check the shell always had.
 */
export const NAV_GROUPS: NavGroupDef[] = [
  { title: null, items: [{ id: 'dashboard', label: 'لوحة التحكم', icon: LayoutDashboard }] },
  {
    title: 'المتابعة اليومية',
    items: [
      { id: 'citizens360', label: 'المواطنون (Citizen 360)', icon: Users, permission: 'c360.view' },
      { id: 'requests', label: 'الطلبات (صادر / وارد)', icon: FileText, permission: 'requests.view' },
      { id: 'presence', label: 'المتابعة الحية', icon: Activity, anyPermission: ['presence.self','presence.team','presence.all'] },
      { id: 'activityReport', label: 'تقارير المتابعة', icon: BarChart2, anyPermission: ['presence.self','presence.team','presence.all'] },
      { id: 'missions', label: 'المأموريات', icon: ClipboardList, anyPermission: ['missions.use','missions.manage'] },
      { id: 'outgoing', label: 'الصادر', icon: Send, permission: 'archive.view' },
      { id: 'incoming', label: 'الوارد', icon: FileText, permission: 'archive.view' },
    ],
  },
  {
    title: 'الجهات والخدمات',
    items: [
      { id: 'directory', label: 'دليل المؤسسات والخدمات', icon: Building2, permission: 'directory.view' },
      { id: 'health', label: 'الخدمات الصحية', icon: ShieldAlert, permission: 'health.view' },
      { id: 'ministries', label: 'الوزارات والجهات', icon: Building2, permission: 'ministries.view' },
    ],
  },
  {
    title: 'الاستمارات',
    items: [
      { id: 'eforms', label: 'الاستمارات الإلكترونية', icon: ClipboardList, anyPermission: EFORMS_ANY },
    ],
  },
  {
    title: 'الأرشيف والمستندات',
    items: [
      { id: 'archive', label: 'الأرشيف والمجلد المحلي', icon: Archive, permission: 'archive.view' },
      { id: 'letters', label: 'الخطابات والطباعة', icon: Printer },
    ],
  },
  {
    title: 'التواصل',
    items: [
      { id: 'messenger', label: 'الدردشة الداخلية', icon: MessageSquare, permission: 'chat.use' },
      { id: 'whatsapp', label: 'إعدادات واتساب', icon: MessageCircle, permission: 'whatsapp.view' },
      { id: 'chat_review', label: 'سجل المراسلات', icon: ShieldCheck, permission: 'chat.review' },
    ],
  },
  {
    title: 'الإدارة',
    items: [
      { id: 'employees', label: 'الموظفون والأداء', icon: UserCog, permission: 'employees.manage' },
      { id: 'monitor', label: 'مراقب المكتب (المونيتور)', icon: Smartphone, ownerOnly: true },
      { id: 'reports', label: 'التقارير والتصدير', icon: BarChart2, permission: 'reports.view' },
      { id: 'trash', label: 'سلة المهملات', icon: Trash2, superAdminOnly: true },
    ],
  },
  {
    title: 'النظام',
    items: [
      { id: 'system', label: 'مركز النظام', icon: ServerCog },
      { id: 'settings', label: 'الإعدادات والتدقيق', icon: Settings, permission: 'settings.manage' },
    ],
  },
];
