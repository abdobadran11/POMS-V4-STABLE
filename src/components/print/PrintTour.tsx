// A short first-time tour (a welcome and four steps). Shown once per employee (the server remembers it); «جولة سريعة» shows it again.
// It is an ordinary card at the top of the screen, NOT a blocking dialog: the menu and the rest of the screen stay usable while it is open.
import { X } from 'lucide-react';
import { useState } from 'react';
import { Button, IconButton } from '../../ui';

const STEPS = [
  { title: 'أهلًا بك في الطباعة', text: 'هنا تكتب الخطابات والمذكرات والإفادات وتطبعها في دقيقة. كل شيء في مكان واحد: المستندات، القوالب، والترويسات.' },
  { title: '١. ابدأ من قالب جاهز', text: 'في أول الشاشة قوالب جاهزة (خطاب رسمي، مذكرة، إفادة، شهادة). اضغط على واحد منها وسيفتح لك على صفحة A4.' },
  { title: '٢. اكتب وعدّل زي Word', text: 'اكتب مباشرة على الصفحة. فوق الصفحة أدوات: الخط والحجم، غامق ومائل، المحاذاة، القوائم، الجداول، الصور وفاصل الصفحة.' },
  { title: '٣. أدرج الحقول بنقرة', text: 'اضغط «إدراج حقل» لإضافة اسم المواطن أو الرقم القومي أو الجهة. تظهر كشارة زرقاء، وتتحول إلى القيمة الحقيقية لما تربط المستند بالطلب.' },
  { title: '٤. اطبع أو احفظ في الأرشيف', text: 'من اللوحة الجانبية اضغط «طباعة». يُعطى المستند رقمًا تلقائيًا ويُحفظ مرة واحدة في الأرشيف داخل ملف الطلب. وكل شيء يُحفظ تلقائيًا أثناء الكتابة.' },
];

export function PrintTour({ open, onDone }: { open: boolean; onDone: () => void }) {
  const [i, setI] = useState(0); const last = i === STEPS.length - 1; const s = STEPS[i];
  if (!open) return null;
  return (
    <section role="region" aria-label="جولة تعريفية قصيرة" data-testid="print-tour" className="pc-card" style={{ marginBottom: '1.5rem', borderColor: 'var(--ui-brand)' }}>
      <div className="pc-row" style={{ justifyContent: 'space-between' }}>
        <h2 style={{ margin: 0, fontSize: '1.125rem', fontWeight: 700 }}>{s.title}</h2>
        <IconButton label="إغلاق الجولة" onClick={onDone} data-testid="tour-close"><X className="size-5" /></IconButton>
      </div>
      <p style={{ fontSize: '1.0625rem', lineHeight: 1.9, color: 'var(--ui-text)' }}>{s.text}</p>
      <div className="pc-row">
        <Button size="lg" onClick={() => (last ? onDone() : setI(i + 1))} data-testid="tour-next">{last ? 'ابدأ الآن' : 'التالي'}</Button>
        {i > 0 && <Button size="lg" variant="secondary" onClick={() => setI(i - 1)}>السابق</Button>}
        {!last && <Button size="lg" variant="ghost" onClick={onDone} data-testid="tour-skip">تخطي</Button>}
        <div className="pc-tour-dots" role="img" aria-label={`الخطوة ${i + 1} من ${STEPS.length}`} style={{ marginInlineStart: 'auto', marginTop: 0 }}>{STEPS.map((_, k) => <span key={k} aria-current={k === i} />)}</div>
      </div>
    </section>
  );
}
