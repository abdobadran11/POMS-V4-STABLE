// The visual A4 editor: a real page (210 × 297 mm with margins) you type on, a toolbar like a word processor, fields inserted by one click, undo / redo, a page counter.
// Built on TipTap / ProseMirror from vendor/tiptap (bundled in the project; no CDN). This file and editorExtensions.ts form the lazy chunk loaded when a document is opened.
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, ChevronDown, Image as ImageIcon, Italic, List, ListOrdered, Redo2, Scissors, Table as TableIcon, Tag, Underline, Undo2 } from 'lucide-react';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from 'react';
import { Editor } from '../../../vendor/tiptap/poms-editor-3.35.2.js';
import { DEFAULT_FONT, DEFAULT_FONT_SIZE, FIELD_DEFS, FONT_FAMILIES, FONT_SIZES, type PNode } from '../../lib/printDoc';
import { buildExtensions, type FieldStorage } from './editorExtensions';
import './print.css';

export interface A4EditorHandle {
  insertField: (key: string) => void;
  setFieldValues: (values: Partial<Record<string, string>>, show: boolean) => void;
  getJSON: () => PNode;
  focus: () => void;
}
interface Props { initial: PNode; editable: boolean; onChange: (doc: PNode) => void; onPages?: (pages: number) => void; fieldsInDoc?: string[] }

const PAGE_PX = (297 / 25.4) * 96;
const HEADINGS = [['p', 'نص عادي'], ['1', 'عنوان كبير'], ['2', 'عنوان'], ['3', 'عنوان صغير']] as const;

/** Reads a chosen image, shrinks it when it is large, and returns a PNG / JPEG data URL under the server's limit (1.4 MB). */
async function imageToDataUrl(file: File): Promise<string> {
  if (!/^image\/(png|jpeg)$/.test(file.type)) throw new Error('اختر صورة بصيغة PNG أو JPEG');
  const bitmap = await createImageBitmap(file);
  const max = 1600; const k = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas'); canvas.width = Math.round(bitmap.width * k); canvas.height = Math.round(bitmap.height * k);
  const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('تعذر قراءة الصورة');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  for (const q of [0.88, 0.75, 0.6, 0.45]) { const url = canvas.toDataURL('image/jpeg', q); if (url.length < 1_800_000) return url; }
  throw new Error('الصورة كبيرة جدًا. اختر صورة أصغر');
}

function Btn({ label, active, disabled, onClick, children, testId }: { label: string; active?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode; testId?: string }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={active === undefined ? undefined : active} disabled={disabled} data-testid={testId} onMouseDown={(e) => e.preventDefault()} onClick={onClick}
      className={`ui-focus pe-btn${active ? ' pe-btn-on' : ''}`}>{children}</button>
  );
}

export const A4Editor = forwardRef<A4EditorHandle, Props>(function A4Editor({ initial, editable, onChange, onPages, fieldsInDoc }, ref) {
  const host = useRef<HTMLDivElement>(null); const sheet = useRef<HTMLDivElement>(null); const editorRef = useRef<Editor | null>(null);
  const [, setTick] = useState(0); const [menu, setMenu] = useState<'' | 'fields' | 'table'>(''); const [err, setErr] = useState(''); const [pages, setPages] = useState(1);
  const onChangeRef = useRef(onChange); onChangeRef.current = onChange;
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!host.current) return;
    const editor = new Editor({
      element: host.current, extensions: buildExtensions(), content: initial, editable,
      editorProps: { attributes: { class: 'print-prose', dir: 'rtl', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'صفحة المستند: اكتب هنا', 'data-testid': 'a4-prose', spellcheck: 'true', lang: 'ar' } },
    });
    editorRef.current = editor;
    let raf = 0; const bump = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => setTick((t) => t + 1)); };
    editor.on('transaction', bump);
    editor.on('update', () => onChangeRef.current(editor.getJSON() as PNode));
    return () => { cancelAnimationFrame(raf); editor.destroy(); editorRef.current = null; };
    // the editor is created once per mounted document (the parent remounts it with a new key for another document)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { editorRef.current?.setEditable(editable); }, [editable]);

  // page counter: the height of the sheet in A4 pages (the exact pagination is the PDF preview's: the counter is a guide while typing)
  useEffect(() => {
    const el = sheet.current; if (!el) return;
    const measure = () => { const n = Math.max(1, Math.ceil((el.scrollHeight - 2) / PAGE_PX)); setPages(n); onPages?.(n); };
    measure(); const ro = new ResizeObserver(measure); ro.observe(el); return () => ro.disconnect();
  }, [onPages]);

  useImperativeHandle(ref, () => ({
    insertField: (key) => { editorRef.current?.chain().focus().insertContent([{ type: 'field', attrs: { key } }, { type: 'text', text: ' ' }]).run(); },
    setFieldValues: (values, show) => { const e = editorRef.current; if (!e) return; const s = e.storage.field as FieldStorage; s.values = values; s.show = show; s.views.forEach((f) => f()); },
    getJSON: () => (editorRef.current?.getJSON() ?? { type: 'doc', content: [] }) as PNode,
    focus: () => { editorRef.current?.commands.focus(); },
  }), []);

  const e = editorRef.current;
  const run = useCallback((fn: (c: ReturnType<Editor['chain']>) => unknown) => { const ed = editorRef.current; if (ed) fn(ed.chain().focus()); setMenu(''); }, []);
  const on = (name: string, attrs?: Record<string, unknown>) => !!e && e.isActive(name, attrs);
  const style = (e?.getAttributes('textStyle') ?? {}) as { fontFamily?: string | null; fontSize?: string | null };
  const sizeNow = Number.parseInt(style.fontSize ?? '', 10) || DEFAULT_FONT_SIZE;
  const headingNow = on('heading', { level: 1 }) ? '1' : on('heading', { level: 2 }) ? '2' : on('heading', { level: 3 }) ? '3' : 'p';
  const inTable = on('table'); const imageSelected = on('image');
  const off = !editable;

  /** A page break lives BETWEEN the blocks of the page. In a paragraph it splits the paragraph at the caret (what follows starts the next page); in a list, a table or another container it goes right after that top-level block
   *  (the PDF ignores a break inside a table cell). Done with one direct transaction so every engine behaves the same. */
  function insertBreak() {
    const ed = editorRef.current; if (!ed) return; setMenu('');
    ed.chain().focus().command(({ state, tr }: { state: any; tr: any }) => {
      const { $from } = state.selection; const type = state.schema.nodes.pageBreak;
      let at: number;
      if ($from.depth === 1 && $from.parent.isTextblock) { tr.split($from.pos); at = $from.pos + 1; }
      else at = $from.depth >= 1 ? $from.after(1) : state.selection.to;
      tr.insert(at, type.create());
      if (at + 1 >= tr.doc.content.size) tr.insert(at + 1, state.schema.nodes.paragraph.create()); // never leave the break as the last thing on the page: there must be a line to type on after it
      const Sel = state.selection.constructor as any;
      tr.setSelection(Sel.near(tr.doc.resolve(Math.min(at + 1, tr.doc.content.size)), 1));
      return true;
    }).run();
  }

  async function addImage(f: File | undefined) {
    if (!f) return; setErr('');
    try { const src = await imageToDataUrl(f); run((c) => (c as { setImage: (a: unknown) => { run: () => void } }).setImage({ src, alt: f.name.replace(/\.[^.]+$/, ''), width: 360 }).run()); }
    catch (x) { setErr(x instanceof Error ? x.message : 'تعذرت إضافة الصورة'); }
    if (file.current) file.current.value = '';
  }

  return (
    <div className="print-editor" data-testid="a4-editor">
      <div role="toolbar" aria-label="أدوات التنسيق" className="pe-toolbar" data-testid="a4-toolbar">
        <div className="pe-group">
          <Btn label="تراجع" disabled={off || !e?.can().undo()} onClick={() => run((c) => (c as { undo: () => { run: () => void } }).undo().run())} testId="tb-undo"><Undo2 className="size-5" /></Btn>
          <Btn label="إعادة" disabled={off || !e?.can().redo()} onClick={() => run((c) => (c as { redo: () => { run: () => void } }).redo().run())} testId="tb-redo"><Redo2 className="size-5" /></Btn>
        </div>
        <div className="pe-group">
          <select aria-label="نوع الفقرة" disabled={off} value={headingNow} className="ui-focus pe-select" data-testid="tb-heading"
            onChange={(ev) => run((c) => (ev.target.value === 'p' ? (c as any).setParagraph().run() : (c as any).setHeading({ level: Number(ev.target.value) }).run()))}>
            {HEADINGS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <select aria-label="الخط" disabled={off} value={style.fontFamily ?? DEFAULT_FONT} className="ui-focus pe-select" data-testid="tb-font"
            onChange={(ev) => run((c) => (c as any).setFontFamily(ev.target.value).run())}>
            {FONT_FAMILIES.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select>
          <select aria-label="حجم الخط" disabled={off} value={sizeNow} className="ui-focus pe-select pe-select-sm" data-testid="tb-size"
            onChange={(ev) => run((c) => (c as any).setFontSize(`${ev.target.value}pt`).run())}>
            {[...new Set([...FONT_SIZES, sizeNow])].sort((a, b) => a - b).map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <div className="pe-group">
          <Btn label="غامق" active={on('bold')} disabled={off} onClick={() => run((c) => (c as any).toggleBold().run())} testId="tb-bold"><Bold className="size-5" /></Btn>
          <Btn label="مائل" active={on('italic')} disabled={off} onClick={() => run((c) => (c as any).toggleItalic().run())} testId="tb-italic"><Italic className="size-5" /></Btn>
          <Btn label="تسطير" active={on('underline')} disabled={off} onClick={() => run((c) => (c as any).toggleUnderline().run())} testId="tb-underline"><Underline className="size-5" /></Btn>
        </div>
        <div className="pe-group">
          <Btn label="محاذاة لليمين" active={on('paragraph', { textAlign: 'right' }) || on('heading', { textAlign: 'right' })} disabled={off} onClick={() => run((c) => (c as any).setTextAlign('right').run())} testId="tb-right"><AlignRight className="size-5" /></Btn>
          <Btn label="توسيط" active={on('paragraph', { textAlign: 'center' }) || on('heading', { textAlign: 'center' })} disabled={off} onClick={() => run((c) => (c as any).setTextAlign('center').run())} testId="tb-center"><AlignCenter className="size-5" /></Btn>
          <Btn label="ضبط (محاذاة من الجهتين)" active={on('paragraph', { textAlign: 'justify' }) || on('heading', { textAlign: 'justify' })} disabled={off} onClick={() => run((c) => (c as any).setTextAlign('justify').run())} testId="tb-justify"><AlignJustify className="size-5" /></Btn>
          <Btn label="محاذاة لليسار" active={on('paragraph', { textAlign: 'left' }) || on('heading', { textAlign: 'left' })} disabled={off} onClick={() => run((c) => (c as any).setTextAlign('left').run())} testId="tb-left"><AlignLeft className="size-5" /></Btn>
        </div>
        <div className="pe-group">
          <Btn label="قائمة نقطية" active={on('bulletList')} disabled={off} onClick={() => run((c) => (c as any).toggleBulletList().run())} testId="tb-bullets"><List className="size-5" /></Btn>
          <Btn label="قائمة مرقّمة" active={on('orderedList')} disabled={off} onClick={() => run((c) => (c as any).toggleOrderedList().run())} testId="tb-numbers"><ListOrdered className="size-5" /></Btn>
        </div>
        <div className="pe-group pe-pop">
          <Btn label="إدراج جدول" disabled={off} onClick={() => run((c) => (c as any).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run())} testId="tb-table"><TableIcon className="size-5" /></Btn>
          {inTable && (
            <>
              <button type="button" aria-haspopup="menu" aria-expanded={menu === 'table'} disabled={off} onMouseDown={(ev) => ev.preventDefault()} onClick={() => setMenu(menu === 'table' ? '' : 'table')} className="ui-focus pe-btn pe-btn-text" data-testid="tb-table-menu">تعديل الجدول <ChevronDown className="size-4" /></button>
              {menu === 'table' && (
                <div role="menu" className="pe-menu" data-testid="table-menu">
                  {([['إضافة صف أسفل', 'addRowAfter'], ['إضافة عمود', 'addColumnAfter'], ['حذف الصف', 'deleteRow'], ['حذف العمود', 'deleteColumn'], ['حذف الجدول', 'deleteTable']] as const).map(([l, cmd]) => (
                    <button key={cmd} type="button" role="menuitem" className="ui-focus pe-menu-item" onMouseDown={(ev) => ev.preventDefault()} onClick={() => run((c) => (c as any)[cmd]().run())}>{l}</button>
                  ))}
                </div>
              )}
            </>
          )}
          <Btn label="إدراج صورة" disabled={off} onClick={() => file.current?.click()} testId="tb-image"><ImageIcon className="size-5" /></Btn>
          <input ref={file} type="file" accept="image/png,image/jpeg" hidden data-testid="tb-image-input" onChange={(ev) => void addImage(ev.target.files?.[0])} />
          {imageSelected && (
            <div className="pe-group" role="group" aria-label="حجم الصورة">
              {([['صغيرة', 180], ['متوسطة', 360], ['كبيرة', 600]] as const).map(([l, w]) => (
                <button key={l} type="button" className="ui-focus pe-btn pe-btn-text" onMouseDown={(ev) => ev.preventDefault()} onClick={() => run((c) => (c as any).updateAttributes('image', { width: w }).run())}>{l}</button>
              ))}
            </div>
          )}
          <Btn label="فاصل صفحة" disabled={off} onClick={insertBreak} testId="tb-pagebreak"><Scissors className="size-5" /></Btn>
        </div>
        <div className="pe-group pe-pop">
          <button type="button" aria-haspopup="menu" aria-expanded={menu === 'fields'} disabled={off} onMouseDown={(ev) => ev.preventDefault()} onClick={() => setMenu(menu === 'fields' ? '' : 'fields')} className="ui-focus pe-btn pe-btn-text pe-btn-fields" data-testid="tb-fields"><Tag className="size-5" /> إدراج حقل</button>
          {menu === 'fields' && (
            <div role="menu" aria-label="الحقول" className="pe-menu pe-menu-fields" data-testid="fields-menu">
              {[...new Set(FIELD_DEFS.map((f) => f.group))].map((g) => (
                <div key={g} role="group" aria-label={g}>
                  <p className="pe-menu-title">{g}</p>
                  {FIELD_DEFS.filter((f) => f.group === g).map((f) => (
                    <button key={f.key} type="button" role="menuitem" data-testid={`field-${f.key}`} className="ui-focus pe-menu-item" onMouseDown={(ev) => ev.preventDefault()}
                      onClick={() => run((c) => (c as any).insertContent([{ type: 'field', attrs: { key: f.key } }, { type: 'text', text: ' ' }]).run())}>
                      <span className="print-field">{f.label}</span>{fieldsInDoc?.includes(f.key) ? <span className="pe-used">مستعمل</span> : null}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      {err && <p role="alert" className="pe-error">{err}</p>}
      <div className="pe-stage" onClick={(ev) => { if (ev.target === ev.currentTarget) editorRef.current?.commands.focus('end'); }}>
        <div ref={sheet} className="print-sheet" data-testid="a4-sheet" data-pages={pages}>
          <div ref={host} />
        </div>
      </div>
      <p className="pe-count" data-testid="page-count" aria-live="polite">عدد الصفحات: {pages}{pages > 1 ? ' (تقريبي أثناء الكتابة؛ المعاينة تعرض الشكل النهائي)' : ''}</p>
    </div>
  );
});
