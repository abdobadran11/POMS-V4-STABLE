// The print centre's document: a ProseMirror (TipTap) JSON tree. This file is shared by the browser (editor, Word export) and the server (sanitiser, numbering, field replacement, PDF layout),
// so both sides agree on exactly what a document may contain. The server NEVER stores or renders raw HTML: only the node / mark types below, with whitelisted attributes (XSS-proof by construction).

export interface PMark { type: string; attrs?: Record<string, unknown> }
export interface PNode { type: string; attrs?: Record<string, unknown>; content?: PNode[]; marks?: PMark[]; text?: string }

// ---------------------------------------------------------------------------------------------- page, fonts
/** A4, millimetres. The editor page and the PDF use the same margins. */
export const PAGE = { widthMm: 210, heightMm: 297, marginTopMm: 25, marginBottomMm: 22, marginSideMm: 22 } as const;
export const FONT_FAMILIES = [
  { id: 'Cairo', label: 'كايرو (الأساسي)' },
  { id: 'PomsDejaVu', label: 'ديجافو سانس' },
] as const;
export const DEFAULT_FONT = 'Cairo';
export const FONT_SIZES = [10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40] as const;
export const DEFAULT_FONT_SIZE = 14;
const FONT_IDS: readonly string[] = FONT_FAMILIES.map((f) => f.id);

// ---------------------------------------------------------------------------------------------- fields
export interface FieldDef { key: string; label: string; group: string }
export const FIELD_DEFS: readonly FieldDef[] = [
  { key: 'citizen_name', label: 'اسم المواطن', group: 'المواطن' },
  { key: 'national_id', label: 'الرقم القومي', group: 'المواطن' },
  { key: 'citizen_phone', label: 'هاتف المواطن', group: 'المواطن' },
  { key: 'file_number', label: 'رقم الملف', group: 'المواطن' },
  { key: 'ministry_name', label: 'الجهة', group: 'الجهة' },
  { key: 'request_number', label: 'رقم الطلب', group: 'الطلب' },
  { key: 'request_title', label: 'موضوع الطلب', group: 'الطلب' },
  { key: 'request_date', label: 'تاريخ الطلب', group: 'الطلب' },
  { key: 'date', label: 'التاريخ', group: 'المستند' },
  { key: 'reference', label: 'الرقم المرجعي', group: 'المستند' },
  { key: 'employee_name', label: 'الموظف', group: 'المستند' },
  { key: 'employee_title', label: 'وظيفة الموظف', group: 'المستند' },
  { key: 'office_name', label: 'اسم المكتب', group: 'المستند' },
];
export const FIELD_KEYS: readonly string[] = FIELD_DEFS.map((f) => f.key);
export const fieldLabel = (key: string) => FIELD_DEFS.find((f) => f.key === key)?.label ?? key;
export type FieldValues = Partial<Record<string, string>>;

// ---------------------------------------------------------------------------------------------- limits
export const LIMITS = { maxNodes: 20000, maxDepth: 12, maxChars: 200_000, maxImageBytes: 1_500_000, maxImagesBytes: 6_000_000, maxImages: 12, maxTableCells: 2000 } as const;

// ---------------------------------------------------------------------------------------------- sanitiser
const BLOCKS = ['paragraph', 'heading', 'bulletList', 'orderedList', 'table', 'image', 'pageBreak'];
// list items and table cells accept every block (the editor's own schema does: a table or an image can sit inside a list item); limits on depth / node / cell counts keep it bounded
const CELL_BLOCKS = BLOCKS;
const ITEM_BLOCKS = BLOCKS;
const INLINE = ['text', 'hardBreak', 'field'];
const ALIGNS = ['left', 'right', 'center', 'justify'];
const MARKS = ['bold', 'italic', 'underline', 'textStyle'];
// control characters and bidi overrides never belong in a letter (the latter can make text read differently from how it is stored)
const BAD_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‎‏‪-‮⁦-⁩﻿]/g;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export type Sanitized = { ok: true; doc: PNode; images: number; fields: string[] } | { ok: false; error: string };
class Refuse extends Error {}
const refuse = (m: string): never => { throw new Refuse(m); };
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const intIn = (v: unknown, lo: number, hi: number): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi ? v : undefined);

/** Decodes the data URL of an image and checks the real bytes (PNG or JPEG signature), never the declared type. */
export function imageData(src: unknown): { mime: 'image/png' | 'image/jpeg'; bytes: Buffer } | null {
  if (typeof src !== 'string' || src.length > Math.ceil(LIMITS.maxImageBytes / 3) * 4 + 40) return null;
  const m = /^data:(image\/png|image\/jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(src);
  if (!m || m[2].length % 4 !== 0 || !BASE64.test(m[2])) return null;
  const bytes = Buffer.from(m[2], 'base64');
  if (bytes.length > LIMITS.maxImageBytes) return null;
  const png = bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'; const jpg = bytes.subarray(0, 3).toString('hex') === 'ffd8ff';
  if ((m[1] === 'image/png' && !png) || (m[1] === 'image/jpeg' && !jpg)) return null;
  return { mime: m[1] as 'image/png' | 'image/jpeg', bytes };
}

function cleanMarks(marks: unknown): PMark[] | undefined {
  if (marks === undefined) return undefined;
  if (!Array.isArray(marks) || marks.length > 8) return refuse('تنسيق النص غير صالح');
  const out: PMark[] = [];
  for (const m of marks) {
    if (!isObj(m) || typeof m.type !== 'string' || !MARKS.includes(m.type)) return refuse('تنسيق غير مسموح داخل المستند');
    if (m.type !== 'textStyle') { out.push({ type: m.type }); continue; }
    const a = isObj(m.attrs) ? m.attrs : {}; const attrs: Record<string, unknown> = {};
    if (a.fontFamily !== undefined && a.fontFamily !== null) {
      if (typeof a.fontFamily !== 'string' || !FONT_IDS.includes(a.fontFamily)) return refuse('خط غير مسموح');
      attrs.fontFamily = a.fontFamily;
    }
    if (a.fontSize !== undefined && a.fontSize !== null) {
      const sz = typeof a.fontSize === 'string' ? /^(\d{1,2})pt$/.exec(a.fontSize) : null;
      if (!sz || Number(sz[1]) < 8 || Number(sz[1]) > 72) return refuse('حجم خط غير مسموح');
      attrs.fontSize = `${Number(sz[1])}pt`;
    }
    if (Object.keys(attrs).length) out.push({ type: 'textStyle', attrs });
  }
  return out.length ? out : undefined;
}

export function sanitizePrintDoc(input: unknown): Sanitized {
  const st = { nodes: 0, chars: 0, imageBytes: 0, images: 0, cells: 0, fields: new Set<string>() };
  const node = (raw: unknown, parent: string, depth: number): PNode => {
    if (!isObj(raw) || typeof raw.type !== 'string') return refuse('محتوى المستند غير صالح');
    if (depth > LIMITS.maxDepth) return refuse('المستند متداخل أكثر من اللازم');
    if (++st.nodes > LIMITS.maxNodes) return refuse('المستند كبير جدًا');
    const t = raw.type; const a = isObj(raw.attrs) ? raw.attrs : {};
    const allowedHere: string[] = parent === 'doc' ? BLOCKS : parent === 'listItem' ? ITEM_BLOCKS : parent === 'tableCell' || parent === 'tableHeader' ? CELL_BLOCKS
      : parent === 'bulletList' || parent === 'orderedList' ? ['listItem'] : parent === 'table' ? ['tableRow'] : parent === 'tableRow' ? ['tableCell', 'tableHeader'] : INLINE;
    if (!allowedHere.includes(t)) return refuse(`عنصر غير مسموح هنا: ${t.slice(0, 30)}`);
    const out: PNode = { type: t };
    const kids = () => {
      if (!Array.isArray(raw.content)) return [];
      return raw.content.map((c) => node(c, t, depth + 1));
    };
    switch (t) {
      case 'text': {
        if (typeof raw.text !== 'string') return refuse('نص غير صالح');
        const text = raw.text.replace(BAD_CHARS, '');
        st.chars += text.length; if (st.chars > LIMITS.maxChars) return refuse('المستند طويل جدًا');
        if (!text) return refuse('نص فارغ');
        out.text = text; const m = cleanMarks(raw.marks); if (m) out.marks = m; return out;
      }
      case 'hardBreak': return out;
      case 'pageBreak': return out;
      case 'field': {
        if (typeof a.key !== 'string' || !FIELD_KEYS.includes(a.key)) return refuse('حقل غير معروف');
        st.fields.add(a.key); out.attrs = { key: a.key }; const m = cleanMarks(raw.marks); if (m) out.marks = m; return out;
      }
      case 'paragraph': case 'heading': {
        if (t === 'heading') { const level = intIn(a.level, 1, 3); if (!level) return refuse('عنوان غير صالح'); out.attrs = { level }; }
        const al = typeof a.textAlign === 'string' && ALIGNS.includes(a.textAlign) ? a.textAlign : undefined;
        if (al) out.attrs = { ...(out.attrs ?? {}), textAlign: al };
        const c = kids(); if (c.length) out.content = c; return out;
      }
      case 'bulletList': case 'orderedList': {
        if (t === 'orderedList') { const start = intIn(a.start, 1, 9999); if (start && start !== 1) out.attrs = { start }; }
        out.content = kids(); if (!out.content.length) return refuse('قائمة فارغة'); return out;
      }
      case 'listItem': { out.content = kids(); if (!out.content.length) return refuse('عنصر قائمة فارغ'); return out; }
      case 'table': { out.content = kids(); if (!out.content.length) return refuse('جدول فارغ'); return out; }
      case 'tableRow': { out.content = kids(); if (!out.content.length) return refuse('صف فارغ'); return out; }
      case 'tableCell': case 'tableHeader': {
        if (++st.cells > LIMITS.maxTableCells) return refuse('الجدول كبير جدًا');
        const attrs: Record<string, unknown> = {};
        const cs = intIn(a.colspan, 1, 12); if (cs && cs > 1) attrs.colspan = cs;
        const rs = intIn(a.rowspan, 1, 50); if (rs && rs > 1) attrs.rowspan = rs;
        if (Array.isArray(a.colwidth) && a.colwidth.length <= 12 && a.colwidth.every((w) => typeof w === 'number' && Number.isFinite(w) && w >= 20 && w <= 2000)) attrs.colwidth = a.colwidth.map((w) => Math.round(w as number));
        if (Object.keys(attrs).length) out.attrs = attrs;
        out.content = kids(); if (!out.content.length) out.content = [{ type: 'paragraph' }]; return out;
      }
      case 'image': {
        const img = imageData(a.src);
        if (!img) return refuse('الصورة غير صالحة. استعمل PNG أو JPEG بحجم أقل من 1.5 ميجابايت');
        st.imageBytes += img.bytes.length; st.images++;
        if (st.images > LIMITS.maxImages || st.imageBytes > LIMITS.maxImagesBytes) return refuse('عدد الصور أو حجمها أكبر من المسموح');
        const attrs: Record<string, unknown> = { src: a.src };
        const w = intIn(a.width, 20, 2000); if (w) attrs.width = w;
        if (typeof a.alt === 'string') attrs.alt = a.alt.replace(BAD_CHARS, '').slice(0, 200);
        out.attrs = attrs; return out;
      }
      default: return refuse('عنصر غير مسموح داخل المستند');
    }
  };
  try {
    if (!isObj(input) || input.type !== 'doc') return { ok: false, error: 'محتوى المستند غير صالح' };
    const content = Array.isArray(input.content) ? input.content.map((c) => node(c, 'doc', 1)) : [];
    const doc: PNode = { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] };
    return { ok: true, doc, images: st.images, fields: [...st.fields] };
  } catch (e) {
    if (e instanceof Refuse) return { ok: false, error: e.message };
    throw e;
  }
}

// ---------------------------------------------------------------------------------------------- helpers
export const emptyDoc = (): PNode => ({ type: 'doc', content: [{ type: 'paragraph' }] });

export function walk(n: PNode, fn: (n: PNode, parent: PNode | null) => void, parent: PNode | null = null) {
  fn(n, parent);
  for (const c of n.content ?? []) walk(c, fn, n);
}

/** Field keys used by a document, in order of first use. */
export function docFieldKeys(doc: PNode): string[] {
  const seen: string[] = [];
  walk(doc, (n) => { if (n.type === 'field' && typeof n.attrs?.key === 'string' && !seen.includes(n.attrs.key)) seen.push(n.attrs.key); });
  return seen;
}

/** Replaces every field badge by its value (the text keeps the badge's own formatting). A field with no value is listed in `missing` and, when `blank` is given, replaced by it. */
export function replaceFields(doc: PNode, values: FieldValues, blank?: string): { doc: PNode; missing: string[] } {
  const missing: string[] = [];
  const fix = (n: PNode): PNode[] => {
    if (n.type === 'field') {
      const key = String(n.attrs?.key ?? ''); const v = (values[key] ?? '').trim();
      if (!v) { if (!missing.includes(key)) missing.push(key); if (blank === undefined) return [n]; }
      const text = v || blank || '';
      return text ? [{ type: 'text', text: text.replace(BAD_CHARS, ''), ...(n.marks ? { marks: n.marks } : {}) }] : [];
    }
    if (!n.content) return [n];
    return [{ ...n, content: n.content.flatMap(fix) }];
  };
  return { doc: fix(doc)[0], missing };
}

/** Plain text of a document (title suggestions, search index, Word fallback). Fields read as «‹label›» until replaced. */
export function docPlainText(doc: PNode): string {
  const out: string[] = [];
  const rec = (n: PNode) => {
    if (n.type === 'text') { out.push(n.text ?? ''); return; }
    if (n.type === 'field') { out.push(`«${fieldLabel(String(n.attrs?.key ?? ''))}»`); return; }
    if (n.type === 'hardBreak') { out.push('\n'); return; }
    if (n.type === 'pageBreak') { out.push('\n\n'); return; }
    if (n.type === 'tableCell' || n.type === 'tableHeader') { (n.content ?? []).forEach(rec); out.push('\t'); return; }
    (n.content ?? []).forEach(rec);
    if (['paragraph', 'heading', 'listItem', 'tableRow'].includes(n.type)) out.push('\n');
  };
  rec(doc);
  return out.join('').replace(/\n{3,}/g, '\n\n').trim();
}

// ---------------------------------------------------------------------------------------------- numbering and dates
export const formatReference = (year: number, n: number) => `PR-${year}-${String(n).padStart(6, '0')}`;
export const REFERENCE_RE = /^PR-(\d{4})-(\d{6,})$/;
export function parseReference(ref: string): { year: number; n: number } | null {
  const m = REFERENCE_RE.exec(ref); return m ? { year: Number(m[1]), n: Number(m[2]) } : null;
}
/** dd/mm/yyyy from yyyy-mm-dd (the way letters are dated). */
export function dmy(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : (iso ?? '');
}
export const cairoToday = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

// ---------------------------------------------------------------------------------------------- bidi (shared by the server layout and its tests)
const RTL_CHAR = /[֐-ࣿיִ-﷿ﹰ-﻿]/;
const LTR_CHAR = /[A-Za-zÀ-ɏ]/;
/** Paragraph direction by the first strong character (what the browser does with `unicode-bidi: plaintext`); right-to-left when there is none. */
export function paragraphDir(text: string): 'rtl' | 'ltr' {
  for (const ch of text) { if (RTL_CHAR.test(ch)) return 'rtl'; if (LTR_CHAR.test(ch)) return 'ltr'; }
  return 'rtl';
}
export type WordClass = 'rtl' | 'ltr' | 'neutral';
export function wordClass(word: string): WordClass {
  if (RTL_CHAR.test(word)) return 'rtl';
  if (LTR_CHAR.test(word) || /\d/.test(word)) return 'ltr';
  return 'neutral';
}
/** Orders the words of one line visually. Right-to-left paragraph: the line is read from the right, and a run of Latin words / numbers keeps its own left-to-right order inside the line. */
export function visualOrder<T extends { cls: WordClass }>(words: T[], dir: 'rtl' | 'ltr'): T[] {
  const runs: { dir: 'rtl' | 'ltr'; items: T[] }[] = [];
  const base = dir;
  for (const w of words) {
    const d: 'rtl' | 'ltr' = w.cls === 'neutral' ? (runs.length ? runs[runs.length - 1].dir : base) : w.cls;
    const last = runs[runs.length - 1];
    if (last && last.dir === d) last.items.push(w); else runs.push({ dir: d, items: [w] });
  }
  const ordered = base === 'rtl' ? [...runs].reverse() : runs;
  return ordered.flatMap((r) => (r.dir === 'rtl' ? [...r.items].reverse() : r.items));
}
