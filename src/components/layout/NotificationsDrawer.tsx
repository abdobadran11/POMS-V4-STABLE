import { CheckCheck, ExternalLink, Pencil, Send, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Drawer, EmptyState } from '../../ui';
import { cn } from '../../ui/cn';
import type { EmployeeNotification } from '../../types/poms';
import { formatDateTimeDMY } from '../../utils/formatters';

type Filter = 'all' | 'admin_alerts' | 'tasks';
const isAlert = (n: EmployeeNotification) => n.category === 'admin_edit_alert' || n.category === 'admin_delete_alert';

/** Work notifications in a side drawer (focus stays inside, Esc closes). Same data, filters and actions as the old pop-over. */
export function NotificationsDrawer({ open, onClose, notifications, isSuperAdmin, unreadCount, adminAlertsCount, onMarkRead, onMarkAllRead, onOpenTarget, onSend }: {
  open: boolean; onClose: () => void; notifications: EmployeeNotification[]; isSuperAdmin: boolean; unreadCount: number; adminAlertsCount: number;
  onMarkRead: (id: string) => void; onMarkAllRead: () => void; onOpenTarget: (n: EmployeeNotification) => void; onSend: () => void;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const shown = notifications.filter((n) => (filter === 'admin_alerts' ? isAlert(n) : filter === 'tasks' ? !isAlert(n) : true)).slice(0, 30);
  const filters: [Filter, string][] = [['all', 'الكل'], ['admin_alerts', `تنبيهات الرقابة${adminAlertsCount > 0 ? ` (${adminAlertsCount})` : ''}`], ['tasks', 'التكليفات']];
  return (
    <Drawer open={open} onClose={onClose} title={isSuperAdmin ? `إشعارات وتنبيهات الأدمن (${unreadCount} جديد)` : `إشعارات المهام والعمل (${unreadCount} جديد)`}
      description={isSuperAdmin ? 'تنبيهات التعديل والحذف الفورية والمهام' : 'المهام والطلبات الموجّهة لك للعمل عليها'}>
      <div className="flex flex-wrap items-center gap-2 pb-3">
        {unreadCount > 0 && <Button size="sm" variant="secondary" icon={<CheckCheck className="size-3.5" />} onClick={onMarkAllRead}>قراءة الكل</Button>}
        <Button size="sm" variant="accent" icon={<Send className="size-3.5" />} onClick={() => { onClose(); onSend(); }}>إرسال تكليف</Button>
      </div>
      {isSuperAdmin && (
        <div role="group" aria-label="تصفية الإشعارات" className="mb-3 flex gap-1 rounded-ui-sm bg-ui-surface-2 p-1">
          {filters.map(([k, label]) => (
            <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}
              className={cn('ui-focus ui-motion flex-1 rounded-ui-sm px-2 py-1.5 text-xs font-bold transition-colors', filter === k ? (k === 'admin_alerts' ? 'bg-ui-danger text-ui-surface' : 'bg-ui-brand text-ui-on-brand') : 'text-ui-muted hover:text-ui-text')}>{label}</button>
          ))}
        </div>
      )}
      {shown.length === 0 ? <EmptyState title="لا توجد إشعارات في هذا التصنيف حاليًا." /> : (
        <ul className="flex flex-col gap-2.5">
          {shown.map((n) => {
            const del = n.category === 'admin_delete_alert'; const edit = n.category === 'admin_edit_alert';
            return (
              <li key={n.id} className={cn('rounded-ui-md border p-3.5', !n.isRead ? 'border-ui-border-strong bg-ui-surface' : 'border-ui-border bg-ui-surface-2', del && 'border-s-4 border-s-ui-danger', edit && 'border-s-4 border-s-ui-warn')}>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    {del ? <ShieldAlert className="size-4 shrink-0 text-ui-danger" aria-hidden="true" /> : edit ? <Pencil className="size-4 shrink-0 text-ui-warn" aria-hidden="true" /> : null}
                    {!n.isRead && <span className="size-2 shrink-0 rounded-full bg-ui-danger" aria-hidden="true" />}
                    {!n.isRead && <span className="sr-only">غير مقروء:</span>}
                    <p className={cn('truncate text-sm font-bold', del ? 'text-ui-danger' : 'text-ui-text')}>{n.title}</p>
                  </div>
                  <Badge tone={n.priority === 'طارئ' ? 'danger' : n.priority === 'عاجل' ? 'warn' : 'neutral'}>{n.priority}</Badge>
                </div>
                <p className="mt-1.5 text-xs leading-6 text-ui-text">{n.message}</p>
                <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-ui-muted">
                  <span>بواسطة: <strong className="text-ui-text">{n.senderName}</strong>{n.senderJobTitle ? ` (${n.senderJobTitle})` : ''}</span>
                  <span className="font-mono-num">{formatDateTimeDMY(n.createdAt)}</span>
                </div>
                <div className="mt-3 flex items-center justify-end gap-2">
                  {!n.isRead && <Button size="sm" variant="secondary" onClick={() => onMarkRead(n.id)}>تمت القراءة</Button>}
                  <Button size="sm" variant={del ? 'danger' : 'primary'} icon={<ExternalLink className="size-3.5" />} onClick={() => onOpenTarget(n)}>{del ? 'فتح سلة المهملات' : edit ? 'مراجعة السجل' : 'بدء العمل'}</Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Drawer>
  );
}
