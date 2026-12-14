// Word export, done in the browser with the `docx` library that is loaded only when the button is pressed (it is not in the screen's bundle).
import type { PMark, PNode } from '../../lib/printDoc';
import { fieldLabel, paragraphDir } from '../../lib/printDoc';

const FONT = { Cairo: 'Cairo', PomsDejaVu: 'DejaVu Sans' } as const;
const textOf = (n: PNode): string => (n.type === 'text' ? n.text ?? '' : n.type === 'field' ? `‹${fieldLabel(String(n.attrs?.key ?? ''))}›` : (n.content ?? []).map(textOf).join(''));

export async function buildDocx(doc: PNode, title: string): Promise<Blob> {
  const d = await import('docx');
  const run = (n: PNode, rtl: boolean, size?: number, bold?: boolean) => {
    const marks = (n.marks ?? []) as PMark[]; const ts = marks.find((m) => m.type === 'textStyle')?.attrs ?? {};
    const pt = typeof ts.fontSize === 'string' ? Number.parseInt(ts.fontSize, 10) : size ?? 14;
    const fam = typeof ts.fontFamily === 'string' ? FONT[ts.fontFamily as keyof typeof FONT] : FONT.Cairo;
    return new d.TextRun({ text: n.type === 'field' ? textOf(n) : n.text ?? '', bold: bold || marks.some((m) => m.type === 'bold'), italics: marks.some((m) => m.type === 'italic'), underline: marks.some((m) => m.type === 'underline') ? {} : undefined, size: pt * 2, font: fam, rightToLeft: rtl });
  };
  const ALIGN = { right: d.AlignmentType.RIGHT, left: d.AlignmentType.LEFT, center: d.AlignmentType.CENTER, justify: d.AlignmentType.BOTH } as const;
  const para = (n: PNode, extra: Record<string, unknown> = {}) => {
    const rtl = paragraphDir(textOf(n)) === 'rtl'; const heading = n.type === 'heading' ? Number(n.attrs?.level) : 0;
    const align = typeof n.attrs?.textAlign === 'string' ? ALIGN[n.attrs.textAlign as keyof typeof ALIGN] : undefined;
    // «start» alignment of a right-to-left paragraph is the right edge: Word names it by the paragraph's direction (bidirectional), so the default is kept
    const kids: any[] = [];
    for (const c of n.content ?? []) { if (c.type === 'hardBreak') kids.push(new d.TextRun({ break: 1 })); else kids.push(run(c, rtl, heading ? (heading === 1 ? 24 : heading === 2 ? 18 : 15) : undefined, !!heading)); }
    return new d.Paragraph({ children: kids, bidirectional: rtl, alignment: align, spacing: { after: 120, line: 360 }, ...extra });
  };
  const blocks = (nodes: PNode[], list?: { ordered: boolean; level: number }): any[] => nodes.flatMap((n) => {
    if (n.type === 'paragraph' || n.type === 'heading') return [para(n, list ? { bullet: list.ordered ? undefined : { level: list.level }, numbering: list.ordered ? { reference: 'poms-numbers', level: list.level } : undefined } : {})];
    if (n.type === 'bulletList' || n.type === 'orderedList') return (n.content ?? []).flatMap((li) => blocks(li.content ?? [], { ordered: n.type === 'orderedList', level: Math.min(8, (list?.level ?? -1) + 1) }));
    if (n.type === 'pageBreak') return [new d.Paragraph({ children: [new d.PageBreak()] })];
    if (n.type === 'image') {
      const src = String(n.attrs?.src ?? ''); const m = /^data:image\/(png|jpeg);base64,(.+)$/.exec(src); if (!m) return [];
      const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0)); const w = Math.min(Number(n.attrs?.width) || 360, 560);
      return [new d.Paragraph({ alignment: d.AlignmentType.CENTER, children: [new d.ImageRun({ type: m[1] === 'png' ? 'png' : 'jpg', data: bytes, transformation: { width: w, height: Math.round(w * 0.66) } })] })];
    }
    if (n.type === 'table') {
      const rows = (n.content ?? []).map((r) => new d.TableRow({ children: (r.content ?? []).map((c) => new d.TableCell({ shading: c.type === 'tableHeader' ? { fill: 'EEF1F6' } : undefined, children: blocks(c.content ?? []).length ? blocks(c.content ?? []) : [new d.Paragraph('')] })) }));
      return [new d.Table({ rows, visuallyRightToLeft: true, width: { size: 100, type: d.WidthType.PERCENTAGE } }), new d.Paragraph('')];
    }
    return [];
  });
  const document = new d.Document({
    title, creator: 'POMS', sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1417, bottom: 1247, left: 1247, right: 1247 } } }, children: blocks(doc.content ?? []) }],
    numbering: { config: [{ reference: 'poms-numbers', levels: Array.from({ length: 9 }, (_, i) => ({ level: i, format: d.LevelFormat.DECIMAL, text: `%${i + 1}.`, alignment: d.AlignmentType.START })) }] },
  });
  return d.Packer.toBlob(document);
}

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
