// Hand-written types for the few symbols the print editor uses from the vendored bundle (the bundle itself is generated; see vendor/README.md).
/* eslint-disable @typescript-eslint/no-explicit-any */
export class Editor {
  constructor(options: any);
  [key: string]: any;
  readonly state: any;
  readonly view: any;
  readonly storage: any;
  readonly isEmpty: boolean;
  readonly isDestroyed: boolean;
  chain(): any;
  can(): any;
  commands: any;
  isActive(nameOrAttrs: any, attrs?: any): boolean;
  getAttributes(name: string): any;
  getJSON(): any;
  setEditable(editable: boolean, emitUpdate?: boolean): void;
  on(event: string, handler: (...args: any[]) => void): this;
  off(event: string, handler?: (...args: any[]) => void): this;
  destroy(): void;
}
export const Node: any;
export const Mark: any;
export const Extension: any;
export const mergeAttributes: (...attrs: Record<string, any>[]) => Record<string, any>;
export const Document: any;
export const Paragraph: any;
export const Text: any;
export const Bold: any;
export const Italic: any;
export const Underline: any;
export const Heading: any;
export const BulletList: any;
export const OrderedList: any;
export const ListItem: any;
export const HardBreak: any;
export const UndoRedo: any;
export const Placeholder: any;
export const Dropcursor: any;
export const Gapcursor: any;
export const TextAlign: any;
export const TextStyle: any;
export const FontFamily: any;
export const FontSize: any;
export const Table: any;
export const TableRow: any;
export const TableCell: any;
export const TableHeader: any;
export const Image: any;
