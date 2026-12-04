import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useServerList } from '../../lib/serverList';
import { AuditLog } from '../../types/poms';
import { formatDateTimeDMY } from '../../utils/formatters';
import { Card, CardHeader, DataTable, EmptyState, Input, Select, Skeleton, type Column } from '../../ui';

interface AuditFacets { facets?: { modules: string[] } }

/** Security audit log: the database searches, filters by module and pages it (the old screen only held the newest 500 rows). */
export function AuditLogCard({ dataVersion }: { dataVersion: number }) {
  const [q, setQ] = useState('');
  const [module, setModule] = useState('all');
  const [pg, setPg] = useState({ page: 1, size: 25, key: '' });
  const key = JSON.stringify([q.trim(), module]);
  const page = pg.key === key ? pg.page : 1;
  const list = useServerList<AuditLog, AuditFacets>('/api/lists/audit-logs', { q: q.trim(), module, page, pageSize: pg.size }, dataVersion);
  const [modules, setModules] = useState<string[]>([]);
  const incoming = list.extra?.facets?.modules; if (incoming && incoming.join('|') !== modules.join('|')) setModules(incoming);
  const columns: Column<AuditLog>[] = [
    { id: 'action', header: 'الحدث', className: 'font-bold text-ui-text', cell: (l) => l.action },
    { id: 'actor', header: 'المنفّذ والتفاصيل', className: 'min-w-[260px]', cell: (l) => (<><p className="text-ui-text">{l.actorName}</p><p className="mt-0.5 text-xs text-ui-muted">{l.details}</p></>) },
    { id: 'module', header: 'القسم', className: 'whitespace-nowrap text-ui-muted', cell: (l) => l.module || '—' },
    { id: 'at', header: 'الوقت', className: 'whitespace-nowrap font-mono-num text-xs tabular-nums text-ui-muted', cell: (l) => formatDateTimeDMY(l.createdAt) },
  ];
  return (
    <Card className="flex flex-col" data-testid="audit-card">
      <CardHeader title={<span className="inline-flex items-center gap-2"><ShieldCheck className="size-5 text-ui-brand" aria-hidden="true" />سجل التدقيق الأمني الكامل</span>} />
      <div className="flex flex-wrap items-center gap-2 border-b border-ui-border px-4 py-3">
        <Input type="search" className="max-w-xs" value={q} onChange={(e) => setQ(e.target.value)} placeholder="بحث في الأحداث والمنفّذ والتفاصيل" aria-label="بحث في سجل التدقيق" />
        <Select aria-label="تصفية حسب القسم" value={module} onChange={(e) => setModule(e.target.value)} className="max-w-[12rem]">
          <option value="all">كل الأقسام</option>
          {modules.map((m) => <option key={m} value={m}>{m}</option>)}
        </Select>
      </div>
      {list.loading && list.items.length === 0 ? (
        <div className="space-y-3 p-6" role="status" aria-label="جارٍ التحميل"><Skeleton className="h-10" /><Skeleton className="h-10" /></div>
      ) : list.total === 0 ? (
        <EmptyState title="لا توجد أحداث تدقيق مطابقة" description="تظهر هنا أحداث الدخول والتعديل والحذف والتصدير." />
      ) : (
        <DataTable<AuditLog>
          testId="audit-table"
          caption="سجل التدقيق"
          rows={list.items}
          columns={columns}
          rowKey={(l) => l.id}
          pageSizes={[25, 50, 100]}
          defaultPageSize={25}
          resetKey={key}
          remote={{ total: list.total, page, pageSize: pg.size, sort: null, busy: list.loading, onPage: (p) => setPg({ page: p, size: pg.size, key }), onPageSize: (n) => setPg({ page: 1, size: n, key }), onSort: () => undefined }}
        />
      )}
    </Card>
  );
}
