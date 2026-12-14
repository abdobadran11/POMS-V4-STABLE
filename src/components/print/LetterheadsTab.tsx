// «الترويسات»: digital (logo, office name, fonts) or pre-printed paper (offset in millimetres + a test page to print and compare).
import { FilePlus2, Pencil, Star, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useToast } from '../../context/ToastContext';
import { FONT_FAMILIES } from '../../lib/printDoc';
import { Button, ConfirmDialog, EmptyState, Input, Modal, Skeleton } from '../../ui';
import { api, errMsg, pdfRequest, type Letterhead, type LetterheadConfig, type PrintState } from './api';
import { PdfDialog } from './PdfDialog';

const COLORS: [string, string][] = [['#142841', 'كحلي'], ['#7A5C12', 'ذهبي داكن'], ['#111111', 'أسود'], ['#4A5568', 'رمادي']];
const readB64 = (f: File) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] ?? ''); r.onerror = () => rej(new Error('تعذرت قراءة الملف')); r.readAsDataURL(f); });

interface Form { id: string | null; version: number; name: string; kind: 'digital' | 'preprinted'; config: LetterheadConfig; logo?: string | null; removeLogo?: boolean; designPdf?: string; makeDefault: boolean }
const blank = (): Form => ({ id: null, version: 0, name: '', kind: 'digital', config: { color: '#142841', font: 'Cairo', offsetXmm: 0, offsetYmm: 0, topExtraMm: 40, bottomExtraMm: 15, showFooter: true }, makeDefault: false });

export function LetterheadsTab({ state }: { state: PrintState }) {
  const { showToast } = useToast();
  const [list, setList] = useState<Letterhead[] | null>(null); const [tick, setTick] = useState(0); const [err, setErr] = useState('');
  const [form, setForm] = useState<Form | null>(null); const [saving, setSaving] = useState(false); const [formErr, setFormErr] = useState('');
  const [del, setDel] = useState<Letterhead | null>(null); const [pdf, setPdf] = useState<Blob | null>(null);
  useEffect(() => { api<{ letterheads: Letterhead[] }>('/api/print/letterheads').then((r) => setList(r.letterheads)).catch((e) => setErr(errMsg(e))); }, [tick]);
  const cfg = (patch: Partial<LetterheadConfig>) => setForm((f) => (f ? { ...f, config: { ...f.config, ...patch } } : f));
  const num = (v: string) => (v === '' || v === '-' ? 0 : Number(v));

  async function save() {
    if (!form) return; if (!form.name.trim()) { setFormErr('اكتب اسمًا للترويسة'); return; }
    setSaving(true); setFormErr('');
    try {
      const body = { name: form.name.trim(), kind: form.kind, config: form.config, logo: form.logo ?? undefined, removeLogo: form.removeLogo, designPdf: form.designPdf, isDefault: form.makeDefault, version: form.version };
      if (form.id) await api(`/api/print/letterheads/${form.id}`, 'PUT', body); else await api('/api/print/letterheads', 'POST', body);
      showToast('تم حفظ الترويسة', 'success'); setForm(null); setTick((x) => x + 1);
    } catch (e) { setFormErr(errMsg(e)); } finally { setSaving(false); }
  }
  async function testPage() {
    if (!form?.id) { setFormErr('احفظ الترويسة أولًا ثم اطبع صفحة الاختبار'); return; }
    try { setPdf((await pdfRequest(`/api/print/letterheads/${form.id}/test-page`, 'POST', { config: form.config })).blob); } catch (e) { setFormErr(errMsg(e)); }
  }
  async function makeDefault(h: Letterhead) { try { await api(`/api/print/letterheads/${h.id}/default`, 'POST', {}); setTick((x) => x + 1); } catch (e) { showToast(errMsg(e), 'error'); } }
  async function remove() { if (!del) return; try { await api(`/api/print/letterheads/${del.id}`, 'DELETE'); showToast('تم حذف الترويسة', 'success'); setTick((x) => x + 1); } catch (e) { showToast(errMsg(e), 'error'); } setDel(null); }
  const edit = (h: Letterhead) => setForm({ id: h.id, version: h.version, name: h.name, kind: h.kind, config: { ...blank().config, ...h.config }, makeDefault: h.isDefault });

  return (
    <div className="print-app">
      <div className="pc-row" style={{ justifyContent: 'space-between' }}>
        <div><h2 className="pc-section-title" style={{ margin: 0 }}>الترويسات</h2><p className="pc-hint">الترويسة هي رأس الورقة: شعار واسم المكتب. تقدر تطبع بترويسة رقمية، أو على ورق مطبوع مسبقًا عندك.</p></div>
        {state.can.templates && <Button icon={<FilePlus2 className="size-5" />} onClick={() => { setFormErr(''); setForm(blank()); }} data-testid="lh-new">ترويسة جديدة</Button>}
      </div>
      {err && <p role="alert" className="pe-error">{err}</p>}
      {!list ? <Skeleton className="h-32" /> : list.length === 0 ? (
        <div className="pc-card" style={{ marginTop: '1rem' }}><EmptyState icon={FilePlus2} title="لم تُضف ترويسة بعد" description={state.can.templates ? 'اضغط «ترويسة جديدة» وأضف شعار المكتب واسمه. وتقدر تطبع بدونها على ورق عادي في الوقت الحالي.' : 'يضيف المسؤول ترويسة المكتب من هنا.'} /></div>
      ) : (
        <div className="pc-hero" style={{ marginTop: '1rem' }}>
          {list.map((h) => (
            <div key={h.id} className="pc-card" data-testid="lh-card">
              <div className="pc-row" style={{ justifyContent: 'space-between' }}><h3>{h.name}</h3>{h.isDefault && <span className="pc-pill">الافتراضية</span>}</div>
              <p>{h.kind === 'preprinted' ? `ورق مطبوع مسبقًا — إزاحة ${h.config.offsetXmm ?? 0} / ${h.config.offsetYmm ?? 0} مم` : `ترويسة رقمية${h.hasLogo ? ' بشعار' : ''}${h.hasArtwork ? ' وتصميم PDF' : ''}`}</p>
              {state.can.templates && (
                <div className="pc-row" style={{ marginTop: '0.5rem' }}>
                  <Button variant="secondary" icon={<Pencil className="size-4" />} onClick={() => { setFormErr(''); edit(h); }} data-testid="lh-edit">تعديل</Button>
                  {!h.isDefault && <Button variant="ghost" icon={<Star className="size-4" />} onClick={() => void makeDefault(h)}>اجعلها الافتراضية</Button>}
                  <Button variant="ghost" icon={<Trash2 className="size-4" />} onClick={() => setDel(h)} data-testid="lh-delete">حذف</Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <Modal open={!!form} onClose={() => setForm(null)} title={form?.id ? 'تعديل الترويسة' : 'ترويسة جديدة'} dismissOnBackdrop={false} className="w-[min(100%-1rem,40rem)]" testId="lh-dialog"
        footer={<><Button size="lg" loading={saving} onClick={() => void save()} data-testid="lh-save">حفظ</Button>{form?.kind === 'preprinted' && <Button size="lg" variant="secondary" onClick={() => void testPage()} data-testid="lh-test">طباعة صفحة اختبار</Button>}<Button size="lg" variant="secondary" onClick={() => setForm(null)}>إلغاء</Button></>}>
        {form && (
          <div style={{ display: 'grid', gap: '1rem' }}>
            <div><label className="pc-label" htmlFor="lh-name">الاسم</label><Input id="lh-name" data-autofocus value={form.name} maxLength={100} onChange={(e) => setForm({ ...form, name: e.target.value })} data-testid="lh-name" /></div>
            <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="pc-label">نوع الورق</legend>
              <div className="pc-row" role="radiogroup" aria-label="نوع الورق">
                {([['digital', 'ترويسة رقمية (النظام يرسمها)'], ['preprinted', 'ورق مطبوع مسبقًا (عندي ورق بترويسة)']] as const).map(([k, l]) => (
                  <label key={k} className="pc-chip" style={{ cursor: 'pointer' }} aria-pressed={form.kind === k}><input type="radio" name="lh-kind" className="sr-only" checked={form.kind === k} onChange={() => setForm({ ...form, kind: k })} data-testid={`lh-kind-${k}`} />{l}</label>
                ))}
              </div>
            </fieldset>
            {form.kind === 'digital' ? (
              <>
                <div><label className="pc-label" htmlFor="lh-office">اسم المكتب</label><Input id="lh-office" value={form.config.officeName ?? ''} maxLength={120} onChange={(e) => cfg({ officeName: e.target.value })} data-testid="lh-office" /></div>
                <div><label className="pc-label" htmlFor="lh-sub">سطر ثانٍ (مثل الصفة أو الدائرة)</label><Input id="lh-sub" value={form.config.subtitle ?? ''} maxLength={160} onChange={(e) => cfg({ subtitle: e.target.value })} /></div>
                <div><label className="pc-label" htmlFor="lh-contact">العنوان والتليفون</label><Input id="lh-contact" value={form.config.contact ?? ''} maxLength={200} onChange={(e) => cfg({ contact: e.target.value })} /></div>
                <div className="pc-row">
                  <div><label className="pc-label" htmlFor="lh-font">الخط</label><select id="lh-font" className="pc-input" value={form.config.font ?? 'Cairo'} onChange={(e) => cfg({ font: e.target.value })}>{FONT_FAMILIES.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}</select></div>
                  <div><label className="pc-label" htmlFor="lh-color">اللون</label><select id="lh-color" className="pc-input" value={form.config.color ?? '#142841'} onChange={(e) => cfg({ color: e.target.value })}>{COLORS.map(([c, l]) => <option key={c} value={c}>{l}</option>)}</select></div>
                </div>
                <div><label className="pc-label" htmlFor="lh-logo">الشعار (PNG أو JPEG، أقل من 1 ميجابايت)</label>
                  <input id="lh-logo" type="file" accept="image/png,image/jpeg" className="pc-input" style={{ paddingTop: '0.5rem' }} data-testid="lh-logo" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; if (f.size > 1_000_000) { setFormErr('الشعار أكبر من 1 ميجابايت'); return; } setForm({ ...form, logo: await readB64(f), removeLogo: false }); }} />
                  {form.id && <label className="pc-row" style={{ marginTop: '0.5rem', gap: '0.5rem' }}><input type="checkbox" checked={!!form.removeLogo} onChange={(e) => setForm({ ...form, removeLogo: e.target.checked, logo: e.target.checked ? undefined : form.logo })} /> إزالة الشعار الحالي</label>}</div>
                <div><label className="pc-label" htmlFor="lh-pdf">أو تصميم جاهز بصيغة PDF (صفحة A4 واحدة، اختياري)</label>
                  <input id="lh-pdf" type="file" accept="application/pdf" className="pc-input" style={{ paddingTop: '0.5rem' }} onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; if (f.size > 5_000_000) { setFormErr('الملف أكبر من 5 ميجابايت'); return; } setForm({ ...form, designPdf: await readB64(f) }); }} /></div>
              </>
            ) : (
              <>
                <p className="pc-hint">النظام لن يطبع ترويسة، بل يترك لها مكانها ويطبع الكلام فقط. اطبع صفحة الاختبار على ورقك المطبوع، وقارن موضع المستطيل المنقّط، ثم عدّل الأرقام.</p>
                <div className="pc-row">
                  {([['offsetXmm', 'إزاحة أفقية (مم) — موجب لليمين'], ['offsetYmm', 'إزاحة رأسية (مم) — موجب لأسفل'], ['topExtraMm', 'مساحة الترويسة المطبوعة من أعلى (مم)'], ['bottomExtraMm', 'مساحة الحاشية من أسفل (مم)']] as const).map(([k, l]) => (
                    <div key={k} style={{ flex: '1 1 12rem' }}><label className="pc-label" htmlFor={`lh-${k}`}>{l}</label><input id={`lh-${k}`} type="number" step="0.5" className="pc-input" value={form.config[k] ?? 0} onChange={(e) => cfg({ [k]: num(e.target.value) })} data-testid={`lh-${k}`} /></div>
                  ))}
                </div>
              </>
            )}
            <label className="pc-row" style={{ gap: '0.5rem' }}><input type="checkbox" checked={form.makeDefault} onChange={(e) => setForm({ ...form, makeDefault: e.target.checked })} /> اجعلها الترويسة الافتراضية للمستندات الجديدة</label>
            {formErr && <p role="alert" className="pe-error" data-testid="lh-error">{formErr}</p>}
          </div>
        )}
      </Modal>
      <PdfDialog open={!!pdf} onClose={() => setPdf(null)} blob={pdf} title="صفحة اختبار الورق" fileName="test-page.pdf" note="اطبعها على الورق المطبوع مسبقًا بالحجم الفعلي (بدون تكبير أو تصغير)." />
      <ConfirmDialog open={!!del} onClose={() => setDel(null)} onConfirm={() => void remove()} danger title={`حذف ترويسة «${del?.name ?? ''}»؟`} message="الترويسة هتختفي من القائمة. المستندات التي صدرت بها قبل كده محفوظة كما هي." confirmLabel="نعم، احذفها" cancelLabel="لا، ابقِها" />
    </div>
  );
}
