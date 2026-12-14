import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, pillClass } from '../../ui';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/api';
import { EGYPT_GOVERNORATES } from '../../types/poms';
import { DistrictSelect } from '../common/DistrictSelect';
import { IdCardCaptureInput } from '../common/IdCardCaptureInput';
import type { CatDef } from './CategoriesAdmin';
import { Drawer, Tabs, api, errMsg, useLoad, useNotify } from './ui';
import { DateField } from '../common/DateField';

type Stage = 'basic' | 'social' | 'address' | 'services' | 'review';
type IdImage = { dataUrl: string; mimeType: 'image/jpeg'; fileName: string; size: number };
interface Dup { nationalId: { id: string; registrationNumber: string; fullName: string } | null; phone: { id: string; registrationNumber: string; fullName: string }[]; name: { id: string; registrationNumber: string; fullName: string }[] }
interface Nid { valid: boolean; birthDate: string; gender: 'male' | 'female'; age: number | null }

const STAGES: [Stage, string][] = [['basic', '١. البيانات الأساسية'], ['social', '٢. البيانات الاجتماعية'], ['address', '٣. العنوان'], ['services', '٤. الخدمات المطلوبة'], ['review', '٥. المستندات والمراجعة']];
/** A category lands in a stage by its group: «الأساسية» → basic, groups about needs/services → services, everything else (including groups an admin adds later) → social. */
export const stageOf = (c: Pick<CatDef, 'group_name' | 'key'>): Stage => (c.group_name === 'الأساسية' ? 'basic' : /احتياج|خدمة|خدمات/.test(c.group_name) || c.key === 'needs' ? 'services' : 'social');
const digits = (s: string) => s.replace(/\D/g, '');

/** One registration form for the whole system. Core fields keep the legacy POST /api/citizens (ID-card images, duplicate rule, audit, folders);
 *  every active classification the user may edit is rendered from the Citizen 360 settings, so a new category shows up here without code. */
export function RegisterWizard({ customDistricts, onCustomDistrictsChange, onClose, onCreated }: {
  customDistricts: Record<string, string[]>;
  onCustomDistrictsChange: (d: Record<string, string[]>) => void;
  onClose: () => void;
  onCreated: (c: { id: string; registrationNumber: string }) => void;
}) {
  const { hasPermission } = useAuth(); const n = useNotify(); const canC360 = hasPermission('c360.edit');
  const cats = useLoad<{ categories: CatDef[] }>(canC360 ? '/api/c360/categories' : null);
  const [stage, setStage] = useState<Stage>('basic'); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const [f, setF] = useState({ fullName: '', nationalId: '', phone: '', whatsapp: '', age: '', birthDate: '', governorate: 'القاهرة', center: '', village: '', detailedAddress: '', area: '', reviewStatus: 'بيانات كاملة', reviewNotes: '' });
  const [vals, setVals] = useState<Record<string, unknown>>({}); const [front, setFront] = useState<IdImage | null>(null); const [back, setBack] = useState<IdImage | null>(null);
  const [nid, setNid] = useState<Nid | null>(null); const [dup, setDup] = useState<Dup | null>(null); const [fromNid, setFromNid] = useState(false); const [ageAuto, setAgeAuto] = useState(false);
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }));
  const defs = useMemo(() => (cats.data?.categories ?? []).filter((c) => c.active && !c.derived && c.canEdit), [cats.data]);
  const inStage = (s: Stage) => defs.filter((c) => stageOf(c) === s);
  const nidDigits = digits(f.nationalId);

  // National ID → suggestion only (birth date, gender). The user reviews and applies it.
  useEffect(() => { if (nidDigits.length !== 14) { setNid(null); return; } let on = true; api<Nid>(`/api/c360/nid/${nidDigits}`).then((r) => { if (on) setNid(r); }).catch(() => { if (on) setNid(null); }); return () => { on = false; }; }, [nidDigits]);
  const applyNid = () => {
    if (!nid?.valid) { n.bad(new Error('الرقم القومي غير صالح لاستخراج البيانات')); return; }
    setF((p) => ({ ...p, birthDate: nid.birthDate, age: nid.age != null ? String(nid.age) : p.age })); setFromNid(true); setAgeAuto(true);
    if (defs.some((c) => c.key === 'gender')) setVals((p) => ({ ...p, gender: nid.gender }));
  };
  const onBirth = (v: string) => { setFromNid(false); setF((p) => { const a = v ? Math.floor((Date.now() - new Date(v).getTime()) / 31557600000) : null; return { ...p, birthDate: v, age: a != null && a >= 0 ? String(a) : p.age }; }); setAgeAuto(!!v); };

  // Duplicate check (NID blocks, phone / same name only warn)
  const seq = useRef(0);
  const checkDup = async (): Promise<Dup | null> => {
    const my = ++seq.current;
    try { const d = await api<Dup>(`/api/c360/dup-check?nationalId=${nidDigits}&phone=${digits(f.phone)}&name=${encodeURIComponent(f.fullName.trim())}`); if (my === seq.current) setDup(d); return d; } catch { return null; }
  };
  useEffect(() => { if (nidDigits.length === 14 || digits(f.phone).length === 11) { const t = setTimeout(() => void checkDup(), 400); return () => clearTimeout(t); } setDup(null); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [nidDigits, f.phone]);

  const basicErr = (): string => {
    if (f.fullName.trim().length < 3) return 'الاسم مطلوب (3 أحرف على الأقل).';
    if (nidDigits.length !== 14) return 'الرقم القومي يجب أن يتكون من 14 رقماً.';
    if (digits(f.phone).length !== 11) return 'رقم الهاتف يجب أن يتكون من 11 رقماً.';
    const a = Number(f.age); if (!Number.isInteger(a) || a < 15 || a > 115) return 'السن مطلوب (من 15 إلى 115) — يُحسب تلقائياً من تاريخ الميلاد.';
    if (dup?.nationalId) return `هذا الرقم القومي مسجل بالفعل (${dup.nationalId.registrationNumber}).`;
    return '';
  };
  const requiredMissing = defs.filter((c) => c.required && (vals[c.key] == null || vals[c.key] === '' || (Array.isArray(vals[c.key]) && !(vals[c.key] as unknown[]).length)));
  const go = async (s: Stage) => {
    setErr('');
    if (s !== 'basic' && stage === 'basic') { const d = await checkDup(); const m = basicErr(); if (m || d?.nationalId) { setErr(m || `هذا الرقم القومي مسجل بالفعل (${d?.nationalId?.registrationNumber}).`); return; } }
    if (STAGES.findIndex(([k]) => k === s) > 0 && stage === 'basic' && basicErr()) { setErr(basicErr()); return; }
    setStage(s);
  };
  const visible = STAGES; // all five stages are always shown; a stage without fields explains where they come from

  const submit = async () => {
    setErr(''); const m = basicErr(); if (m) { setStage('basic'); setErr(m); return; }
    if (requiredMissing.length) { setErr(`حقول مطلوبة: ${requiredMissing.map((c) => c.label).join('، ')}`); return; }
    setBusy(true); let created: { id: string; registrationNumber: string } | null = null;
    try {
      const r = await apiRequest<{ citizen: { id: string; registrationNumber: string } }>('/api/citizens', { method: 'POST', body: JSON.stringify({
        fullName: f.fullName.trim(), age: Number(f.age), nationalId: nidDigits, phone: digits(f.phone), whatsapp: digits(f.whatsapp) || undefined, governorate: f.governorate, center: f.center || 'غير محدد', village: f.village.trim() || undefined,
        detailedAddress: f.detailedAddress.trim() || 'غير محدد', reviewStatus: f.reviewStatus, reviewNotes: f.reviewNotes.trim() || undefined, registrationSource: 'استقبال المكتب', frontIdDataUrl: front?.dataUrl, backIdDataUrl: back?.dataUrl }) });
      created = r.citizen;
    } catch (e) { setErr(errMsg(e)); setBusy(false); return; }
    // Everything beyond the legacy record is optional and can be completed later from the citizen file: a failure here never loses the registration.
    if (canC360) {
      try {
        if (f.birthDate || f.area.trim()) await api(`/api/c360/citizens/${created.id}/profile`, 'PUT', { birthDate: f.birthDate || null, fromNid, area: f.area.trim(), notes: '' });
        const clean = Object.fromEntries(Object.entries(vals).filter(([, v]) => !(v == null || v === '' || (Array.isArray(v) && !v.length))));
        if (Object.keys(clean).length) await api(`/api/c360/citizens/${created.id}/values`, 'PUT', { values: clean, source: 'registration' });
      } catch (e) { n.bad(new Error(`تم تسجيل المواطن، لكن لم تُحفظ بعض البيانات الإضافية (${errMsg(e)}). يمكن استكمالها من ملف المواطن.`)); }
    }
    n.ok(`تم تسجيل المواطن برقم ${created.registrationNumber}`); setBusy(false); onCreated(created);
  };

  const field = (c: CatDef) => {
    const v = vals[c.key]; const put = (x: unknown) => setVals((p) => ({ ...p, [c.key]: x }));
    return (
      <label key={c.key} className="c3-field" data-testid={`reg-field-${c.key}`}><span>{c.label}{c.required && ' *'}{c.sensitive && <Badge tone="warn">حساس</Badge>}</span>
        {c.kind === 'single' && <select value={String(v ?? '')} onChange={(e) => put(e.target.value || null)}><option value="">— غير مسجل —</option>{c.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>}
        {c.kind === 'multi' && <div>{c.options.map((o) => { const a = (Array.isArray(v) ? v : []) as string[]; return <label key={o.value} className={pillClass('neutral', 'cursor-pointer')}><input type="checkbox" checked={a.includes(o.value)} onChange={(e) => put(e.target.checked ? [...a, o.value] : a.filter((x) => x !== o.value))} /> {o.label}</label>; })}</div>}
        {c.kind === 'text' && <input type="text" value={String(v ?? '')} onChange={(e) => put(e.target.value)} />}
        {c.kind === 'number' && <input type="number" value={v == null ? '' : String(v)} onChange={(e) => put(e.target.value === '' ? null : e.target.value)} />}
        {c.kind === 'date' && <DateField value={v ? String(v).slice(0, 10) : ''} onChange={(e) => put(e.target.value || null)} />}
      </label>);
  };
  const labelOf = (c: CatDef) => { const v = vals[c.key]; if (v == null || v === '' || (Array.isArray(v) && !v.length)) return '—'; if (c.kind === 'single') return c.options.find((o) => o.value === v)?.label ?? String(v); if (c.kind === 'multi') return (v as string[]).map((x) => c.options.find((o) => o.value === x)?.label ?? x).join('، '); return String(v); };
  const empty = (s: Stage) => <div className="c3-muted" data-testid={`reg-empty-${s}`}>لا توجد حقول في هذه المرحلة. تُضاف من إعدادات ملفات المواطنين وتظهر هنا تلقائياً.</div>;

  return (
    <Drawer title="تسجيل مواطن جديد" onClose={onClose}>
      <div data-testid="register-wizard">
        <Tabs tabs={visible.map(([k, l]) => [k, l] as [Stage, string])} value={stage} onChange={(s) => void go(s)} />
        {err && <div className="c3-card c3-warn" role="alert" data-testid="reg-error" style={{ marginBottom: 10 }}>{err}</div>}

        {stage === 'basic' && (
          <div className="c3-card" data-testid="reg-basic"><div className="c3-grid">
            <label className="c3-field"><span>الاسم الرباعي *</span><input type="text" aria-label="الاسم الرباعي" data-testid="reg-name" value={f.fullName} onChange={(e) => set('fullName', e.target.value)} maxLength={120} /></label>
            <label className="c3-field"><span>الرقم القومي *</span><input type="text" inputMode="numeric" dir="ltr" aria-label="الرقم القومي" data-testid="reg-nid" value={f.nationalId} onChange={(e) => set('nationalId', digits(e.target.value).slice(0, 14))} /></label>
            <label className="c3-field"><span>رقم الهاتف *</span><input type="text" inputMode="numeric" dir="ltr" aria-label="رقم الهاتف" data-testid="reg-phone" value={f.phone} onChange={(e) => set('phone', digits(e.target.value).slice(0, 11))} /></label>
            <label className="c3-field"><span>واتساب (اختياري)</span><input type="text" inputMode="numeric" dir="ltr" aria-label="واتساب" value={f.whatsapp} onChange={(e) => set('whatsapp', digits(e.target.value).slice(0, 11))} /></label>
            <label className="c3-field"><span>تاريخ الميلاد (اختياري)</span><DateField aria-label="تاريخ الميلاد" data-testid="reg-birth" value={f.birthDate} max={new Date().toISOString().slice(0, 10)} onChange={(e) => onBirth(e.target.value)} /></label>
            <label className="c3-field"><span>السن *{ageAuto && ' (محسوب تلقائياً)'}</span><input type="number" aria-label="السن" data-testid="reg-age" value={f.age} min={15} max={115} onChange={(e) => { set('age', e.target.value); setAgeAuto(false); }} /></label>
            {inStage('basic').map(field)}
          </div>
          {nid?.valid && <div style={{ marginTop: 8 }}><Button variant="secondary" size="sm" data-testid="reg-nid-suggest" onClick={applyNid}>اقتراح من الرقم القومي: ميلاد {nid.birthDate} · {nid.gender === 'male' ? 'ذكر' : 'أنثى'}</Button><span className="c3-muted"> اقتراح فقط — راجعه قبل المتابعة.</span></div>}
          {dup?.nationalId && <div className="c3-card c3-warn" data-testid="reg-dup-nid" style={{ marginTop: 8 }}>هذا الرقم القومي مسجل بالفعل للمواطن {dup.nationalId.fullName} ({dup.nationalId.registrationNumber}). لا يمكن تسجيله مرة أخرى. <a href={`#c360/${encodeURIComponent(dup.nationalId.registrationNumber)}`} onClick={onClose}>فتح الملف</a></div>}
          {!dup?.nationalId && (dup?.phone.length || dup?.name.length) ? <div className="c3-card c3-warn" data-testid="reg-dup-soft" style={{ marginTop: 8 }}>تنبيه: توجد سجلات مشابهة — {[...(dup?.phone ?? []).map((d) => `نفس الهاتف: ${d.fullName} (${d.registrationNumber})`), ...(dup?.name ?? []).map((d) => `نفس الاسم: ${d.fullName} (${d.registrationNumber})`)].join(' · ')}. تأكد أنه ليس مكرراً.</div> : null}
          </div>)}

        {stage === 'social' && <div className="c3-card" data-testid="reg-social">{!canC360 ? <div className="c3-muted">لا تملك صلاحية إدخال التصنيفات؛ يمكن استكمالها لاحقاً.</div> : inStage('social').length ? <div className="c3-grid">{inStage('social').map(field)}</div> : empty('social')}</div>}

        {stage === 'address' && (
          <div className="c3-card" data-testid="reg-address"><div className="c3-grid">
            <label className="c3-field"><span>المحافظة *</span><select aria-label="المحافظة" value={f.governorate} onChange={(e) => setF((p) => ({ ...p, governorate: e.target.value, center: '' }))}>{EGYPT_GOVERNORATES.map((g) => <option key={g} value={g}>{g}</option>)}</select></label>
            <div className="c3-field"><span>القسم / المركز / الحي *</span><DistrictSelect governorate={f.governorate} value={f.center} customDistricts={customDistricts} onChange={(v) => set('center', v)} onCustomDistrictAdded={onCustomDistrictsChange} required /></div>
            <label className="c3-field"><span>القرية / الشياخة</span><input type="text" aria-label="القرية" value={f.village} onChange={(e) => set('village', e.target.value)} /></label>
            <label className="c3-field"><span>المنطقة (اختياري)</span><input type="text" aria-label="المنطقة" value={f.area} onChange={(e) => set('area', e.target.value)} /></label>
            <label className="c3-field" style={{ gridColumn: '1 / -1' }}><span>العنوان التفصيلي</span><input type="text" aria-label="العنوان التفصيلي" value={f.detailedAddress} onChange={(e) => set('detailedAddress', e.target.value)} maxLength={300} /></label>
          </div></div>)}

        {stage === 'services' && <div className="c3-card" data-testid="reg-services">{!canC360 ? <div className="c3-muted">لا تملك صلاحية إدخال التصنيفات؛ يمكن استكمالها لاحقاً.</div> : inStage('services').length ? <div className="c3-grid">{inStage('services').map(field)}</div> : empty('services')}</div>}

        {stage === 'review' && (
          <div data-testid="reg-review">
            <div className="c3-card"><h3 className="c3-h">صورة البطاقة (اختياري)</h3><div className="c3-grid">
              <IdCardCaptureInput label="صورة البطاقة الأمامية" value={front} onChange={setFront} />
              <IdCardCaptureInput label="صورة البطاقة الخلفية" value={back} onChange={setBack} />
            </div><div className="c3-muted">مستندات أخرى تُرفع بعد التسجيل من تبويب «المستندات» في ملف المواطن (الأرشيف الذكي).</div></div>
            <div className="c3-card" style={{ marginTop: 10 }}><h3 className="c3-h">مراجعة البيانات</h3>
              <table className="c3-table"><tbody>
                <tr><th>الاسم</th><td>{f.fullName || '—'}</td><th>الرقم القومي</th><td dir="ltr">{nidDigits || '—'}</td></tr>
                <tr><th>الهاتف</th><td dir="ltr">{f.phone || '—'}</td><th>السن / الميلاد</th><td>{f.age || '—'} / {f.birthDate || '—'}</td></tr>
                <tr><th>العنوان</th><td colSpan={3}>{[f.governorate, f.center, f.village, f.area, f.detailedAddress].filter(Boolean).join(' - ')}</td></tr>
                {defs.map((c) => <tr key={c.key}><th>{c.label}</th><td colSpan={3}>{labelOf(c)}</td></tr>)}
              </tbody></table>
              {(() => { const miss = [!f.birthDate && 'تاريخ الميلاد', ...defs.filter((c) => labelOf(c) === '—').map((c) => c.label)].filter(Boolean); return miss.length ? <div className="c3-card c3-warn" data-testid="reg-missing" style={{ marginTop: 8 }}>بيانات غير مكتملة (اختيارية، تُستكمل لاحقاً): {miss.join('، ')}</div> : null; })()}
              <div className="c3-grid" style={{ marginTop: 8 }}>
                <label className="c3-field"><span>حالة البيانات</span><select aria-label="حالة البيانات" value={f.reviewStatus} onChange={(e) => set('reviewStatus', e.target.value)}>{['بيانات كاملة', 'تحتاج مراجعة', 'بيانات ناقصة'].map((s) => <option key={s}>{s}</option>)}</select></label>
                <label className="c3-field"><span>ملاحظات المراجعة</span><input type="text" aria-label="ملاحظات المراجعة" value={f.reviewNotes} onChange={(e) => set('reviewNotes', e.target.value)} maxLength={1000} /></label>
              </div>
            </div>
          </div>)}

        <div className="c3-bar" style={{ marginTop: 12 }}>
          <Button variant="secondary" size="sm" disabled={stage === visible[0][0] || busy} onClick={() => void go(visible[Math.max(visible.findIndex(([k]) => k === stage) - 1, 0)][0])} data-testid="reg-prev">السابق</Button>
          <span style={{ flex: 1 }} />
          {stage !== 'review' ? <Button variant="primary" size="sm" onClick={() => void go(visibleNext(visible, stage))} data-testid="reg-next">التالي</Button>
            : <Button variant="primary" size="sm" disabled={busy} onClick={() => void submit()} data-testid="reg-submit">{busy ? 'جارٍ الحفظ…' : 'تسجيل المواطن'}</Button>}
        </div>
      </div>
    </Drawer>
  );
}

const visibleNext = (visible: [Stage, string][], cur: Stage): Stage => { const i = visible.findIndex(([k]) => k === cur); return visible[Math.min(i + 1, visible.length - 1)][0]; };
