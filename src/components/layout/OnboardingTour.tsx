import { CircleHelp, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { Button, Modal } from '../../ui';

export const OPEN_TOUR_EVENT = 'poms:open-tour';
const STEPS: { title: string; text: string }[] = [
  { title: 'القائمة على اليمين', text: 'منها تفتح الرئيسية والوارد والصادر والمواطنين والأرشيف. كل ما لا تجده فيها ستجده في «المزيد».' },
  { title: 'تسجيل ورقة جديدة', text: 'في الرئيسية اضغط «ملف وارد جديد» أو «ملف صادر جديد». اختر الجهة والمواطن واكتب الموضوع ثم احفظ.' },
  { title: 'البحث السريع', text: 'اكتب اسم المواطن أو رقمه القومي أو رقم الطلب في شريط البحث أعلى الصفحة، وستظهر النتيجة فورًا.' },
  { title: 'عندما تحتاج مساعدة', text: 'اضغط «مساعدة» أسفل القائمة لتعيد هذه الجولة في أي وقت. لا تخف من الضغط؛ لا يُحذف شيء دون أن نسألك أولًا.' },
];
const key = (uid: string) => `poms_tour_${uid}`;
const done = (uid: string) => { try { return localStorage.getItem(key(uid)) === 'done'; } catch { return false; } };
const markDone = (uid: string) => { try { localStorage.setItem(key(uid), 'done'); } catch { /* shown again next time */ } };

/** Home-screen card for someone who has never taken the tour (not a pop-up: it never blocks work). «ابدأ الجولة» opens the four steps; «تخطي» hides it for good. */
export function TourBanner() {
  const { employee } = useAuth(); const [hidden, setHidden] = useState(() => (employee ? done(employee.uid) : true));
  if (!employee || hidden) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-ui-md border border-ui-border bg-ui-brand-soft p-4" data-testid="tour-banner" role="region" aria-label="جولة تعريفية">
      <CircleHelp className="size-6 shrink-0 text-ui-link" aria-hidden="true" />
      <p className="min-w-0 flex-1 text-base font-semibold">أول مرة تستعمل البرنامج؟ جولة قصيرة من أربع خطوات تشرح لك كل شيء.</p>
      <Button size="lg" data-testid="tour-start" onClick={() => window.dispatchEvent(new Event(OPEN_TOUR_EVENT))}>ابدأ الجولة</Button>
      <Button size="lg" variant="ghost" data-testid="tour-skip" icon={<X className="size-4" aria-hidden="true" />} onClick={() => { markDone(employee.uid); setHidden(true); }}>تخطي</Button>
    </div>
  );
}

/** The four steps (also opened by «مساعدة» in the menu). Finishing or skipping remembers it for this account on this computer. */
export function TourDialog() {
  const { employee } = useAuth(); const [open, setOpen] = useState(false); const [i, setI] = useState(0);
  useEffect(() => { const on = () => { setI(0); setOpen(true); }; window.addEventListener(OPEN_TOUR_EVENT, on); return () => window.removeEventListener(OPEN_TOUR_EVENT, on); }, []);
  const close = () => { if (employee) markDone(employee.uid); setOpen(false); };
  const last = i === STEPS.length - 1; const s = STEPS[i];
  return (
    <Modal open={open} onClose={close} title={`الجولة — الخطوة ${i + 1} من ${STEPS.length}`} testId="tour-dialog" dismissOnBackdrop={false}
      footer={<><Button variant="ghost" size="lg" onClick={close}>تخطي</Button>{i > 0 && <Button variant="secondary" size="lg" onClick={() => setI(i - 1)}>السابق</Button>}<Button size="lg" data-testid="tour-next" onClick={() => (last ? close() : setI(i + 1))}>{last ? 'تم' : 'التالي'}</Button></>}>
      <h3 className="mb-2 text-lg font-extrabold">{s.title}</h3>
      <p className="text-base leading-8">{s.text}</p>
    </Modal>
  );
}
