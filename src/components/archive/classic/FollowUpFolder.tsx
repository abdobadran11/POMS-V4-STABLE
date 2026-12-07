import { Button } from '../../../ui';
import React, { useState } from 'react';
import { FileText, FolderOpen } from 'lucide-react';
import { useServerList } from '../../../lib/serverList';
import { MinistryDispatchStatus } from '../../../types/poms';
import { formatDateTimeDMY } from '../../../utils/formatters';
import { type FollowUp } from './shared';

export function FollowUpFolder({ status, ministry, count, q, canUpdate, version, onOpen }: { status: MinistryDispatchStatus; ministry: string; count: number; q: string; canUpdate: boolean; version: number; onOpen: (l: FollowUp) => void }) {
  const [open, setOpen] = useState(false);
  const list = useServerList<FollowUp>('/api/lists/ministry-links', { status, ministry, q, pageSize: 100, sort: 'date', dir: 'desc' }, version, open);
  return (
    <details className="rounded-lg border border-ui-border bg-ui-surface-2" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="flex items-center justify-between gap-3 px-3 py-3 cursor-pointer hover:bg-ui-surface-2 list-none">
        <span className="flex items-center gap-2 text-xs font-bold text-ui-text"><FolderOpen className="w-4 h-4 text-ui-accent" />{ministry}</span>
        <span className="text-[11px] font-semibold text-ui-muted">{count} طلب</span>
      </summary>
      <div className="border-t border-ui-border p-3 space-y-3">
        {open && list.loading && list.items.length === 0 && <div className="h-10 rounded bg-ui-surface-2 animate-pulse" role="status" aria-label="جارٍ التحميل" />}
        {list.items.map((link) => (
          <div key={link.id} className="rounded-lg border border-ui-border bg-ui-surface p-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <p className="text-xs font-bold text-ui-link">رقم طلب الوزارة: {link.ministryRequestNumber || 'غير محدد'}</p>
                <p className="text-xs text-ui-muted">الطلب الأصلي: {link.request?.requestNumber || 'طلب غير متاح'}</p>
                <p className="text-xs text-ui-text">المواطن: {link.request?.citizenName || '—'}</p>
                {link.request?.title && <p className="text-xs text-ui-muted">{link.request.title}</p>}
              </div>
              {canUpdate && (
                <Button onClick={() => onOpen(link)} variant="primary" size="sm">
                  <FileText className="w-3.5 h-3.5" />
                  متابعة الوزارة
                </Button>
              )}
            </div>
            <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
              <div className="rounded-md bg-ui-surface-2 p-2"><span className="font-semibold text-ui-muted">تاريخ الإرسال:</span><span className="mr-1 text-ui-text">{link.sentAt ? formatDateTimeDMY(link.sentAt) : 'لم يُسجل إرسال'}</span></div>
              <div className="rounded-md bg-ui-surface-2 p-2"><span className="font-semibold text-ui-muted">مرفقات الرد:</span><span className="mr-1 text-ui-text">{link.replyAttachments?.length || 0}</span></div>
            </div>
            {link.officialResponse && <div className="mt-2 rounded-md bg-ui-surface-2 p-2 text-xs whitespace-pre-wrap"><span className="font-bold text-ui-muted">الرد الرسمي: </span><span className="text-ui-text">{link.officialResponse}</span></div>}
            {link.actionNote && <div className="mt-2 rounded-md bg-ui-surface-2 p-2 text-xs whitespace-pre-wrap"><span className="font-bold text-ui-muted">ملاحظات المتابعة: </span><span className="text-ui-text">{link.actionNote}</span></div>}
          </div>
        ))}
        {open && list.total > list.items.length && <p className="text-[11px] text-ui-muted text-center">يُعرض أحدث {list.items.length} من {list.total} — استخدم البحث أو عرض الجدول للمزيد.</p>}
      </div>
    </details>
  );
}

