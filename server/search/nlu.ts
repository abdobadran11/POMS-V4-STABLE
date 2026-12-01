// Natural-language (Arabic / Egyptian dialect + English words) command understanding with LOCAL RULES only: no language model, no network.
// Voice and text commands are limited to searching, viewing, navigating and filtering. Anything that would change data, send messages or run
// system actions is refused here, on the server, whatever the client sends.
import { normalizeArabic } from '../dms/store.ts';
import type { SearchFilters } from './engine.ts';

export interface Interpretation {
  kind: 'search' | 'navigate' | 'refused'; text: string; q: string; sources?: string[]; filters: SearchFilters; navigate?: string; label: string; explain: string[]; refusal?: string;
}
export interface NluContext { ministries: { name: string }[]; now?: Date }
const TZ = 'Africa/Cairo';
const REFUSE = /(^| )(احذف|امسح|اشطب|شيل|ازل|الغي|عدل|غير|بدل|ابعت|ارسل|بعت|انشئ|اضف|ضيف|نفذ|شغل|وقف|اقفل|اطفي|اكتب|حول|انقل|اعمل|ارفع|نزل|سجل لي|اعتمد|وافق|ارفض|اغلق)( |$)|(^| )رد (على|علي)|(^| )(delete|remove|send|edit|update|create|run|execute)( |$)/;
const NAV: [RegExp, string, string][] = [
  [/لوحه (التحكم|القياده)|الرئيسيه|dashboard/, 'dashboard', 'لوحة التحكم'], [/(ال)?مواطنين|المواطنون/, 'citizens', 'المواطنون'], [/(ال)?طلبات|الشكاوي|التزكيات/, 'requests', 'الطلبات'],
  [/(ال)?وزارات|الجهات/, 'ministries', 'الوزارات والجهات'], [/(ال)?ارشيف|المستندات|الملفات/, 'archive', 'الأرشيف'], [/(ال)?خطابات|الطباعه/, 'letters', 'الخطابات'],
  [/(ال)?موظفين|الامانات|الاداء/, 'employees', 'الموظفون'], [/(ال)?تقارير/, 'reports', 'التقارير'], [/(ال)?دردشه|المحادثات|الماسنجر/, 'messenger', 'الدردشة'],
  [/(ال)?واتساب/, 'whatsapp', 'واتساب'], [/(ال)?اعدادات|سجل التدقيق/, 'settings', 'الإعدادات'], [/(ال)?سله|المحذوفات|المهملات/, 'trash', 'سلة المحذوفات'],
];
const STATUS: [RegExp, string][] = [[/(^| )جديد(ه|ة)?( |$)|الجديده|الجديدة/, 'جديد'], [/قيد المراجعه/, 'قيد المراجعة'], [/قيد التنفيذ/, 'قيد التنفيذ'], [/(بانتظار|مستني(ه)?|منتظر(ه)?) رد (ال)?وزاره/, 'بانتظار رد الوزارة'],
  [/المكتمل(ه|ة)?|اللي (خلصت|اتنفذت|اكتملت)|المنجزه/, 'مكتمل'], [/المرفوض(ه|ة)?|اللي اترفضت/, 'مرفوض'], [/تحتاج استكمال|يحتاج استكمال|ناقص(ه)? بيانات/, 'يحتاج استكمال بيانات'], [/المؤجل(ه|ة)?|اللي اتاجلت/, 'مؤجل']];
const FILLER = new Set(normalizeArabic('هات هاتلي وريني ورني اعرض اعرضلي اعرضلى دور على علي ابحث عن عاوز عايز اريد ممكن لو سمحت من فضلك بتاع بتاعه بتاعت اللي الي اللى التي الذي كل كلمه كلمة فيها فيه بتاعة').split(' '));
const DIGITS = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));

// ------------------------------------------------------------------------------------------------ dates (Cairo time)
const parts = (d: Date) => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' }).formatToParts(d).map((p) => [p.type, p.value]));
/** UTC instant of 00:00 Cairo time on the given calendar day. */
function cairoMidnight(y: number, m: number, day: number): Date {
  const guess = new Date(Date.UTC(y, m - 1, day, 0, 0, 0)); const off = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'longOffset' }).formatToParts(new Date(guess.getTime() + 12 * 3600e3)).find((p) => p.type === 'timeZoneName')!.value;
  const mm = /GMT([+-])(\d{2}):?(\d{2})?/.exec(off); const mins = mm ? (mm[1] === '-' ? -1 : 1) * (Number(mm[2]) * 60 + Number(mm[3] ?? 0)) : 0; return new Date(guess.getTime() - mins * 60000);
}
const dayStart = (d: Date) => { const p = parts(d); return cairoMidnight(Number(p.year), Number(p.month), Number(p.day)); };
const addDays = (d: Date, n: number) => dayStart(new Date(d.getTime() + n * 86400e3 + 6 * 3600e3));
export function dateRange(t: string, now: Date): { from: Date; to: Date; label: string } | null {
  const today = dayStart(now); const fmt = (d: Date) => new Intl.DateTimeFormat('ar-EG', { timeZone: TZ, day: 'numeric', month: 'long', year: 'numeric' }).format(d);
  const p = parts(now); const wd = ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'].indexOf(p.weekday); // Egyptian week starts on Saturday
  if (/النهارده|النهارض|اليوم|انهارده/.test(t)) return { from: today, to: addDays(today, 1), label: `اليوم (${fmt(today)})` };
  if (/امبارح|الامس|أمس/.test(t)) return { from: addDays(today, -1), to: today, label: `أمس (${fmt(addDays(today, -1))})` };
  if (/الاسبوع (اللي|الي|اللى) فات|الاسبوع الماضي|الاسبوع السابق/.test(t)) { const thisWeek = addDays(today, -wd); const prev = addDays(thisWeek, -7); return { from: prev, to: thisWeek, label: `الأسبوع الماضي (${fmt(prev)} – ${fmt(addDays(thisWeek, -1))})` }; }
  if (/الاسبوع (ده|دا|هذا|الحالي)/.test(t)) { const w = addDays(today, -wd); return { from: w, to: addDays(w, 7), label: `هذا الأسبوع (من ${fmt(w)})` }; }
  if (/الشهر (اللي|الي|اللى) فات|الشهر الماضي/.test(t)) { const y = Number(p.year); const m = Number(p.month); const from = m === 1 ? cairoMidnight(y - 1, 12, 1) : cairoMidnight(y, m - 1, 1); return { from, to: cairoMidnight(y, m, 1), label: `الشهر الماضي (${fmt(from)} – ${fmt(addDays(cairoMidnight(y, m, 1), -1))})` }; }
  if (/الشهر (ده|دا|هذا|الحالي)/.test(t)) { const y = Number(p.year); const m = Number(p.month); const from = cairoMidnight(y, m, 1); return { from, to: m === 12 ? cairoMidnight(y + 1, 1, 1) : cairoMidnight(y, m + 1, 1), label: `هذا الشهر (من ${fmt(from)})` }; }
  if (/(السنه|السنة|العام) (دي|دي|هذه|الحاليه|دى)/.test(t)) { const y = Number(p.year); return { from: cairoMidnight(y, 1, 1), to: cairoMidnight(y + 1, 1, 1), label: `سنة ${y}` }; }
  const m1 = /(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(t) ?? null; const m2 = /(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(t) ?? null;
  const ymd = m1 ? [Number(m1[1]), Number(m1[2]), Number(m1[3])] : m2 ? [Number(m2[3]), Number(m2[2]), Number(m2[1])] : null;
  if (ymd && ymd[1] >= 1 && ymd[1] <= 12 && ymd[2] >= 1 && ymd[2] <= 31) { const from = cairoMidnight(ymd[0], ymd[1], ymd[2]); return { from, to: addDays(from, 1), label: fmt(from) }; }
  return null;
}
const DATE_PHRASES = /النهارده|النهارض|انهارده|اليوم|امبارح|الامس|الاسبوع (اللي|الي|اللى) فات|الاسبوع الماضي|الاسبوع السابق|الاسبوع (ده|دا|هذا|الحالي)|الشهر (اللي|الي|اللى) فات|الشهر الماضي|الشهر (ده|دا|هذا|الحالي)|(السنه|السنة|العام) (دي|هذه|الحاليه|دى)|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4}/g;

export function interpret(raw: string, ctx: NluContext): Interpretation {
  const text = String(raw ?? '').slice(0, 300); const now = ctx.now ?? new Date();
  let t = normalizeArabic(DIGITS(text)).replace(/[؟?!.,،؛:"'«»()]/g, ' ').replace(/\s+/g, ' ').trim(); const explain: string[] = []; const filters: SearchFilters = {};
  if (!t) return { kind: 'search', text, q: '', filters, label: 'اكتب أو قل ما تبحث عنه', explain };
  if (REFUSE.test(` ${t} `)) return { kind: 'refused', text, q: '', filters, label: 'الأوامر الصوتية والنصية للبحث والعرض والتنقل فقط', explain, refusal: 'لا يمكن تنفيذ أوامر الحذف أو التعديل أو الإرسال أو أوامر النظام بالصوت أو من شريط البحث. استخدم الشاشة المخصصة لذلك.' };
  // navigation: "افتح الأرشيف" / "روح لوحة التحكم" / "وديني على الموظفين"
  const nav = /^(افتح|افتحلي|روح|روح ل|وديني|وديني ل|خدني|اذهب|انتقل|open|go to)( على| الى| إلى| ل(?=ال))? ?(.*)$/.exec(t);
  if (nav) { const target = nav[3].trim(); for (const [re, section, label] of NAV) if (re.test(target) && target.split(' ').length <= 4) return { kind: 'navigate', text, q: '', filters, navigate: section, label: `فتح ${label}`, explain: [`الانتقال إلى ${label}`] }; }
  if (/^(افتح|روح|وديني)/.test(t)) t = t.replace(/^(افتح|افتحلي|روح|وديني|خدني)( على| الى| ل)? ?/, '');
  // dates
  const dr = dateRange(t, now); if (dr) { filters.from = dr.from.toISOString(); filters.to = dr.to.toISOString(); explain.push(`التاريخ: ${dr.label}`); if (/النهارده|اليوم|انهارده/.test(t)) filters.today = true; t = t.replace(DATE_PHRASES, ' '); }
  // statuses
  for (const [re, st] of STATUS) if (re.test(t)) { (filters.status ??= []).push(st); explain.push(`الحالة: ${st}`); t = t.replace(re, ' '); }
  if (/(لسه|لسة|لم|ما) ?(متردش|يرد|ترد|ردت|اتردش|مردودش|يتم الرد)( عليها| عليه)?|(بدون|من غير) رد|متردش عليها/.test(t) || /لسه متردش/.test(t)) { filters.noReply = true; explain.push('لم يُرد عليها بعد'); t = t.replace(/(لسه|لسة|لم|ما)? ?(متردش|مردودش|اتردش|يرد|ترد|ردت)( عليها| عليه)?|(بدون|من غير) رد|يتم الرد|عليها|عليه/g, ' '); }
  if (/(اللي|الي|اللى)? ?(اتسجلت|اتضافت|اتعملت|اتقدمت|وصلت)/.test(t)) t = t.replace(/(اللي|الي|اللى)? ?(اتسجلت|اتضافت|اتعملت|اتقدمت|وصلت)/g, ' ');
  // ministries (longest name first); "وزارة الصحة" or just the bare name when preceded by وزارة/جهة/هيئة
  const mins = ctx.ministries.map((m) => ({ full: normalizeArabic(m.name), short: normalizeArabic(m.name).replace(/^(وزاره|هيئه|محافظه|الهيئه|مصلحه|جهاز)\s+/, '') })).sort((a, b) => b.full.length - a.full.length);
  const hit = mins.find((m) => m.short.length >= 3 && new RegExp(`(^| )(وزاره |هيئه |محافظه |جهه |جهة |مصلحه )?${m.short.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`).test(t) && /(وزاره|هيئه|محافظه|جهه|جهة|مصلحه)/.test(t));
  if (hit) { filters.ministry = hit.short; explain.push(`الجهة: ${hit.short}`); t = t.replace(new RegExp(`(وزاره|هيئه|محافظه|جهه|جهة|مصلحه)? ?${hit.short.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), ' '); }
  else { const mm = /(?:وزاره|هيئه|محافظه) (\S+(?: \S+)?)/.exec(t); if (mm) { filters.ministry = mm[1].split(' ')[0]; explain.push(`الجهة: ${filters.ministry}`); t = t.replace(mm[0], ' '); } }
  // section words → sources and type/direction filters
  let sources: string[] | undefined; const has = (re: RegExp) => re.test(t); const strip = (re: RegExp) => { t = t.replace(re, ' '); };
  if (has(/(^| )(ال)?صادر( |$)|الصادره/)) { filters.direction = 'صادر'; sources = ['correspondence']; explain.push('الصادر'); strip(/(^| )(ال)?صادر( |$)|الصادره/); }
  else if (has(/(^| )(ال)?وارد( |$)|الوارده/)) { filters.direction = 'وارد'; sources = ['correspondence']; explain.push('الوارد'); strip(/(^| )(ال)?وارد( |$)|الوارده/); }
  else if (has(/(ال)?شكاوي|(ال)?شكوي/)) { filters.type = ['شكوى']; sources = ['requests']; explain.push('الشكاوى'); strip(/(ال)?شكاوي|(ال)?شكوي/); }
  else if (has(/(ال)?تزكيات?|(ال)?تزكيه/)) { filters.type = ['تزكية']; sources = ['requests']; explain.push('التزكيات'); strip(/(ال)?تزكيات?|(ال)?تزكيه/); }
  else if (has(/(^| )(ال)?طلبات?( |$)|(^| )(ال)?طلب( |$)/)) { sources = ['requests']; explain.push('الطلبات'); strip(/(^| )(ال)?طلبات?( |$)|(^| )(ال)?طلب( |$)/); }
  else if (has(/(ال)?خطابات?|(ال)?خطاب/)) { sources = ['letters']; explain.push('الخطابات'); strip(/(ال)?خطابات?|(ال)?خطاب/); }
  else if (has(/(ال)?مستندات|(ال)?ملفات|(ال)?مستند|(ال)?وثايق|(ال)?وثائق/)) { sources = ['documents', 'folders', 'archive_legacy']; explain.push('مستندات الأرشيف'); strip(/(ال)?مستندات|(ال)?ملفات|(ال)?مستند|(ال)?وثايق|(ال)?وثائق/); }
  else if (has(/(ال)?موظفين|(ال)?موظف/)) { sources = ['employees']; explain.push('الموظفون'); strip(/(ال)?موظفين|(ال)?موظف/); }
  else if (has(/(ال)?وزارات|(ال)?جهات/)) { sources = ['ministries']; explain.push('الوزارات والجهات'); strip(/(ال)?وزارات|(ال)?جهات/); }
  else if (has(/(ال)?محادثات|(ال)?رسايل|(ال)?رسائل/)) { sources = ['chats']; explain.push('المحادثات'); strip(/(ال)?محادثات|(ال)?رسايل|(ال)?رسائل/); }
  else if (has(/(ال)?اشعارات|(ال)?مهام/)) { sources = ['notifications']; explain.push('الإشعارات والمهام'); strip(/(ال)?اشعارات|(ال)?مهام/); }
  else if (has(/(ال)?ارشيف/)) { sources = ['documents', 'folders', 'archive_legacy']; explain.push('الأرشيف'); strip(/(ال)?ارشيف/); }
  // a named citizen: "المواطن أحمد محمد" (keeps requests when the sentence also asked for requests)
  const cit = /(?:^| )(?:ال)?مواطن(?:ه)? (.+)$/.exec(t) ?? /(?:^| )(?:ال)?مواطنين? (.+)$/.exec(t);
  if (cit) { t = cit[1]; explain.push(`المواطن: ${cit[1]}`); sources ??= ['citizens', 'requests']; }
  const q = t.split(' ').filter((w) => w && !FILLER.has(w) && !/^(ال)?(من|في|على|عن|ب|ل)$/.test(w)).join(' ').trim();
  if (q) explain.push(`الكلمات: ${q}`);
  const browse = !q && (filters.from || filters.status || filters.noReply || filters.direction || filters.type || filters.ministry || sources);
  return { kind: 'search', text, q, sources, filters, label: explain.length ? explain.join(' · ') : 'بحث', explain: browse ? ['عرض بالفلاتر'].concat(explain) : explain };
}
