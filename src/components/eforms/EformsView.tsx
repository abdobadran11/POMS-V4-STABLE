import { AlertTriangle, CheckCircle2, ClipboardList, Clock, Inbox, Search, Settings2, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api';
import { Badge, Button, Card, EmptyState, KpiCard, PageHeader, Skeleton, Tabs, type TabItem } from '../../ui';
import { EformsInbox } from './EformsInbox';
import { EformsManage } from './EformsManage';
import { fmtAgo, type EfOverview, type EfTypeOverview } from './types';
import { numLocale } from '../../lib/locale';

type TabId = string; // 'overview' | 'manage' | a type id

/** «الاستمارات الإلكترونية»: dashboard, one review inbox per form type (each with its own permissions) and the management area (connections, Google accounts, sync log, types). */
export function EformsView() {
  const [ov, setOv] = useState<EfOverview | null>(null); const [err, setErr] = useState(''); const [tab, setTab] = useState<TabId>('overview'); const [version, setVersion] = useState(0);
  const load = useCallback(async () => {
    try { setOv(await apiRequest<EfOverview>('/api/eforms/overview')); setErr(''); } catch (e) { setErr(e instanceof Error ? e.message : 'تعذّر تحميل الاستمارات.'); }
  }, []);
  useEffect(() => { void load(); }, [load, version]);
  const changed = useCallback(() => setVersion((n) => n + 1), []);

  if (err && !ov) return <div role="alert" className="rounded-ui-md border border-ui-border bg-ui-surface p-10 text-center text-sm text-ui-muted">{err}</div>;
  if (!ov) return <div className="space-y-4" aria-busy="true"><Skeleton className="h-10 w-64" /><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-24" />)}</div></div>;

  const viewable = ov.types.filter((t) => t.canView);
  const items: TabItem<TabId>[] = [
    { id: 'overview', label: 'نظرة عامة', testId: 'eforms-tab-overview' },
    ...viewable.map((t): TabItem<TabId> => ({ id: t.id, label: t.label, badge: t.counts && t.counts.new > 0 ? <span className="font-mono-num text-xs">{t.counts.new}</span> : undefined, testId: `eforms-tab-${t.key}` })),
    ...(ov.canManage ? [{ id: 'manage', label: 'الإدارة والمزامنة', testId: 'eforms-tab-manage' } as TabItem<TabId>] : []),
  ];
  const active = items.some((i) => i.id === tab) ? tab : 'overview'; const type = viewable.find((t) => t.id === active);

  return (
    <div className="space-y-5" dir="rtl" data-testid="eforms-view">
      <PageHeader title="الاستمارات الإلكترونية" info="ردود نماذج Google للقراءة فقط، تُراجَع هنا دون الدخول إلى أي حساب Google." />
      <Tabs<TabId> label="أقسام الاستمارات" items={items} value={active} onChange={setTab} idBase="eforms" />
      {active === 'overview' && <Overview ov={ov} onOpen={setTab} />}
      {type && <EformsInbox key={type.id} type={type} version={version} onChanged={changed} />}
      {active === 'manage' && ov.canManage && <EformsManage types={ov.types} onChanged={changed} />}
    </div>
  );
}

function Overview({ ov, onOpen }: { ov: EfOverview; onOpen: (id: string) => void }) {
  const t = ov.totals; const none = ov.types.filter((x) => x.canView).length === 0;
  return (
    <div className="space-y-5">
      {!none && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" data-testid="eforms-kpis">
          <KpiCard label="إجمالي الوارد" value={t.total.toLocaleString(numLocale())} icon={Inbox} />
          <KpiCard label="جديد" value={t.new.toLocaleString(numLocale())} tone="info" icon={ClipboardList} />
          <KpiCard label="قيد المراجعة" value={t.in_review.toLocaleString(numLocale())} tone="warn" icon={Search} />
          <KpiCard label="معتمد" value={t.approved.toLocaleString(numLocale())} tone="success" icon={CheckCircle2} />
          <KpiCard label="آخر مزامنة" value={<span className="text-base">{fmtAgo(t.lastSyncAt)}</span>} icon={Clock} />
        </div>
      )}
      {none && !ov.canManage && <EmptyState icon={ShieldCheck} title="لا توجد أقسام متاحة لك" description="اطلب من مدير النظام صلاحية قسم من الاستمارات." />}
      <div className="grid gap-3 lg:grid-cols-2" data-testid="eforms-sections">
        {ov.types.map((x) => <SectionCard key={x.id} t={x} onOpen={() => onOpen(x.canView ? x.id : 'manage')} />)}
      </div>
    </div>
  );
}

function SectionCard({ t, onOpen }: { t: EfTypeOverview; onOpen: () => void }) {
  const c = t.connections; const conn = c.total === 0 ? { tone: 'neutral' as const, text: 'غير مرتبط بملف' } : c.error > 0 ? { tone: 'danger' as const, text: `${c.error} اتصال به مشكلة` } : c.disconnected === c.total ? { tone: 'neutral' as const, text: 'مفصول' } : c.waiting === c.total ? { tone: 'warn' as const, text: 'بانتظار أول مزامنة' } : { tone: 'success' as const, text: c.total > 1 ? `${c.ok} من ${c.total} متصلة` : 'متصل' };
  return (
    <Card className="space-y-3 p-4" data-testid={`eforms-section-${t.key}`}>
      <div className="flex flex-wrap items-start justify-between gap-2"><h2 className="text-base font-bold">{t.label}</h2><Badge tone={conn.tone} icon={conn.tone === 'danger' ? AlertTriangle : conn.tone === 'success' ? CheckCircle2 : undefined}>{conn.text}</Badge></div>
      {t.counts ? (
        <dl className="grid grid-cols-4 gap-2 text-center">
          {([['الإجمالي', t.counts.total], ['جديد', t.counts.new], ['قيد المراجعة', t.counts.in_review], ['معتمد', t.counts.approved]] as const).map(([l, n]) => <div key={l} className="rounded-ui-sm bg-ui-surface-2 p-2"><dd className="font-mono-num text-lg font-extrabold">{n.toLocaleString(numLocale())}</dd><dt className="text-xs text-ui-muted">{l}</dt></div>)}
        </dl>
      ) : <p className="text-xs text-ui-muted">لا تملك صلاحية عرض سجلات هذا القسم — حالة الاتصال فقط.</p>}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ui-muted"><span>آخر مزامنة ناجحة: {fmtAgo(t.lastSyncAt)}</span>
        <Button variant="secondary" size="sm" onClick={onOpen}>{t.canView ? 'فتح القسم' : <><Settings2 className="size-4" aria-hidden="true" />الإدارة</>}</Button></div>
    </Card>
  );
}
