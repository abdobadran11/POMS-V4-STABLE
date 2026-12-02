import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Save, Search, Star, UserPlus } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { CategoriesAdmin, type CatDef } from './CategoriesAdmin';
import { CitizenProfile, type ProfileTab } from './CitizenProfile';
import { Shell, Tabs, api, download, useLoad, useNotify } from './ui';

interface F { values?: string[]; mode?: string; min?: string; max?: string; from?: string; to?: string; text?: string; missing?: boolean }
interface Row { id: string; regno: string; name: string; phone: string; governorate: string; center: string; village: string; age: number | null; incomplete: boolean; values: Record<string, unknown[]> }
interface Base { q: string; governorate: string; center: string; village: string; incomplete: boolean; ageMin: string; ageMax: string; hasOpenRequest: boolean }
const EMPTY: Base = { q: '', governorate: '', center: '', village: '', incomplete: false, ageMin: '', ageMax: '', hasOpenRequest: false };
interface Stat { by: string; total: number; missing: number; incompleteBirth: number; groups: { value: string; label: string; count: number; citizens?: number }[]; note: string }

export function CitizensHub({ openRegno, onConsumeOpen, onRegister, legacy, startTab, refreshKey, openTab: deepTab }: { openTab?: ProfileTab; openRegno?: string; onConsumeOpen?: () => void; onRegister?: () => void; legacy?: (openProfile: (id: string, tab?: ProfileTab) => void) => React.ReactNode; startTab?: 'legacy'; refreshKey?: number }) {
  const { hasPermission } = useAuth(); const n = useNotify(); const canStats = hasPermission('c360.stats'); const canExport = hasPermission('c360.export'); const canAdmin = hasPermission('c360.settings');
  const [openTab, setOpenTab] = useState<ProfileTab>('basic'); const [tab, setTab] = useState<'search' | 'stats' | 'admin' | 'legacy'>(startTab ?? 'search'); const cats = useLoad<{ categories: CatDef[] }>('/api/c360/categories'); const saved = useLoad<{ filters: { id: string; name: string; filter: { base: Base; fs: Record<string, F> }; columns: string[]; mine: boolean }[] }>('/api/c360/saved-filters');
  const [base, setBase] = useState<Base>(EMPTY); const [fs, setFs] = useState<Record<string, F>>({}); const [cols, setCols] = useState<string[]>([]); const [sort, setSort] = useState('created'); const [dir, setDir] = useState<'asc' | 'desc'>('desc'); const [page, setPage] = useState(1);
  const [res, setRes] = useState<{ total: number; rows: Row[]; pageSize: number } | null>(null); const [busy, setBusy] = useState(false); const [open, setOpen] = useState<string | null>(null); const [stat, setStat] = useState<Stat | null>(null); const [by, setBy] = useState('gender'); const [saveName, setSaveName] = useState('');
  const cdefs = cats.data?.categories ?? []; const filterable = cdefs.filter((c) => c.in_filters);
  useEffect(() => { if (cdefs.length && !cols.length) setCols(['regno', 'name', 'age', 'area', ...cdefs.filter((c) => !c.derived).slice(0, 3).map((c) => c.key)]); }, [cdefs, cols.length]);
  const body = useMemo(() => ({ ...base, ageMin: base.ageMin === '' ? undefined : Number(base.ageMin), ageMax: base.ageMax === '' ? undefined : Number(base.ageMax), incomplete: base.incomplete || undefined, hasOpenRequest: base.hasOpenRequest || undefined,
    filters: Object.entries(fs).map(([key, f]) => ({ key, ...f })).filter((f) => f.missing || f.values?.length || f.min || f.max || f.from || f.to || f.text) }), [base, fs]);
  const run = useCallback(async () => { setBusy(true); try { setRes(await api('/api/c360/search', 'POST', { ...body, sort, dir, page, pageSize: 25 })); } catch (e) { n.bad(e); } finally { setBusy(false); } }, [body, sort, dir, page]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void run(); }, [run, refreshKey]);
  useEffect(() => { if (tab !== 'stats' || !canStats) return; void api<Stat>('/api/c360/stats', 'POST', { ...body, by }).then(setStat).catch((e) => { setStat(null); n.bad(e); }); }, [tab, by, body, canStats]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (openRegno) { void api<{ citizenId: string }>(`/api/c360/card/${encodeURIComponent(openRegno)}`).then((c) => { setOpenTab(deepTab ?? 'basic'); setOpen(c.citizenId); onConsumeOpen?.(); }).catch((e) => { n.bad(e); onConsumeOpen?.(); }); } }, [openRegno]); // eslint-disable-line react-hooks/exhaustive-deps
  const setF = (k: string, patch: F) => { setPage(1); setFs((p) => ({ ...p, [k]: { ...p[k], ...patch } })); };
  const toggleV = (k: string, v: string, multi: boolean) => { const cur = fs[k]?.values ?? []; setF(k, { missing: false, values: cur.includes(v) ? cur.filter((x) => x !== v) : multi ? [...cur, v] : [v] }); };
  const drill = (value: string) => { if (['governorate', 'center', 'village'].includes(by)) setBase({ ...base, [by]: value }); else setFs({ ...fs, [by]: { values: [value] } }); setPage(1); setTab('search'); };
  const colDefs: [string, string][] = [['regno', 'رقم الملف'], ['name', 'الاسم'], ['age', 'العمر'], ['area', 'المنطقة'], ['phone', 'الهاتف'], ...cdefs.filter((c) => !c.derived).map((c) => [c.key, c.label] as [string, string])];
  const cell = (r: Row, k: string) => (k === 'regno' ? r.regno : k === 'name' ? <b>{r.name}</b> : k === 'age' ? (r.age ?? <span className="c3-chip warn">بيانات ناقصة</span>) : k === 'area' ? [r.governorate, r.center, r.village].filter(Boolean).join(' / ') : k === 'phone' ? r.phone : (r.values[k] ?? []).map((v, i) => <span key={i} className="c3-chip">{String(v)}</span>));
  const saveCur = async () => { if (!saveName.trim()) return; try { await api('/api/c360/saved-filters', 'POST', { name: saveName, filter: { base, fs }, columns: cols }); setSaveName(''); n.ok('تم حفظ الفلتر'); saved.reload(); } catch (e) { n.bad(e); } };
  const applySaved = (s: { filter: { base: Base; fs: Record<string, F> }; columns: string[] }) => { setBase({ ...EMPTY, ...s.filter.base }); setFs(s.filter.fs ?? {}); if (s.columns?.length) setCols(s.columns); setPage(1); };
  const tabs: ['search' | 'stats' | 'admin' | 'legacy', string][] = [['search', 'بحث وفرز'], ...(legacy ? [['legacy', 'السجل التقليدي (تعديل / استيراد / تصدير)'] as ['legacy', string]] : []), ...(canStats ? [['stats', 'إحصائيات تفاعلية'] as ['stats', string]] : []), ...(canAdmin ? [['admin', 'إعدادات التصنيفات'] as ['admin', string]] : [])];
  return (
    <Shell title="Citizen 360 — الملف الموحد للمواطن" actions={<>{onRegister && hasPermission('citizens.create') && <button type="button" className="c3-btn pri" data-testid="c360-register" onClick={onRegister}><UserPlus size={14} /> تسجيل مواطن جديد</button>}{canExport && tab === 'search' && <button type="button" className="c3-btn" data-testid="c360-export" onClick={() => void download('/api/c360/export', 'citizens-360.csv', 'POST', body).then(() => n.ok('تم التصدير (مسجل في سجل التدقيق)')).catch(n.bad)}><Download size={14} /> تصدير</button>}</>}>
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab !== 'admin' && tab !== 'legacy' && (
        <div className="c3-card" style={{ marginBottom: 12 }} data-testid="c360-filters">
          <div className="c3-bar">
            <Search size={14} /><label className="c3-field" style={{ minWidth: 0 }}><span>بحث</span><input type="search" placeholder="بحث بالاسم / الرقم القومي / الهاتف / رقم الملف" aria-label="بحث المواطنين" style={{ minWidth: 240 }} value={base.q} onChange={(e) => { setPage(1); setBase({ ...base, q: e.target.value }); }} /></label>
            <label className="c3-field" style={{ minWidth: 0 }}><span>المحافظة</span><input aria-label="المحافظة" type="text" placeholder="المحافظة" style={{ width: 90 }} value={base.governorate} onChange={(e) => setBase({ ...base, governorate: e.target.value })} /></label><label className="c3-field" style={{ minWidth: 0 }}><span>المركز</span><input aria-label="المركز" type="text" placeholder="المركز" style={{ width: 90 }} value={base.center} onChange={(e) => setBase({ ...base, center: e.target.value })} /></label><label className="c3-field" style={{ minWidth: 0 }}><span>القرية</span><input aria-label="القرية" type="text" placeholder="القرية" style={{ width: 90 }} value={base.village} onChange={(e) => setBase({ ...base, village: e.target.value })} /></label>
            <label className="c3-field" style={{ minWidth: 0 }}><span>من عمر</span><input aria-label="من عمر" type="number" placeholder="من عمر" style={{ width: 70 }} value={base.ageMin} onChange={(e) => setBase({ ...base, ageMin: e.target.value })} /></label><label className="c3-field" style={{ minWidth: 0 }}><span>إلى عمر</span><input aria-label="إلى عمر" type="number" placeholder="إلى عمر" style={{ width: 70 }} value={base.ageMax} onChange={(e) => setBase({ ...base, ageMax: e.target.value })} /></label>
            <label><input type="checkbox" checked={base.incomplete} onChange={(e) => setBase({ ...base, incomplete: e.target.checked })} /> بيانات ناقصة فقط</label><label><input type="checkbox" checked={base.hasOpenRequest} onChange={(e) => setBase({ ...base, hasOpenRequest: e.target.checked })} /> لديه طلب مفتوح</label>
            <button type="button" className="c3-btn" onClick={() => { setBase(EMPTY); setFs({}); setPage(1); }}>مسح الفلاتر</button>
          </div>
          <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fill,minmax(230px,1fr))' }}>
            {filterable.map((c) => (
              <div key={c.key} data-testid={`filter-${c.key}`}><div className="c3-muted">{c.label}</div>
                {(c.kind === 'single' || c.kind === 'multi') && <div>{c.options.filter((o) => o.active).map((o) => <label key={o.value} className="c3-chip" style={{ cursor: 'pointer', background: fs[c.key]?.values?.includes(o.value) ? 'var(--c3-acc)' : undefined }}><input type="checkbox" hidden checked={fs[c.key]?.values?.includes(o.value) ?? false} onChange={() => toggleV(c.key, o.value, true)} />{o.label}</label>)}
                  <label className="c3-chip" style={{ cursor: 'pointer', background: fs[c.key]?.missing ? 'var(--c3-acc)' : undefined }}><input type="checkbox" hidden checked={fs[c.key]?.missing ?? false} onChange={(e) => setF(c.key, { missing: e.target.checked, values: [] })} />غير مسجل</label>
                  {c.kind === 'multi' && (fs[c.key]?.values?.length ?? 0) > 1 && <select value={fs[c.key]?.mode ?? 'any'} onChange={(e) => setF(c.key, { mode: e.target.value })}><option value="any">أي منها</option><option value="all">كلها</option><option value="none">لا شيء منها</option></select>}</div>}
                {c.kind === 'text' && <input type="text" aria-label={`${c.label}: يحتوي على`} placeholder="يحتوي على…" value={fs[c.key]?.text ?? ''} onChange={(e) => setF(c.key, { text: e.target.value })} />}
                {c.kind === 'number' && <span><input type="number" aria-label={`${c.label}: من`} placeholder="من" style={{ width: 80 }} value={fs[c.key]?.min ?? ''} onChange={(e) => setF(c.key, { min: e.target.value })} /> <input type="number" aria-label={`${c.label}: إلى`} placeholder="إلى" style={{ width: 80 }} value={fs[c.key]?.max ?? ''} onChange={(e) => setF(c.key, { max: e.target.value })} /></span>}
                {c.kind === 'date' && <span><input type="date" aria-label={`${c.label}: من تاريخ`} value={fs[c.key]?.from ?? ''} onChange={(e) => setF(c.key, { from: e.target.value })} /> <input type="date" aria-label={`${c.label}: إلى تاريخ`} value={fs[c.key]?.to ?? ''} onChange={(e) => setF(c.key, { to: e.target.value })} /></span>}
              </div>))}
          </div>
          <div className="c3-bar" style={{ marginTop: 8 }}>
            <Star size={14} /><select aria-label="فلاتر محفوظة" value="" onChange={(e) => { const s = saved.data?.filters.find((x) => x.id === e.target.value); if (s) applySaved(s); }}><option value="">فلاتر محفوظة…</option>{saved.data?.filters.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
            <input type="text" aria-label="اسم الفلتر الحالي" placeholder="اسم الفلتر الحالي" value={saveName} onChange={(e) => setSaveName(e.target.value)} /><button type="button" className="c3-btn" disabled={!saveName.trim()} onClick={() => void saveCur()}><Save size={13} /> حفظ كمفضلة</button>
            {saved.data?.filters.filter((s) => s.mine).map((s) => <span key={s.id} className="c3-chip">{s.name} <button type="button" aria-label={`حذف ${s.name}`} style={{ border: 0, background: 'none', cursor: 'pointer' }} onClick={() => void api(`/api/c360/saved-filters/${s.id}`, 'DELETE').then(() => saved.reload())}>✕</button></span>)}
          </div>
        </div>)}
      {tab === 'search' && (
        <div className="c3-card">
          <div className="c3-bar"><b data-testid="c360-total">{res?.total ?? '…'} مواطن</b>{busy && <span className="c3-muted">جارٍ البحث…</span>}<span style={{ flex: 1 }} />
            <select aria-label="الترتيب" value={sort} onChange={(e) => setSort(e.target.value)}><option value="created">الأحدث</option><option value="name">الاسم</option><option value="regno">رقم الملف</option><option value="age">العمر</option><option value="governorate">المحافظة</option></select><button type="button" className="c3-btn" onClick={() => setDir(dir === 'asc' ? 'desc' : 'asc')}>{dir === 'asc' ? '↑ تصاعدي' : '↓ تنازلي'}</button>
            <details><summary className="c3-btn" style={{ display: 'inline-block' }}>الأعمدة</summary><div className="c3-card" style={{ position: 'absolute', zIndex: 5 }}>{colDefs.map(([k, l]) => <label key={k} style={{ display: 'block' }}><input type="checkbox" checked={cols.includes(k)} onChange={() => setCols(cols.includes(k) ? cols.filter((x) => x !== k) : [...cols, k])} /> {l}</label>)}</div></details></div>
          <div style={{ overflowX: 'auto' }}><table className="c3-table" data-testid="c360-table"><thead><tr>{cols.map((k) => <th key={k}>{colDefs.find((c) => c[0] === k)?.[1]}</th>)}</tr></thead>
            <tbody>{res?.rows.map((r) => <tr key={r.id} className="click" data-testid="c360-row" onClick={() => setOpen(r.id)}>{cols.map((k) => <td key={k} className={k === 'phone' ? 'c3-hide-m' : ''}>{cell(r, k)}</td>)}</tr>)}{res && !res.rows.length && <tr><td colSpan={cols.length} className="c3-muted">لا توجد نتائج.</td></tr>}</tbody></table></div>
          <div className="c3-bar" style={{ marginTop: 8 }}><button type="button" className="c3-btn" disabled={page <= 1} onClick={() => setPage(page - 1)}>السابق</button><span>صفحة {page}</span><button type="button" className="c3-btn" disabled={!res || page * res.pageSize >= res.total} onClick={() => setPage(page + 1)}>التالي</button></div>
        </div>)}
      {tab === 'stats' && (
        <div className="c3-card" data-testid="c360-stats">
          <div className="c3-bar"><select aria-label="التقسيم" value={by} onChange={(e) => setBy(e.target.value)}>{cdefs.filter((c) => c.in_stats && c.kind !== 'text' && c.kind !== 'number' && c.kind !== 'date').map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}<option value="governorate">المحافظة</option><option value="center">المركز</option><option value="village">القرية</option><option value="service">حالة الطلبات والخدمات</option></select>
            {stat && <span><b>{stat.total}</b> مواطن (كل مواطن يُحتسب مرة واحدة)</span>}{stat && stat.incompleteBirth > 0 && <span className="c3-chip warn">{stat.incompleteBirth} بلا تاريخ ميلاد</span>}</div>
          <div className="c3-bars">{stat?.groups.map((g) => { const max = Math.max(1, ...stat.groups.map((x) => x.count)); return <div key={g.value} className="row" role="button" tabIndex={0} data-testid="stat-row" onClick={() => by !== 'service' && drill(g.value)} onKeyDown={(e) => { if (e.key === 'Enter' && by !== 'service') drill(g.value); }}><span>{g.label}</span><div className="b" style={{ width: `${(g.count / max) * 100}%` }} /><b>{g.count}</b></div>; })}
            {stat && stat.missing > 0 && <div className="row" style={{ cursor: 'default' }}><span className="c3-warn">غير مسجل</span><div className="b" style={{ width: `${(stat.missing / Math.max(1, stat.total)) * 100}%`, background: 'var(--c3-warn)' }} /><b>{stat.missing}</b></div>}</div>
          <div className="c3-muted" style={{ marginTop: 6 }}>{stat?.note} اضغط على أي سطر لعرض السجلات المسموح لك بها. الإحصائيات تُستخدم لتخطيط الخدمات فقط.</div>
        </div>)}
      {tab === 'legacy' && legacy?.((id, t) => { setOpenTab(t ?? 'basic'); setOpen(id); })}
      {tab === 'admin' && canAdmin && <CategoriesAdmin onChanged={() => cats.reload()} />}
      {open && <CitizenProfile citizenId={open} initialTab={openTab} onClose={() => { setOpen(null); setOpenTab('basic'); void run(); }} />}
    </Shell>
  );
}
