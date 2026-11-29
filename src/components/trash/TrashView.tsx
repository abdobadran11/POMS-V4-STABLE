import { useMemo, useState } from 'react';
import {
  Trash2,
  RotateCcw,
  Search,
  AlertTriangle,
  ShieldAlert,
  Users,
  FileText,
  Building2,
  Archive,
  FileCode2,
  Printer,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiRequest } from '../../lib/api';
import { TrashEntityType, TrashItem } from '../../types/poms';
import { formatDateTimeDMY } from '../../utils/formatters';

interface TrashViewProps {
  trashItems: TrashItem[];
  loading: boolean;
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

export function TrashView({
  trashItems,
  loading,
  initialSearchQuery,
  onRefresh,
}: TrashViewProps) {
  const { employee } = useAuth();
  const { showToast } = useToast();

  const [filterType, setFilterType] = useState<'all' | TrashEntityType>('all');
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery || '');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmPurgeItem, setConfirmPurgeItem] = useState<TrashItem | null>(null);
  const [confirmEmptyAll, setConfirmEmptyAll] = useState(false);

  const isSuperAdmin = employee?.role === 'super_admin';

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: trashItems.length };
    for (const item of trashItems) {
      map[item.entityType] = (map[item.entityType] || 0) + 1;
    }
    return map;
  }, [trashItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return trashItems.filter((item) => {
      if (filterType !== 'all' && item.entityType !== filterType) return false;
      if (!q) return true;
      return (
        (item.id || '').toLowerCase().includes(q) ||
        (item.title || '').toLowerCase().includes(q) ||
        (item.subtitle || '').toLowerCase().includes(q) ||
        (item.deletedByName || '').toLowerCase().includes(q) ||
        (ENTITY_LABELS[item.entityType] || '').toLowerCase().includes(q)
      );
    });
  }, [trashItems, filterType, searchQuery]);

  if (!isSuperAdmin) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
        <ShieldAlert className="w-10 h-10 text-red-600 mx-auto mb-3" />
        <p className="text-sm font-bold text-slate-900">صلاحية مقصورة على مدير المكتب (الأدمن)</p>
        <p className="text-xs text-slate-500 mt-1">
          سلة المهملات واستعادة السجلات المحذوفة متاحة لمدير النظام فقط.
        </p>
      </div>
    );
  }

  const handleRestore = async (item: TrashItem) => {
    setBusyId(item.id);
    try {
      await apiRequest(`/api/trash/${item.id}/restore`, { method: 'POST' });
      await onRefresh();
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
      await onRefresh();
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
      await onRefresh();
      showToast('تم إفراغ سلة المهملات نهائياً.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر إفراغ سلة المهملات.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const filterTabs: Array<{ id: 'all' | TrashEntityType; label: string }> = [
    { id: 'all', label: 'الكل' },
    { id: 'citizen', label: 'المواطنون' },
    { id: 'request', label: 'الطلبات' },
    { id: 'ministry', label: 'الوزارات' },
    { id: 'archive', label: 'الأرشيف' },
    { id: 'letter_template', label: 'القوالب' },
    { id: 'printed_document', label: 'الخطابات' },
  ];

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-red-50 border border-red-200 text-red-700 flex items-center justify-center shrink-0">
            <Trash2 className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-[#0F2C59]">
              سلة المهملات الخاصة بمدير المكتب
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              جميع السجلات أو الملفات التي يحذفها الموظفون تُحفظ هنا تلقائياً دون مسح فعلي؛ يمكنك استعادتها بالكامل أو حذفها نهائياً.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="px-4 py-2 rounded-lg bg-[#F5F7FA] border border-slate-200 text-xs">
            <span className="text-slate-500">إجمالي المحذوفات: </span>
            <strong className="font-mono-num tabular-nums text-[#0F2C59]">{trashItems.length}</strong>
          </div>
          {trashItems.length > 0 && (
            <button
              type="button"
              onClick={() => setConfirmEmptyAll(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-red-300 bg-red-50 text-red-700 text-xs font-bold hover:bg-red-100 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Trash2 className="w-4 h-4" />
              <span>إفراغ السلة نهائياً</span>
            </button>
          )}
        </div>
      </div>

      {/* Filters & Search */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[#F5F7FA] rounded-lg border border-slate-200">
          {filterTabs.map((tab) => {
            const count = counts[tab.id] || 0;
            const active = filterType === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterType(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
                  active
                    ? 'bg-[#0F2C59] text-white'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white'
                }`}
              >
                <span>{tab.label}</span>
                <span className={`font-mono-num tabular-nums text-[11px] ${active ? 'text-[#C5A253]' : 'text-slate-400'}`}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full lg:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="بحث باسم السجل أو اسم الموظف..."
            className="w-full rounded-lg border border-slate-300 bg-[#F5F7FA] focus:bg-white pr-9 pl-8 py-2 text-xs focus:border-[#0F2C59] focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Table / Empty State */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-xs text-slate-500">جارٍ تحميل سلة المهملات...</div>
        ) : filteredItems.length === 0 ? (
          <div className="p-12 text-center">
            <Trash2 className="w-10 h-10 text-slate-300 mx-auto mb-3" />
            <p className="text-sm font-bold text-slate-800">
              {trashItems.length === 0 ? 'سلة المهملات فارغة حالياً' : 'لا توجد سجلات مطابقة للبحث'}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              أي عملية حذف يقوم بها أي موظف ستظهر هنا فوراً للمراجعة والاستعادة.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#F5F7FA] border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-3 px-4 font-bold">النوع</th>
                  <th className="py-3 px-4 font-bold">السجل المحذوف</th>
                  <th className="py-3 px-4 font-bold">حُذف بواسطة</th>
                  <th className="py-3 px-4 font-bold">تاريخ الحذف</th>
                  <th className="py-3 px-4 font-bold text-left">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredItems.map((item) => {
                  const Icon = ENTITY_ICONS[item.entityType] || FileText;
                  const isBusy = busyId === item.id;
                  return (
                    <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 font-bold text-[#0F2C59]">
                          <Icon className="w-3.5 h-3.5 text-[#C5A253]" />
                          <span>{ENTITY_LABELS[item.entityType] || 'سجل'}</span>
                        </span>
                      </td>
                      <td className="py-3 px-4 min-w-[240px]">
                        <p className="font-bold text-slate-900">{item.title}</p>
                        {item.subtitle && (
                          <p className="text-[11px] text-slate-500 mt-0.5">{item.subtitle}</p>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <p className="font-semibold text-slate-800">{item.deletedByName}</p>
                        {item.deletedByJobTitle && (
                          <p className="text-[11px] text-slate-500">{item.deletedByJobTitle}</p>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap font-mono-num tabular-nums text-slate-600">
                        {formatDateTimeDMY(item.deletedAt)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleRestore(item)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F2C59] text-white text-[11px] font-bold hover:bg-[#0A1E3D] disabled:opacity-50 cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5 text-[#C5A253]" />
                            <span>{isBusy ? 'جارٍ التنفيذ...' : 'استعادة'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmPurgeItem(item)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-700 text-[11px] font-bold hover:bg-red-100 disabled:opacity-50 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>حذف نهائي</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Confirm Permanent Purge Single Item Modal */}
      {confirmPurgeItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-red-100 text-red-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">تأكيد الحذف النهائي</h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  هل أنت متأكد من الحذف النهائي لسجل <strong>{confirmPurgeItem.title}</strong>؟ لن يمكن استرجاع هذا السجل أو مرفقاته بعد الحذف النهائي.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setConfirmPurgeItem(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={busyId === confirmPurgeItem.id}
                onClick={() => void handlePurgeSingle(confirmPurgeItem)}
                className="px-4 py-2 rounded-lg bg-red-600 text-white text-xs font-bold hover:bg-red-700 disabled:opacity-60 cursor-pointer"
              >
                {busyId === confirmPurgeItem.id ? 'جارٍ الحذف...' : 'حذف نهائي لا رجعة فيه'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Empty All Trash Modal */}
      {confirmEmptyAll && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-red-100 text-red-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">تأكيد إفراغ سلة المهملات بالكامل</h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  سيتم حذف جميع العناصر الموجودة بالسلة ({trashItems.length} عنصر) نهائياً مع مرفقاتها من القرص. هل تريد المتابعة؟
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setConfirmEmptyAll(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={busyId === 'ALL'}
                onClick={() => void handleEmptyAll()}
                className="px-4 py-2 rounded-lg bg-red-600 text-white text-xs font-bold hover:bg-red-700 disabled:opacity-60 cursor-pointer"
              >
                {busyId === 'ALL' ? 'جارٍ الإفراغ...' : 'نعم، إفراغ السلة نهائياً'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
