import { useState } from 'react';
import { Trash2, RotateCcw, Search, ShieldAlert, Users, FileText, Building2, Archive, FileCode2, Printer } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiRequest } from '../../lib/api';
import { useServerList } from '../../lib/serverList';
import { TrashEntityType, TrashItem } from '../../types/poms';
import { formatDateTimeDMY } from '../../utils/formatters';
import { Badge, Button, Card, ConfirmDialog, DataTable, EmptyState, Input, Skeleton, type Column } from '../../ui';

interface TrashViewProps {
  /** bumped by the app after every save/delete/restore: the list refetches */
  dataVersion: number;
  initialSearchQuery?: string;
  onRefresh: () => Promise<void>;
}

const ENTITY_LABELS: Record<TrashEntityType, string> = {
  citizen: 'مواطن',
  request: 'طلب / شكوى',
  ministry: 'وزارة / جهة',
  archive: 'مستند أرشيفي',
  letter_template: 'قالب خطاب',
  printed_document: 'خطاب رسمي',
};

const ENTITY_ICONS: Record<TrashEntityType, React.ComponentType<{ className?: string }>> = {
  citizen: Users,
  request: FileText,
  ministry: Building2,
  archive: Archive,
  letter_template: FileCode2,
  printed_document: Printer,
};

const FILTER_TABS: Array<{ id: 'all' | TrashEntityType; label: string }> = [
  { id: 'all', label: 'الكل' },
  { id: 'citizen', label: 'المواطنون' },
  { id: 'request', label: 'الطلبات' },
  { id: 'ministry', label: 'الوزارات' },
  { id: 'archive', label: 'الأرشيف' },
  { id: 'letter_template', label: 'القوالب' },
  { id: 'printed_document', label: 'الخطابات' },
];

interface TrashFacets { facets?: { byType: Record<string, number>; all: number } }

/** Trash (super admin): the database searches, filters, counts and pages the deleted records; their payloads stay on the server until a record is restored. */
export function TrashView({ dataVersion, initialSearchQuery, onRefresh }: TrashViewProps) {
  const { employee } = useAuth();
  const { showToast } = useToast();
  const isSuperAdmin = employee?.role === 'super_admin';

  const [filterType, setFilterType] = useState<'all' | TrashEntityType>('all');
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery || '');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmPurgeItem, setConfirmPurgeItem] = useState<TrashItem | null>(null);
  const [confirmEmptyAll, setConfirmEmptyAll] = useState(false);
  const [pg, setPg] = useState({ page: 1, size: 50, key: '' });
  const filterKey = JSON.stringify([filterType, searchQuery.trim()]);
  const page = pg.key === filterKey ? pg.page : 1;
  const list = useServerList<TrashItem, TrashFacets>('/api/lists/trash', { q: searchQuery.trim(), type: filterType, page, pageSize: pg.size }, dataVersion, isSuperAdmin);
  const [facets, setFacets] = useState<NonNullable<TrashFacets['facets']>>({ byType: {}, all: 0 });
  const incoming = list.extra?.facets; if (incoming && incoming !== facets && (incoming.all !== facets.all || JSON.stringify(incoming.byType) !== JSON.stringify(facets.byType))) setFacets(incoming);
  const counts: Record<string, number> = { all: facets.all, ...facets.byType };

  if (!isSuperAdmin) {
    return (
      <Card className="p-12 text-center">
        <ShieldAlert className="mx-auto mb-3 size-10 text-ui-danger" aria-hidden="true" />
        <p className="text-sm font-bold text-ui-text">صلاحية مقصورة على مدير المكتب (الأدمن)</p>
        <p className="mt-1 text-xs text-ui-muted">سلة المهملات واستعادة السجلات المحذوفة متاحة لمدير النظام فقط.</p>
      </Card>
    );
  }

  const refreshAll = async () => { await onRefresh(); list.reload(); };

  const handleRestore = async (item: TrashItem) => {
    setBusyId(item.id);
    try {
      await apiRequest(`/api/trash/${item.id}/restore`, { method: 'POST' });
      await refreshAll();
      showToast(`تمت استعادة (${ENTITY_LABELS[item.entityType]}): ${item.title} بنجاح.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر استعادة السجل من سلة المهملات.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handlePurgeSingle = async (item: TrashItem) => {
    setBusyId(item.id);
    try {
      await apiRequest(`/api/trash/${item.id}`, { method: 'DELETE' });
      setConfirmPurgeItem(null);
      await refreshAll();
      showToast('تم الحذف النهائي للسجل بنجاح.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر الحذف النهائي.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleEmptyAll = async () => {
    setBusyId('ALL');
    try {
      await apiRequest('/api/trash', { method: 'DELETE' });
      setConfirmEmptyAll(false);
      await refreshAll();
      showToast('تم إفراغ سلة المهملات نهائياً.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر إفراغ سلة المهملات.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const columns: Column<TrashItem>[] = [
    {
      id: 'type', header: 'النوع', className: 'whitespace-nowrap',
      cell: (item) => { const Icon = ENTITY_ICONS[item.entityType] || FileText; return <Badge tone="brand" icon={Icon}>{ENTITY_LABELS[item.entityType] || 'سجل'}</Badge>; },
    },
    {
      id: 'title', header: 'السجل المحذوف', className: 'min-w-[240px]',
      cell: (item) => (<><p className="font-bold text-ui-text">{item.title}</p>{item.subtitle && <p className="mt-0.5 text-xs text-ui-muted">{item.subtitle}</p>}</>),
    },
    {
      id: 'by', header: 'حُذف بواسطة', className: 'whitespace-nowrap',
      cell: (item) => (<><p className="font-semibold text-ui-text">{item.deletedByName}</p>{item.deletedByJobTitle && <p className="text-xs text-ui-muted">{item.deletedByJobTitle}</p>}</>),
    },
    { id: 'at', header: 'تاريخ الحذف', className: 'whitespace-nowrap font-mono-num tabular-nums text-ui-muted', cell: (item) => formatDateTimeDMY(item.deletedAt) },
    {
      id: 'actions', header: 'الإجراءات', className: 'whitespace-nowrap',
      cell: (item) => {
        const busy = busyId === item.id;
        return (
          <div className="flex items-center justify-end gap-2">
            <Button size="sm" icon={<RotateCcw className="size-3.5" aria-hidden="true" />} loading={busy} onClick={() => void handleRestore(item)} aria-label={`استعادة ${item.title}`}>{busy ? 'جارٍ التنفيذ...' : 'استعادة'}</Button>
            <Button size="sm" variant="danger" icon={<Trash2 className="size-3.5" aria-hidden="true" />} disabled={busy} onClick={() => setConfirmPurgeItem(item)} aria-label={`حذف نهائي ${item.title}`}>حذف نهائي</Button>
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-6">
      <Card className="flex flex-col justify-between gap-4 p-5 lg:flex-row lg:items-center">
        <div className="flex items-start gap-3.5">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-ui-lg border border-ui-border bg-ui-danger-soft text-ui-danger"><Trash2 className="size-5" aria-hidden="true" /></div>
          <div>
            <h2 className="text-base font-bold text-ui-brand">سلة المهملات الخاصة بمدير المكتب</h2>
            <p className="mt-1 text-xs text-ui-muted">جميع السجلات أو الملفات التي يحذفها الموظفون تُحفظ هنا تلقائياً دون مسح فعلي؛ يمكنك استعادتها أو حذفها نهائياً.</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <div className="rounded-ui-md border border-ui-border bg-ui-surface-2 px-4 py-2 text-xs">
            <span className="text-ui-muted">إجمالي المحذوفات: </span>
            <strong className="font-mono-num tabular-nums text-ui-brand" data-testid="trash-total">{facets.all}</strong>
          </div>
          {facets.all > 0 && <Button variant="danger" size="sm" icon={<Trash2 className="size-4" aria-hidden="true" />} onClick={() => setConfirmEmptyAll(true)}>إفراغ السلة نهائياً</Button>}
        </div>
      </Card>

      <Card className="flex flex-col justify-between gap-3 p-4 lg:flex-row lg:items-center">
        <div role="group" aria-label="تصفية حسب النوع" className="flex flex-wrap items-center gap-1.5 rounded-ui-md border border-ui-border bg-ui-surface-2 p-1">
          {FILTER_TABS.map((tab) => {
            const active = filterType === tab.id;
            return (
              <button key={tab.id} type="button" aria-pressed={active} onClick={() => setFilterType(tab.id)} className={`ui-focus flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-ui-sm px-3 py-1.5 text-xs font-semibold transition-colors ${active ? 'bg-ui-brand text-ui-on-brand' : 'text-ui-muted hover:bg-ui-surface hover:text-ui-text'}`}>
                <span>{tab.label}</span>
                <span className="font-mono-num text-[11px] tabular-nums opacity-80">{counts[tab.id] || 0}</span>
              </button>
            );
          })}
        </div>
        <div className="relative w-full lg:w-80">
          <Search className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 text-ui-muted" aria-hidden="true" />
          <Input type="search" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="بحث باسم السجل أو اسم الموظف..." aria-label="بحث في سلة المهملات" className="pe-9" />
        </div>
      </Card>

      <Card className="overflow-hidden">
        {list.loading && list.items.length === 0 ? (
          <div className="space-y-3 p-8" role="status" aria-label="جارٍ التحميل"><Skeleton className="h-10" /><Skeleton className="h-10" /><Skeleton className="h-10" /></div>
        ) : list.total === 0 ? (
          <EmptyState icon={Trash2} title={facets.all === 0 ? 'سلة المهملات فارغة حالياً' : 'لا توجد سجلات مطابقة للبحث'} description="أي عملية حذف يقوم بها أي موظف ستظهر هنا فوراً للمراجعة والاستعادة." />
        ) : (
          <DataTable<TrashItem>
            testId="trash-table"
            caption="سلة المهملات"
            rows={list.items}
            columns={columns}
            rowKey={(i) => i.id}
            resetKey={filterKey}
            remote={{ total: list.total, page, pageSize: pg.size, sort: null, busy: list.loading, onPage: (p) => setPg({ page: p, size: pg.size, key: filterKey }), onPageSize: (n) => setPg({ page: 1, size: n, key: filterKey }), onSort: () => undefined }}
          />
        )}
      </Card>

      <ConfirmDialog
        open={!!confirmPurgeItem}
        onClose={() => setConfirmPurgeItem(null)}
        onConfirm={() => confirmPurgeItem && void handlePurgeSingle(confirmPurgeItem)}
        title="تأكيد الحذف النهائي"
        message={confirmPurgeItem ? `هل أنت متأكد من الحذف النهائي لسجل «${confirmPurgeItem.title}»؟ لن يمكن استرجاع هذا السجل أو مرفقاته بعد ذلك.` : ''}
        confirmLabel="حذف نهائي لا رجعة فيه"
        danger
        busy={!!confirmPurgeItem && busyId === confirmPurgeItem.id}
      />
      <ConfirmDialog
        open={confirmEmptyAll}
        onClose={() => setConfirmEmptyAll(false)}
        onConfirm={() => void handleEmptyAll()}
        title="تأكيد إفراغ سلة المهملات بالكامل"
        message={`سيتم حذف جميع العناصر الموجودة بالسلة (${facets.all} عنصر) نهائياً مع مرفقاتها من القرص. هل تريد المتابعة؟`}
        confirmLabel="نعم، إفراغ السلة نهائياً"
        danger
        busy={busyId === 'ALL'}
      />
    </div>
  );
}
