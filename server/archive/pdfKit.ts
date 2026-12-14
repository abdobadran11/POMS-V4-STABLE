// Small Arabic PDF builder for the automatic documents of the organised archive (cards, step logs, daily reports). Same technique as the request copy and the official letters:
// the page is drawn with canvas (which shapes Arabic and mixed-direction text) and embedded as an image in an A4 PDF. Output depends only on the input, never on the clock.
import { createRequire } from 'node:module';
import { PDFDocument } from 'pdf-lib';
import { ensureLetterFont } from '../directory/letter-pdf.ts';

const require = createRequire(import.meta.url);

export type PdfBlock =
  | { t: 'kv'; label: string; value: string }
  | { t: 'text'; text: string; size?: number; color?: string }
  | { t: 'title'; text: string }
  | { t: 'gap'; h?: number }
  | { t: 'rule' };

export interface PdfSpec { heading: string; subtitle?: string; footer: string; blocks: PdfBlock[] }

const W = 1190; const H = 1684; const MARGIN = 105; const BOTTOM = 1520;
interface Item { text: string; size: number; color: string; y: number; align: 'right' | 'center' }

/** Lays the blocks out over as many A4 pages as needed (lines wrap by measured width, an over-long word is cut). */
/** The PDF bytes plus the plain text of each page (the archive indexes automatic documents from it directly: no OCR needed for text the system itself wrote). */
export type PdfOut = Buffer & { pageTexts: string[] };
export async function renderPdf(spec: PdfSpec): Promise<PdfOut> {
  const { createCanvas } = require('@napi-rs/canvas') as typeof import('@napi-rs/canvas');
  ensureLetterFont();
  const canvas = createCanvas(W, H); const ctx = canvas.getContext('2d');
  const width = W - 2 * MARGIN;
  const wrap = (text: string, size: number) => {
    ctx.font = `${size}px PomsLetter`;
    const lines: string[] = [];
    for (const para of text.split(/\r?\n/)) {
      let line = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const cand = line ? `${line} ${word}` : word;
        if (line && ctx.measureText(cand).width > width) { lines.push(line); line = word; } else line = cand;
        while (ctx.measureText(line).width > width) {
          let end = 1; while (end < line.length && ctx.measureText(line.slice(0, end + 1)).width <= width) end++;
          lines.push(line.slice(0, end)); line = line.slice(end);
        }
      }
      lines.push(line);
    }
    return lines;
  };

  const pages: Item[][] = []; const rules: number[][] = [];
  let items: Item[] = []; let pageRules: number[] = []; let y = 0;
  const HEAD = 150; const START = 250;
  const newPage = () => { pages.push(items); rules.push(pageRules); items = []; pageRules = []; y = START; };
  y = START;
  const put = (text: string, size: number, color = '#111111', align: 'right' | 'center' = 'right') => {
    for (const line of wrap(text || '—', size)) {
      if (y > BOTTOM) newPage();
      items.push({ text: line, size, color, y, align }); y += size + 16;
    }
  };
  for (const b of spec.blocks) {
    if (b.t === 'kv') put(`${b.label}: ${b.value || '—'}`, 28);
    else if (b.t === 'text') put(b.text, b.size ?? 26, b.color);
    else if (b.t === 'title') { y += 14; if (y > BOTTOM - 60) newPage(); put(b.text, 32, '#142841'); pageRules.push(y - 6); y += 10; }
    else if (b.t === 'gap') y += b.h ?? 18;
    else if (b.t === 'rule') { if (y > BOTTOM) newPage(); pageRules.push(y); y += 16; }
  }
  pages.push(items); rules.push(pageRules);

  const pdf = await PDFDocument.create({ updateMetadata: false });
  pdf.setCreationDate(new Date(0)); pdf.setModificationDate(new Date(0));
  for (const [i, pageItems] of pages.entries()) {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
    ctx.direction = 'rtl'; ctx.fillStyle = '#142841';
    ctx.font = '42px PomsLetter'; ctx.textAlign = 'center';
    ctx.fillText(i === 0 ? spec.heading : `تابع ${spec.heading}`, W / 2, 120);
    if (spec.subtitle) { ctx.font = '24px PomsLetter'; ctx.fillText(spec.subtitle, W / 2, 160); }
    ctx.fillStyle = '#9a7b2f'; ctx.fillRect(MARGIN, HEAD + 40, W - 2 * MARGIN, 3);
    for (const it of pageItems) { ctx.fillStyle = it.color; ctx.font = `${it.size}px PomsLetter`; ctx.textAlign = it.align; ctx.fillText(it.text, it.align === 'center' ? W / 2 : W - MARGIN, it.y); }
    ctx.fillStyle = '#cccccc'; for (const ry of rules[i]) ctx.fillRect(MARGIN, ry, W - 2 * MARGIN, 2);
    ctx.fillStyle = '#555555'; ctx.textAlign = 'center'; ctx.font = '22px PomsLetter';
    ctx.fillText(`${spec.footer} · صفحة ${i + 1} من ${pages.length}`, W / 2, 1610);
    const image = await pdf.embedJpg(canvas.toBuffer('image/jpeg', 88)); // JPEG: embedding is a plain copy (a PNG is decoded and re-encoded by pdf-lib: ~10× slower)
    pdf.addPage([595.28, 841.89]).drawImage(image, { x: 0, y: 0, width: 595.28, height: 841.89 });
  }
  return Object.assign(Buffer.from(await pdf.save({ useObjectStreams: false })), { pageTexts: pages.map((pg, i) => [i === 0 ? spec.heading : '', i === 0 ? spec.subtitle ?? '' : '', ...pg.map((it) => it.text), spec.footer].filter(Boolean).join('\n')) });
}

/** Cairo wall-clock text for a moment (all step times in the archive are shown in Africa/Cairo). */
export function cairoText(d: Date | string | number): string {
  const x = new Date(d);
  if (Number.isNaN(x.getTime())) return '—';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(x).map((q) => [q.type, q.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}
export function cairoDay(d: Date | string | number): string { return cairoText(d).slice(0, 10); }
