// Development-only preview of the design system (open /#ui-kit on a dev server; not part of the production bundle — see App.tsx).
import { Archive, FileText, Users } from 'lucide-react';
import { useState } from 'react';
import { ThemeToggle } from '../context/ThemeContext';
import { Badge, Button, Card, CardHeader, Combobox, ConfirmDialog, DataTable, Drawer, EmptyState, Field, IconButton, Input, KpiCard, Modal, PageHeader, Select, Skeleton, SkeletonText, StatusBadge, TabPanel, Tabs, Textarea, statusMap, type Tone } from './index';

const demoRows = Array.from({ length: 137 }, (_, i) => ({ id: String(i + 1), name: `مواطن تجريبي ${i + 1}`, gov: ['المنوفية', 'الغربية', 'القاهرة'][i % 3], status: ['بيانات كاملة', 'قيد المراجعة', 'يحتاج استكمال بيانات'][i % 3] }));
const demoOptions = demoRows.map((r) => ({ value: r.id, label: r.name, hint: r.gov }));
const swatches = ['bg', 'surface', 'surface-2', 'raised', 'border', 'border-strong', 'text', 'muted', 'brand', 'brand-soft', 'accent', 'success', 'success-soft', 'warn', 'warn-soft', 'danger', 'danger-soft', 'info', 'info-soft', 'focus'];
const tones: Tone[] = ['neutral', 'brand', 'success', 'warn', 'danger', 'info'];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <section aria-labelledby={`kit-${title}`} className="mb-8"><h2 id={`kit-${title}`} className="mb-3 text-lg font-bold text-ui-text">{title}</h2>{children}</section>;
}

export default function UiKit() {
  const [tab, setTab] = useState<'a' | 'b' | 'c'>('a');
  const [modal, setModal] = useState(false); const [drawer, setDrawer] = useState(false); const [confirm, setConfirm] = useState(false); const [legacy, setLegacy] = useState(false);
  const [name, setName] = useState(''); const [busy, setBusy] = useState(false);
  const nameErr = name.length > 0 && name.length < 3 ? 'الاسم يجب ألا يقل عن 3 أحرف.' : undefined;
  return (
    <div dir="rtl" className="min-h-dvh bg-ui-bg p-4 text-ui-text sm:p-8" data-testid="ui-kit">
      <div className="mx-auto max-w-5xl">
        <PageHeader title="مكتبة واجهات POMS" description="معاينة أساس نظام التصميم (المرحلة 0) — للتطوير فقط." actions={<ThemeToggle />} />

        <Section title="الألوان">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-5">
            {swatches.map((s) => <div key={s} className="overflow-hidden rounded-ui-sm border border-ui-border"><div className="h-12" style={{ background: `var(--ui-${s})` }} /><div className="bg-ui-surface px-2 py-1 text-xs" dir="ltr">--ui-{s}</div></div>)}
          </div>
        </Section>

        <Section title="الخطوط والأرقام والاتجاه">
          <Card className="space-y-2 p-4">
            <p className="text-2xl font-extrabold">مكتب النائب محمد كليب</p>
            <p className="text-base">نص عادي بالعربية مع رقم قومي <bdi dir="ltr" className="font-mono-num">29001011234567</bdi> وهاتف <bdi dir="ltr" className="font-mono-num">01000123456</bdi> داخل الجملة دون تبديل ترتيب الأرقام.</p>
            <p className="text-sm text-ui-muted">نص ثانوي — تاريخ بالنمط الحالي: {new Date(2026, 11, 3).toLocaleDateString('ar-EG')} — أرقام لاتينية: 1234567890</p>
          </Card>
        </Section>

        <Section title="الأزرار">
          <div className="flex flex-wrap items-center gap-2">
            <Button>حفظ</Button><Button variant="secondary">إلغاء</Button><Button variant="ghost">تفاصيل</Button><Button variant="danger">حذف</Button><Button variant="accent">طباعة</Button>
            <Button loading={busy} onClick={() => { setBusy(true); setTimeout(() => setBusy(false), 1200); }}>جارٍ التحميل (اضغط)</Button><Button disabled>معطّل</Button>
            <Button size="sm">صغير</Button><Button size="lg">كبير</Button><IconButton label="مستخدمون"><Users className="size-4" /></IconButton>
          </div>
        </Section>

        <Section title="الحقول">
          <Card className="grid gap-4 p-4 sm:grid-cols-2">
            <Field label="الاسم الكامل" required error={nameErr} hint="كما في بطاقة الرقم القومي">{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} placeholder="اكتب الاسم" />}</Field>
            <Field label="الرقم القومي" hint="14 رقمًا">{(p) => <Input {...p} dir="ltr" inputMode="numeric" className="text-start" placeholder="00000000000000" />}</Field>
            <Field label="المحافظة">{(p) => <Select {...p}><option>المنوفية</option><option>الغربية</option><option>القاهرة</option></Select>}</Field>
            <Field label="ملاحظات">{(p) => <Textarea {...p} />}</Field>
          </Card>
        </Section>

        <Section title="الحالات والشارات">
          <div className="mb-3 flex flex-wrap gap-2">{tones.map((t) => <Badge key={t} tone={t}>{t}</Badge>)}</div>
          <div className="flex flex-wrap gap-2">{Object.keys(statusMap).slice(0, 14).map((s) => <StatusBadge key={s} status={s} />)}<StatusBadge status="حالة غير معروفة" /></div>
        </Section>

        <Section title="البطاقات والمؤشرات">
          <div className="grid gap-3 sm:grid-cols-3"><KpiCard label="المواطنون" value="1,284" hint="اليوم 12" tone="brand" icon={Users} /><KpiCard label="طلبات متأخرة" value="7" tone="danger" icon={FileText} /><KpiCard label="مستندات الأرشيف" value="3,402" tone="success" icon={Archive} /></div>
        </Section>

        <Section title="التبويبات">
          <p className="mb-3 text-sm text-ui-muted">جرّب مفاتيح الأسهم وHome وEnd.</p>
          <Tabs idBase="kit" label="أقسام تجريبية" value={tab} onChange={setTab} items={[{ id: 'a', label: 'الأول' }, { id: 'b', label: 'الثاني', badge: <Badge tone="info">3</Badge> }, { id: 'c', label: 'الثالث' }]} />
          {(['a', 'b', 'c'] as const).map((id) => <TabPanel key={id} base="kit" id={id} active={tab === id} className="py-4 text-sm">محتوى التبويب «{id}».</TabPanel>)}
        </Section>

        <Section title="النوافذ الحوارية">
          <p className="mb-3 text-sm text-ui-muted">جرّب Tab وEsc والنقر على الخلفية: التركيز يبقى داخل النافذة ويعود إلى الزر عند الإغلاق.</p>
          <div className="flex flex-wrap gap-2"><Button onClick={() => setModal(true)}>نافذة حوار</Button><Button variant="secondary" onClick={() => setDrawer(true)}>درج جانبي</Button><Button variant="danger" onClick={() => setConfirm(true)}>تأكيد حذف</Button><Button variant="ghost" onClick={() => setLegacy(true)} data-testid="open-legacy">نافذة قديمة (للتحقق من إصلاح الإتاحة)</Button></div>
          <Modal open={modal} onClose={() => setModal(false)} title="بيانات المواطن" description="مثال نافذة حوار بنموذج."
            footer={<><Button variant="secondary" onClick={() => setModal(false)}>إلغاء</Button><Button onClick={() => setModal(false)}>حفظ</Button></>}>
            <div className="grid gap-3"><Field label="الاسم">{(p) => <Input {...p} data-autofocus />}</Field><Field label="الهاتف">{(p) => <Input {...p} dir="ltr" className="text-start" />}</Field></div>
          </Modal>
          <Drawer open={drawer} onClose={() => setDrawer(false)} title="تفاصيل الطلب" description="درج يفتح من جهة النهاية."><SkeletonText lines={5} /></Drawer>
          <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={() => setConfirm(false)} danger title="حذف المستند؟" message="سيُنقل المستند إلى سلة المهملات ويمكن استرجاعه لاحقًا." confirmLabel="حذف" />
          {legacy && (
            <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4" data-testid="legacy-overlay">
              <div className="w-full max-w-sm rounded-xl bg-white p-5 text-slate-900" data-testid="legacy-panel">
                <div className="flex items-center justify-between"><h3 className="text-base font-bold">نافذة بالطريقة القديمة</h3><button type="button" aria-label="إغلاق" onClick={() => setLegacy(false)} className="p-1">✕</button></div>
                <input className="mt-3 w-full rounded border p-2" placeholder="حقل" /><button type="button" className="mt-3 rounded bg-slate-200 px-3 py-1" onClick={() => setLegacy(false)}>تم</button>
              </div>
            </div>
          )}
        </Section>

        <Section title="الجداول وقوائم الاختيار">
          <p className="mb-3 text-sm text-ui-muted">جدول بـ137 صفًا: ترقيم، فرز بالضغط على العنوان، تحديد صفوف، وأسهم لوحة المفاتيح بين الصفوف.</p>
          <Card className="overflow-hidden">
            <DataTable caption="مواطنون تجريبيون" rows={demoRows} rowKey={(r) => r.id} defaultPageSize={25} selectable selectionLabel={(r) => `تحديد ${r.name}`}
              columns={[{ id: 'n', header: 'الاسم', sort: (a, b) => a.name.localeCompare(b.name, 'ar'), cell: (r) => r.name }, { id: 'g', header: 'المحافظة', sort: (a, b) => a.gov.localeCompare(b.gov, 'ar'), cell: (r) => r.gov }, { id: 's', header: 'الحالة', cell: (r) => <StatusBadge status={r.status} /> }]} />
          </Card>
          <div className="mt-4 max-w-sm"><Field label="اختيار مواطن (بحث)">{(p) => <Combobox {...p} options={demoOptions} value="" onChange={() => {}} />}</Field></div>
        </Section>

        <Section title="التحميل والحالة الفارغة">
          <div className="grid gap-3 sm:grid-cols-2"><Card className="space-y-3 p-4"><Skeleton className="h-6 w-1/3" /><SkeletonText lines={4} /></Card><Card><CardHeader title="لا توجد نتائج" /><EmptyState icon={Archive} title="لا توجد مستندات" description="ابدأ برفع ملف أو استيراد مجلد." action={<Button size="sm">رفع ملفات</Button>} /></Card></div>
        </Section>
      </div>
    </div>
  );
}
