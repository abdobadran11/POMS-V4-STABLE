import { Button, DataTable, EmptyState, Input, Select, type Column } from '../../ui';
import React, { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { Drawer, Shell, Tabs, api, dtt, useLoad, useNotify } from './ui';
import type { Lookups } from './DirectoryAdmin';

const ST: Record<string, string> = { new: 'جديد', contacting: 'جارٍ التواصل', waiting: 'بانتظار الرد', accepted: 'تم القبول', declined: 'تم الاعتذار', done: 'منتهٍ', cancelled: 'ملغي' };
interface Req { id: string; number: string; kind_key: string; kind_label: string; status: string; citizen_id: string; citizen_name: string; registration_number: string; org_id: string | null; org_name: string | null; contacts: number; updated_at: string }
interface Av { id: string; org_id: string; org_name: string; kind_key: string; kind_label: string; state: string; units_available: number | null; units_total: number | null; source: string; confirmed_with: string; as_of: string; recorded_by_name: string; stale: boolean }
/** Health services: requests + contact log + CONFIRMED availability register. It never prioritises or decides anything medical. */
const reqCols: Column<Req>[] = [
  { id: 'number', header: 'الرقم', cell: (r) => r.number },
  { id: 'kind', header: 'النوع', cell: (r) => r.kind_label },
  { id: 'citizen', header: 'المواطن', cell: (r) => r.citizen_name },
  { id: 'org', header: 'المؤسسة', cell: (r) => r.org_name ?? '—' },
  { id: 'status', header: 'الحالة', cell: (r) => <span className="c3-chip">{ST[r.status]}</span> },
  { id: 'contacts', header: 'الاتصالات', cell: (r) => r.contacts },
  { id: 'updated', header: 'آخر تحديث', cell: (r) => dtt(r.updated_at) },
];
const avCols: Column<Av>[] = [
  { id: 'org', header: 'المؤسسة', cell: (a) => a.org_name },
  { id: 'kind', header: 'الخدمة', cell: (a) => a.kind_label },
  { id: 'state', header: 'الحالة', cell: (a) => <>{a.state === 'available' ? 'متاح' : a.state === 'unavailable' ? 'غير متاح' : 'غير معروف'} {a.stale && <span className="c3-chip warn" data-testid="stale">يحتاج إعادة تأكيد</span>}</> },
  { id: 'units', header: 'الأعداد', cell: (a) => <>{a.units_available ?? '—'}{a.units_total != null ? ` / ${a.units_total}` : ''}</> },
  { id: 'source', header: 'المصدر', cell: (a) => <>{a.source}{a.confirmed_with && ` (${a.confirmed_with})`}</> },
  { id: 'asof', header: 'وقت المعلومة', cell: (a) => dtt(a.as_of) },
  { id: 'by', header: 'المسجِّل', cell: (a) => a.recorded_by_name },
];

export function HealthView() {
  const { hasPermission } = useAuth(); const n = useNotify(); const canManage = hasPermission('health.manage'); const canAv = hasPermission('health.availability'); const [tab, setTab] = useState<'req' | 'av'>('req'); const lk = useLoad<Lookups>('/api/dir/lookups');
  const [f, setF] = useState({ status: '', kind: '', q: '' }); const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString(); const reqs = useLoad<{ requests: Req[] }>(tab === 'req' ? `/api/hsvc/requests?${qs}` : null, [qs]); const av = useLoad<{ availability: Av[]; notice: string }>(tab === 'av' ? '/api/hsvc/availability' : null);
  const [open, setOpen] = useState<string | null>(null); const [nw, setNw] = useState({ kindKey: 'icu', citizenReg: '', orgId: '', notes: '' }); const [avf, setAvf] = useState({ orgId: '', kindKey: 'icu', state: 'available', unitsAvailable: '', unitsTotal: '', source: '', confirmedWith: '' });
  const healthOrgs = useLoad<{ orgs: { id: string; name: string }[] }>('/api/dir/orgs?sector=sec_health&size=200');
  const create = async () => { try { const c = await api<{ citizenId: string }>(`/api/c360/card/${encodeURIComponent(nw.citizenReg.trim())}`); await api('/api/hsvc/requests', 'POST', { kindKey: nw.kindKey, citizenId: c.citizenId, orgId: nw.orgId || undefined, notes: nw.notes }); n.ok('تم إنشاء الطلب'); setNw({ ...nw, citizenReg: '', notes: '' }); reqs.reload(); } catch (e) { n.bad(e); } };
  return (
    <Shell title="الخدمات الصحية">
      <div className="c3-card c3-warn" style={{ marginBottom: 10 }} data-testid="health-disclaimer">النظام لتنظيم المتابعة فقط: لا يتخذ قرارات طبية ولا يحدد أولوية العلاج. معلومات التوافر مسجلة من الجهات بمصدرها ووقتها وليست توافراً لحظياً، وما مرّ عليه 24 ساعة يحتاج إعادة تأكيد.</div>
      <Tabs tabs={[['req', 'طلبات الخدمات الصحية'], ['av', 'سجل التوافر المؤكد']]} value={tab} onChange={setTab} />
      {tab === 'req' && (<>
        {canManage && <div className="c3-card c3-bar" data-testid="health-new"><Select className="h-9 w-auto max-w-full" aria-label="نوع الخدمة" value={nw.kindKey} onChange={(e) => setNw({ ...nw, kindKey: e.target.value })}>{lk.data?.healthKinds.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</Select><Input className="h-9 w-auto max-w-full" type="text" placeholder="رقم ملف المواطن" aria-label="رقم ملف المواطن" value={nw.citizenReg} onChange={(e) => setNw({ ...nw, citizenReg: e.target.value })} />
          <Select className="h-9 w-auto max-w-full" aria-label="المؤسسة" value={nw.orgId} onChange={(e) => setNw({ ...nw, orgId: e.target.value })}><option value="">المؤسسة (اختياري)</option>{healthOrgs.data?.orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select><Input className="h-9 w-auto max-w-full" type="text" aria-label="ملاحظات" placeholder="ملاحظات" value={nw.notes} onChange={(e) => setNw({ ...nw, notes: e.target.value })} /><Button variant="primary" size="sm" disabled={!nw.citizenReg.trim()} onClick={() => void create()}>طلب جديد</Button></div>}
        <div className="c3-bar" style={{ marginTop: 10 }}><Select className="h-9 w-auto max-w-full" aria-label="الحالة" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">كل الحالات</option>{Object.entries(ST).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select><Select className="h-9 w-auto max-w-full" aria-label="النوع" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="">كل الأنواع</option>{lk.data?.healthKinds.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</Select><Input className="h-9 w-auto max-w-full" type="search" aria-label="بحث" placeholder="بحث" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /></div>
        <div className="c3-card" style={{ padding: 0 }}><DataTable<Req> testId="health-table" caption="طلبات الخدمات الصحية" rows={reqs.data?.requests ?? []} columns={reqCols} rowKey={(r) => r.id} onRowClick={(r) => setOpen(r.id)} onRowActivate={(r) => setOpen(r.id)} loading={!reqs.data} empty={<EmptyState title="لا توجد طلبات مطابقة" />} /></div></>)}
      {tab === 'av' && (<>
        {canAv && <div className="c3-card" data-testid="av-form"><b>تسجيل معلومة توافر مؤكدة من الجهة</b><div className="c3-bar" style={{ marginTop: 6 }}><Select className="h-9 w-auto max-w-full" aria-label="المؤسسة" value={avf.orgId} onChange={(e) => setAvf({ ...avf, orgId: e.target.value })}><option value="">المؤسسة</option>{healthOrgs.data?.orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select><Select className="h-9 w-auto max-w-full" aria-label="الخدمة" value={avf.kindKey} onChange={(e) => setAvf({ ...avf, kindKey: e.target.value })}>{lk.data?.healthKinds.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</Select><Select className="h-9 w-auto max-w-full" aria-label="الحالة" value={avf.state} onChange={(e) => setAvf({ ...avf, state: e.target.value })}><option value="available">متاح</option><option value="unavailable">غير متاح</option><option value="unknown">غير معروف</option></Select>
          <Input className="h-9 w-auto max-w-full" type="number" min={0} aria-label="المتاح" placeholder="المتاح" style={{ width: 80 }} value={avf.unitsAvailable} onChange={(e) => setAvf({ ...avf, unitsAvailable: e.target.value })} /><Input className="h-9 w-auto max-w-full" type="number" min={0} aria-label="الإجمالي" placeholder="الإجمالي" style={{ width: 80 }} value={avf.unitsTotal} onChange={(e) => setAvf({ ...avf, unitsTotal: e.target.value })} /><Input className="h-9 w-auto max-w-full" type="text" placeholder="المصدر * (مثال: اتصال بمسؤول الحجز)" aria-label="مصدر المعلومة" value={avf.source} onChange={(e) => setAvf({ ...avf, source: e.target.value })} /><Input className="h-9 w-auto max-w-full" type="text" aria-label="تم التأكيد مع" placeholder="تم التأكيد مع" value={avf.confirmedWith} onChange={(e) => setAvf({ ...avf, confirmedWith: e.target.value })} />
          <Button variant="primary" size="sm" disabled={!avf.orgId || !avf.source.trim()} onClick={() => void api('/api/hsvc/availability', 'POST', avf).then(() => { n.ok('تم التسجيل'); setAvf({ ...avf, source: '', unitsAvailable: '', unitsTotal: '' }); av.reload(); }).catch(n.bad)}>تسجيل</Button></div></div>}
        <div className="c3-card" style={{ marginTop: 10, padding: 0 }}><DataTable<Av> testId="av-table" caption="سجل التوافر المؤكد" rows={av.data?.availability ?? []} columns={avCols} rowKey={(a) => a.id} loading={!av.data} empty={<EmptyState title="لا توجد معلومات توافر مسجلة" />} /><div className="c3-muted" style={{ marginTop: 6 }}>{av.data?.notice}</div></div></>)}
      {open && <HealthDrawer id={open} canManage={canManage} orgs={healthOrgs.data?.orgs ?? []} onClose={() => { setOpen(null); reqs.reload(); }} />}
    </Shell>
  );
}
function HealthDrawer({ id, canManage, orgs, onClose }: { id: string; canManage: boolean; orgs: { id: string; name: string }[]; onClose: () => void }) {
  const n = useNotify(); const { data, reload } = useLoad<{ request: { number: string; kind_label: string; status: string; citizen_name: string; registration_number: string; notes: string; org_id: string | null }; contacts: { id: string; org_name: string | null; channel: string; outcome: string; notes: string; by_name: string; at: string }[]; documents: { id: string; title: string; name: string; archive_no: string }[]; statuses: string[] }>(`/api/hsvc/requests/${id}`); const [c, setC] = useState({ orgId: '', channel: '', outcome: '', notes: '' });
  if (!data) return <Drawer title="طلب صحي" onClose={onClose}><div className="c3-muted">جارٍ التحميل…</div></Drawer>;
  return (
    <Drawer title={`${data.request.number} — ${data.request.kind_label}`} onClose={onClose}>
      <div className="c3-card"><b>{data.request.citizen_name}</b> <span className="c3-chip">{data.request.registration_number}</span><div className="c3-bar" style={{ marginTop: 6 }}><span>الحالة:</span><Select className="h-9 w-auto max-w-full" aria-label="حالة الطلب" disabled={!canManage} value={data.request.status} onChange={(e) => void api(`/api/hsvc/requests/${id}`, 'PUT', { status: e.target.value }).then(reload).catch(n.bad)}>{data.statuses.map((s) => <option key={s} value={s}>{ST[s]}</option>)}</Select></div>{data.request.notes && <div>{data.request.notes}</div>}</div>
      <div className="c3-card" style={{ marginTop: 10 }} data-testid="health-contacts"><b>سجل التواصل مع المستشفيات ونتائجه</b><ul className="c3-tl" style={{ marginTop: 8 }}>{data.contacts.map((x) => <li key={x.id}><b>{x.org_name ?? '—'}</b> · {x.channel}<div>{x.outcome}</div><div className="c3-muted">{x.notes} · {x.by_name} · {dtt(x.at)}</div></li>)}</ul>
        {canManage && <div className="c3-bar"><Select className="h-9 w-auto max-w-full" aria-label="المؤسسة" value={c.orgId} onChange={(e) => setC({ ...c, orgId: e.target.value })}><option value="">المؤسسة</option>{orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select><Input className="h-9 w-auto max-w-full" type="text" aria-label="وسيلة التواصل" placeholder="وسيلة التواصل" value={c.channel} onChange={(e) => setC({ ...c, channel: e.target.value })} /><Input className="h-9 w-auto max-w-full" type="text" placeholder="نتيجة الاتصال *" aria-label="نتيجة الاتصال" value={c.outcome} onChange={(e) => setC({ ...c, outcome: e.target.value })} /><Input className="h-9 w-auto max-w-full" type="text" aria-label="ملاحظات" placeholder="ملاحظات" value={c.notes} onChange={(e) => setC({ ...c, notes: e.target.value })} /><Button variant="primary" size="sm" disabled={!c.outcome.trim()} onClick={() => void api(`/api/hsvc/requests/${id}/contacts`, 'POST', c).then(() => { setC({ orgId: '', channel: '', outcome: '', notes: '' }); reload(); }).catch(n.bad)}>تسجيل</Button></div>}</div>
      <div className="c3-card" style={{ marginTop: 10 }}><b>المستندات الطبية المرتبطة (من الأرشيف، بحسب صلاحياتك)</b><ul>{data.documents.map((d) => <li key={d.id}>{d.title || d.name} <span className="c3-chip">{d.archive_no}</span></li>)}{!data.documents.length && <li className="c3-muted">لا توجد.</li>}</ul></div>
    </Drawer>);
}
