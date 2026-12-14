// The editor's schema: TipTap / ProseMirror from the vendored bundle (vendor/tiptap, MIT, no network), plus the three nodes of this screen (field badge, page break, automatic text direction).
// This module is part of the lazy chunk that loads when a document is opened: it is never in the main bundle.
import {
  Bold, BulletList, Document, Dropcursor, Extension, FontFamily, FontSize, Gapcursor, HardBreak, Heading, Image, Italic, ListItem, Node, OrderedList, Paragraph, Table, TableCell, TableHeader, TableRow, Text,
  TextAlign, TextStyle, Underline, UndoRedo, mergeAttributes,
} from '../../../vendor/tiptap/poms-editor-3.35.2.js';
import { fieldLabel } from '../../lib/printDoc';

/** Field values shown inside the badges while «عرض القيم» is on (the document itself always keeps the badge). */
export interface FieldStorage { values: Partial<Record<string, string>>; show: boolean; views: Set<() => void> }

export const Field = Node.create({
  name: 'field', group: 'inline', inline: true, atom: true, selectable: true, draggable: true,
  addStorage(): FieldStorage { return { values: {}, show: false, views: new Set() }; },
  addAttributes() {
    return { key: { default: 'citizen_name', parseHTML: (el: HTMLElement) => el.getAttribute('data-field'), renderHTML: (a: { key: string }) => ({ 'data-field': a.key }) } };
  },
  parseHTML() { return [{ tag: 'span[data-field]' }]; },
  renderHTML({ node, HTMLAttributes }: { node: { attrs: { key: string } }; HTMLAttributes: Record<string, unknown> }) {
    return ['span', mergeAttributes(HTMLAttributes, { class: 'print-field', contenteditable: 'false' }), fieldLabel(node.attrs.key)];
  },
  addNodeView() {
    const storage = this.storage as FieldStorage;
    return ({ node }: { node: { attrs: { key: string } } }) => {
      const dom = document.createElement('span');
      const paint = () => {
        const key = node.attrs.key; const v = storage.show ? storage.values[key] : '';
        dom.className = `print-field${v ? ' print-field-filled' : ''}`;
        dom.setAttribute('data-field', key); dom.setAttribute('contenteditable', 'false');
        dom.textContent = v || fieldLabel(key);
        dom.title = fieldLabel(key);
      };
      paint(); storage.views.add(paint);
      return { dom, update: (n: { type: { name: string }; attrs: { key: string } }) => { if (n.type.name !== 'field') return false; node = n; paint(); return true; }, destroy: () => { storage.views.delete(paint); }, ignoreMutation: () => true };
    };
  },
});

export const PageBreak = Node.create({
  name: 'pageBreak', group: 'block', atom: true, selectable: true, draggable: false,
  parseHTML() { return [{ tag: 'div[data-page-break]' }]; },
  renderHTML() { return ['div', { 'data-page-break': '', class: 'print-page-break', contenteditable: 'false' }, ['span', {}, 'فاصل صفحة — يبدأ ما بعده في صفحة جديدة']]; },
  addCommands() { return { insertPageBreak: () => ({ commands }: { commands: { insertContent: (c: unknown) => boolean } }) => commands.insertContent({ type: 'pageBreak' }) }; },
});

/** Every paragraph, heading and list item decides its own direction from its first strong letter (an English paragraph inside an Arabic letter reads left-to-right), like the PDF does. Not stored in the document. */
export const DirAuto = Extension.create({
  name: 'dirAuto',
  addGlobalAttributes() {
    return [{ types: ['paragraph', 'heading', 'listItem'], attributes: { dir: { default: null, parseHTML: () => null, renderHTML: () => ({ dir: 'auto' }) } } }];
  },
});

export function buildExtensions() {
  return [
    Document, Paragraph, Text, Bold, Italic, Underline, HardBreak,
    Heading.configure({ levels: [1, 2, 3] }),
    BulletList, OrderedList, ListItem,
    TextAlign.configure({ types: ['heading', 'paragraph'], alignments: ['right', 'center', 'left', 'justify'], defaultAlignment: 'start' }),
    TextStyle, FontFamily, FontSize,
    Table.configure({ resizable: false }), TableRow, TableHeader, TableCell,
    Image.configure({ inline: false, allowBase64: true }),
    Field, PageBreak, DirAuto,
    UndoRedo, Dropcursor, Gapcursor,
  ];
}
