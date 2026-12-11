interface LetterFormField {
  key: string;
  label: string;
  maxLength: number;
  required?: boolean;
  date?: boolean;
  multiline?: boolean;
  fromRequest?: 'title' | 'description';
}

interface LetterForm {
  key: string;
  title: string;
  text: string;
  fields: LetterFormField[];
}

const previousNumber: LetterFormField = { key: 'previousNumber', label: 'رقم الخطاب السابق', maxLength: 100, required: true };
const previousDate: LetterFormField = { key: 'previousDate', label: 'تاريخ الخطاب السابق', maxLength: 10, date: true };
const description = (key: string, label: string, fromRequest?: 'title' | 'description'): LetterFormField =>
  ({ key, label, maxLength: 1200, multiline: true, required: true, fromRequest });

export const BUILT_IN_FORMS: LetterForm[] = [
  { key: 'service', title: 'طلب خدمة', text: 'نرجو دراسة طلب الخدمة المقدّم واتخاذ اللازم.', fields: [
    description('service', 'الخدمة المطلوبة', 'title'), { key: 'location', label: 'مكان الخدمة', maxLength: 180 },
  ] },
  { key: 'complaint', title: 'إحالة شكوى', text: 'نحيل إليكم الشكوى للتحقق واتخاذ اللازم.', fields: [
    description('complaint', 'تفاصيل الشكوى', 'description'), { key: 'incidentDate', label: 'تاريخ الواقعة', maxLength: 10, date: true },
  ] },
  { key: 'recommendation', title: 'تزكية', text: 'نتشرف بعرض الطلب على سيادتكم للنظر فيه وفقًا للقواعد المعمول بها.', fields: [
    description('subject', 'موضوع التزكية', 'title'),
  ] },
  { key: 'follow-up', title: 'متابعة خطاب', text: 'بالإشارة إلى خطابنا السابق، نرجو إفادتنا بالإجراءات المتخذة.', fields: [
    previousNumber, previousDate, { key: 'question', label: 'نقطة المتابعة', maxLength: 500, multiline: true },
  ] },
  { key: 'urgent', title: 'استعجال رد', text: 'برجاء التكرم بسرعة موافاتنا بالرد على الطلب.', fields: [
    previousNumber, previousDate, description('reason', 'سبب الاستعجال'),
  ] },
  { key: 'referral', title: 'إحالة لجهة مختصة', text: 'نحيل إليكم الطلب للاختصاص، ونرجو إفادتنا بنتيجة الدراسة.', fields: [
    description('referral', 'موضوع الإحالة', 'title'), { key: 'department', label: 'الإدارة المختصة', maxLength: 180 },
  ] },
  { key: 'information', title: 'طلب إفادة', text: 'برجاء موافاتنا بإفادة مكتوبة بخصوص الموضوع التالي.', fields: [
    description('information', 'المعلومات المطلوبة'), { key: 'period', label: 'الفترة المطلوب الإفادة عنها', maxLength: 180 },
  ] },
];

export const letterForm = (id: unknown) => BUILT_IN_FORMS.find((form) => id === `builtin:${form.key}`);

export function validateLetterFields(form: LetterForm, value: unknown, complete: boolean) {
  const fields: Record<string, string> = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { error: 'بيانات حقول الخطاب غير صالحة', fields };
  const supplied = value as Record<string, unknown>;
  for (const field of form.fields) {
    const raw = Object.hasOwn(supplied, field.key) ? supplied[field.key] : '';
    if (typeof raw !== 'string' || raw.length > field.maxLength) return { error: `راجع طول حقل «${field.label}»`, fields };
    const text = raw.trim();
    if (complete && field.required && !text) return { error: `أدخل «${field.label}» قبل إصدار الخطاب`, fields };
    if (text && field.date) {
      const date = new Date(`${text}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== text) {
        return { error: `تاريخ «${field.label}» غير صحيح`, fields };
      }
    }
    fields[field.key] = text;
  }
  return { fields };
}

export function withLetterFields(body: string, form: LetterForm | undefined, values: Record<string, string>) {
  const lines = form?.fields.flatMap(({ key, label }) => values[key]?.trim() ? [`${label}: ${values[key].trim()}`] : []);
  return lines?.length ? `${body}\n\n${lines.join('\n')}` : body;
}
