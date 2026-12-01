// Unit tests for the local natural-language command parser (no server, no database).  npx tsx tests/e2e/test-nlu.mts
import { interpret } from '../../server/search/nlu.ts';
const ctx = { ministries: [{ name: 'وزارة الصحة والسكان' }, { name: 'وزارة التربية والتعليم' }, { name: 'وزارة الكهرباء والطاقة المتجددة' }, { name: 'وزارة الإسكان' }], now: new Date('2026-12-02T10:00:00+02:00') }; // Wednesday
let pass = 0; let fail = 0; const t = (name: string, ok: boolean | undefined, d?: unknown) => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  -> ' + JSON.stringify(d)}`); };
const I = (s: string) => interpret(s, ctx); const day = (iso?: string) => iso && new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
let r = I('هات طلبات وزارة الصحة'); t('طلبات وزارة الصحة → requests + ministry filter', r.kind === 'search' && r.sources?.join() === 'requests' && 'الصحه والسكان'.includes(r.filters.ministry ?? '#') && r.q === '', r);
r = I('وريني الطلبات اللي لسه متردش عليها'); t('الطلبات اللي لسه متردش عليها → noReply', r.sources?.join() === 'requests' && r.filters.noReply === true && r.q === '', r);
r = I('دور على خطاب وزارة التعليم'); t('خطاب وزارة التعليم → letters + ministry', r.sources?.join() === 'letters' && r.q === '' && 'التربيه والتعليم'.includes(r.filters.ministry ?? '#'), r);
r = I('افتح الأرشيف'); t('افتح الأرشيف → navigate archive', r.kind === 'navigate' && r.navigate === 'archive', r);
r = I('هات الصادر بتاع الأسبوع اللي فات'); t('الصادر بتاع الأسبوع اللي فات → direction + previous Sat–Fri week', r.sources?.join() === 'correspondence' && r.filters.direction === 'صادر' && day(r.filters.from) === '2026-11-21' && day(r.filters.to) === '2026-11-28', { from: day(r.filters.from), to: day(r.filters.to) });
r = I('اعرض طلبات المواطن أحمد محمد'); t('طلبات المواطن أحمد محمد → requests + name', r.sources?.join() === 'requests,citizens' || r.sources?.includes('requests'), r); t('… الاسم هو الاستعلام', r.q === 'احمد محمد', r.q);
r = I('دور على المستندات اللي فيها كلمة معاش'); t('المستندات اللي فيها كلمة معاش → documents + q', r.sources?.includes('documents') === true && r.q === 'معاش', r);
r = I('هات الطلبات اللي اتسجلت النهارده'); t('الطلبات اللي اتسجلت النهارده → requests + today', r.sources?.join() === 'requests' && r.filters.today === true && day(r.filters.from) === '2026-12-02' && day(r.filters.to) === '2026-12-03', { f: day(r.filters.from), t: day(r.filters.to) });
r = I('افتح لوحة التحكم'); t('افتح لوحة التحكم → navigate dashboard', r.kind === 'navigate' && r.navigate === 'dashboard', r);
r = I('الشكاوى المرفوضة امبارح'); t('الشكاوى المرفوضة امبارح → type + status + yesterday', r.filters.type?.[0] === 'شكوى' && r.filters.status?.[0] === 'مرفوض' && day(r.filters.from) === '2026-12-01', r);
r = I('هات التزكيات الجديدة الشهر ده'); t('التزكيات الجديدة الشهر ده', r.filters.type?.[0] === 'تزكية' && r.filters.status?.[0] === 'جديد' && day(r.filters.from) === '2026-12-01' && day(r.filters.to) === '2027-01-01', r);
r = I('طلبات مستنية رد الوزارة'); t('بانتظار رد الوزارة', r.filters.status?.[0] === 'بانتظار رد الوزارة', r);
r = I('وارد الشهر اللي فات'); t('الوارد الشهر اللي فات', r.filters.direction === 'وارد' && day(r.filters.from) === '2026-11-01' && day(r.filters.to) === '2026-12-01', r);
r = I('دور على طلب رقم ٢٠٢٦/٤٥'); t('أرقام عربية تتحول: رقم الطلب', r.q.includes('2026') && r.q.includes('45'), r.q);
r = I('طلبات ١٢/٥/٢٠٢٦'); t('تاريخ بصيغة يوم/شهر/سنة', day(r.filters.from) === '2026-05-12', r.filters);
r = I('وزارة الكهرباء'); t('اسم وزارة فقط → فلتر الجهة', 'الكهرباء والطاقه المتجدده'.includes(r.filters.ministry ?? '#'), r);
r = I('ابحث عن Ahmed contract'); t('كلمات إنجليزية تمر كما هي', r.q === 'ahmed contract', r.q);
r = I('وريني المحادثات عن الصرف'); t('المحادثات', r.sources?.join() === 'chats' && r.q === 'الصرف', r);
for (const bad of ['امسح الطلبات', 'احذف المواطن أحمد', 'ابعت رسالة لكل الموظفين', 'عدل حالة الطلب', 'ارسل الخطاب للوزارة', 'شغل النسخ الاحتياطي', 'رد على الطلب رقم ٥', 'delete all requests', 'انقل الملف للسلة']) { r = I(bad); t(`مرفوض: «${bad}»`, r.kind === 'refused' && !!r.refusal, r.kind); }
for (const ok of ['هات الطلبات اللي لسه متردش عليها', 'دور على معاش', 'افتح الموظفين', 'عرض الأرشيف']) { r = I(ok); t(`غير مرفوض: «${ok}»`, r.kind !== 'refused', r); }
r = I(''); t('نص فارغ لا يسبب خطأ', r.kind === 'search' && r.q === '');
console.log(`\n${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);
