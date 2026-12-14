// Ready-made templates of the print centre (code, not database rows: they can never be edited or deleted; «copy» makes an editable template of one's own).
import type { PMark, PNode } from './printDoc.ts';

const text = (t: string, marks?: PMark[]): PNode => ({ type: 'text', text: t, ...(marks ? { marks } : {}) });
const field = (key: string, marks?: PMark[]): PNode => ({ type: 'field', attrs: { key }, ...(marks ? { marks } : {}) });
const B: PMark[] = [{ type: 'bold' }];
const size = (pt: number, bold = false): PMark[] => [...(bold ? B : []), { type: 'textStyle', attrs: { fontSize: `${pt}pt` } }];
const para = (content: PNode[], align?: 'left' | 'right' | 'center' | 'justify'): PNode => ({ type: 'paragraph', ...(align ? { attrs: { textAlign: align } } : {}), ...(content.length ? { content } : {}) });
const blank = (): PNode => para([]);
const cell = (content: PNode[], header = false): PNode => ({ type: header ? 'tableHeader' : 'tableCell', content: [para(content)] });
const row = (...cells: PNode[]): PNode => ({ type: 'tableRow', content: cells });
const doc = (...content: PNode[]): PNode => ({ type: 'doc', content });

export interface BuiltInTemplate { id: string; name: string; description: string; category: 'letter' | 'memo' | 'statement' | 'certificate'; content: PNode }

export const BUILT_IN_TEMPLATES: BuiltInTemplate[] = [
  {
    id: 'built-in:official-letter', name: 'خطاب رسمي', description: 'خطاب موجّه لجهة حكومية بشأن طلب مواطن', category: 'letter',
    content: doc(
      para([text('الرقم المرجعي: '), field('reference'), text('    التاريخ: '), field('date')]),
      blank(),
      para([text('السيد الأستاذ / ', B), field('ministry_name', B)]),
      para([text('تحية طيبة وبعد،،،')]),
      blank(),
      para([text('نتشرف بإحالة طلب المواطن / '), field('citizen_name', B), text('، الرقم القومي ('), field('national_id'), text(')، المقيد بمكتبنا برقم ('), field('request_number'), text(') بتاريخ '), field('request_date'), text(' بشأن: '), field('request_title'), text('.')], 'justify'),
      para([text('برجاء التفضل بالنظر واتخاذ اللازم نحو دراسة الطلب وإفادتنا بما تم في هذا الشأن.')], 'justify'),
      blank(),
      para([text('وتفضلوا بقبول فائق الاحترام والتقدير،،،')], 'center'),
      blank(),
      para([field('employee_name', B)], 'left'),
      para([field('employee_title')], 'left'),
    ),
  },
  {
    id: 'built-in:memo', name: 'مذكرة', description: 'مذكرة داخلية بين موظفين أو أقسام', category: 'memo',
    content: doc(
      para([text('مذكرة', size(24, true))], 'center'),
      blank(),
      { type: 'table', content: [
        row(cell([text('من', B)], true), cell([field('employee_name')])),
        row(cell([text('إلى', B)], true), cell([text('............................')])),
        row(cell([text('التاريخ', B)], true), cell([field('date')])),
        row(cell([text('الرقم المرجعي', B)], true), cell([field('reference')])),
        row(cell([text('الموضوع', B)], true), cell([field('request_title')])),
      ] },
      blank(),
      para([text('نفيد سيادتكم بأن ')], 'justify'),
      para([text('............................................................................................')], 'justify'),
      blank(),
      para([text('وتفضلوا بقبول الاحترام،،،')], 'center'),
      para([field('employee_name', B)], 'left'),
    ),
  },
  {
    id: 'built-in:statement', name: 'إفادة', description: 'إفادة بأن مواطنًا قدّم طلبًا أو يُتابَع أمره بالمكتب', category: 'statement',
    content: doc(
      para([field('office_name', size(18, true))], 'center'),
      blank(),
      para([text('إفادة', size(26, true))], 'center'),
      blank(),
      para([text('تفيد '), field('office_name'), text(' بأن المواطن / '), field('citizen_name', B), text('، الرقم القومي ('), field('national_id'), text(')، قد تقدّم إلى المكتب بطلب برقم ('), field('request_number'), text(') بتاريخ '), field('request_date'), text(' بشأن: '), field('request_title'), text('.')], 'justify'),
      para([text('وقد حُرّرت هذه الإفادة بناءً على طلبه لتقديمها لمن يهمه الأمر، دون أدنى مسؤولية على المكتب.')], 'justify'),
      blank(),
      para([text('التاريخ: '), field('date'), text('    الرقم المرجعي: '), field('reference')]),
      blank(),
      para([field('employee_name', B)], 'left'),
      para([field('employee_title')], 'left'),
    ),
  },
  {
    id: 'built-in:certificate', name: 'شهادة', description: 'شهادة أو إشادة بصفحة نظيفة وعنوان كبير', category: 'certificate',
    content: doc(
      para([field('office_name', size(20, true))], 'center'),
      blank(),
      para([text('شهادة', size(40, true))], 'center'),
      blank(),
      para([text('تشهد '), field('office_name'), text(' بأن السيد / ')], 'center'),
      para([field('citizen_name', size(24, true))], 'center'),
      para([text('الرقم القومي ('), field('national_id'), text(')')], 'center'),
      blank(),
      para([text('قد ....................................................................')], 'center'),
      blank(),
      para([text('وهذه شهادة منا بذلك.')], 'center'),
      blank(),
      para([text('التاريخ: '), field('date')], 'center'),
      para([field('employee_name', B)], 'center'),
      para([field('employee_title')], 'center'),
    ),
  },
];
export const builtInTemplate = (id: string) => BUILT_IN_TEMPLATES.find((t) => t.id === id);
