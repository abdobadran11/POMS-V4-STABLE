import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';

import { q } from '../dms/store.ts';

const require = createRequire(import.meta.url);

export interface OfficialLetter {
  letterhead?: string;
  paper?: 'stock' | 'color' | 'gray';
  title: string;
  body: string;
  officeTitle: string;
  deputyName: string;
  signatureTitle: string;
  footer: string;
  tracking: string;
  ministry: string;
  date: string;
}

/** Canvas shapes Arabic and mixed-direction text. Each A4 page carries the tracking and copy codes. */
/** Registers the bundled Arabic-capable font once (family "PomsLetter") for every server-side PDF. */
export function ensureLetterFont() {
  const { GlobalFonts } = require('@napi-rs/canvas') as typeof import('@napi-rs/canvas');
  const fontPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dms', 'fonts', 'DejaVuSans.ttf');
  if (!GlobalFonts.has('PomsLetter')) {
    const bundled = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fonts', 'DejaVuSans.ttf');
    if (!GlobalFonts.registerFromPath(fontPath, 'PomsLetter') && !GlobalFonts.registerFromPath(bundled, 'PomsLetter')) {
      throw new Error('تعذر تحميل خط إصدار الخطابات');
    }
  }
}

export async function renderOfficialLetter(letter: OfficialLetter, code?: string) {
  const { createCanvas, loadImage } = require('@napi-rs/canvas') as typeof import('@napi-rs/canvas');
  ensureLetterFont();
  const pdf = await PDFDocument.create();
  const canvas = createCanvas(1190, 1684);
  const ctx = canvas.getContext('2d');
  let background: Awaited<ReturnType<typeof loadImage>> | undefined;
  if (letter.letterhead && letter.paper !== 'stock') {
    const [row] = await q<{artwork: Buffer}>('SELECT artwork FROM corr_letterheads WHERE id=$1', [letter.letterhead]);
    if (!row) throw new Error('تعذر تحميل تصميم الورق');
    background = await loadImage(row.artwork);
  }
  const margin = 105;
  let y = 0;
  const draw = (value: string, size: number, align: 'right' | 'center' = 'right') => {
    ctx.font = `${size}px PomsLetter`;
    ctx.textAlign = align;
    ctx.fillText(value, align === 'center' ? canvas.width / 2 : canvas.width - margin, y);
    y += size + 17;
  };
  const startPage = () => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (background) {
      ctx.save();
      if (letter.paper === 'gray') ctx.filter = 'grayscale(1)';
      ctx.drawImage(background, 0, 0, canvas.width, canvas.height);
      ctx.restore();
    }
    ctx.fillStyle = letter.letterhead ? '#111111' : '#142841';
    y = 110;
    if (letter.letterhead) y = 340;
    else draw(letter.officeTitle, 37, 'center');
    draw(`رقم التتبع: ${letter.tracking}   |   ${letter.date}`, 25);
    if (letter.ministry) draw(`إلى: ${letter.ministry}`, 27);
    y += 26;
  };
  const savePage = async () => {
    y = 1560;
    draw(code ? `كود النسخة: ${code}` : 'نسخة المكتب', 23, 'center');
    if (code && letter.letterhead) {
      for (let i = 0; i < 3; i++) {
        const bits = parseInt(code.slice(i * 2, i * 2 + 2), 16);
        ctx.beginPath();
        ctx.arc(margin + i * 34 + (bits % 8) * 3, 1530 + (bits >> 5) * 3, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    const image = await pdf.embedPng(canvas.toBuffer('image/png'));
    pdf.addPage([595.28, 841.89]).drawImage(image, { x: 0, y: 0, width: 595.28, height: 841.89 });
  };
  startPage();
  const body = letter.body.replace(/<br\s*\/?>|<\/(?:p|div|li)>/gi, '\n').replace(/<[^>]*>/g, '');
  const paragraphs = [letter.title, '', ...body.split(/\r?\n/), '', letter.deputyName, letter.signatureTitle, letter.footer];
  for (const paragraph of paragraphs) {
    ctx.font = '29px PomsLetter';
    let line = '';
    const lines: string[] = [];
    for (const word of paragraph.split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(candidate).width > canvas.width - 2 * margin) { lines.push(line); line = word; }
      else line = candidate;
      while (ctx.measureText(line).width > canvas.width - 2 * margin) {
        let end = 1;
        while (end < line.length && ctx.measureText(line.slice(0, end + 1)).width <= canvas.width - 2 * margin) end++;
        lines.push(line.slice(0, end));
        line = line.slice(end);
      }
    }
    lines.push(line);
    for (const l of lines) {
      if (y > 1470) { await savePage(); startPage(); }
      draw(l, 29);
    }
  }
  await savePage();
  return Buffer.from(await pdf.save());
}
