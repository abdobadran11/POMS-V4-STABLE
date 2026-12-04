import React, { useEffect, useState } from 'react';
import { makeQrDataUrl } from '../../utils/qr';
import { Printer } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { Drawer, Tabs, api, dt, dtt, useLoad, useNotify } from './ui';

interface Val { key: string; label: string; kind: string; group: string; required: boolean; sensitive: boolean; canEdit: boolean; value: unknown; options?: { value: string; label: string; active: boolean }[] }
interface Profile { citizen: { id: string; registrationNumber: string; fullName: string; nationalId: string; phone: string; whatsapp: string; governorate: string; center: string; village: string; address: string; createdAt: string }; profile: { birthDate: string | null; birthSource: string; area: string; notes: string }; age: number | null; ageGroup: string | null; values: Val[]; missing: string[]; nidSuggestion: { birthDate: string; gender: string } | null; counts: { requests: number; events: number } }
export const PROFILE_TABS = ['basic', 'social', 'requests', 'outgoing', 'incoming', 'docs', 'visit', 'appointment', 'followup', 'orgs', 'complaint', 'family', 'timeline', 'card'] as const;
export type ProfileTab = (typeof PROFILE_TABS)[number];
const KIND_AR: Record<string, string> = { registered: 'تسجيل', incoming: 'وارد/طلب', outgoing: 'صادر', completed: 'إنجاز', visit: 'زيارة', appointment: 'موعد', followup: 'متابعة', complaint: 'شكوى', suggestion: 'مقترح', document: 'مستند', health: 'خدمة صحية', audit: 'إجراء' };
const GENDER_AR: Record<string, string> = { male: 'ذكر', female: 'أنثى' };

type Tab = ProfileTab;
export function CitizenProfile({ citizenId, onClose, initialTab = 'basic' }: { citizenId: string; onClose: () => void; initialTab?: ProfileTab }) {
  const { hasPermission } = useAuth(); const n = useNotify(); const { data: p, reload } = useLoad<Profile>(`/api/c360/citizens/${citizenId}`); const cats = useLoad<{ categories: (Val & { id: string; options: { value: string; label: string; active: boolean }[] })[] }>('/api/c360/categories');
  const [tab, setTab] = useState<Tab>(initialTab); const [draft, setDraft] = useState<Record<string, unknown>>({}); const [birth, setBirth] = useState<string | null>(null); const [fromNid, setFromNid] = useState(false);
  const canEdit = hasPermission('c360.edit'); const canSens = hasPermission('c360.sensitive');
  useEffect(() => { setDraft({}); setBirth(null); setFromNid(false); }, [p?.citizen.id]);
  if (!p) return <Drawer title="ملف المواطن" onClose={onClose}><div className="c3-muted">جارٍ التحميل…</div></Drawer>;
  const opts = (k: string) => cats.data?.categories.find((c) => c.key === k)?.options.filter((o) => o.active) ?? [];
  const cur = (v: Val) => (v.key in draft ? draft[v.key] : v.value);
  const suggest = () => { const s = p.nidSuggestion; if (!s) { n.bad(new Error('الرقم القومي غير صالح لاستخراج البيانات')); return; } setBirth(s.birthDate); setFromNid(true); if (p.values.some((v) => v.key === 'gender' && v.canEdit)) setDraft((d) => ({ ...d, gender: s.gender })); n.ok('تم اقتراح تاريخ الميلاد والنوع من الرقم القومي — راجعهما ثم اضغط حفظ'); };
  const save = async () => { try { if (birth !== null) await api(`/api/c360/citizens/${citizenId}/profile`, 'PUT', { birthDate: birth || null, fromNid, area: p.profile.area, notes: p.profile.notes }); if (Object.keys(draft).length) await api(`/api/c360/citizens/${citizenId}/values`, 'PUT', { values: draft, source: fromNid ? 'national_id' : 'manual' }); n.ok('تم الحفظ'); setDraft({}); setBirth(null); setFromNid(false); reload(); } catch (e) { n.bad(e); } };
  const dirty = Object.keys(draft).length > 0 || birth !== null;
  const groups = [...new Set(p.values.map((v) => v.group))];
  const field = (v: Val) => { const val = cur(v); const set = (x: unknown) => setDraft({ ...draft, [v.key]: x }); const o = opts(v.key); const dis = !canEdit || !v.canEdit;
    return (
      <div key={v.key} className="c3-field" data-testid={`field-${v.key}`}><span>{v.label}{v.required && ' *'}{v.sensitive && <span className="c3-chip warn">حساس</span>}</span>
        {v.kind === 'single' && <select disabled={dis} value={String(val ?? '')} onChange={(e) => set(e.target.value || null)}><option value="">— غير مسجل —</option>{o.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}</select>}
        {v.kind === 'multi' && <div>{o.map((x) => { const a = (Array.isArray(val) ? val : []) as string[]; return <label key={x.value} className="c3-chip"><input type="checkbox" disabled={dis} checked={a.includes(x.value)} onChange={() => set(a.includes(x.value) ? a.filter((y) => y !== x.value) : [...a, x.value])} /> {x.label}</label>; })}</div>}
        {v.kind === 'text' && <input type="text" disabled={dis} value={String(val ?? '')} onChange={(e) => set(e.target.value)} />}
        {v.kind === 'number' && <input type="number" disabled={dis} value={val == null ? '' : String(val)} onChange={(e) => set(e.target.value === '' ? null : e.target.value)} />}
        {v.kind === 'date' && <input type="date" disabled={dis} value={val ? String(val).slice(0, 10) : ''} onChange={(e) => set(e.target.value || null)} />}
      </div>); };
  const tabs: [Tab, string][] = [['basic', 'البيانات الأساسية'], ['social', 'التصنيفات الاجتماعية'], ['requests', 'الطلبات والخدمات'], ['outgoing', 'الصادر'], ['incoming', 'الوارد'], ['docs', 'الأرشيف والمستندات'], ['visit', 'الزيارات'], ['appointment', 'المواعيد'], ['followup', 'المتابعات'], ['orgs', 'المؤسسات'], ['complaint', 'الشكاوى والمقترحات'], ...(canSens ? [['family', 'بيانات الأسرة'] as [Tab, string]] : []), ['timeline', 'السجل والخط الزمني'], ['card', 'البطاقة']];
  return (
    <Drawer title={`${p.citizen.fullName} — ملف ${p.citizen.registrationNumber}`} onClose={onClose}>
      {p.missing.length > 0 && <div className="c3-card c3-warn" style={{ marginBottom: 10 }} data-testid="missing-note">بيانات غير مكتملة: {p.missing.join('، ')}</div>}
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'basic' && <div className="c3-card" data-testid="profile-basic"><table className="c3-table"><tbody>
        <tr><th>الاسم</th><td>{p.citizen.fullName}</td><th>رقم الملف</th><td>{p.citizen.registrationNumber}</td></tr><tr><th>الرقم القومي</th><td dir="ltr" style={{ textAlign: 'right' }}>{p.citizen.nationalId}</td><th>الهاتف</th><td dir="ltr" style={{ textAlign: 'right' }}>{p.citizen.phone}</td></tr>
        <tr><th>المنطقة</th><td>{[p.citizen.governorate, p.citizen.center, p.citizen.village].filter(Boolean).join(' / ')}</td><th>العنوان</th><td>{p.citizen.address}</td></tr>
        <tr><th>تاريخ الميلاد</th><td><input type="date" disabled={!canEdit} value={birth ?? p.profile.birthDate ?? ''} onChange={(e) => { setBirth(e.target.value); setFromNid(false); }} data-testid="birth-input" />{canEdit && <button type="button" className="c3-btn" style={{ marginInlineStart: 6 }} data-testid="nid-suggest" onClick={suggest}>اقتراح من الرقم القومي</button>}{p.profile.birthSource === 'national_id' && <span className="c3-chip">مصدره الرقم القومي</span>}</td><th>العمر / الفئة</th><td>{p.age != null ? `${p.age} سنة` : <span className="c3-warn">غير محسوب (لا يوجد تاريخ ميلاد)</span>} {p.ageGroup && <span className="c3-chip">{p.ageGroup}</span>}</td></tr></tbody></table>
        {p.nidSuggestion && <div className="c3-muted" style={{ marginTop: 6 }}>من الرقم القومي: ميلاد {p.nidSuggestion.birthDate} · {GENDER_AR[p.nidSuggestion.gender]} (اقتراح فقط — تُراجَع قبل الحفظ). لا تُستنتج الحالة الاجتماعية أو الصحية أو الأسرية من أي مصدر آخر.</div>}</div>}
      {tab === 'social' && <div className="c3-card" data-testid="profile-social">{groups.map((g) => <fieldset key={g} style={{ border: 0, padding: 0, marginBottom: 10 }}><legend style={{ fontWeight: 700, marginBottom: 6 }}>{g}</legend>{p.values.filter((v) => v.group === g).map(field)}</fieldset>)}<div className="c3-muted">كل الحقول اختيارية ما لم تُحدَّد كمطلوبة، ولا تُفترض أي بيانات غير مؤكدة.</div></div>}
      {(tab === 'basic' || tab === 'social') && canEdit && <div className="c3-bar" style={{ marginTop: 8 }}><button type="button" className="c3-btn pri" disabled={!dirty} data-testid="profile-save" onClick={() => void save()}>حفظ التغييرات</button>{dirty && <span className="c3-warn">تغييرات غير محفوظة</span>}</div>}
      {(tab === 'requests' || tab === 'outgoing' || tab === 'incoming') && <ReqTab id={citizenId} mode={tab} />}
      {tab === 'docs' && <DocsTab id={citizenId} />}
      {(tab === 'visit' || tab === 'appointment' || tab === 'followup') && <EventsTab id={citizenId} kinds={[tab]} canEdit={canEdit} />}
      {tab === 'complaint' && <EventsTab id={citizenId} kinds={['complaint', 'suggestion']} canEdit={canEdit} />}
      {tab === 'orgs' && <OrgsTab id={citizenId} />}
      {tab === 'family' && canSens && <FamilyTab id={citizenId} canEdit={canEdit} />}
      {tab === 'timeline' && <TimelineTab id={citizenId} />}
      {tab === 'card' && <CardTab p={p} />}
    </Drawer>
  );
}
function ReqTab({ id, mode }: { id: string; mode: string }) {
  const { data } = useLoad<{ requests: { id: string; request_number: string; direction: string; title: string; status: string; ministry_name: string; submission_date: string; sader_number: string; wared_number: string }[] }>(`/api/c360/citizens/${id}/requests`);
  const rows = (data?.requests ?? []).filter((r) => mode === 'requests' || (mode === 'outgoing' ? r.direction === 'صادر' : r.direction === 'وارد'));
  return <div className="c3-card"><table className="c3-table" data-testid="tab-req-table"><thead><tr><th>الرقم</th><th>العنوان</th><th>الجهة</th><th>الحالة</th><th>التاريخ</th></tr></thead><tbody>{rows.map((r) => <tr key={r.id}><td>{r.request_number}{(r.sader_number || r.wared_number) && <div className="c3-muted">{r.sader_number || r.wared_number}</div>}</td><td>{r.title}</td><td>{r.ministry_name}</td><td><span className="c3-chip">{r.status}</span></td><td>{r.submission_date}</td></tr>)}{!rows.length && <tr><td colSpan={5} className="c3-muted">لا توجد سجلات.</td></tr>}</tbody></table></div>;
}
function DocsTab({ id }: { id: string }) { const { data } = useLoad<{ documents: { id: string; archive_no: string; title: string; name: string; doc_type: string; created_at: string }[] }>(`/api/c360/citizens/${id}/documents`); return <div className="c3-card"><ul>{data?.documents.map((d) => <li key={d.id}><b>{d.title || d.name}</b> <span className="c3-chip">{d.archive_no}</span> <span className="c3-muted">{d.doc_type} · {dt(d.created_at)}</span></li>)}{data && !data.documents.length && <li className="c3-muted">لا توجد مستندات مرتبطة (بحسب صلاحياتك).</li>}</ul></div>; }
function OrgsTab({ id }: { id: string }) { const { data } = useLoad<{ orgs: { id: string; uid: string; name: string; requests: number; last_at: string }[] }>(`/api/c360/citizens/${id}/orgs`); return <div className="c3-card"><ul>{data?.orgs.map((o) => <li key={o.id}><b>{o.name}</b> <span className="c3-chip">{o.uid}</span> <span className="c3-muted">{o.requests} طلب · آخر تعامل {o.last_at}</span></li>)}{data && !data.orgs.length && <li className="c3-muted">لا توجد مؤسسات مرتبطة بطلبات هذا المواطن.</li>}</ul></div>; }
function EventsTab({ id, kinds, canEdit }: { id: string; kinds: string[]; canEdit: boolean }) {
  const n = useNotify(); const { data, reload } = useLoad<{ events: { id: string; kind: string; title: string; notes: string; at: string; status: string; created_by_name: string }[] }>(`/api/c360/citizens/${id}/events`); const [f, setF] = useState({ kind: kinds[0], title: '', notes: '', at: '' });
  const add = async () => { try { await api(`/api/c360/citizens/${id}/events`, 'POST', { ...f, at: f.at || undefined }); setF({ ...f, title: '', notes: '', at: '' }); reload(); } catch (e) { n.bad(e); } };
  return (
    <div className="c3-card" data-testid="events-tab">
      {canEdit && <div className="c3-bar">{kinds.length > 1 && <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{kinds.map((k) => <option key={k} value={k}>{KIND_AR[k]}</option>)}</select>}<input type="text" placeholder="العنوان" aria-label="عنوان الحدث" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /><input type="date" aria-label="التاريخ" value={f.at} onChange={(e) => setF({ ...f, at: e.target.value })} /><input type="text" aria-label="ملاحظات" placeholder="ملاحظات" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /><button type="button" className="c3-btn pri" disabled={!f.title.trim()} onClick={() => void add()}>إضافة</button></div>}
      <ul className="c3-tl">{data?.events.filter((e) => kinds.includes(e.kind)).map((e) => <li key={e.id}><b>{e.title}</b> <span className="c3-chip">{KIND_AR[e.kind]}</span> <span className="c3-chip">{e.status === 'open' ? 'مفتوح' : 'مغلق'}</span><div className="c3-muted">{dtt(e.at)} · {e.created_by_name}</div>{e.notes && <div>{e.notes}</div>}{canEdit && e.status === 'open' && <button type="button" className="c3-btn" onClick={() => void api(`/api/c360/events/${e.id}`, 'PUT', { status: 'done' }).then(reload)}>إغلاق</button>}</li>)}</ul>
    </div>);
}
function FamilyTab({ id, canEdit }: { id: string; canEdit: boolean }) {
  const n = useNotify(); const { data, reload } = useLoad<{ family: { id: string; relation: string; name: string; consent: boolean; consent_note: string; related_name: string | null }[] }>(`/api/c360/citizens/${id}/family`); const [f, setF] = useState({ relation: '', name: '', consent: false, consentNote: '' });
  return (
    <div className="c3-card" data-testid="family-tab"><div className="c3-warn" style={{ marginBottom: 6 }}>بيانات حساسة: تظهر تفاصيل القريب فقط عند تسجيل موافقته، ويُسجَّل كل اطلاع.</div>
      <ul>{data?.family.map((x) => <li key={x.id}><b>{x.relation}</b>: {x.related_name ?? x.name} {x.consent ? <span className="c3-chip ok">بموافقة</span> : <span className="c3-chip warn">بدون موافقة (مُخفى)</span>}</li>)}</ul>
      {canEdit && <div className="c3-bar"><input type="text" aria-label="صلة القرابة" placeholder="صلة القرابة" value={f.relation} onChange={(e) => setF({ ...f, relation: e.target.value })} /><input type="text" aria-label="الاسم" placeholder="الاسم" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /><label><input type="checkbox" checked={f.consent} onChange={(e) => setF({ ...f, consent: e.target.checked })} /> تمت الموافقة</label><input type="text" aria-label="توثيق الموافقة" placeholder="توثيق الموافقة" value={f.consentNote} onChange={(e) => setF({ ...f, consentNote: e.target.value })} /><button type="button" className="c3-btn pri" disabled={!f.relation.trim()} onClick={() => void api(`/api/c360/citizens/${id}/family`, 'POST', f).then(() => { setF({ relation: '', name: '', consent: false, consentNote: '' }); reload(); }).catch(n.bad)}>إضافة</button></div>}</div>);
}
function TimelineTab({ id }: { id: string }) {
  const { data } = useLoad<{ timeline: { at: string; kind: string; title: string; detail: string }[] }>(`/api/c360/citizens/${id}/timeline`); const [kind, setKind] = useState('');
  const kinds = [...new Set(data?.timeline.map((t) => t.kind) ?? [])];
  return <div className="c3-card" data-testid="timeline"><div className="c3-bar"><span className="c3-muted">تصفية:</span><button type="button" className="c3-btn" onClick={() => setKind('')}>الكل</button>{kinds.map((k) => <button key={k} type="button" className="c3-btn" onClick={() => setKind(k)}>{KIND_AR[k] ?? k}</button>)}</div>
    <ul className="c3-tl">{data?.timeline.filter((t) => !kind || t.kind === kind).map((t, i) => <li key={i} data-testid="tl-item"><b>{t.title}</b> <span className="c3-chip">{KIND_AR[t.kind] ?? t.kind}</span><div className="c3-muted">{dtt(t.at)}{t.detail ? ` · ${t.detail}` : ''}</div></li>)}</ul></div>;
}
function CardTab({ p }: { p: Profile }) {
  const [qr, setQr] = useState(''); const url = `${window.location.origin}/#c360/${encodeURIComponent(p.citizen.registrationNumber)}`;
  useEffect(() => { void makeQrDataUrl(url, { width: 180, margin: 1, color: { dark: '#0F2C59', light: '#FFFFFF' } }).then(setQr); }, [url]);
  return (
    <div className="c3-card" style={{ maxWidth: 420 }} data-testid="card-tab"><div id="c360-card" style={{ border: '2px solid var(--c3-acc)', borderRadius: 14, padding: 14, textAlign: 'center' }}>
      <div className="c3-muted">مكتب النائب محمد كليب — بطاقة ملف إلكتروني</div><h3 className="c3-h" style={{ margin: '6px 0' }}>{p.citizen.fullName}</h3><div style={{ fontSize: 20, fontWeight: 700 }} data-testid="card-no">{p.citizen.registrationNumber}</div>{qr && <img src={qr} alt="رمز QR لفتح الملف" width={150} height={150} style={{ margin: '8px auto', display: 'block', background: '#fff' }} />}
      <div className="c3-muted" style={{ fontSize: 11 }}>الرمز لا يحتوي على بيانات شخصية: يفتح الملف فقط بعد تسجيل الدخول وبصلاحية.</div></div>
      <button type="button" className="c3-btn" style={{ marginTop: 8 }} onClick={() => window.print()}><Printer size={14} /> طباعة</button></div>);
}
