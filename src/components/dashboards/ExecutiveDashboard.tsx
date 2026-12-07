import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bell,
  CheckCircle2,
  Clock,
  Database,
  Eye,
  EyeOff,
  FileText,
  Inbox,
  LayoutGrid,
  MessageSquare,
  RefreshCw,
  Users,
  X,
  Zap,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiRequest } from '../../lib/api';
import { AppSection, Employee, Ministry, REQUEST_STATUSES, RequestRecord } from '../../types/poms';
import { formatBytesLabel, formatDateDMY, formatDateTimeDMY } from '../../utils/formatters';
import { useChat } from '../chat/ChatContext';

interface DashboardData {
  generatedAt: string;
  kpis: Record<string, number | null>;
  byStatus: Array<{ key: string; value: number }>;
  byType: Array<{ key: string; value: number }>;
  byDirection: Array<{ key: string; value: number }>;
  trend: Array<{ day: string; created: number; completed: number }>;
  ministriesTop: Array<{ id: string; name: string; requests: number; completed: number; waiting: number }>;
  needsManager: Array<{ id: string; request_number: string; title: string; status: string; priority: string; assigned_to_name: string; created_at: string }>;
  citizens: Record<string, number>;
  counts: Record<string, number>;
  employees: Array<{ uid: string; full_name: string; job_title: string; last_activity_at: string | null; active_seconds: number; open: number; completed: number; overdue: number; created: number; online: boolean }>;
  activity: Array<{ id: string; actor_name: string; action: string; module: string; details: string; created_at: string }>;
  system: { database: string; dbBytes: number; lastBackup: string | null; lastBackupStatus?: string | null; backups: number; chatToday: number; storage: { totalFiles: number; totalSizeBytes: number } | null; uptimeSeconds: number; onlineSockets: number };
  unread: { notifications: number; chat: number };
}

type CardId = 'kpis' | 'needsManager' | 'trend' | 'status' | 'ministries' | 'employees' | 'activity' | 'pending' | 'system' | 'quick';
const CARD_LABELS: Record<CardId, string> = {
  kpis: 'المؤشرات الرئيسية',
  needsManager: 'طلبات تحتاج تدخل المدير',
  trend: 'حركة الطلبات (30 يوم)',
  status: 'توزيع الحالات والأنواع',
  ministries: 'الوزارات والجهات',
  employees: 'أداء الموظفين والاتصال',
  activity: 'السجل المباشر لتحركات المكتب',
  pending: 'المهام والموافقات المعلقة',
  system: 'حالة النظام',
  quick: 'اختصارات إدارية',
};
const DEFAULT_ORDER: CardId[] = ['kpis', 'quick', 'needsManager', 'trend', 'status', 'ministries', 'employees', 'pending', 'activity', 'system'];
const LAYOUT_KEY = 'poms_exec_dashboard_layout';
const COLORS = ['#0F2C59', '#128C7E', '#C5A253', '#E11D48', '#6366F1', '#F59E0B', '#14B8A6', '#64748B'];

function loadLayout(): { order: CardId[]; hidden: CardId[] } {
  try {
    const raw = JSON.parse(localStorage.getItem(LAYOUT_KEY) || 'null');
    if (raw && Array.isArray(raw.order)) {
      const order = [...raw.order.filter((c: CardId) => DEFAULT_ORDER.includes(c)), ...DEFAULT_ORDER.filter((c) => !raw.order.includes(c))];
      return { order, hidden: Array.isArray(raw.hidden) ? raw.hidden : [] };
    }
  } catch {
    // storage unavailable: use the default layout
  }
  return { order: DEFAULT_ORDER, hidden: [] };
}

const DONE = ['مكتمل', 'مرفوض'];

interface Props {
  requests: RequestRecord[];
  employees: Employee[];
  ministries: Ministry[];
  onNavigate: (s: AppSection) => void;
  onQuickCreateRequest: () => void;
  onQuickCreateCitizen: () => void;
  /** Shown when the executive data can't be loaded (e.g. a server that hasn't been upgraded yet). */
  fallback?: React.ReactNode;
}

export function ExecutiveDashboard({ requests, employees, ministries, onNavigate, onQuickCreateRequest, onQuickCreateCitizen, fallback }: Props) {
  const chat = useChat();
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [filters, setFilters] = useState({ from: '', to: '', employeeUid: '', ministryId: '', status: '' });
  const [layout, setLayout] = useState(loadLayout);
  const [customizing, setCustomizing] = useState(false);
  const [detail, setDetail] = useState<{ title: string; rows: RequestRecord[] } | null>(null);
  const [liveActivity, setLiveActivity] = useState<DashboardData['activity']>([]);
  const refetchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
      const res = await apiRequest<DashboardData | null>(`/api/dashboard/executive${qs ? `?${qs}` : ''}`);
      // A server that hasn't been upgraded answers with the app page instead of JSON.
      if (!res || !res.kpis) throw new Error('الخادم لا يدعم لوحة القيادة التنفيذية بعد.');
      setData(res);
      setLiveActivity([]);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل لوحة القيادة.');
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 30_000);
    return () => clearInterval(t);
  }, [load]);

  // Live office activity arrives over the realtime socket; the numbers refresh shortly after.
  useEffect(
    () =>
      chat.subscribe((e) => {
        if (e.type === 'activity') {
          const entry = e.entry as { action: string; module: string; actorName: string; details: string; createdAt: string };
          setLiveActivity((prev) => [{ id: `live-${entry.createdAt}-${Math.random()}`, actor_name: entry.actorName, action: entry.action, module: entry.module, details: entry.details, created_at: entry.createdAt }, ...prev].slice(0, 30));
          if (refetchTimer.current) clearTimeout(refetchTimer.current);
          refetchTimer.current = setTimeout(() => void load(), 3000);
        }
        if (e.type === 'presence') {
          setData((prev) => (prev ? { ...prev, employees: prev.employees.map((x) => (x.uid === e.uid ? { ...x, online: !!e.online } : x)) } : prev));
        }
      }),
    [chat, load]
  );

  const saveLayout = (next: typeof layout) => {
    setLayout(next);
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify(next));
    } catch {
      // keep it for this session only
    }
  };
  const move = (id: CardId, dir: -1 | 1) => {
    const order = [...layout.order];
    const i = order.indexOf(id);
    const j = i + dir;
    if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    saveLayout({ ...layout, order });
  };
  const toggle = (id: CardId) =>
    saveLayout({ ...layout, hidden: layout.hidden.includes(id) ? layout.hidden.filter((h) => h !== id) : [...layout.hidden, id] });

  // Client-side drill-down over the same filters (each request once, even if it went to several ministries).
  const filtered = useMemo(() => {
    const multi = new Set<string>();
    return requests.filter((r) => {
      if (multi.has(r.id)) return false;
      multi.add(r.id);
      const created = (r.createdAt || r.submissionDate || '').slice(0, 10);
      if (filters.from && created < filters.from) return false;
      if (filters.to && created > filters.to) return false;
      if (filters.employeeUid && r.assignedToUid !== filters.employeeUid && r.createdByUid !== filters.employeeUid) return false;
      if (filters.ministryId && r.ministryId !== filters.ministryId) return false;
      if (filters.status && r.status !== filters.status) return false;
      return true;
    });
  }, [requests, filters]);
  const isOverdue = (r: RequestRecord) =>
    !DONE.includes(r.status) && ((r.deadlineDate && r.deadlineDate < new Date().toISOString().slice(0, 10)) || Date.now() - new Date(r.createdAt || r.submissionDate).getTime() > 7 * 86_400_000);
  const drill = (title: string, pred: (r: RequestRecord) => boolean) => setDetail({ title, rows: filtered.filter(pred) });

  if (!data && !error) return <div className="p-8 text-sm text-slate-500">جارٍ تحميل لوحة القيادة...</div>;
  if (!data) return fallback ? <>{fallback}</> : <div className="p-8 text-sm text-red-700">{error}</div>;

  const k = data.kpis;
  const card = (id: CardId, body: React.ReactNode, wide = false) =>
    layout.hidden.includes(id) ? null : (
      <section key={id} className={`bg-white border border-slate-200 rounded-xl p-4 space-y-3 ${wide ? 'lg:col-span-2' : ''}`}>
        <h3 className="text-sm font-bold text-[#0F2C59]">{CARD_LABELS[id]}</h3>
        {body}
      </section>
    );

  const tile = (label: string, value: React.ReactNode, sub: string, Icon: typeof Inbox, tone: string, onClick?: () => void) => (
    <button type="button" onClick={onClick} className={`text-right rounded-xl border p-3 ${tone} ${onClick ? 'cursor-pointer hover:shadow-sm' : 'cursor-default'}`}>
      <span className="flex items-center justify-between"><span className="text-[11px] font-semibold opacity-80">{label}</span><Icon className="w-4 h-4 opacity-70" /></span>
      <span className="block text-2xl font-bold font-mono-num mt-1">{value}</span>
      <span className="block text-[10px] opacity-70">{sub}</span>
    </button>
  );

  const activity = [...liveActivity, ...data.activity].slice(0, 30);

  const cards: Record<CardId, React.ReactNode> = {
    kpis: card(
      'kpis',
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        {tile('الطلبات', k.total, `اليوم ${k.today} · الأسبوع ${k.week} · الشهر ${k.month}`, Inbox, 'border-slate-200 text-[#0F2C59]', () => drill('كل الطلبات', () => true))}
        {tile('جديدة', k.new_count, 'بحالة «جديد»', FileText, 'border-sky-200 bg-sky-50 text-sky-900', () => drill('الطلبات الجديدة', (r) => r.status === 'جديد'))}
        {tile('منجزة', k.completed, `نسبة الإنجاز ${k.completion_rate}%`, CheckCircle2, 'border-emerald-200 bg-emerald-50 text-emerald-900', () => drill('الطلبات المنجزة', (r) => r.status === 'مكتمل'))}
        {tile('متأخرة', k.overdue, 'تجاوزت الموعد أو 7 أيام', Clock, 'border-amber-200 bg-amber-50 text-amber-900', () => drill('الطلبات المتأخرة', isOverdue))}
        {tile('عاجلة', k.urgent, 'عاجل / طارئ مفتوحة', Zap, 'border-rose-200 bg-rose-50 text-rose-900', () => drill('الطلبات العاجلة', (r) => !DONE.includes(r.status) && r.priority !== 'عادي'))}
        {tile('متوسط المعالجة', k.avg_days === null ? 'لا يوجد بعد' : `${k.avg_days} يوم`, k.avg_days === null ? 'يظهر بعد إنجاز أول طلب' : 'للطلبات المكتملة', Activity, 'border-slate-200 text-slate-800')}
        {tile('المواطنون', data.citizens.total, `اليوم ${data.citizens.today} · الشهر ${data.citizens.month}`, Users, 'border-slate-200 text-slate-800', () => onNavigate('citizens'))}
        {tile('الوزارات والجهات', data.counts.ministries_active, `من ${data.counts.ministries} مسجلة`, FileText, 'border-slate-200 text-slate-800', () => onNavigate('ministries'))}
        {tile('الوارد / الصادر', `${data.byDirection.find((d) => d.key === 'وارد')?.value || 0} / ${data.byDirection.find((d) => d.key === 'صادر')?.value || 0}`, 'وارد / صادر', Inbox, 'border-slate-200 text-slate-800', () => onNavigate('requests'))}
        {tile('التزكيات', k.tazkiyat, 'طلبات من نوع تزكية', FileText, 'border-slate-200 text-slate-800', () => drill('التزكيات', (r) => r.requestType === 'تزكية'))}
        {tile('الأرشيف', data.counts.archive_total, `هذا الشهر ${data.counts.archive_month}`, Database, 'border-slate-200 text-slate-800', () => onNavigate('archive'))}
        {tile('غير مقروء', data.unread.chat + data.unread.notifications, `رسائل ${data.unread.chat} · إشعارات ${data.unread.notifications}`, Bell, 'border-emerald-200 bg-emerald-50 text-emerald-900', () => chat.setQuickOpen(true))}
      </div>,
      true
    ),
    quick: card(
      'quick',
      <div className="flex flex-wrap gap-2">
        {[
          ['طلب جديد', onQuickCreateRequest],
          ['تسجيل مواطن', onQuickCreateCitizen],
          ['الدردشة الداخلية', () => onNavigate('messenger')],
          ['إرسال إعلان إداري', () => onNavigate('messenger')],
          ['سجل المراسلات', () => onNavigate('chat_review')],
          ['الموظفون', () => onNavigate('employees')],
          ['التقارير', () => onNavigate('reports')],
          ['النسخ الاحتياطي والإعدادات', () => onNavigate('settings')],
        ].map(([label, fn]) => (
          <button key={String(label)} type="button" onClick={fn as () => void} className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold hover:bg-slate-50 cursor-pointer">{String(label)}</button>
        ))}
      </div>,
      true
    ),
    needsManager: card(
      'needsManager',
      data.needsManager.length === 0 ? (
        <p className="text-xs text-slate-500">لا توجد طلبات تحتاج تدخلك الآن.</p>
      ) : (
        <div className="divide-y divide-slate-100 text-xs">
          <p className="text-[11px] text-slate-500 pb-1">طارئة مفتوحة، أو غير مسندة لموظف، أو مفتوحة منذ أكثر من 14 يوماً ({k.needs_manager})</p>
          {data.needsManager.map((r) => (
            <div key={r.id} className="py-1.5 flex items-center justify-between gap-2">
              <span className="min-w-0"><b className="font-mono-num">{r.request_number}</b> · <span className="truncate">{r.title}</span></span>
              <span className={`shrink-0 px-1.5 rounded ${r.priority === 'طارئ' ? 'bg-rose-100 text-rose-800' : 'bg-slate-100'}`}>{r.priority} · {r.assigned_to_name || 'غير مسند'}</span>
            </div>
          ))}
        </div>
      )
    ),
    trend: card(
      'trend',
      data.trend.every((t) => !t.created && !t.completed) ? (
        <p className="py-10 text-center text-xs text-slate-500" data-testid="dash-empty-trend">لا توجد حركة طلبات خلال آخر 30 يوماً.</p>
      ) : (
      <div className="h-56" dir="ltr">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data.trend.map((t) => ({ ...t, label: t.day.slice(5) }))}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
            <XAxis dataKey="label" tick={{ fontSize: 10 }} interval={4} />
            <YAxis allowDecimals={false} tick={{ fontSize: 10 }} width={28} />
            <Tooltip />
            <Legend formatter={(v) => (v === 'created' ? 'مسجلة' : 'منجزة')} />
            <Line type="monotone" dataKey="created" stroke="#0F2C59" strokeWidth={2} dot={false} />
            <Line type="monotone" dataKey="completed" stroke="#128C7E" strokeWidth={2} dot={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      )
    ),
    status: card(
      'status',
      data.byStatus.length === 0 ? (
        <p className="py-10 text-center text-xs text-slate-500" data-testid="dash-empty-status">لا توجد طلبات بعد لعرض توزيع الحالات.</p>
      ) : (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div className="h-48">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie data={data.byStatus} dataKey="value" nameKey="key" innerRadius={40} outerRadius={70} onClick={(d) => drill(`حالة: ${d.key}`, (r) => r.status === d.key)}>
                {data.byStatus.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} className="cursor-pointer" />)}
              </Pie>
              <Tooltip />
            </PieChart>
          </ResponsiveContainer>
        </div>
        <div className="space-y-1 text-xs">
          {data.byStatus.map((s, i) => (
            <button key={s.key} type="button" onClick={() => drill(`حالة: ${s.key}`, (r) => r.status === s.key)} className="w-full flex items-center justify-between gap-2 cursor-pointer hover:bg-slate-50 rounded px-1">
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: COLORS[i % COLORS.length] }} />{s.key}</span><b className="font-mono-num">{s.value}</b>
            </button>
          ))}
          <p className="pt-2 text-[11px] text-slate-500">الأنواع: {data.byType.map((t) => `${t.key} ${t.value}`).join(' · ')}</p>
        </div>
      </div>
      )
    ),
    ministries: card(
      'ministries',
      data.ministriesTop.length === 0 ? (
        <p className="text-xs text-slate-500">لا توجد طلبات مرسلة لوزارات ضمن الفلاتر الحالية.</p>
      ) : (
        <div className="h-60" dir="ltr">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data.ministriesTop} layout="vertical" margin={{ left: 10 }}>
              <XAxis type="number" allowDecimals={false} tick={{ fontSize: 10 }} />
              <YAxis type="category" dataKey="name" width={120} tick={{ fontSize: 10 }} orientation="right" />
              <Tooltip />
              <Legend formatter={(v) => (v === 'requests' ? 'الطلبات' : v === 'completed' ? 'أُنجزت' : 'بانتظار الرد')} />
              <Bar dataKey="requests" fill="#0F2C59" />
              <Bar dataKey="completed" fill="#128C7E" />
              <Bar dataKey="waiting" fill="#C5A253" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )
    ),
    employees: card(
      'employees',
      <div className="overflow-x-auto">
        <table className="w-full text-right text-xs">
          <thead className="text-slate-500"><tr><th className="py-1.5">الموظف</th><th>الحالة / آخر نشاط</th><th>مفتوحة</th><th>منجزة</th><th>متأخرة</th><th>ضغط العمل</th><th></th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {data.employees.map((e) => {
              const max = Math.max(1, ...data.employees.map((x) => x.open));
              return (
                <tr key={e.uid}>
                  <td className="py-1.5 font-semibold">{e.full_name}<span className="block text-[10px] text-slate-500 font-normal">{e.job_title}</span></td>
                  <td><span className={`inline-block w-2 h-2 rounded-full ml-1 ${e.online ? 'bg-emerald-500' : 'bg-slate-300'}`} />{e.online ? 'متصل' : e.last_activity_at ? formatDateTimeDMY(e.last_activity_at) : 'لم يدخل بعد'}</td>
                  <td className="font-mono-num">{e.open}</td>
                  <td className="font-mono-num">{e.completed}</td>
                  <td className={`font-mono-num ${e.overdue ? 'text-amber-700 font-bold' : ''}`}>{e.overdue}</td>
                  <td className="min-w-20"><span className="block h-1.5 rounded bg-slate-100"><span className="block h-1.5 rounded bg-[#0F2C59]" style={{ width: `${(e.open / max) * 100}%` }} /></span></td>
                  <td>
                    {e.uid !== chat.myUid && chat.canUse && (
                      <button type="button" onClick={() => void chat.openDirectWith(e.uid, { quick: true })} className="p-1.5 rounded border border-slate-300 hover:bg-slate-50 cursor-pointer" title={`دردشة مع ${e.full_name}`} aria-label={`دردشة مع ${e.full_name}`}>
                        <MessageSquare className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>,
      true
    ),
    activity: card(
      'activity',
      <div className="divide-y divide-slate-100 text-xs max-h-80 overflow-y-auto">
        {activity.map((a) => (
          <div key={a.id} className="py-1.5">
            <p><b>{a.actor_name}</b> · {a.action}</p>
            <p className="text-[11px] text-slate-500 truncate">{a.details} · {formatDateTimeDMY(a.created_at)}</p>
          </div>
        ))}
      </div>
    ),
    pending: card(
      'pending',
      <div className="grid grid-cols-2 gap-2 text-xs">
        {[
          ['مواطنون بانتظار المراجعة', data.citizens.pending_review, 'citizens'],
          ['خطابات بانتظار الطباعة', data.counts.letters_pending, 'letters'],
          ['تكليفات لم تُقرأ', data.counts.tasks_pending, 'dashboard'],
          ['إحالات وزارات لم تُرسل', data.counts.dispatch_pending, 'archive'],
        ].map(([label, n, section]) => (
          <button key={String(label)} type="button" onClick={() => onNavigate(section as AppSection)} className="text-right rounded-lg border border-slate-200 p-2.5 hover:bg-slate-50 cursor-pointer">
            <span className="block text-[11px] text-slate-600">{label}</span>
            <b className="text-lg font-mono-num">{n}</b>
          </button>
        ))}
      </div>
    ),
    system: card(
      'system',
      <div className="grid grid-cols-2 gap-2 text-xs">
        <p><span className="text-slate-500">قاعدة البيانات:</span> <b className="text-emerald-700">تعمل</b> ({formatBytesLabel(data.system.dbBytes)})</p>
        <p><span className="text-slate-500">آخر نسخة احتياطية كاملة:</span> <b>{data.system.lastBackup ? formatDateTimeDMY(data.system.lastBackup) : 'لا يوجد'}</b></p>
        {data.system.lastBackupStatus && data.system.lastBackupStatus !== 'verified' && (
          <p role="alert" className="font-bold text-red-700" data-testid="dash-backup-warning">⚠ أحدث نسخة غير كاملة أو غير سليمة ({data.system.lastBackupStatus === 'partial' ? 'ينقصها ملفات أو جداول' : data.system.lastBackupStatus}) — راجع الإعدادات ← النسخ الاحتياطي.</p>
        )}
        <p><span className="text-slate-500">التخزين:</span> <b>{data.system.storage ? `${data.system.storage.totalFiles} ملف · ${formatBytesLabel(data.system.storage.totalSizeBytes)}` : '—'}</b></p>
        <p><span className="text-slate-500">تشغيل الخادم:</span> <b>{Math.floor(data.system.uptimeSeconds / 3600)} ساعة</b></p>
        <p><span className="text-slate-500">متصلون بالدردشة:</span> <b>{data.system.onlineSockets}</b></p>
        <p><span className="text-slate-500">رسائل اليوم:</span> <b>{data.system.chatToday}</b></p>
      </div>
    ),
  };

  return (
    <div className="space-y-4" dir="rtl">
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-col lg:flex-row lg:items-end gap-2">
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 flex-1">
          <input type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} className="border border-slate-300 rounded-lg px-2 py-1.5 text-xs" aria-label="من تاريخ" />
          <input type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} className="border border-slate-300 rounded-lg px-2 py-1.5 text-xs" aria-label="إلى تاريخ" />
          <select value={filters.employeeUid} onChange={(e) => setFilters({ ...filters, employeeUid: e.target.value })} className="border border-slate-300 rounded-lg px-2 py-1.5 text-xs bg-white">
            <option value="">كل الموظفين</option>
            {employees.map((e) => <option key={e.uid} value={e.uid}>{e.fullName}</option>)}
          </select>
          <select value={filters.ministryId} onChange={(e) => setFilters({ ...filters, ministryId: e.target.value })} className="border border-slate-300 rounded-lg px-2 py-1.5 text-xs bg-white">
            <option value="">كل الوزارات</option>
            {ministries.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          <select value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })} className="border border-slate-300 rounded-lg px-2 py-1.5 text-xs bg-white">
            <option value="">كل الحالات</option>
            {REQUEST_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-slate-500">تحديث {formatDateTimeDMY(data.generatedAt)}</span>
          <button type="button" onClick={() => void load()} className="p-2 rounded-lg border border-slate-300 cursor-pointer" aria-label="تحديث"><RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /></button>
          <button type="button" onClick={() => setCustomizing(!customizing)} className="p-2 rounded-lg border border-slate-300 cursor-pointer" aria-label="تخصيص البطاقات"><LayoutGrid className="w-4 h-4" /></button>
        </div>
      </div>

      {customizing && (
        <div className="bg-white border border-slate-200 rounded-xl p-3 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
          {layout.order.map((id, i) => (
            <div key={id} className="flex items-center justify-between rounded-lg border border-slate-200 px-2 py-1">
              <span className={layout.hidden.includes(id) ? 'text-slate-400 line-through' : ''}>{CARD_LABELS[id]}</span>
              <span className="flex gap-1">
                <button type="button" onClick={() => move(id, -1)} disabled={i === 0} className="p-1 disabled:opacity-30 cursor-pointer" aria-label="لأعلى"><ArrowUp className="w-3.5 h-3.5" /></button>
                <button type="button" onClick={() => move(id, 1)} disabled={i === layout.order.length - 1} className="p-1 disabled:opacity-30 cursor-pointer" aria-label="لأسفل"><ArrowDown className="w-3.5 h-3.5" /></button>
                <button type="button" onClick={() => toggle(id)} className="p-1 cursor-pointer" aria-label="إظهار / إخفاء">{layout.hidden.includes(id) ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}</button>
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">{layout.order.map((id) => cards[id])}</div>

      {detail && (
        <div className="fixed inset-0 z-[60] bg-slate-900/50 flex items-start sm:items-center justify-center p-3 overflow-y-auto">
          <div className="bg-white rounded-xl w-full max-w-2xl p-4 space-y-3 my-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#0F2C59]">{detail.title} ({detail.rows.length})</h3>
              <button type="button" onClick={() => setDetail(null)} className="cursor-pointer" aria-label="إغلاق"><X className="w-4 h-4" /></button>
            </div>
            <div className="max-h-[65vh] overflow-y-auto divide-y divide-slate-100 text-xs">
              {detail.rows.map((r) => (
                <div key={r.id} className="py-1.5 flex items-center justify-between gap-2">
                  <span className="min-w-0"><b className="font-mono-num">{r.requestNumber}</b> · {r.title} <span className="text-slate-500">· {r.citizenName}</span></span>
                  <span className="shrink-0 text-slate-600">{r.status} · {formatDateDMY(r.submissionDate)}{isOverdue(r) ? ' · متأخر' : ''}</span>
                </div>
              ))}
              {detail.rows.length === 0 && <p className="py-6 text-center text-slate-500">لا توجد طلبات.</p>}
            </div>
            <button type="button" onClick={() => { setDetail(null); onNavigate('requests'); }} className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold cursor-pointer">فتح شاشة الطلبات</button>
          </div>
        </div>
      )}
      {error && <p className="text-xs text-amber-700 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" />{error}</p>}
    </div>
  );
}
