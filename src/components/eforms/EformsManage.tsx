import { AlertTriangle, CheckCircle2, KeyRound, Stethoscope, XCircle, Link2Off, Pencil, Plus, RefreshCw, ShieldCheck, Trash2, Upload, Wifi } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../../context/ToastContext';
import { apiRequest } from '../../lib/api';
import { Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Modal, Select, Tabs, Textarea } from '../../ui';
import { FIELD_TYPE_LABEL, SEMANTIC_LABEL, fmtAgo, fmtDateTime, type EfCredential, type EfFieldDef, type EfForm, type EfProbe, type EfRun, type EfSyncResult, type EfTypeOverview } from './types';
import { numLocale } from '../../lib/locale';

const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'تعذّر تنفيذ العملية.');
const STATUS_TEXT: Record<EfForm['status'], { label: string; tone: 'success' | 'danger' | 'warn' | 'neutral' }> = { ok: { label: 'متصل', tone: 'success' }, error: { label: 'فشل آخر مزامنة', tone: 'danger' }, new: { label: 'بانتظار أول مزامنة', tone: 'warn' }, disconnected: { label: 'مفصول', tone: 'neutral' } };
const INTERVALS = [{ v: 0, l: 'يدوية فقط' }, { v: 5, l: 'كل 5 دقائق' }, { v: 15, l: 'كل 15 دقيقة' }, { v: 30, l: 'كل 30 دقيقة' }, { v: 60, l: 'كل ساعة' }, { v: 360, l: 'كل 6 ساعات' }, { v: 1440, l: 'يوميًا' }];

type ManageTab = 'forms' | 'credentials' | 'runs' | 'types';

/** Connections, service accounts, sync log and form types. Needs eforms.manage (the server refuses everything here without it; managing is separate from viewing the data). */
export function EformsManage({ types, onChanged }: { types: EfTypeOverview[]; onChanged: () => void }) {
  const [tab, setTab] = useState<ManageTab>('forms');
  const [forms, setForms] = useState<EfForm[]>([]); const [creds, setCreds] = useState<EfCredential[]>([]); const [runs, setRuns] = useState<EfRun[]>([]); const [err, setErr] = useState('');
  const { showToast } = useToast();
  const load = useCallback(async () => {
    try {
      const [f, c, r] = await Promise.all([apiRequest<{ items: EfForm[] }>('/api/eforms/forms'), apiRequest<{ items: EfCredential[] }>('/api/eforms/credentials'), apiRequest<{ items: EfRun[] }>('/api/eforms/runs?pageSize=50')]);
      setForms(f.items); setCreds(c.items); setRuns(r.items); setErr('');
    } catch (e) { setErr(errMsg(e)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const changed = () => { void load(); onChanged(); };

  return (
    <div className="space-y-4" data-testid="eforms-manage">
      <Tabs<ManageTab> label="إدارة الاستمارات" value={tab} onChange={setTab} items={[{ id: 'forms', label: `الاتصالات (${forms.length})`, testId: 'eforms-mtab-forms' }, { id: 'credentials', label: `حسابات Google (${creds.filter((c) => !c.revokedAt).length})`, testId: 'eforms-mtab-creds' }, { id: 'runs', label: 'سجل المزامنة', testId: 'eforms-mtab-runs' }, { id: 'types', label: 'أنواع الاستمارات', testId: 'eforms-mtab-types' }]} />
      {err && <div role="alert" className="rounded-ui-md border border-ui-danger/40 bg-ui-danger/10 p-3 text-sm text-ui-danger">{err}</div>}
      {tab === 'forms' && <FormsPanel forms={forms} creds={creds} types={types} onChanged={changed} showToast={showToast} />}
      {tab === 'credentials' && <CredentialsPanel creds={creds} onChanged={changed} showToast={showToast} />}
      {tab === 'runs' && <RunsPanel runs={runs} onReload={() => void load()} />}
      {tab === 'types' && <TypesPanel types={types} onChanged={changed} showToast={showToast} />}
    </div>
  );
}
type Toast = (title: string, variant?: 'success' | 'error' | 'info' | 'warning', description?: string) => void;

// ------------------------------------------------------------------------------------------------ connections
function FormsPanel({ forms, creds, types, onChanged, showToast }: { forms: EfForm[]; creds: EfCredential[]; types: EfTypeOverview[]; onChanged: () => void; showToast: Toast }) {
  const [accept, setAccept] = useState<EfForm | null>(null); const [wizard, setWizard] = useState<{ form?: EfForm } | null>(null); const [busy, setBusy] = useState<string | null>(null); const [drop, setDrop] = useState<EfForm | null>(null); const [purge, setPurge] = useState<EfForm | null>(null);
  const sync = async (f: EfForm, acceptMassChange = false) => {
    setBusy(f.id);
    try {
      const r = await apiRequest<EfSyncResult>(`/api/eforms/forms/${f.id}/sync`, { method: 'POST', body: JSON.stringify(acceptMassChange ? { acceptMassChange: true } : {}) });
      showToast(`اكتملت المزامنة: جديد ${r.inserted} · محدّث ${r.updated} · بلا تغيير ${r.unchanged}${r.missing ? ` · غير موجود بالملف ${r.missing}` : ''}`, 'success', `${r.durationMs} مللي ثانية${r.duplicates ? ` · ${r.duplicates} صفوف مكررة بالملف` : ''}`);
    } catch (e) { showToast('فشلت المزامنة', 'error', errMsg(e)); } finally { setBusy(null); onChanged(); }
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ui-muted">كل اتصال يقرأ ملف Google Sheets واحدًا (قراءة فقط) عبر حساب خدمة شاركه صاحب الملف معه. لا يُسجَّل الدخول إلى أي حساب Google داخل POMS.</p>
        <span className="flex flex-wrap gap-2"><ReadinessButton showToast={showToast} /><Button variant="primary" onClick={() => setWizard({})} disabled={creds.filter((c) => !c.revokedAt).length === 0} data-testid="eforms-add-form"><Plus className="size-4" aria-hidden="true" />ربط استمارة جديدة</Button></span>
      </div>
      {creds.filter((c) => !c.revokedAt).length === 0 && <p className="rounded-ui-sm bg-ui-warn/10 p-3 text-sm">أضف حساب خدمة Google أولًا (تبويب «حسابات Google») ثم اربط الاستمارات.</p>}
      {forms.length === 0 ? <EmptyState icon={Link2Off} title="لا توجد اتصالات بعد" description="اربط أول ملف Google Sheets لتبدأ استيراد الردود." /> : (
        <ul className="grid gap-3 lg:grid-cols-2" data-testid="eforms-forms">
          {forms.map((f) => {
            const st = STATUS_TEXT[f.status];
            return (
              <li key={f.id}><Card className="space-y-3 p-4" data-testid="eforms-form-card">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div><h2 className="font-bold">{f.name}</h2><p className="text-xs text-ui-muted">{f.typeLabel} · ورقة «{f.sheetTitle}» · {f.clientEmail}</p></div>
                  <span className="flex flex-wrap gap-1"><Badge tone={st.tone} icon={f.status === 'ok' ? CheckCircle2 : f.status === 'error' ? AlertTriangle : undefined}>{st.label}</Badge>{!f.enabled && <Badge tone="neutral">متوقف مؤقتًا</Badge>}</span>
                </div>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs sm:grid-cols-4">
                  <div><dt className="text-ui-muted">السجلات</dt><dd className="font-mono-num font-semibold">{f.records.toLocaleString(numLocale())}</dd></div>
                  <div><dt className="text-ui-muted">آخر نجاح</dt><dd>{fmtAgo(f.lastSuccessAt)}</dd></div>
                  <div><dt className="text-ui-muted">المزامنة</dt><dd>{INTERVALS.find((i) => i.v === f.intervalMinutes)?.l ?? `كل ${f.intervalMinutes} د`}</dd></div>
                  <div><dt className="text-ui-muted">غير موجودة بالملف</dt><dd className="font-mono-num">{f.missingRecords}</dd></div>
                </dl>
                {f.status === 'error' && f.lastError && <p role="alert" className="rounded-ui-sm bg-ui-danger/10 p-2 text-xs text-ui-danger">{f.lastError}{f.consecutiveFailures > 1 && ` (فشل ${f.consecutiveFailures} مرات متتالية؛ البيانات المخزّنة ما زالت ظاهرة وسيُعاد المحاولة تلقائيًا)`}</p>}
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" onClick={() => void sync(f)} disabled={busy === f.id || f.status === 'disconnected'} data-testid="eforms-sync"><RefreshCw className={`size-4 ${busy === f.id ? 'animate-spin' : ''}`} aria-hidden="true" />{busy === f.id ? 'جارٍ المزامنة…' : 'مزامنة الآن'}</Button>
                  {f.status === 'error' && f.lastError.startsWith('تغيّر جماعي') && <Button variant="accent" size="sm" onClick={() => setAccept(f)} data-testid="eforms-accept-mass">مزامنة مع قبول التغيير</Button>}
                  <Button variant="secondary" size="sm" onClick={() => setWizard({ form: f })}><Pencil className="size-4" aria-hidden="true" />تعديل</Button>
                  {f.retentionDays > 0 && <Button variant="secondary" size="sm" onClick={() => setPurge(f)}>حذف المنتهي ({f.retentionDays} يومًا)</Button>}
                  {f.status !== 'disconnected' && <Button variant="danger" size="sm" onClick={() => setDrop(f)}><Link2Off className="size-4" aria-hidden="true" />فصل</Button>}
                </div>
              </Card></li>
            );
          })}
        </ul>
      )}
      {wizard && <FormWizard existing={wizard.form} creds={creds.filter((c) => !c.revokedAt)} types={types} onClose={() => setWizard(null)} onSaved={() => { setWizard(null); onChanged(); }} showToast={showToast} />}
      <ConfirmDialog open={!!accept} onClose={() => setAccept(null)} title="قبول التغيير الجماعي" message={`ستُستورد كل صفوف «${accept?.name ?? ''}» الحالية كسجلات جديدة، وتُعلَّم السجلات القديمة «غير موجودة بالملف» (لا يُحذف شيء). اقبل فقط إن كان الملف قد استُبدل فعلًا. لتجنّب التكرار عند مجرد تغيير تنسيق العمود، أعد التنسيق السابق بدل القبول.`} confirmLabel="قبول ومزامنة"
        onConfirm={() => { const f = accept; setAccept(null); if (f) void sync(f, true); }} />
      <ConfirmDialog open={!!drop} onClose={() => setDrop(null)} danger title="فصل الاستمارة" message={`سيتوقف استيراد «${drop?.name ?? ''}». السجلات المستوردة تبقى كما هي ولا يُحذف منها شيء.`} confirmLabel="فصل الاتصال"
        onConfirm={() => { const f = drop; setDrop(null); if (!f) return; apiRequest(`/api/eforms/forms/${f.id}`, { method: 'DELETE' }).then(() => { showToast('فُصل الاتصال وبقيت السجلات', 'success'); onChanged(); }).catch((e) => showToast('تعذّر الفصل', 'error', errMsg(e))); }} />
      <ConfirmDialog open={!!purge} onClose={() => setPurge(null)} danger title="حذف السجلات المنتهية" message={`سيُحذف نهائيًا كل سجل في «${purge?.name ?? ''}» تجاوز ${purge?.retentionDays ?? 0} يومًا منذ استيراده، عدا ما حُوّل إلى طلب رسمي. لا يمكن التراجع.`} confirmLabel="حذف نهائي"
        onConfirm={() => { const f = purge; setPurge(null); if (!f) return; apiRequest<{ deleted: number }>(`/api/eforms/forms/${f.id}/purge-expired`, { method: 'POST', body: '{}' }).then((r) => { showToast(`حُذف ${r.deleted} سجلًا منتهي المدة`, 'success'); onChanged(); }).catch((e) => showToast('تعذّر الحذف', 'error', errMsg(e))); }} />
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ wizard (link a sheet, map columns, test BEFORE saving)
const guessSemantic = (h: string): EfFieldDef['semantic'] | undefined => {
  const t = h.toLowerCase();
  if (/timestamp|الطابع|الوقت/.test(t)) return 'timestamp'; if (/قومي|national|\bnid\b|الرقم القومى/.test(t)) return 'nid'; if (/هاتف|موبايل|محمول|phone|mobile|واتس/.test(t)) return 'phone';
  if (/بريد|email|e-mail|ايميل|إيميل/.test(t)) return 'email'; if (/أوافق|اوافق|موافق|consent|agree/.test(t)) return 'consent'; if (/اسم|name/.test(t)) return 'name'; return undefined;
};
const SEM_TYPE: Record<string, string> = { timestamp: 'date', nid: 'nid', phone: 'phone', email: 'email', consent: 'yesno', name: 'text' };
const autoMap = (headers: string[], section: string): EfFieldDef[] => {
  const used = new Set<string>(); const sensitiveSem = section === 'memberships';
  const out: EfFieldDef[] = headers.map((h, i) => {
    const sem = guessSemantic(h); const dup = sem && [...used].includes(sem); if (sem) used.add(sem);
    return { key: `c${i + 1}`, label: h, header: h, type: (sem && !dup && SEM_TYPE[sem]) || 'text', semantic: sem && !dup ? sem : undefined, id: false, list: false, title: false, sensitive: sensitiveSem && (sem === 'nid' || sem === 'phone' || sem === 'email') };
  });
  const ids = out.filter((f) => f.semantic === 'timestamp' || f.semantic === 'nid'); (ids.length ? ids : out.slice(0, 1)).forEach((f) => { f.id = true; });
  out.filter((f) => !f.sensitive && f.semantic !== 'consent' && f.semantic !== 'timestamp').slice(0, 5).forEach((f) => { f.list = true; }); const nm = out.find((f) => f.semantic === 'name'); if (nm) nm.title = true;
  return out;
};
const sheetUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${id}/edit`;

function FormWizard({ existing, creds, types, onClose, onSaved, showToast }: { existing?: EfForm; creds: EfCredential[]; types: EfTypeOverview[]; onClose: () => void; onSaved: () => void; showToast: Toast }) {
  const [step, setStep] = useState<1 | 2 | 3>(existing ? 2 : 1);
  const [typeId, setTypeId] = useState(existing?.typeId ?? types[0]?.id ?? ''); const [credentialId, setCredentialId] = useState(existing?.credentialId ?? creds[0]?.id ?? '');
  const [url, setUrl] = useState(existing ? sheetUrl(existing.spreadsheetId) : ''); const [sheet, setSheet] = useState(existing?.sheetTitle ?? '');
  const [probe, setProbe] = useState<EfProbe | null>(null); const [probeErr, setProbeErr] = useState(''); const [testing, setTesting] = useState(false);
  const [map, setMap] = useState<EfFieldDef[]>(existing?.mapping ?? []); const [name, setName] = useState(existing?.name ?? '');
  const [purpose, setPurpose] = useState(existing?.purpose ?? ''); const [consentText, setConsentText] = useState(existing?.consentText ?? ''); const [consentField, setConsentField] = useState(existing?.consentField ?? '');
  const [requireConsent, setRequireConsent] = useState(existing?.requireConsent ?? false); const [retention, setRetention] = useState(existing?.retentionDays ?? 0); const [interval, setIntervalM] = useState(existing?.intervalMinutes ?? 0); const [enabled, setEnabled] = useState(existing?.enabled ?? true);
  const [saveErr, setSaveErr] = useState(''); const [saving, setSaving] = useState(false);
  const section = types.find((t) => t.id === typeId)?.section ?? 'custom';

  const test = async (sheetName?: string) => {
    setTesting(true); setProbeErr('');
    try {
      const p = await apiRequest<EfProbe>('/api/eforms/forms/probe', { method: 'POST', body: JSON.stringify({ credentialId, url, sheet: sheetName || undefined }) });
      setProbe(p); setSheet(p.sheet);
      if (!existing && !(map.length && probe?.sheet === p.sheet)) { const m = autoMap(p.headers, section); setMap(m); setConsentField(m.find((f) => f.semantic === 'consent')?.key ?? ''); setRequireConsent(section === 'memberships' || m.some((f) => f.semantic === 'consent') && requireConsent); if (!name) setName(p.title); }
      return p;
    } catch (e) { setProbe(null); setProbeErr(errMsg(e)); return null; } finally { setTesting(false); }
  };
  const upd = (i: number, patch: Partial<EfFieldDef>) => setMap((m) => m.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const used = map.filter((f) => f.header);
  const problems: string[] = [];
  if (!used.some((f) => f.id)) problems.push('اختر عمودًا واحدًا على الأقل يُميّز كل رد (مثل وقت التسجيل مع الرقم القومي).');
  if (!used.length) problems.push('لم يُختر أي عمود.');
  if (name.trim().length < 2) problems.push('اكتب اسم الاستمارة.');

  const save = async () => {
    setSaving(true); setSaveErr('');
    try {
      const body = { typeId, name, credentialId, url, sheet, mapping: map, consentField, requireConsent, purpose, consentText, retentionDays: retention, intervalMinutes: interval, enabled };
      await apiRequest(existing ? `/api/eforms/forms/${existing.id}` : '/api/eforms/forms', { method: existing ? 'PUT' : 'POST', body: JSON.stringify(body) });
      showToast(existing ? 'حُفظت التعديلات' : 'رُبطت الاستمارة. شغّل المزامنة لاستيراد الردود.', 'success'); onSaved();
    } catch (e) { setSaveErr(errMsg(e)); } finally { setSaving(false); }
  };

  return (
    <Modal open onClose={onClose} dismissOnBackdrop={false} title={existing ? `تعديل «${existing.name}»` : 'ربط استمارة جديدة'} description={`الخطوة ${step} من 3`} className="eforms-wizard" testId="eforms-wizard"
      footer={<>
        <Button variant="secondary" onClick={onClose}>إلغاء</Button>
        {step > 1 && !(existing && step === 2) && <Button variant="secondary" onClick={() => setStep((step - 1) as 1 | 2)}>رجوع</Button>}
        {step === 1 && <Button variant="primary" disabled={!probe || testing} onClick={() => setStep(2)} data-testid="eforms-wiz-next1">التالي: ربط الأعمدة</Button>}
        {step === 2 && <Button variant="primary" disabled={problems.length > 0} onClick={() => setStep(3)} data-testid="eforms-wiz-next2">التالي: الإعدادات</Button>}
        {step === 3 && <Button variant="primary" disabled={saving || problems.length > 0} onClick={() => void save()} data-testid="eforms-wiz-save">{saving ? 'جارٍ الاختبار والحفظ…' : 'اختبار الاتصال وحفظ'}</Button>}
      </>}>
      {step === 1 && (
        <div className="space-y-4">
          <Field label="نوع الاستمارة" required>{(p) => <Select {...p} value={typeId} onChange={(e) => setTypeId(e.target.value)} data-testid="eforms-wiz-type">{types.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</Select>}</Field>
          <Field label="حساب الخدمة" hint="الحساب الذي شاركه صاحب الملف معه (كل ملف قد يكون عند حساب Google مختلف)." required>{(p) => <Select {...p} value={credentialId} onChange={(e) => { setCredentialId(e.target.value); setProbe(null); }} data-testid="eforms-wiz-cred">{creds.map((c) => <option key={c.id} value={c.id}>{c.label} — {c.clientEmail}</option>)}</Select>}</Field>
          <Field label="رابط ملف Google Sheets" hint="الصق الرابط من شريط العنوان. لا يُفتح الرابط؛ يُستخرج منه المعرّف فقط." required>{(p) => <Input {...p} dir="ltr" value={url} onChange={(e) => { setUrl(e.target.value); setProbe(null); }} placeholder="https://docs.google.com/spreadsheets/d/…" data-testid="eforms-wiz-url" />}</Field>
          <div className="flex flex-wrap items-center gap-2"><Button variant="secondary" disabled={!url || !credentialId || testing} onClick={() => void test()} data-testid="eforms-wiz-test"><Wifi className="size-4" aria-hidden="true" />{testing ? 'جارٍ الاختبار…' : 'اختبار الاتصال'}</Button>
            {probe && <Badge tone="success" icon={CheckCircle2}>متصل — «{probe.title}» · {probe.rowCount.toLocaleString(numLocale())} صفًا</Badge>}</div>
          {probeErr && <p role="alert" className="rounded-ui-sm bg-ui-danger/10 p-3 text-sm text-ui-danger" data-testid="eforms-wiz-error">{probeErr}</p>}
          {probe && probe.sheets.length > 1 && <Field label="الورقة">{(p) => <Select {...p} value={sheet} onChange={(e) => { void test(e.target.value); }}>{probe.sheets.map((s) => <option key={s.title} value={s.title}>{s.title}</option>)}</Select>}</Field>}
        </div>
      )}
      {step === 2 && (
        <div className="space-y-3">
          <p className="text-sm text-ui-muted">لكل عمود في الملف حدّد كيف يُعرض. الأعمدة تُطابَق بنص العنوان، فلا يضرّ تغيير ترتيبها في الملف. «مُعرِّف» = أعمدة تُميّز كل رد حتى لا يُستورد مرتين.</p>
          {!existing || map.length ? (
            <div className="space-y-2" data-testid="eforms-mapping">
              {map.map((f, i) => (
                <div key={f.key} className="grid gap-2 rounded-ui-sm border border-ui-border p-2 sm:grid-cols-12 sm:items-center">
                  <div className="sm:col-span-3"><p className="text-xs text-ui-muted">عمود الملف</p><p className="break-words text-sm font-semibold" dir="auto">{f.header}</p></div>
                  <Input aria-label={`اسم الحقل ${f.header}`} className="sm:col-span-3" value={f.label} onChange={(e) => upd(i, { label: e.target.value })} />
                  <Select aria-label={`نوع ${f.header}`} className="sm:col-span-2" value={f.type} onChange={(e) => upd(i, { type: e.target.value })}>{Object.entries(FIELD_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
                  <Select aria-label={`دلالة ${f.header}`} className="sm:col-span-2" value={f.semantic ?? ''} onChange={(e) => upd(i, { semantic: (e.target.value || undefined) as EfFieldDef['semantic'] })}>{Object.entries(SEMANTIC_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs sm:col-span-2">
                    {([['id', 'مُعرِّف'], ['list', 'بالقائمة'], ['title', 'عنوان'], ['sensitive', 'حساس']] as const).map(([k, l]) => (
                      <label key={k} className="inline-flex items-center gap-1"><input type="checkbox" checked={!!f[k]} onChange={(e) => upd(i, { [k]: e.target.checked } as Partial<EfFieldDef>)} />{l}</label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : <p className="text-sm">اضغط «اختبار الاتصال» في الخطوة الأولى لقراءة الأعمدة.</p>}
          {problems.length > 0 && <ul role="alert" className="list-disc ps-5 text-sm text-ui-danger">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
        </div>
      )}
      {step === 3 && (
        <div className="space-y-4">
          <Field label="اسم الاستمارة" required>{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} data-testid="eforms-wiz-name" />}</Field>
          <Field label="المزامنة التلقائية" hint="كل دورة تستورد الجديد والمعدّل، ولا تحذف شيئًا.">{(p) => <Select {...p} value={interval} onChange={(e) => setIntervalM(Number(e.target.value))}>{INTERVALS.map((i) => <option key={i.v} value={i.v}>{i.l}</option>)}</Select>}</Field>
          <Field label="عمود الموافقة (إن وُجد)" hint="يجب أن يكون من نوع «نعم / لا».">{(p) => <Select {...p} value={consentField} onChange={(e) => setConsentField(e.target.value)}><option value="">— لا يوجد —</option>{map.filter((f) => f.type === 'yesno').map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</Select>}</Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={requireConsent} onChange={(e) => setRequireConsent(e.target.checked)} />لا يُعتمد أي رد بلا موافقة صريحة من صاحب البيانات</label>
          <Field label="الغرض من جمع البيانات">{(p) => <Textarea {...p} rows={2} value={purpose} maxLength={600} onChange={(e) => setPurpose(e.target.value)} />}</Field>
          <Field label="نص الموافقة المعروض على صاحب البيانات">{(p) => <Textarea {...p} rows={2} value={consentText} maxLength={600} onChange={(e) => setConsentText(e.target.value)} />}</Field>
          <Field label="مدة الاحتفاظ بالسجلات (أيام)" hint="0 = بلا حد. الحذف يتم يدويًا بزر «حذف المنتهي» ولا يتم تلقائيًا.">{(p) => <Input {...p} type="number" min={0} max={3650} value={retention} onChange={(e) => setRetention(Number(e.target.value) || 0)} />}</Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />الاستيراد التلقائي مفعّل</label>
          {saveErr && <p role="alert" className="rounded-ui-sm bg-ui-danger/10 p-3 text-sm text-ui-danger" data-testid="eforms-wiz-save-error">{saveErr}</p>}
        </div>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------ service accounts
function CredentialsPanel({ creds, onChanged, showToast }: { creds: EfCredential[]; onChanged: () => void; showToast: Toast }) {
  const [dlg, setDlg] = useState<{ cred?: EfCredential } | null>(null); const [revoke, setRevoke] = useState<EfCredential | null>(null);
  const verify = async (c: EfCredential) => { try { const r = await apiRequest<{ ok: boolean; error?: string }>(`/api/eforms/credentials/${c.id}/verify`, { method: 'POST', body: '{}' }); showToast(r.ok ? 'الاتصال بـGoogle سليم' : 'فشل التحقق', r.ok ? 'success' : 'error', r.error); } catch (e) { showToast('فشل التحقق', 'error', errMsg(e)); } onChanged(); };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ui-muted">مفتاح حساب الخدمة يُحفظ مشفّرًا (AES-256) ولا يظهر مرة أخرى، لا في الشاشة ولا في السجلات ولا في المتصفح. يقرأ POMS الملفات المشاركة معه فقط وللقراءة فقط.</p>
        <span className="flex flex-wrap gap-2"><ReadinessButton showToast={showToast} /><Button variant="primary" onClick={() => setDlg({})} data-testid="eforms-add-cred"><KeyRound className="size-4" aria-hidden="true" />إضافة حساب خدمة</Button></span>
      </div>
      {creds.length === 0 ? <EmptyState icon={KeyRound} title="لا توجد حسابات خدمة" description="أنشئ حساب خدمة في Google Cloud وحمّل مفتاح JSON (الدليل في docs/EFORMS-GOOGLE-SETUP-AR.md)." /> : (
        <ul className="grid gap-3 lg:grid-cols-2" data-testid="eforms-creds">
          {creds.map((c) => (
            <li key={c.id}><Card className="space-y-2 p-4" data-testid="eforms-cred-card">
              <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="font-bold">{c.label}</h2><p className="break-all text-xs text-ui-muted" dir="ltr">{c.clientEmail}</p></div>
                {c.revokedAt ? <Badge tone="neutral">أُلغي</Badge> : c.lastVerifyError ? <Badge tone="danger" icon={AlertTriangle}>فشل التحقق</Badge> : <Badge tone="success" icon={ShieldCheck}>سليم</Badge>}</div>
              <p className="text-xs text-ui-muted">بصمة المفتاح <span className="font-mono-num" dir="ltr">{c.fingerprint}</span> · تُستخدم في {c.usedBy} استمارة · أُضيف {fmtDateTime(c.createdAt)}{c.rotatedAt && ` · غُيّر المفتاح ${fmtDateTime(c.rotatedAt)}`}</p>
              {c.lastVerifyError && <p role="alert" className="text-xs text-ui-danger">{c.lastVerifyError}</p>}
              {!c.revokedAt && <div className="flex flex-wrap gap-2"><Button size="sm" variant="secondary" onClick={() => void verify(c)}><Wifi className="size-4" aria-hidden="true" />تحقق</Button><Button size="sm" variant="secondary" onClick={() => setDlg({ cred: c })}><Upload className="size-4" aria-hidden="true" />تغيير المفتاح</Button><Button size="sm" variant="danger" onClick={() => setRevoke(c)}><Trash2 className="size-4" aria-hidden="true" />إلغاء الحساب</Button></div>}
            </Card></li>
          ))}
        </ul>
      )}
      {dlg && <CredentialDialog cred={dlg.cred} onClose={() => setDlg(null)} onSaved={(msg) => { setDlg(null); showToast(msg, 'success'); onChanged(); }} />}
      <ConfirmDialog open={!!revoke} onClose={() => setRevoke(null)} danger title="إلغاء حساب الخدمة" message={`سيُتلف المفتاح المشفّر لـ«${revoke?.label ?? ''}» ويُفصل ما يرتبط به من استمارات (${revoke?.usedBy ?? 0}). السجلات المستوردة تبقى. لإلغاء الصلاحية نهائيًا احذف المفتاح أيضًا من Google Cloud.`} confirmLabel="إلغاء الحساب"
        onConfirm={() => { const c = revoke; setRevoke(null); if (!c) return; apiRequest(`/api/eforms/credentials/${c.id}`, { method: 'DELETE' }).then(() => { showToast('أُلغي الحساب وأُتلف مفتاحه', 'success'); onChanged(); }).catch((e) => showToast('تعذّر الإلغاء', 'error', errMsg(e))); }} />
    </div>
  );
}

function CredentialDialog({ cred, onClose, onSaved }: { cred?: EfCredential; onClose: () => void; onSaved: (msg: string) => void }) {
  const [label, setLabel] = useState(cred?.label ?? ''); const [json, setJson] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const file = useRef<HTMLInputElement>(null);
  const pick = async (f?: File) => { if (!f) return; if (f.size > 20_000) { setErr('الملف كبير؛ هذا ليس مفتاح حساب خدمة.'); return; } setJson(await f.text()); setErr(''); };
  const save = async () => {
    setBusy(true); setErr('');
    try {
      const r = cred ? await apiRequest<{ verify: { ok: boolean; error?: string } }>(`/api/eforms/credentials/${cred.id}/key`, { method: 'PUT', body: JSON.stringify({ keyJson: json }) }) : await apiRequest<{ verify: { ok: boolean; error?: string } }>('/api/eforms/credentials', { method: 'POST', body: JSON.stringify({ label, keyJson: json }) });
      setJson(''); onSaved(r.verify.ok ? 'حُفظ المفتاح وتم التحقق من الاتصال بـGoogle' : `حُفظ المفتاح لكن التحقق فشل: ${r.verify.error ?? ''}`);
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={() => { setJson(''); onClose(); }} dismissOnBackdrop={false} title={cred ? `تغيير مفتاح «${cred.label}»` : 'إضافة حساب خدمة Google'} testId="eforms-cred-dialog"
      footer={<><Button variant="secondary" onClick={() => { setJson(''); onClose(); }}>إلغاء</Button><Button variant="primary" disabled={busy || !json || (!cred && label.trim().length < 2)} onClick={() => void save()} data-testid="eforms-cred-save">{busy ? 'جارٍ التحقق…' : 'حفظ وتحقق'}</Button></>}>
      <div className="space-y-4">
        {!cred && <Field label="اسم للحساب" hint="مثال: حساب مكتب الخريجين" required>{(p) => <Input {...p} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} data-testid="eforms-cred-label" />}</Field>}
        <Field label="ملف المفتاح (JSON)" hint="اختر الملف الذي نزّلته من Google Cloud أو الصق محتواه. لا يُحفظ نصًا؛ يُشفَّر فور الاستلام ولا يظهر بعدها." required>
          {(p) => <>
            <Textarea {...p} dir="ltr" rows={6} value={json} onChange={(e) => setJson(e.target.value)} placeholder='{ "type": "service_account", … }' autoComplete="off" spellCheck={false} data-testid="eforms-cred-json" />
            <input ref={file} type="file" accept=".json,application/json" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => void pick(e.target.files?.[0])} />
            <Button variant="secondary" size="sm" onClick={() => file.current?.click()}><Upload className="size-4" aria-hidden="true" />اختيار ملف…</Button></>}
        </Field>
        {err && <p role="alert" className="rounded-ui-sm bg-ui-danger/10 p-3 text-sm text-ui-danger" data-testid="eforms-cred-error">{err}</p>}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------------------------------------ sync log + types
const RUN_TONE: Record<string, 'success' | 'danger' | 'warn' | 'neutral'> = { success: 'success', failed: 'danger', partial: 'warn', running: 'neutral' };
const RUN_LABEL: Record<string, string> = { success: 'نجحت', failed: 'فشلت', partial: 'نجحت مع تنبيه', running: 'جارية' };
const TRIGGER_LABEL: Record<string, string> = { manual: 'يدوية', auto: 'تلقائية', retry: 'إعادة محاولة' };
function RunsPanel({ runs, onReload }: { runs: EfRun[]; onReload: () => void }) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between"><p className="text-sm text-ui-muted">آخر 50 عملية مزامنة: الوقت والعدد والنتيجة والخطأ إن وُجد. لا تحتوي بيانات الأشخاص.</p><Button variant="secondary" size="sm" onClick={onReload}><RefreshCw className="size-4" aria-hidden="true" />تحديث</Button></div>
      {runs.length === 0 ? <EmptyState title="لا توجد عمليات مزامنة بعد" /> : (
        <div className="overflow-x-auto rounded-ui-md border border-ui-border">
          <table className="w-full min-w-[44rem] text-sm" data-testid="eforms-runs"><caption className="sr-only">سجل المزامنة</caption>
            <thead className="bg-ui-surface-2 text-xs text-ui-muted"><tr>{['الوقت', 'الاستمارة', 'النوع', 'النتيجة', 'قُرئ', 'جديد', 'محدّث', 'غير موجود', 'المدة', 'الخطأ'].map((h) => <th key={h} scope="col" className="px-3 py-2 text-start font-semibold">{h}</th>)}</tr></thead>
            <tbody>{runs.map((r) => (
              <tr key={r.id} className="border-t border-ui-border align-top">
                <td className="px-3 py-2 font-mono-num text-xs">{fmtDateTime(r.started_at)}</td><td className="px-3 py-2">{r.form_name}</td><td className="px-3 py-2 text-xs">{TRIGGER_LABEL[r.trigger] ?? r.trigger}</td>
                <td className="px-3 py-2"><Badge tone={RUN_TONE[r.status] ?? 'neutral'}>{RUN_LABEL[r.status] ?? r.status}</Badge></td>
                <td className="px-3 py-2 font-mono-num">{r.rows_read}</td><td className="px-3 py-2 font-mono-num">{r.inserted}</td><td className="px-3 py-2 font-mono-num">{r.updated}</td><td className="px-3 py-2 font-mono-num">{r.missing}</td>
                <td className="px-3 py-2 font-mono-num text-xs">{r.duration_ms} ms</td><td className="max-w-64 break-words px-3 py-2 text-xs text-ui-danger">{r.error_message}</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function TypesPanel({ types, onChanged, showToast }: { types: EfTypeOverview[]; onChanged: () => void; showToast: Toast }) {
  const [label, setLabel] = useState(''); const [busy, setBusy] = useState(false);
  const add = async () => { setBusy(true); try { await apiRequest('/api/eforms/types', { method: 'POST', body: JSON.stringify({ label }) }); setLabel(''); showToast('أُضيف النوع الجديد', 'success'); onChanged(); } catch (e) { showToast('تعذّر الإضافة', 'error', errMsg(e)); } finally { setBusy(false); } };
  return (
    <Card>
      <h2 className="border-b border-ui-border px-4 py-3 text-base font-bold">أنواع الاستمارات</h2>
      <div className="space-y-4 p-4">
        <ul className="divide-y divide-ui-border text-sm" data-testid="eforms-types">{types.map((t) => <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2"><span className="font-semibold">{t.label}</span><span className="text-xs text-ui-muted">{t.section === 'custom' ? 'نوع مخصّص (صلاحيات «استمارات أخرى»)' : 'نوع أساسي بصلاحياته الخاصة'}</span></li>)}</ul>
        <div className="flex flex-wrap items-end gap-2"><Field label="إضافة نوع جديد" hint="يظهر كقسم مستقل ويستخدم صلاحيات «استمارات أخرى» (عرض / مراجعة / تصدير)." className="min-w-56 flex-1">{(p) => <Input {...p} value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} placeholder="مثال: استمارة رعاية" data-testid="eforms-newtype" />}</Field>
          <Button variant="primary" disabled={busy || label.trim().length < 2} onClick={() => void add()} data-testid="eforms-addtype"><Plus className="size-4" aria-hidden="true" />إضافة</Button></div>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------------------------------------ readiness check (before the first REAL connection)
interface ReadyCheck { id: string; label: string; ok: boolean; level: 'ok' | 'warn' | 'fail'; detail: string; hint: string }
function ReadinessButton({ showToast }: { showToast: Toast }) {
  const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const [res, setRes] = useState<{ ready: boolean; checkedAt: string; checks: ReadyCheck[] } | null>(null);
  const run = async () => {
    setOpen(true); setBusy(true); setRes(null);
    try { setRes(await apiRequest('/api/eforms/diagnose', { method: 'POST', body: '{}' })); } catch (e) { showToast('تعذّر الفحص', 'error', errMsg(e)); setOpen(false); } finally { setBusy(false); }
  };
  return (
    <>
      <Button variant="secondary" onClick={() => void run()} data-testid="eforms-readiness"><Stethoscope className="size-4" aria-hidden="true" />فحص جاهزية الاتصال بـGoogle</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="فحص جاهزية الاتصال بـGoogle" description="يتحقق من التشفير، ومن وصول السيرفر إلى Google، ومن ساعة الجهاز، ومن قبول Google لمفتاح كل حساب. لا يقرأ أي ملف ولا يعرض أي مفتاح." testId="eforms-readiness-dialog"
        footer={<><Button variant="secondary" onClick={() => void run()} disabled={busy}>إعادة الفحص</Button><Button variant="primary" onClick={() => setOpen(false)}>إغلاق</Button></>}>
        {busy && <p className="text-sm text-ui-muted" aria-live="polite">جارٍ الفحص…</p>}
        {res && (
          <div className="space-y-3">
            <p role="status" data-testid="eforms-readiness-result" className={`rounded-ui-sm p-3 text-sm font-semibold ${res.ready ? 'bg-ui-success/10 text-ui-success' : 'bg-ui-danger/10 text-ui-danger'}`}>{res.ready ? 'كل شيء جاهز للربط بملف Google Sheets.' : 'هناك ما يمنع الربط؛ عالج البنود الحمراء ثم أعد الفحص.'}</p>
            <ul className="space-y-2" data-testid="eforms-readiness-list">
              {res.checks.map((c) => (
                <li key={c.id} className="flex gap-2 rounded-ui-sm border border-ui-border p-2 text-sm">
                  {c.level === 'ok' ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ui-success" aria-label="سليم" /> : c.level === 'warn' ? <AlertTriangle className="mt-0.5 size-4 shrink-0 text-ui-warn" aria-label="تنبيه" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-ui-danger" aria-label="فشل" />}
                  <div className="min-w-0"><p className="font-semibold">{c.label}</p><p className="text-xs text-ui-muted">{c.detail}</p>{c.hint && <p className="mt-1 text-xs text-ui-text">← {c.hint}</p>}</div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Modal>
    </>
  );
}
